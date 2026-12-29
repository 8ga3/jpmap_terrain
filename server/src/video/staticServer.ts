import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, resolve, sep } from "node:path";

export interface StaticServerOptions {
    /** 配信するディレクトリ。 */
    dir: string;
    /** 待ち受けるアドレス。 */
    host: string;
    /** 待ち受けるポート。0 なら OS が割り当てる。 */
    port: number;
}

export interface StaticServerHandle {
    /** 実際に待ち受けているポート。 */
    port: number;
    close: () => Promise<void>;
}

const CONTENT_TYPES: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json",
    ".wasm": "application/wasm",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
};

/**
 * リクエストのパスから、配信するファイルのパスを決める。ディレクトリの外を指す
 * パスや、読めない形のパスは null。
 */
export function resolveStaticPath(dir: string, urlPath: string): string | null {
    let decoded: string;
    try {
        decoded = decodeURIComponent(urlPath.split(/[?#]/)[0]);
    } catch {
        return null;
    }
    if (decoded.includes("\0")) return null;
    const root = resolve(dir);
    const target = resolve(
        root,
        `.${decoded.endsWith("/") ? `${decoded}index.html` : decoded}`,
    );
    return target === root || target.startsWith(root + sep) ? target : null;
}

/**
 * ビルド済みの表示ページを配信する、読み取り専用の HTTP サーバー。
 *
 * 同じマシンのブラウザに表示ページを開かせるためのもので、GET / HEAD だけに応える。
 */
export function startStaticServer(
    options: StaticServerOptions,
): Promise<StaticServerHandle> {
    const server = createServer((request, response) => {
        const fail = (status: number): void => {
            response.writeHead(status, { "Content-Type": "text/plain" });
            response.end();
        };
        if (request.method !== "GET" && request.method !== "HEAD") {
            fail(405);
            return;
        }
        const path = resolveStaticPath(options.dir, request.url ?? "/");
        if (path === null) {
            fail(403);
            return;
        }
        stat(path)
            .then((info) => {
                if (!info.isFile()) {
                    fail(404);
                    return;
                }
                response.writeHead(200, {
                    "Content-Type":
                        CONTENT_TYPES[extname(path).toLowerCase()] ??
                        "application/octet-stream",
                    "Content-Length": info.size,
                    "Cache-Control": "no-cache",
                });
                if (request.method === "HEAD") {
                    response.end();
                    return;
                }
                createReadStream(path)
                    .on("error", () => response.destroy())
                    .pipe(response);
            })
            .catch(() => fail(404));
    });

    return new Promise((resolvePromise, reject) => {
        server.once("error", reject);
        server.listen(options.port, options.host, () => {
            server.off("error", reject);
            const { port } = server.address() as AddressInfo;
            console.info(
                `[viewer] serving ${options.dir} on http://${options.host}:${port}/`,
            );
            resolvePromise({
                port,
                close: () =>
                    new Promise((done) => {
                        server.close(() => done());
                        server.closeAllConnections();
                    }),
            });
        });
    });
}
