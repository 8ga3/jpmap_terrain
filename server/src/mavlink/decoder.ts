import {
    common,
    type MavLinkData,
    type MavLinkDataConstructor,
    MavLinkProtocolV1,
    MavLinkProtocolV2,
} from "node-mavlink";
import { FrameSplitter, type MavlinkFrame } from "./frameSplitter.ts";
import type {
    InfoMessage,
    MessageSource,
    TelemetryMessage,
} from "./messages.ts";

/** `GLOBAL_POSITION_INT.hdg` の「不明」を表す値（UINT16_MAX）。 */
const HEADING_UNKNOWN = 0xffff;

/**
 * `GIMBAL_DEVICE_ATTITUDE_STATUS` の、拡張フィールドを除いた長さ。
 * ペイロードがこれ以下なら、送信元は拡張フィールドを送っていない。
 */
const GIMBAL_BASE_PAYLOAD_LENGTH = 40;

/** ログ出力のみに使うメッセージ。 */
const INFO_MESSAGES: MavLinkDataConstructor<MavLinkData>[] = [
    common.GimbalManagerInformation,
    common.GimbalManagerStatus,
    common.GimbalDeviceInformation,
];

export interface MavlinkDecoderHandlers {
    onTelemetry: (message: TelemetryMessage) => void;
    onInfo?: (message: InfoMessage) => void;
}

const PROTOCOL_V1 = new MavLinkProtocolV1();
const PROTOCOL_V2 = new MavLinkProtocolV2();

/** ペイロードをメッセージ定義に従って展開する。 */
function deserialize<T extends MavLinkData>(
    frame: MavlinkFrame,
    clazz: MavLinkDataConstructor<T>,
): T {
    const protocol = frame.version === 2 ? PROTOCOL_V2 : PROTOCOL_V1;
    return protocol.data(frame.payload, clazz);
}

function sourceOf(frame: MavlinkFrame): MessageSource {
    return { systemId: frame.systemId, componentId: frame.componentId };
}

function toTelemetry(frame: MavlinkFrame): TelemetryMessage | null {
    const source = sourceOf(frame);
    switch (frame.messageId) {
        case common.Attitude.MSG_ID: {
            const m = deserialize(frame, common.Attitude);
            return {
                type: "attitude",
                source,
                timeBootMs: m.timeBootMs,
                roll: m.roll,
                pitch: m.pitch,
                yaw: m.yaw,
                rollSpeed: m.rollspeed,
                pitchSpeed: m.pitchspeed,
                yawSpeed: m.yawspeed,
            };
        }
        case common.GlobalPositionInt.MSG_ID: {
            const m = deserialize(frame, common.GlobalPositionInt);
            return {
                type: "globalPosition",
                source,
                timeBootMs: m.timeBootMs,
                latitudeDeg: m.lat / 1e7,
                longitudeDeg: m.lon / 1e7,
                altitudeMslM: m.alt / 1000,
                relativeAltitudeM: m.relativeAlt / 1000,
                velocityNorthMps: m.vx / 100,
                velocityEastMps: m.vy / 100,
                velocityDownMps: m.vz / 100,
                headingDeg: m.hdg === HEADING_UNKNOWN ? null : m.hdg / 100,
            };
        }
        case common.GimbalDeviceAttitudeStatus.MSG_ID: {
            const m = deserialize(frame, common.GimbalDeviceAttitudeStatus);
            // 拡張フィールドがないと、展開した値は 0 になる。`delta_yaw` の 0 は
            // 「機首が真北」という有効な値なので、区別できるよう不明（NaN）にする。
            // 拡張フィールドがすべて 0 で切り詰められた場合も不明として扱うが、
            // そのときは機体姿勢のヨーで代用され、ほぼ同じ結果になる。
            const hasExtension =
                frame.payload.length > GIMBAL_BASE_PAYLOAD_LENGTH;
            return {
                type: "gimbalDeviceAttitude",
                source,
                timeBootMs: m.timeBootMs,
                q: [m.q[0], m.q[1], m.q[2], m.q[3]],
                angularVelocity: [
                    m.angularVelocityX,
                    m.angularVelocityY,
                    m.angularVelocityZ,
                ],
                flags: m.flags,
                failureFlags: m.failureFlags,
                deltaYaw: hasExtension ? m.deltaYaw : Number.NaN,
                deltaYawVelocity: hasExtension
                    ? m.deltaYawVelocity
                    : Number.NaN,
                gimbalDeviceId: m.gimbalDeviceId,
            };
        }
        default:
            return null;
    }
}

function toInfo(frame: MavlinkFrame): InfoMessage | null {
    const clazz = INFO_MESSAGES.find((c) => c.MSG_ID === frame.messageId);
    if (!clazz) return null;
    return {
        name: clazz.MSG_NAME,
        source: sourceOf(frame),
        fields: { ...deserialize(frame, clazz) },
    };
}

/**
 * MAVLink のバイト列から、FPV 描画に使うメッセージを取り出す。
 *
 * ストリームは `write`、データグラムは `writeDatagram` で渡す。
 * CRC が合わないフレームと、対象外のメッセージは捨てる。
 * 取り出したメッセージは `write` の中で同期的にハンドラへ渡す。
 */
export class MavlinkDecoder {
    private readonly splitter = new FrameSplitter();
    private readonly handlers: MavlinkDecoderHandlers;

    constructor(handlers: MavlinkDecoderHandlers) {
        this.handlers = handlers;
    }

    /** CRC が合わなかった回数（累計）。 */
    get crcErrorCount(): number {
        return this.splitter.crcErrorCount;
    }

    /**
     * UDP のデータグラムを 1 つ渡す。データグラムはフレームの途中で切れないため、
     * 使い残したバイト列を次のデータグラム（別の送信元かもしれない）へ持ち越さない。
     */
    writeDatagram(datagram: Buffer): void {
        this.write(datagram);
        this.splitter.reset();
    }

    /** 保持中のバイト列を捨てる。ストリームが不連続になったとき（再接続など）に呼ぶ。 */
    reset(): void {
        this.splitter.reset();
    }

    /** ストリーム（TCP など）の続きを渡す。フレームの途中で切れていてよい。 */
    write(chunk: Buffer): void {
        for (const frame of this.splitter.push(chunk)) {
            const telemetry = toTelemetry(frame);
            if (telemetry) {
                this.handlers.onTelemetry(telemetry);
                continue;
            }
            if (!this.handlers.onInfo) continue;
            const info = toInfo(frame);
            if (info) this.handlers.onInfo(info);
        }
    }
}
