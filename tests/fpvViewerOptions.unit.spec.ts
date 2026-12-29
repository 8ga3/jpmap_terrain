import { describe, expect, it } from "vitest";

import { parseViewerOptions } from "../src/fpv/viewerOptions";

describe("parseViewerOptions", () => {
    it("指定がなければ既定値になる", () => {
        expect(parseViewerOptions("", "127.0.0.1")).toEqual({
            wsUrl: "ws://127.0.0.1:18765",
            clean: false,
            size: null,
            fovDeg: 60,
            mapType: "photo",
            engine: undefined,
        });
    });

    it("WebSocket の接続先は、ページを開いたホスト名から決める", () => {
        expect(parseViewerOptions("", "localhost").wsUrl).toBe(
            "ws://localhost:18765",
        );
        expect(parseViewerOptions("", "[::1]").wsUrl).toBe("ws://[::1]:18765");
        expect(parseViewerOptions("", "").wsUrl).toBe("ws://127.0.0.1:18765");
    });

    it("ws で接続先を指定できる", () => {
        const options = parseViewerOptions(
            `?ws=${encodeURIComponent("ws://127.0.0.1:9000")}`,
            "localhost",
        );
        expect(options.wsUrl).toBe("ws://127.0.0.1:9000");
    });

    it("clean=1 のときだけ配信用の表示にする", () => {
        expect(parseViewerOptions("?clean=1", "localhost").clean).toBe(true);
        expect(parseViewerOptions("?clean=0", "localhost").clean).toBe(false);
        expect(parseViewerOptions("?clean=true", "localhost").clean).toBe(
            false,
        );
    });

    it("width と height の両方を指定したときだけ、描画領域の大きさを決める", () => {
        expect(
            parseViewerOptions("?width=1920&height=1080", "localhost").size,
        ).toEqual({ width: 1920, height: 1080 });
        expect(parseViewerOptions("?width=1920", "localhost").size).toBeNull();
        expect(parseViewerOptions("?height=1080", "localhost").size).toBeNull();
    });

    it("範囲外や数値でない大きさは無視する", () => {
        for (const query of [
            "?width=0&height=1080",
            "?width=1920&height=99999",
            "?width=abc&height=1080",
            "?width=&height=1080",
        ]) {
            expect(parseViewerOptions(query, "localhost").size).toBeNull();
        }
    });

    it("fov は 10〜150 の範囲だけ受け付ける", () => {
        expect(parseViewerOptions("?fov=90", "localhost").fovDeg).toBe(90);
        expect(parseViewerOptions("?fov=5", "localhost").fovDeg).toBe(60);
        expect(parseViewerOptions("?fov=170", "localhost").fovDeg).toBe(60);
        expect(parseViewerOptions("?fov=wide", "localhost").fovDeg).toBe(60);
    });

    it("mapType と engine は決まった値だけ受け付ける", () => {
        const standard = parseViewerOptions(
            "?mapType=standard&engine=webgl2",
            "localhost",
        );
        expect(standard.mapType).toBe("standard");
        expect(standard.engine).toBe("webgl2");
        expect(parseViewerOptions("?engine=webgpu", "localhost").engine).toBe(
            "webgpu",
        );
        const unknown = parseViewerOptions("?mapType=x&engine=y", "localhost");
        expect(unknown.mapType).toBe("photo");
        expect(unknown.engine).toBeUndefined();
    });
});
