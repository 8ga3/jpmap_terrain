import { describe, expect, it } from "vitest";
import { DEFAULT_ENCODER, parseVideoConfig } from "../src/video/videoConfig.ts";

const parse = (env: NodeJS.ProcessEnv) => parseVideoConfig(env, "/viewer");

describe("parseVideoConfig", () => {
    it("指定がなければ既定値になる", () => {
        expect(parse({})).toEqual({
            width: 1280,
            height: 720,
            fps: 15,
            encoder: DEFAULT_ENCODER,
            rtsp: {
                host: "127.0.0.1",
                port: 8554,
                path: "/fpv",
                transport: "tcp",
            },
            viewer: {
                port: 8081,
                dir: "/viewer",
                fovDeg: undefined,
                mapType: "photo",
            },
            browser: { path: "chromium", gl: "software" },
            display: ":99",
        });
    });

    it("既定のエンコーダは GPU を使わない x264enc", () => {
        expect(DEFAULT_ENCODER.startsWith("x264enc ")).toBe(true);
        expect(DEFAULT_ENCODER).toContain("tune=zerolatency");
    });

    it("環境変数で上書きできる", () => {
        const config = parse({
            FPV_VIDEO_WIDTH: "1920",
            FPV_VIDEO_HEIGHT: "1080",
            FPV_VIDEO_FPS: "30",
            FPV_VIDEO_ENCODER: "nvh264enc preset=low-latency-hq bitrate=6000",
            FPV_RTSP_HOST: "0.0.0.0",
            FPV_RTSP_PORT: "9000",
            FPV_RTSP_PATH: "/drone/cam-1",
            FPV_RTSP_TRANSPORT: "any",
            FPV_VIEWER_PORT: "9001",
            FPV_VIEWER_DIR: "/custom",
            FPV_VIEWER_FOV: "80",
            FPV_VIEWER_MAP_TYPE: "standard",
            FPV_BROWSER_PATH: "/usr/bin/chromium-browser",
            FPV_BROWSER_GL: "gpu",
            FPV_DISPLAY: ":1",
        });
        expect(config).toEqual({
            width: 1920,
            height: 1080,
            fps: 30,
            encoder: "nvh264enc preset=low-latency-hq bitrate=6000",
            rtsp: {
                host: "0.0.0.0",
                port: 9000,
                path: "/drone/cam-1",
                transport: "any",
            },
            viewer: {
                port: 9001,
                dir: "/custom",
                fovDeg: 80,
                mapType: "standard",
            },
            browser: { path: "/usr/bin/chromium-browser", gl: "gpu" },
            display: ":1",
        });
    });

    it("空文字は指定なしとして扱う", () => {
        const config = parse({
            FPV_VIDEO_ENCODER: "  ",
            FPV_VIEWER_FOV: "",
            FPV_VIEWER_MAP_TYPE: "",
            FPV_VIDEO_FPS: "",
        });
        expect(config.encoder).toBe(DEFAULT_ENCODER);
        expect(config.viewer.fovDeg).toBeUndefined();
        expect(config.viewer.mapType).toBe("photo");
        expect(config.fps).toBe(15);
    });

    it("エンコーダの指定の余分な空白を詰める", () => {
        expect(
            parse({ FPV_VIDEO_ENCODER: " vah264enc   bitrate=4000 " }).encoder,
        ).toBe("vah264enc bitrate=4000");
    });

    it("要素を 1 つだけ書いた形でないエンコーダの指定はエラーにする", () => {
        for (const encoder of [
            "x264enc ! filesink location=/tmp/x",
            "x264enc tune=zerolatency ! tee",
            "x264enc bitrate",
            'x264enc option-string="a b"',
            "x264enc name=$(id)",
            "x264enc )",
            "1enc",
        ]) {
            expect(() => parse({ FPV_VIDEO_ENCODER: encoder })).toThrow(
                "FPV_VIDEO_ENCODER",
            );
        }
    });

    it("範囲外・整数でない数値は、変数名を含むエラーにする", () => {
        expect(() => parse({ FPV_VIDEO_WIDTH: "100" })).toThrow(
            "FPV_VIDEO_WIDTH",
        );
        expect(() => parse({ FPV_VIDEO_HEIGHT: "4000" })).toThrow(
            "FPV_VIDEO_HEIGHT",
        );
        expect(() => parse({ FPV_VIDEO_FPS: "0" })).toThrow("FPV_VIDEO_FPS");
        expect(() => parse({ FPV_VIDEO_FPS: "29.97" })).toThrow(
            "FPV_VIDEO_FPS",
        );
        expect(() => parse({ FPV_RTSP_PORT: "70000" })).toThrow(
            "FPV_RTSP_PORT",
        );
        expect(() => parse({ FPV_VIEWER_FOV: "5" })).toThrow("FPV_VIEWER_FOV");
    });

    it("幅・高さが奇数ならエラーにする", () => {
        expect(() => parse({ FPV_VIDEO_WIDTH: "1281" })).toThrow("even");
        expect(() => parse({ FPV_VIDEO_HEIGHT: "721" })).toThrow("even");
    });

    it("決まった値以外の選択肢はエラーにする", () => {
        expect(() => parse({ FPV_VIEWER_MAP_TYPE: "satellite" })).toThrow(
            "FPV_VIEWER_MAP_TYPE",
        );
        expect(() => parse({ FPV_BROWSER_GL: "auto" })).toThrow(
            "FPV_BROWSER_GL",
        );
        expect(() => parse({ FPV_RTSP_TRANSPORT: "udp" })).toThrow(
            "FPV_RTSP_TRANSPORT",
        );
    });

    it("形式の違うパス・ディスプレイはエラーにする", () => {
        for (const path of ["fpv", "/", "/fpv/", "/a b", "/a?x=1", "/../x"]) {
            expect(() => parse({ FPV_RTSP_PATH: path })).toThrow(
                "FPV_RTSP_PATH",
            );
        }
        for (const display of ["99", ":x", "host:0", ":0.0"]) {
            expect(() => parse({ FPV_DISPLAY: display })).toThrow(
                "FPV_DISPLAY",
            );
        }
    });
});
