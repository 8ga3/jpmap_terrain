/** `GIMBAL_DEVICE_FLAGS` のうち、このサーバーが読むビット。 */
export const GIMBAL_DEVICE_FLAGS = {
    RETRACT: 1,
    NEUTRAL: 2,
    YAW_LOCK: 16,
    YAW_IN_VEHICLE_FRAME: 32,
    YAW_IN_EARTH_FRAME: 64,
} as const;

export interface YawFrame {
    /** earth: ヨーが北基準。vehicle: ヨーが機首方位基準。 */
    frame: "earth" | "vehicle";
    /**
     * `delta_yaw` / `delta_yaw_velocity` を使ってよいか。
     * フレームを示すフラグがない旧実装では、これらの値を無視する（仕様の指定）。
     */
    useDeltaYaw: boolean;
    /** ヨーを地面に固定している（`YAW_LOCK`）。false なら機体の旋回に追従する。 */
    yawLock: boolean;
}

/**
 * `GIMBAL_DEVICE_ATTITUDE_STATUS.flags` から、クォータニオンのヨーの基準を決める。
 *
 * - `YAW_IN_EARTH_FRAME` あり: 北基準
 * - `YAW_IN_VEHICLE_FRAME` あり: 機首方位基準
 * - どちらもなし（旧実装との互換）: `YAW_LOCK` ありなら北基準、なしなら機首方位基準
 * - 両方あり: 仕様違反のため null
 */
export function resolveYawFrame(flags: number): YawFrame | null {
    const inVehicle = (flags & GIMBAL_DEVICE_FLAGS.YAW_IN_VEHICLE_FRAME) !== 0;
    const inEarth = (flags & GIMBAL_DEVICE_FLAGS.YAW_IN_EARTH_FRAME) !== 0;
    if (inVehicle && inEarth) return null;
    const yawLock = (flags & GIMBAL_DEVICE_FLAGS.YAW_LOCK) !== 0;
    if (inEarth) return { frame: "earth", useDeltaYaw: true, yawLock };
    if (inVehicle) return { frame: "vehicle", useDeltaYaw: true, yawLock };
    return {
        frame: yawLock ? "earth" : "vehicle",
        useDeltaYaw: false,
        yawLock,
    };
}
