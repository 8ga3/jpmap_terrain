import {
    fromRotationVector,
    fromYaw,
    multiply,
    normalize,
    type Quat,
    rotate,
} from "../math/quaternion.ts";
import type { GimbalDeviceAttitudeMessage } from "../mavlink/messages.ts";
import { resolveYawFrame } from "./yawFrame.ts";

/** ジンバル姿勢を受信した時点の、機体の機首方位。 */
export interface VehicleHeading {
    /** 機首方位 (rad、北 = 0、時計回り正)。 */
    yaw: number;
    /** 機首方位の変化率 (rad/s)。 */
    yawRate: number;
}

/** ジンバル姿勢を受信した時点の、機体の姿勢。 */
export interface VehicleAttitude {
    /** 地球固定（NED・北基準）の機体姿勢。 */
    q: Quat;
    /** NED の軸で表した機体の角速度 (rad/s)。 */
    angularVelocity: readonly [number, number, number];
}

/**
 * ジンバル姿勢のロール・ピッチの基準。
 *
 * - earth: 水平基準（MAVLink の仕様どおり）。
 * - vehicle: 機体に対する角度。ArduPilot のサーボジンバルがこの形で報告する。
 */
export type RollPitchFrame = "earth" | "vehicle";

export interface ResolveGimbalOptions {
    /** ロール・ピッチの基準（既定: earth）。 */
    rollPitchFrame?: RollPitchFrame;
    /** 機体姿勢。`rollPitchFrame` が vehicle のときに使う。 */
    vehicleAttitude?: VehicleAttitude | null;
}

/** 地球固定（NED・北基準）へ変換したジンバル姿勢。 */
export interface GimbalEarthSample {
    q: Quat;
    /**
     * NED の軸で表した角速度 (rad/s)。送信元が全軸を不明（NaN）としていれば null。
     * 一部の軸だけ不明なら、その軸は 0 として扱う。
     */
    angularVelocity: readonly [number, number, number] | null;
    /**
     * 角速度が分からず、更新の差からも推定できないときに使うヨーの変化率 (rad/s)。
     * 機体の旋回に追従するジンバル（機首方位基準でヨーロックなし）は機首方位の
     * 変化率、それ以外は 0。
     */
    fallbackYawRate: number;
}

export type GimbalRejectReason =
    "conflictingYawFrameFlags" | "invalidQuaternion" | "unknownHeading";

export type GimbalResolveResult =
    | { ok: true; sample: GimbalEarthSample }
    | { ok: false; reason: GimbalRejectReason };

const finiteOrZero = (value: number) => (Number.isFinite(value) ? value : 0);

/**
 * `GIMBAL_DEVICE_ATTITUDE_STATUS` を検証し、地球固定（NED・北基準）へ変換する。
 *
 * ヨーが機首方位基準なら、機首方位のぶんだけ z 軸まわりに回して北基準にする
 * （`q_earth = q_delta_yaw * q_vehicle`）。機首方位は `delta_yaw` を使い、
 * 使えなければ `vehicle`（機体姿勢のヨー）で代用する。角速度も同じだけ回し、
 * 機首方位の変化率を z 軸に足す（`w_earth = w_delta_yaw_velocity + w_vehicle`）。
 *
 * 角速度は、クォータニオンと同じ基準フレームの軸で表されているものとして扱う。
 *
 * `options.rollPitchFrame` が vehicle で、ヨーも機首方位基準なら、クォータニオン全体を
 * 機体に対する姿勢として扱い、機体姿勢を掛けて北基準にする
 * （`q_earth = q_vehicle_attitude * q`）。`delta_yaw` は使わない。
 * ヨーが北基準で届く更新には、この指定を適用しない。
 *
 * 次の更新は使えない:
 * - フレームを示すフラグが両方立っている（仕様違反）
 * - クォータニオンが不正
 * - 機首方位基準なのに、機首方位（または機体姿勢）が分からない
 */
export function resolveGimbalAttitude(
    message: GimbalDeviceAttitudeMessage,
    vehicle: VehicleHeading | null,
    options: ResolveGimbalOptions = {},
): GimbalResolveResult {
    const yawFrame = resolveYawFrame(message.flags);
    if (!yawFrame) return { ok: false, reason: "conflictingYawFrameFlags" };
    const q = normalize(message.q);
    if (!q) return { ok: false, reason: "invalidQuaternion" };

    const known = message.angularVelocity.some(Number.isFinite);
    const [wx, wy, wz] = message.angularVelocity.map(finiteOrZero);
    if (yawFrame.frame === "earth") {
        return {
            ok: true,
            sample: {
                q,
                angularVelocity: known ? [wx, wy, wz] : null,
                fallbackYawRate: 0,
            },
        };
    }

    if (options.rollPitchFrame === "vehicle") {
        const attitude = options.vehicleAttitude;
        if (!attitude) return { ok: false, reason: "unknownHeading" };
        // 報告された角速度は、クォータニオンと同じく機体に対する動きとして扱う。
        // 機体の傾きを打ち消している（安定化している）ジンバルなら、機体と逆向きの
        // 値を報告するはずで、機体の角速度を足すと、地球に対する動きはほぼ 0 になる。
        const [vx, vy, vz] = attitude.angularVelocity;
        const [rx, ry, rz] = rotate(attitude.q, [wx, wy, wz]);
        return {
            ok: true,
            sample: {
                q: multiply(attitude.q, q),
                angularVelocity: known ? [rx + vx, ry + vy, rz + vz] : null,
                // 角速度が分からないときの扱いは、水平基準のジンバルと同じにする。
                // サーボジンバルもロール・ピッチを安定化しているため、機体の
                // ロール・ピッチには追従せず、ヨーだけ（ヨーロックでなければ）追従する。
                fallbackYawRate: yawFrame.yawLock ? 0 : (vehicle?.yawRate ?? 0),
            },
        };
    }

    const useDeltaYaw =
        yawFrame.useDeltaYaw && Number.isFinite(message.deltaYaw);
    const heading = useDeltaYaw ? message.deltaYaw : vehicle?.yaw;
    if (heading === undefined) return { ok: false, reason: "unknownHeading" };
    const headingRate =
        useDeltaYaw && Number.isFinite(message.deltaYawVelocity)
            ? message.deltaYawVelocity
            : (vehicle?.yawRate ?? 0);
    const cos = Math.cos(heading);
    const sin = Math.sin(heading);
    return {
        ok: true,
        sample: {
            q: multiply(fromYaw(heading), q),
            angularVelocity: known
                ? [cos * wx - sin * wy, sin * wx + cos * wy, wz + headingRate]
                : null,
            fallbackYawRate: yawFrame.yawLock ? 0 : headingRate,
        },
    };
}

/**
 * 姿勢 `q` を、基準フレームの軸で表した角速度で `elapsedSec` 秒ぶん進める。
 */
export function extrapolate(
    q: Quat,
    angularVelocity: readonly [number, number, number],
    elapsedSec: number,
): Quat {
    const [wx, wy, wz] = angularVelocity;
    return multiply(
        fromRotationVector(wx * elapsedSec, wy * elapsedSec, wz * elapsedSec),
        q,
    );
}
