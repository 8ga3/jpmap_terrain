import type { RollPitchFrame } from "./gimbal/gimbalOrientation.ts";
import type { SourceFilterOptions } from "./mavlink/sourceFilter.ts";

export type MavlinkTransport = "udp" | "tcp";

export interface ServerConfig {
    transport: MavlinkTransport;
    /** udp: 待ち受けるアドレス。tcp: 接続先のホスト。 */
    host: string;
    /** udp: 待ち受けるポート。tcp: 接続先のポート。 */
    port: number;
    filter: SourceFilterOptions;
    /** ジンバル姿勢がこの時間届かなければ、機体姿勢で代用する (ms)。 */
    gimbalTimeoutMs: number;
    /** ジンバル姿勢のロール・ピッチの基準。 */
    gimbalRollPitchFrame: RollPitchFrame;
}

const DEFAULT_PORT: Record<MavlinkTransport, number> = {
    udp: 14550,
    tcp: 5760,
};

function parseInteger(
    env: NodeJS.ProcessEnv,
    name: string,
    min: number,
    max: number,
): number | undefined {
    const raw = env[name];
    if (raw === undefined || raw === "") return undefined;
    const value = Number(raw);
    if (!Number.isInteger(value) || value < min || value > max) {
        throw new Error(
            `${name} must be an integer between ${min} and ${max}: "${raw}"`,
        );
    }
    return value;
}

/**
 * 環境変数から設定を読む。値が不正なときは、変数名を含むエラーを投げる。
 */
export function parseConfig(env: NodeJS.ProcessEnv): ServerConfig {
    const transport = env.FPV_MAVLINK_TRANSPORT || "udp";
    if (transport !== "udp" && transport !== "tcp") {
        throw new Error(
            `FPV_MAVLINK_TRANSPORT must be "udp" or "tcp": "${transport}"`,
        );
    }
    const gimbalRollPitchFrame = env.FPV_GIMBAL_ROLL_PITCH_FRAME || "earth";
    if (
        gimbalRollPitchFrame !== "earth" &&
        gimbalRollPitchFrame !== "vehicle"
    ) {
        throw new Error(
            `FPV_GIMBAL_ROLL_PITCH_FRAME must be "earth" or "vehicle": "${gimbalRollPitchFrame}"`,
        );
    }
    return {
        transport,
        host: env.FPV_MAVLINK_HOST || "127.0.0.1",
        port:
            parseInteger(env, "FPV_MAVLINK_PORT", 1, 65535) ??
            DEFAULT_PORT[transport],
        filter: {
            systemId: parseInteger(env, "FPV_MAVLINK_SYSTEM_ID", 1, 255),
            vehicleComponentId: parseInteger(
                env,
                "FPV_MAVLINK_COMPONENT_ID",
                1,
                255,
            ),
            gimbalComponentId: parseInteger(
                env,
                "FPV_GIMBAL_COMPONENT_ID",
                1,
                255,
            ),
            gimbalDeviceId: parseInteger(env, "FPV_GIMBAL_DEVICE_ID", 0, 6),
        },
        gimbalTimeoutMs:
            parseInteger(env, "FPV_GIMBAL_TIMEOUT_MS", 200, 60000) ?? 1000,
        gimbalRollPitchFrame,
    };
}
