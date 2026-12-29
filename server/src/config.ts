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
    /** ブラウザへ位置・姿勢を送る WebSocket。 */
    stream: StreamConfig;
}

export interface StreamConfig {
    /** 待ち受けるアドレス。 */
    host: string;
    /** 待ち受けるポート。 */
    port: number;
    /** 送信レート (Hz)。 */
    rateHz: number;
    /** 接続を許可する `Origin`（localhost のページは、指定しなくても許可する）。 */
    allowedOrigins: string[];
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
 * `FPV_WS_ALLOWED_ORIGINS`（カンマ区切り）を読む。`*` か、`http://host:port` の形の
 * オリジン（パスなし）だけを受け付ける。
 */
function parseOrigins(env: NodeJS.ProcessEnv): string[] {
    const name = "FPV_WS_ALLOWED_ORIGINS";
    const origins = (env[name] ?? "")
        .split(",")
        .map((value) => value.trim())
        .filter((value) => value !== "");
    for (const origin of origins) {
        if (origin === "*") continue;
        let normalized: string | null = null;
        try {
            normalized = new URL(origin).origin;
        } catch {
            // 下でまとめてエラーにする
        }
        if (normalized !== origin) {
            throw new Error(
                `${name} must be a comma-separated list of origins such as "http://example.com:8080", or "*": "${origin}"`,
            );
        }
    }
    return origins;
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
        stream: {
            host: env.FPV_WS_HOST || "127.0.0.1",
            port: parseInteger(env, "FPV_WS_PORT", 1, 65535) ?? 18765,
            rateHz: parseInteger(env, "FPV_WS_RATE_HZ", 1, 120) ?? 30,
            allowedOrigins: parseOrigins(env),
        },
    };
}
