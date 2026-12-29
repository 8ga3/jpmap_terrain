import { describe, expect, it } from "vitest";
import { MavlinkDecoder } from "../src/mavlink/decoder.ts";
import type { InfoMessage, TelemetryMessage } from "../src/mavlink/messages.ts";
import {
    attitudePayload,
    encodeFrame,
    gimbalPayload,
    globalPositionPayload,
} from "./mavlinkFrame.ts";

function decode(...chunks: Buffer[]): TelemetryMessage[] {
    const messages: TelemetryMessage[] = [];
    const decoder = new MavlinkDecoder({
        onTelemetry: (message) => messages.push(message),
    });
    for (const chunk of chunks) decoder.write(chunk);
    return messages;
}

const ATTITUDE_FRAME = encodeFrame({
    msgId: 30,
    systemId: 3,
    componentId: 1,
    payload: attitudePayload({
        timeBootMs: 123456,
        roll: 0.25,
        pitch: -0.5,
        yaw: 1.5,
        rollSpeed: 0.125,
        pitchSpeed: -0.0625,
        yawSpeed: 0.75,
    }),
});

const POSITION_FRAME = encodeFrame({
    msgId: 33,
    payload: globalPositionPayload({
        timeBootMs: 2000,
        lat: 356812360,
        lon: 1397671250,
        alt: 123450,
        relativeAlt: -1500,
        vx: 250,
        vy: -125,
        vz: 50,
        hdg: 27050,
    }),
});

