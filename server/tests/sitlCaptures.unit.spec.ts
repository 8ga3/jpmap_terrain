import { describe, expect, it } from "vitest";
import {
    type RollPitchFrame,
    resolveGimbalAttitude,
} from "../src/gimbal/gimbalOrientation.ts";
import { GIMBAL_DEVICE_FLAGS } from "../src/gimbal/yawFrame.ts";
import { fromEuler, type Quat } from "../src/math/quaternion.ts";
import { MavlinkDecoder } from "../src/mavlink/decoder.ts";
import type {
    AttitudeMessage,
    GimbalDeviceAttitudeMessage,
    GlobalPositionMessage,
    TelemetryMessage,
} from "../src/mavlink/messages.ts";
import { DEG, direction, forwardOf, rotate } from "./quaternionHelpers.ts";
import { SITL_CAPTURES, type SitlCapture } from "./sitlCaptures.ts";

interface Decoded {
    attitude: AttitudeMessage;
    globalPosition: GlobalPositionMessage;
    gimbal: GimbalDeviceAttitudeMessage;
    crcErrors: number;
}

function decode(capture: SitlCapture): Decoded {
    const messages: TelemetryMessage[] = [];
    const decoder = new MavlinkDecoder({
        onTelemetry: (message) => messages.push(message),
    });
    for (const hex of [
        capture.attitude,
        capture.globalPosition,
        capture.gimbal,
    ]) {
        decoder.writeDatagram(Buffer.from(hex, "hex"));
    }
    const [attitude, globalPosition, gimbal] = messages;
    if (
        messages.length !== 3 ||
        attitude?.type !== "attitude" ||
        globalPosition?.type !== "globalPosition" ||
        gimbal?.type !== "gimbalDeviceAttitude"
    ) {
        throw new Error(
            `unexpected messages: ${messages.map((m) => m.type).join(",")}`,
        );
    }
    return {
        attitude,
        globalPosition,
        gimbal,
        crcErrors: decoder.crcErrorCount,
    };
}

/** 北基準へ変換したジンバル姿勢。 */
function resolved(decoded: Decoded, rollPitchFrame: RollPitchFrame): Quat {
    const { roll, pitch, yaw, yawSpeed } = decoded.attitude;
    const result = resolveGimbalAttitude(
        decoded.gimbal,
        { yaw, yawRate: yawSpeed },
        {
            rollPitchFrame,
            vehicleAttitude: {
                q: fromEuler(roll, pitch, yaw),
                angularVelocity: [0, 0, 0],
            },
        },
    );
    if (!result.ok) throw new Error(`rejected: ${result.reason}`);
    return result.sample.q;
}

/** 北基準へ変換したジンバル姿勢の視線（NED のベクトル）。 */
const resolvedForward = (decoded: Decoded) =>
    forwardOf(resolved(decoded, "earth"));

/** 2 つの単位ベクトルのなす角（度）。 */
function angleBetweenDeg(a: readonly number[], b: readonly number[]): number {
    const dot = a.reduce((sum, value, i) => sum + value * (b[i] ?? 0), 0);
    return Math.acos(Math.min(1, Math.max(-1, dot))) / DEG;
}

/** 映像の水平線の傾き（度）。カメラの右方向が、水平からどれだけ傾いているか。 */
const horizonTiltDeg = (q: Quat) =>
    Math.abs(Math.asin(rotate(q, [0, 1, 0])[2])) / DEG;

function expectVectorClose(
    actual: readonly number[],
    expected: readonly number[],
): void {
    for (let i = 0; i < 3; i += 1) {
        expect(actual[i]).toBeCloseTo(expected[i] ?? Number.NaN, 2);
    }
}

const { YAW_LOCK, YAW_IN_VEHICLE_FRAME } = GIMBAL_DEVICE_FLAGS;
/** `GIMBAL_DEVICE_FLAGS_ROLL_LOCK` / `PITCH_LOCK`（サーバーは使わないフラグ）。 */
const ROLL_LOCK = 4;
const PITCH_LOCK = 8;

