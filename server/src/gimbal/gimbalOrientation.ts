import {
    fromRotationVector,
    fromYaw,
    multiply,
    normalize,
    type Quat,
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
 * 次の更新は使えない:
 * - フレームを示すフラグが両方立っている（仕様違反）
 * - クォータニオンが不正
 * - 機首方位基準なのに、機首方位が分からない
 */
export function resolveGimbalAttitude(
    message: GimbalDeviceAttitudeMessage,
    vehicle: VehicleHeading | null,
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
