import { describe, expect, it } from "vitest";
import {
    buildBrowserCommand,
    buildRtspCommand,
    buildRtspLaunch,
    buildViewerUrl,
    buildXvfbCommand,
} from "../src/video/commands.ts";
import { parseVideoConfig } from "../src/video/videoConfig.ts";

const config = (env: NodeJS.ProcessEnv = {}) =>
    parseVideoConfig(env, "/viewer");

describe("buildXvfbCommand", () => {
    it("映像と同じ大きさの画面を作り、TCP では待ち受けない", () => {
        const { command, args } = buildXvfbCommand(
            config({ FPV_VIDEO_WIDTH: "640", FPV_VIDEO_HEIGHT: "360" }),
        );
        expect(command).toBe("Xvfb");
        expect(args).toEqual([
            ":99",
            "-screen",
            "0",
            "640x360x24",
            "-nolisten",
            "tcp",
        ]);
    });
});

describe("buildViewerUrl", () => {
    it("UI を出さない表示で、同じマシンの WebSocket に接続させる", () => {
        const url = new URL(buildViewerUrl(config(), "127.0.0.1", 18765));
        expect(url.origin).toBe("http://127.0.0.1:8081");
        expect(url.searchParams.get("clean")).toBe("1");
        expect(url.searchParams.get("ws")).toBe("ws://127.0.0.1:18765");
        expect(url.searchParams.get("mapType")).toBe("photo");
        expect(url.searchParams.has("fov")).toBe(false);
    });

    it("画角と地図の種類を渡す", () => {
        const url = new URL(
            buildViewerUrl(
                config({
                    FPV_VIEWER_FOV: "80",
                    FPV_VIEWER_MAP_TYPE: "standard",
                }),
                "127.0.0.1",
                9000,
            ),
        );
        expect(url.searchParams.get("fov")).toBe("80");
        expect(url.searchParams.get("mapType")).toBe("standard");
        expect(url.searchParams.get("ws")).toBe("ws://127.0.0.1:9000");
    });

    it("WebSocket の待ち受けアドレスに合わせて接続先を決める", () => {
        const wsOf = (host: string) =>
            new URL(buildViewerUrl(config(), host, 18765)).searchParams.get(
                "ws",
            );
        expect(wsOf("0.0.0.0")).toBe("ws://127.0.0.1:18765");
        expect(wsOf("::")).toBe("ws://[::1]:18765");
        expect(wsOf("192.168.1.10")).toBe("ws://192.168.1.10:18765");
        expect(wsOf("::1")).toBe("ws://[::1]:18765");
        expect(wsOf("localhost")).toBe("ws://localhost:18765");
    });

    it("GPU を使わないときだけ、描画エンジンを WebGL2 に固定する", () => {
        expect(
            new URL(buildViewerUrl(config(), "127.0.0.1", 1)).searchParams.get(
                "engine",
            ),
        ).toBe("webgl2");
        expect(
            new URL(
                buildViewerUrl(
                    config({ FPV_BROWSER_GL: "gpu" }),
                    "127.0.0.1",
                    1,
                ),
            ).searchParams.has("engine"),
        ).toBe(false);
    });
});

describe("buildBrowserCommand", () => {
    const url = "http://127.0.0.1:8081/?clean=1";

    it("仮想ディスプレイの全面に、指定のページを開く", () => {
        const { command, args, env } = buildBrowserCommand(
            config({ FPV_VIDEO_WIDTH: "640", FPV_VIDEO_HEIGHT: "360" }),
            url,
            "/tmp/profile",
        );
        expect(command).toBe("chromium");
        expect(args).toContain("--user-data-dir=/tmp/profile");
        expect(args).toContain("--kiosk");
        expect(args).toContain("--window-size=640,360");
        expect(args.at(-1)).toBe(url);
        expect(env?.DISPLAY).toBe(":99");
    });

    it("既定では GPU を使わずに描く", () => {
        const { args } = buildBrowserCommand(config(), url, "/tmp/profile");
        expect(args).toContain("--use-angle=swiftshader");
        expect(args).toContain("--enable-unsafe-swiftshader");
    });

    it("gpu を指定すると、ソフトウェア描画の引数を付けない", () => {
        const { args } = buildBrowserCommand(
            config({ FPV_BROWSER_GL: "gpu" }),
            url,
            "/tmp/profile",
        );
        expect(args.some((arg) => arg.includes("swiftshader"))).toBe(false);
    });
});

describe("buildRtspLaunch", () => {
    it("画面の取り込みから RTP までを、既定のエンコーダでつなぐ", () => {
        expect(buildRtspLaunch(config())).toBe(
            [
                "ximagesrc display-name=:99 use-damage=false show-pointer=false",
                "video/x-raw,framerate=15/1",
                "videoconvert",
                "video/x-raw,format=I420",
                "x264enc tune=zerolatency speed-preset=ultrafast bitrate=4000 key-int-max=30",
                "h264parse config-interval=-1",
                "rtph264pay name=pay0 pt=96",
            ].join(" ! "),
        );
    });

    it("エンコーダとフレームレートを設定で差し替える", () => {
        const launch = buildRtspLaunch(
            config({
                FPV_VIDEO_ENCODER: "nvh264enc bitrate=6000",
                FPV_VIDEO_FPS: "30",
                FPV_DISPLAY: ":1",
            }),
        );
        expect(launch).toContain(" ! nvh264enc bitrate=6000 ! h264parse");
        expect(launch).not.toContain("x264enc");
        expect(launch).toContain("framerate=30/1");
        expect(launch).toContain("display-name=:1 ");
    });
});

describe("buildRtspCommand", () => {
    it("待ち受け先・パス・パイプラインを引数で渡す", () => {
        const video = config({
            FPV_RTSP_HOST: "0.0.0.0",
            FPV_RTSP_PORT: "9000",
            FPV_RTSP_PATH: "/cam",
        });
        const { command, args, env } = buildRtspCommand(
            video,
            "/app/rtspServer.py",
        );
        expect(command).toBe("python3");
        expect(args).toEqual([
            "/app/rtspServer.py",
            "--host",
            "0.0.0.0",
            "--port",
            "9000",
            "--path",
            "/cam",
            "--transport",
            "tcp",
            "--launch",
            buildRtspLaunch(video),
        ]);
        expect(env?.DISPLAY).toBe(":99");
    });
});