describe.each(SITL_CAPTURES)("SITL の実測データ ($version)", (captures) => {
    it("ATTITUDE と GLOBAL_POSITION_INT を読める", () => {
        const { attitude, globalPosition, crcErrors } = decode(
            captures.soloFollow,
        );
        expect(crcErrors).toBe(0);
        expect(attitude.source).toEqual({ systemId: 1, componentId: 1 });
        // 北向きに前進中で、機首を 30° 下げている
        expect(attitude.pitch / DEG).toBeCloseTo(-30, 0);
        expect(attitude.yaw / DEG).toBeCloseTo(0, 0);
        // 起動位置（-l 35.54863,139.78096）の近く
        expect(globalPosition.latitudeDeg).toBeCloseTo(35.549, 2);
        expect(globalPosition.longitudeDeg).toBeCloseTo(139.781, 2);
        expect(globalPosition.relativeAltitudeM).toBeCloseTo(20, 0);
        expect(globalPosition.velocityNorthMps).toBeGreaterThan(5);
    });

    it("ジンバル姿勢は autopilot が代理で送り、機首方位基準・角速度不明で届く", () => {
        const { gimbal } = decode(captures.soloFollow);
        expect(gimbal.source).toEqual({ systemId: 1, componentId: 1 });
        expect(gimbal.gimbalDeviceId).toBe(1);
        expect(gimbal.flags).toBe(
            ROLL_LOCK | PITCH_LOCK | YAW_IN_VEHICLE_FRAME,
        );
        expect(gimbal.failureFlags).toBe(0);
        expect(gimbal.angularVelocity).toEqual([NaN, NaN, NaN]);
        expect(gimbal.deltaYaw).toBeNaN();
        expect(gimbal.deltaYawVelocity).toBeNaN();
    });

    it("ヨーロックを指令すると YAW_LOCK が加わる（基準は機首方位のまま）", () => {
        const { gimbal } = decode(captures.soloYawLock);
        expect(gimbal.flags).toBe(
            ROLL_LOCK | PITCH_LOCK | YAW_LOCK | YAW_IN_VEHICLE_FRAME,
        );
    });

    it("Solo ジンバル: 機体が傾いていても、ピッチは水平基準で届く", () => {
        const decoded = decode(captures.soloFollow);
        const headingDeg = decoded.attitude.yaw / DEG + 60;
        expectVectorClose(resolvedForward(decoded), direction(headingDeg, -30));
    });

    it("Solo ジンバル: ヨーロック中は、機体が旋回しても北基準の方位が変わらない", () => {
        const decoded = decode(captures.soloYawLock);
        // ヨーロックの指令では、ヨー 60° は北からの方位になる。
        // 機体は別の方位を向いて旋回中
        expect(Math.abs(decoded.attitude.yaw / DEG - 60)).toBeGreaterThan(30);
        expectVectorClose(resolvedForward(decoded), direction(60, -30));
    });

    it("サーボジンバル: ロール・ピッチは機体基準の角度で届く（水平基準にならない）", () => {
        const decoded = decode(captures.servoFollow);
        expect(decoded.gimbal.flags).toBe(
            ROLL_LOCK | PITCH_LOCK | YAW_IN_VEHICLE_FRAME,
        );
        // 指令は水平から -30° だが、機首を 30° 下げた機体に対するサーボの角度
        // （ピッチ約 -15°）が届く。水平基準として扱うと、機体が傾いている間は
        // 映像の向きが実際とずれる。
        const [w, x, y, z] = decoded.gimbal.q;
        const pitchDeg = Math.asin(2 * (w * y - z * x)) / DEG;
        expect(decoded.attitude.pitch / DEG).toBeCloseTo(-30, 0);
        expect(pitchDeg).toBeCloseTo(-14.9, 0);
    });

    // 水平基準として扱ったときのずれは、視線が 15〜26°、水平線の傾きが 15〜25°。
    // 機体基準として扱うと、それぞれ 10° 以下、3° 以下になる。0 にならないのは、
    // サーボジンバルの安定化が近似のため（サーボが実際に向いている方向が、
    // 指令の方向から外れている）。
    it.each([
        ["機首方位に追従", "servoFollow", null],
        ["ヨーロック", "servoYawLock", 60],
    ] as const)(
        "サーボジンバル（%s）: 機体基準として扱うと、指令の方向に近づき、水平線の傾きが消える",
        (_name, key, lockedHeadingDeg) => {
            const decoded = decode(captures[key]);
            expect(decoded.attitude.pitch / DEG).toBeCloseTo(-30, 0);
            const headingDeg =
                lockedHeadingDeg ?? decoded.attitude.yaw / DEG + 60;
            const commanded = direction(headingDeg, -30);
            const errorDeg = (q: Quat) =>
                angleBetweenDeg(forwardOf(q), commanded);

            const asEarth = resolved(decoded, "earth");
            expect(errorDeg(asEarth)).toBeGreaterThan(14);
            expect(horizonTiltDeg(asEarth)).toBeGreaterThan(14);

            const asVehicle = resolved(decoded, "vehicle");
            expect(errorDeg(asVehicle)).toBeLessThan(10.5);
            expect(horizonTiltDeg(asVehicle)).toBeLessThan(3.5);
        },
    );
});
