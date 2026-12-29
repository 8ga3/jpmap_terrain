/** 映像配信（表示ページの画面を H.264 にして RTSP で配信する）の設定。 */
export interface VideoConfig {
    /** 映像の幅 (px)。 */
    width: number;
    /** 映像の高さ (px)。 */
    height: number;
    /** フレームレート (fps)。 */
    fps: number;
    /**
     * H.264 エンコーダの GStreamer 要素とそのプロパティ
     * （`x264enc tune=zerolatency` の形）。
     */
    encoder: string;
    rtsp: {
        /** 待ち受けるアドレス。 */
        host: string;
        /** 待ち受けるポート。 */
        port: number;
        /** 配信するパス（`/fpv` の形）。 */
        path: string;
        /**
         * 映像（RTP）の送り方。tcp: RTSP と同じ TCP 接続だけで送る。
         * any: クライアントが求めれば UDP でも送る。
         */
        transport: "tcp" | "any";
    };
    viewer: {
        /** 表示ページを配信するポート（localhost だけで待ち受ける）。 */
        port: number;
        /** ビルド済みの表示ページのディレクトリ。 */
        dir: string;
        /** 垂直方向の画角（度）。指定がなければ表示ページの既定値。 */
        fovDeg: number | undefined;
        mapType: "photo" | "standard";
    };
    browser: {
        /** ブラウザ（Chromium）の実行ファイル。 */
        path: string;
        /** software: GPU を使わずに描画する。gpu: ブラウザの既定に任せる。 */
        gl: "software" | "gpu";
    };
    /** 仮想ディスプレイ（Xvfb）の番号（`:99` の形）。 */
    display: string;
}

/**
 * 既定のエンコーダ。GPU を使わない `x264enc` で、遅延を抑える設定にする。
 * `bitrate` の単位は kbit/s。`key-int-max` はキーフレームの間隔（フレーム数）で、
 * 再生を始めたクライアントは、次のキーフレームまで映像が出ない。
 */
export const DEFAULT_ENCODER =
    "x264enc tune=zerolatency speed-preset=ultrafast bitrate=4000 key-int-max=30";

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

function parseChoice<T extends string>(
    env: NodeJS.ProcessEnv,
    name: string,
    choices: readonly T[],
    fallback: T,
): T {
    const raw = env[name];
    if (raw === undefined || raw === "") return fallback;
    if (!(choices as readonly string[]).includes(raw)) {
        throw new Error(
            `${name} must be one of ${choices.map((choice) => `"${choice}"`).join(", ")}: "${raw}"`,
        );
    }
    return raw as T;
}

/**
 * エンコーダの指定を検証する。
 *
 * 値はパイプラインの記述へそのまま埋め込むため、要素を 1 つだけ書いた形
 * （要素名と `名前=値` の並び）に限る。`!` で別の要素をつなぐ記述は受け付けない。
 */
function parseEncoder(env: NodeJS.ProcessEnv): string {
    const name = "FPV_VIDEO_ENCODER";
    const raw = (env[name] ?? "").trim();
    if (raw === "") return DEFAULT_ENCODER;
    const [element, ...properties] = raw.split(/\s+/);
    const valid =
        /^[A-Za-z][A-Za-z0-9_]*$/.test(element) &&
        properties.every((property) =>
            /^[A-Za-z][A-Za-z0-9_-]*=[A-Za-z0-9_.:,/+-]+$/.test(property),
        );
    if (!valid) {
        throw new Error(
            `${name} must be a single GStreamer element with properties such as "x264enc tune=zerolatency bitrate=4000": "${raw}"`,
        );
    }
    return [element, ...properties].join(" ");
}

function parsePath(env: NodeJS.ProcessEnv): string {
    const name = "FPV_RTSP_PATH";
    const raw = env[name] || "/fpv";
    if (!/^(\/[A-Za-z0-9_-]+)+$/.test(raw)) {
        throw new Error(
            `${name} must be a path such as "/fpv" (letters, digits, "_" and "-"): "${raw}"`,
        );
    }
    return raw;
}

function parseDisplay(env: NodeJS.ProcessEnv): string {
    const name = "FPV_DISPLAY";
    const raw = env[name] || ":99";
    if (!/^:\d{1,4}$/.test(raw)) {
        throw new Error(`${name} must be a display such as ":99": "${raw}"`);
    }
    return raw;
}

/**
 * 環境変数から映像配信の設定を読む。値が不正なときは、変数名を含むエラーを投げる。
 *
 * @param defaultViewerDir `FPV_VIEWER_DIR` の指定がないときに使うディレクトリ
 */
export function parseVideoConfig(
    env: NodeJS.ProcessEnv,
    defaultViewerDir: string,
): VideoConfig {
    const width = parseInteger(env, "FPV_VIDEO_WIDTH", 160, 3840) ?? 1280;
    const height = parseInteger(env, "FPV_VIDEO_HEIGHT", 120, 2160) ?? 720;
    // H.264（4:2:0）は、幅・高さとも偶数でなければエンコードできない。
    if (width % 2 !== 0 || height % 2 !== 0) {
        throw new Error(
            `FPV_VIDEO_WIDTH and FPV_VIDEO_HEIGHT must be even numbers: "${width}x${height}"`,
        );
    }
    return {
        width,
        height,
        fps: parseInteger(env, "FPV_VIDEO_FPS", 1, 60) ?? 15,
        encoder: parseEncoder(env),
        rtsp: {
            host: env.FPV_RTSP_HOST || "127.0.0.1",
            port: parseInteger(env, "FPV_RTSP_PORT", 1, 65535) ?? 8554,
            path: parsePath(env),
            transport: parseChoice(
                env,
                "FPV_RTSP_TRANSPORT",
                ["tcp", "any"],
                "tcp",
            ),
        },
        viewer: {
            port: parseInteger(env, "FPV_VIEWER_PORT", 1, 65535) ?? 8081,
            dir: env.FPV_VIEWER_DIR || defaultViewerDir,
            fovDeg: parseInteger(env, "FPV_VIEWER_FOV", 10, 150),
            mapType: parseChoice(
                env,
                "FPV_VIEWER_MAP_TYPE",
                ["photo", "standard"],
                "photo",
            ),
        },
        browser: {
            path: env.FPV_BROWSER_PATH || "chromium",
            gl: parseChoice(
                env,
                "FPV_BROWSER_GL",
                ["software", "gpu"],
                "software",
            ),
        },
        display: parseDisplay(env),
    };
}