describe("MavlinkDecoder", () => {
    it("ATTITUDE をパースする", () => {
        expect(decode(ATTITUDE_FRAME)).toEqual([
            {
                type: "attitude",
                source: { systemId: 3, componentId: 1 },
                timeBootMs: 123456,
                roll: 0.25,
                pitch: -0.5,
                yaw: 1.5,
                rollSpeed: 0.125,
                pitchSpeed: -0.0625,
                yawSpeed: 0.75,
            },
        ]);
    });

    it("GLOBAL_POSITION_INT を度・メートル・m/s へ換算する", () => {
        const [message] = decode(POSITION_FRAME);
        expect(message).toEqual({
            type: "globalPosition",
            source: { systemId: 1, componentId: 1 },
            timeBootMs: 2000,
            latitudeDeg: 35.681236,
            longitudeDeg: 139.767125,
            altitudeMslM: 123.45,
            relativeAltitudeM: -1.5,
            velocityNorthMps: 2.5,
            velocityEastMps: -1.25,
            velocityDownMps: 0.5,
            headingDeg: 270.5,
        });
    });

    it("機首方位が不明（UINT16_MAX）のとき headingDeg は null", () => {
        const [message] = decode(
            encodeFrame({
                msgId: 33,
                payload: globalPositionPayload({
                    timeBootMs: 1,
                    lat: 1,
                    lon: 1,
                    alt: 1,
                    relativeAlt: 1,
                    vx: 0,
                    vy: 0,
                    vz: 0,
                    hdg: 0xffff,
                }),
            }),
        );
        expect(message).toMatchObject({ headingDeg: null });
    });

    it("GIMBAL_DEVICE_ATTITUDE_STATUS を拡張フィールドごとパースする", () => {
        const [message] = decode(
            encodeFrame({
                msgId: 285,
                systemId: 1,
                componentId: 154,
                payload: gimbalPayload({
                    timeBootMs: 5000,
                    q: [0.5, -0.5, 0.25, 0.75],
                    angularVelocity: [0.125, -0.25, 0.5],
                    failureFlags: 0x0102,
                    flags: 0x002c,
                    extension: {
                        deltaYaw: -0.75,
                        deltaYawVelocity: 0.0625,
                        gimbalDeviceId: 2,
                    },
                }),
            }),
        );
        expect(message).toEqual({
            type: "gimbalDeviceAttitude",
            source: { systemId: 1, componentId: 154 },
            timeBootMs: 5000,
            q: [0.5, -0.5, 0.25, 0.75],
            angularVelocity: [0.125, -0.25, 0.5],
            flags: 0x002c,
            failureFlags: 0x0102,
            deltaYaw: -0.75,
            deltaYawVelocity: 0.0625,
            gimbalDeviceId: 2,
        });
    });

    it("角速度と delta_yaw の NaN（不明）をそのまま渡す", () => {
        const [message] = decode(
            encodeFrame({
                msgId: 285,
                payload: gimbalPayload({
                    timeBootMs: 1,
                    q: [1, 0, 0, 0],
                    angularVelocity: [Number.NaN, Number.NaN, Number.NaN],
                    failureFlags: 0,
                    flags: 0x0010,
                    extension: {
                        deltaYaw: Number.NaN,
                        deltaYawVelocity: Number.NaN,
                        gimbalDeviceId: 1,
                    },
                }),
            }),
        );
        expect(message).toMatchObject({
            angularVelocity: [Number.NaN, Number.NaN, Number.NaN],
            deltaYaw: Number.NaN,
            deltaYawVelocity: Number.NaN,
            gimbalDeviceId: 1,
        });
    });

    it("拡張フィールドを持たない旧形式では、delta_yaw を不明（NaN）にする", () => {
        const [message] = decode(
            encodeFrame({
                msgId: 285,
                payload: gimbalPayload({
                    timeBootMs: 1,
                    q: [1, 0, 0, 0],
                    angularVelocity: [0, 0, 0],
                    failureFlags: 0,
                    flags: 0x000c,
                }),
            }),
        );
        expect(message).toMatchObject({
            q: [1, 0, 0, 0],
            flags: 0x000c,
            deltaYaw: Number.NaN,
            deltaYawVelocity: Number.NaN,
            gimbalDeviceId: 0,
        });
    });

    it("パケットの途中で区切られた入力と、前後のゴミを処理できる", () => {
        const stream = Buffer.concat([
            Buffer.from([0x00, 0x12, 0x34]),
            ATTITUDE_FRAME,
            Buffer.from([0x55]),
            POSITION_FRAME,
        ]);
        const messages = decode(
            stream.subarray(0, 10),
            stream.subarray(10, 45),
            stream.subarray(45),
        );
        expect(messages.map((m) => m.type)).toEqual([
            "attitude",
            "globalPosition",
        ]);
    });

    it("writeDatagram は使い残しを次のデータグラムへ持ち越さない", () => {
        const messages: TelemetryMessage[] = [];
        const decoder = new MavlinkDecoder({
            onTelemetry: (message) => messages.push(message),
        });
        decoder.writeDatagram(ATTITUDE_FRAME.subarray(0, 20));
        decoder.writeDatagram(ATTITUDE_FRAME.subarray(20));
        decoder.writeDatagram(POSITION_FRAME);
        expect(messages.map((m) => m.type)).toEqual(["globalPosition"]);
    });

    it("CRC が合わないパケットを捨てる", () => {
        const corrupted = Buffer.from(ATTITUDE_FRAME);
        corrupted[14] ^= 0xff;
        const messages = decode(corrupted, POSITION_FRAME);
        expect(messages.map((m) => m.type)).toEqual(["globalPosition"]);
    });

    it("ログ専用メッセージを onInfo へ渡す", () => {
        const infos: InfoMessage[] = [];
        const decoder = new MavlinkDecoder({
            onTelemetry: () => {},
            onInfo: (message) => infos.push(message),
        });
        // GIMBAL_MANAGER_STATUS: time_boot_ms, flags, gimbal_device_id,
        // primary_control_sysid, primary_control_compid, secondary_control_sysid, secondary_control_compid
        const payload = Buffer.alloc(13);
        payload.writeUInt32LE(1000, 0);
        payload.writeUInt32LE(16, 4);
        payload.writeUInt8(1, 8);
        payload.writeUInt8(255, 9);
        payload.writeUInt8(190, 10);
        decoder.write(encodeFrame({ msgId: 281, payload }));
        expect(infos).toEqual([
            {
                name: "GIMBAL_MANAGER_STATUS",
                source: { systemId: 1, componentId: 1 },
                fields: {
                    timeBootMs: 1000,
                    flags: 16,
                    gimbalDeviceId: 1,
                    primaryControlSysid: 255,
                    primaryControlCompid: 190,
                    secondaryControlSysid: 0,
                    secondaryControlCompid: 0,
                },
            },
        ]);
    });

    it("対象外のメッセージを無視する", () => {
        const vfrHud = encodeFrame({ msgId: 74, payload: Buffer.alloc(20, 1) });
        const messages = decode(vfrHud, ATTITUDE_FRAME);
        expect(messages.map((m) => m.type)).toEqual(["attitude"]);
    });
});
