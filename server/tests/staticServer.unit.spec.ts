import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
    resolveStaticPath,
    type StaticServerHandle,
    startStaticServer,
} from "../src/video/staticServer.ts";

describe("resolveStaticPath", () => {
    const dir = resolve("/srv/viewer");

    it("ディレクトリの中のファイルを指す", () => {
        expect(resolveStaticPath(dir, "/assets/a.js")).toBe(
            join(dir, "assets", "a.js"),
        );
    });

    it("/ で終わるパスは index.html にする", () => {
        expect(resolveStaticPath(dir, "/")).toBe(join(dir, "index.html"));
        expect(resolveStaticPath(dir, "/?clean=1&ws=ws://x")).toBe(
            join(dir, "index.html"),
        );
    });

    it("ディレクトリの外を指すパスは null", () => {
        expect(resolveStaticPath(dir, "/../secret")).toBeNull();
        expect(resolveStaticPath(dir, "/%2e%2e/%2e%2e/etc/passwd")).toBeNull();
        expect(resolveStaticPath(dir, "/assets/../../x")).toBeNull();
    });

    it("読めない形のパスは null", () => {
        expect(resolveStaticPath(dir, "/%E0%A4%A")).toBeNull();
        expect(resolveStaticPath(dir, "/a%00.js")).toBeNull();
    });
});

describe("startStaticServer", () => {
    let dir: string;
    let server: StaticServerHandle;
    let base: string;

    beforeAll(async () => {
        dir = await mkdtemp(join(tmpdir(), "fpv-static-"));
        await mkdir(join(dir, "assets"));
        await writeFile(join(dir, "index.html"), "<html>viewer</html>");
        await writeFile(join(dir, "assets", "app.js"), "export {};");
        server = await startStaticServer({ dir, host: "127.0.0.1", port: 0 });
        base = `http://127.0.0.1:${server.port}`;
    });

    afterAll(async () => {
        await server.close();
        await rm(dir, { recursive: true, force: true });
    });

    it("index.html とアセットを、種類に合った Content-Type で返す", async () => {
        const index = await fetch(`${base}/?clean=1`);
        expect(index.status).toBe(200);
        expect(index.headers.get("content-type")).toContain("text/html");
        expect(await index.text()).toBe("<html>viewer</html>");

        const script = await fetch(`${base}/assets/app.js`);
        expect(script.status).toBe(200);
        expect(script.headers.get("content-type")).toContain("text/javascript");
    });

    it("ないファイルとディレクトリは 404", async () => {
        expect((await fetch(`${base}/missing.js`)).status).toBe(404);
        expect((await fetch(`${base}/assets`)).status).toBe(404);
    });

    it("ディレクトリの外は読めない", async () => {
        // fetch は `..` を送る前に取り除くため、パスをそのまま送る。
        const status = await new Promise<number | undefined>(
            (resolvePromise, reject) => {
                get(
                    {
                        host: "127.0.0.1",
                        port: server.port,
                        path: "/%2e%2e/%2e%2e/etc/passwd",
                    },
                    (response) => {
                        response.resume();
                        resolvePromise(response.statusCode);
                    },
                ).on("error", reject);
            },
        );
        expect(status).toBe(403);
    });

    it("GET / HEAD 以外は 405", async () => {
        expect((await fetch(`${base}/`, { method: "POST" })).status).toBe(405);
        const head = await fetch(`${base}/`, { method: "HEAD" });
        expect(head.status).toBe(200);
        expect(await head.text()).toBe("");
    });
});
