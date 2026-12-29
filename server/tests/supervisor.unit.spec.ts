import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startProcess } from "../src/video/supervisor.ts";

const node = (script: string) => ({
    command: process.execPath,
    args: ["-e", script],
});

describe("startProcess", () => {
    let info: string[];
    let warn: string[];

    beforeEach(() => {
        info = [];
        warn = [];
        vi.spyOn(console, "info").mockImplementation((line) => {
            info.push(String(line));
        });
        vi.spyOn(console, "warn").mockImplementation((line) => {
            warn.push(String(line));
        });
        vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("終了コードを返し、出力に名前を付けてログへ流す", async () => {
        const child = startProcess(
            "worker",
            node(
                'console.log("line 1\\nline 2"); console.error("oops"); process.exit(3)',
            ),
        );
        expect(await child.exited).toBe(3);
        // 出力の受け取りは、終了の通知より後になることがある。
        await vi.waitFor(() => {
            expect(info).toEqual(["[worker] line 1", "[worker] line 2"]);
            expect(warn).toEqual(["[worker] oops"]);
        });
    });

    it("設定した環境変数を渡す", async () => {
        const child = startProcess("env", {
            ...node("console.log(process.env.FPV_TEST_VALUE)"),
            env: { FPV_TEST_VALUE: "passed" },
        });
        expect(await child.exited).toBe(0);
        await vi.waitFor(() => expect(info).toEqual(["[env] passed"]));
    });

    it("stop で終了させ、終わるまで待つ", async () => {
        const child = startProcess(
            "sleeper",
            node("setInterval(() => {}, 1000)"),
        );
        await child.stop();
        expect(await child.exited).toBeNull();
        // 終わったあとの stop は何もしない
        await child.stop();
    });

    it("起動できないプログラムでも exited が解決する", async () => {
        const child = startProcess("missing", {
            command: "/nonexistent/fpv-test-command",
            args: [],
        });
        expect(await child.exited).toBeNull();
        expect(console.error).toHaveBeenCalledTimes(1);
        await child.stop();
    });
});
