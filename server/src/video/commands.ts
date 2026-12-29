import type { VideoConfig } from "./videoConfig.ts";

/** 起動するプログラムと引数。 */
export interface Command {
    command: string;
    args: string[];
    env?: Record<string, string>;
}

/** 仮想ディスプレイ（Xvfb）。映像と同じ大きさの画面を 1 つ持つ。 */
export function buildXvfbCommand(config: VideoConfig): Command {
    return {
        command: "Xvfb",
        args: [
            config.display,
            "-screen",
            "0",
            `${config.width}x${config.height}x24`,
            // X11 の TCP 接続は受け付けない（同じマシンのソケットだけを使う）。
            "-nolisten",
            "tcp",
        ],
    };
}

/**
 * 同じマシンのブラウザから、`host` で待ち受けている WebSocket へ接続するときの
 * ホスト名。すべてのアドレスで待ち受けているときは、localhost を使う。
 */
function localWsHost(host: string): string {
    if (host === "0.0.0.0") return "127.0.0.1";
    if (host === "::") return "[::1]";
    // IPv6 のアドレスは、URL では [] で囲む。
    return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

/**
 * ブラウザで開く表示ページの URL。操作 UI を出さず、映像と同じ大きさで描く。
 *
 * @param wsHost FPV サーバーの WebSocket が待ち受けているアドレス（`FPV_WS_HOST`）
 * @param wsPort FPV サーバーの WebSocket のポート
 */
export function buildViewerUrl(
    config: VideoConfig,
    wsHost: string,
    wsPort: number,
): string {
    const url = new URL(`http://127.0.0.1:${config.viewer.port}/`);
    url.searchParams.set("clean", "1");
    url.searchParams.set("ws", `ws://${localWsHost(wsHost)}:${wsPort}`);
    url.searchParams.set("mapType", config.viewer.mapType);
    if (config.viewer.fovDeg !== undefined) {
        url.searchParams.set("fov", String(config.viewer.fovDeg));
    }
    // WebGPU は、GPU のない環境では使えない。
    if (config.browser.gl === "software") {
        url.searchParams.set("engine", "webgl2");
    }
    return url.href;
}

/** GPU を使わずに WebGL を描くための Chromium の引数（SwiftShader）。 */
const SOFTWARE_GL_ARGS = [
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--ignore-gpu-blocklist",
];

/**
 * ブラウザ（Chromium）。仮想ディスプレイの全面に、表示ページだけを出す。
 *
 * @param userDataDir プロファイルを置く一時ディレクトリ
 */
export function buildBrowserCommand(
    config: VideoConfig,
    url: string,
    userDataDir: string,
): Command {
    return {
        command: config.browser.path,
        args: [
            `--user-data-dir=${userDataDir}`,
            "--kiosk",
            "--window-position=0,0",
            `--window-size=${config.width},${config.height}`,
            // コンテナでは Chromium のサンドボックス（ユーザー名前空間）を使えない。
            // 開くのは同じマシンで配信する表示ページだけ。
            "--no-sandbox",
            // `--no-sandbox` の警告の帯が映像に入らないようにする。
            "--test-type",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-dev-shm-usage",
            "--disable-extensions",
            "--disable-sync",
            // 翻訳の案内など、ページの上に出る帯や吹き出しが映像に入らないようにする。
            "--lang=ja",
            "--disable-features=Translate,TranslateUI,MediaRouter",
            "--disable-infobars",
            "--disable-notifications",
            "--disable-component-update",
            // D-Bus がないことによるエラーが大量に出るため、致命的なものだけを出す。
            "--log-level=3",
            "--disable-background-networking",
            // 画面に出ていても、操作がないと描画の頻度を落とすことがある。
            "--disable-background-timer-throttling",
            "--disable-backgrounding-occluded-windows",
            "--disable-renderer-backgrounding",
            "--force-device-scale-factor=1",
            "--hide-scrollbars",
            ...(config.browser.gl === "software" ? SOFTWARE_GL_ARGS : []),
            url,
        ],
        // Linux の Chromium は、表示言語を `--lang` ではなく環境変数から決める。
        env: { DISPLAY: config.display, LANGUAGE: "ja" },
    };
}

/**
 * RTSP で配信する GStreamer のパイプライン（`gst-rtsp-server` の launch 記述）。
 *
 * 仮想ディスプレイの画面を取り込み、H.264 にエンコードして RTP に載せる。
 * エンコーダは設定の要素をそのまま使う。
 */
export function buildRtspLaunch(config: VideoConfig): string {
    return [
        // use-damage=false: 変化した領域だけでなく、毎回画面全体を取り込む。
        `ximagesrc display-name=${config.display} use-damage=false show-pointer=false`,
        `video/x-raw,framerate=${config.fps}/1`,
        "videoconvert",
        // エンコーダによって受け付ける形式が違うため、広く使える I420 にそろえる。
        "video/x-raw,format=I420",
        config.encoder,
        // config-interval=-1: キーフレームごとに SPS / PPS を送り、途中から
        // 再生を始めたクライアントがすぐに復号できるようにする。
        "h264parse config-interval=-1",
        "rtph264pay name=pay0 pt=96",
    ].join(" ! ");
}

/**
 * RTSP サーバー（`rtspServer.py`）。
 *
 * @param scriptPath `rtspServer.py` のパス
 */
export function buildRtspCommand(
    config: VideoConfig,
    scriptPath: string,
): Command {
    return {
        command: "python3",
        args: [
            scriptPath,
            "--host",
            config.rtsp.host,
            "--port",
            String(config.rtsp.port),
            "--path",
            config.rtsp.path,
            "--transport",
            config.rtsp.transport,
            "--launch",
            buildRtspLaunch(config),
        ],
        env: { DISPLAY: config.display },
    };
}
