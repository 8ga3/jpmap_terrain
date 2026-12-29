import type { GimbalDeviceAttitudeMessage } from "../src/mavlink/messages.ts";

/** `YAW_IN_EARTH_FRAME`。 */
const IN_EARTH = 64;

/** テスト用のジンバル姿勢。既定は北基準の無回転で、角速度と delta_yaw は不明。 */
export function gimbalMessage(
    overrides: Partial<GimbalDeviceAttitudeMessage> = {},
): GimbalDeviceAttitudeMessage {
    return {
        type: "gimbalDeviceAttitude",
        source: { systemId: 1, componentId: 154 },
        timeBootMs: 1000,
        q: [1, 0, 0, 0],
        angularVelocity: [0, 0, 0],
        flags: IN_EARTH,
        failureFlags: 0,
        deltaYaw: Number.NaN,
        deltaYawVelocity: Number.NaN,
        gimbalDeviceId: 0,
        ...overrides,
    };
}
