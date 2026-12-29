import type { IncomingMessage } from "node:http";
import { WebSocket, WebSocketServer } from "ws";

export interface PoseServerOptions {
    /** 待ち受けるアドレス。 */
    host: string;
    /** 待ち受けるポート。0 なら OS が割り当てる。 */
    port: number;
    /** 送信レート (Hz)。 */
    rateHz: number;
    /**
     * 接続を許可する `Origin`（`http://example.com:8080` の形）。`*` を含めると、
     * すべて許可する。ここになくても、`Origin` のない接続（ブラウザ以外）と、
     * localhost のページからの接続は許可する。
     */
    allowedOrigins?: readonly string[];
    /** 同時に接続できるクライアント数（既定: 8）。 */
    maxClients?: number;
    /**
     * 生存確認（ping）の間隔（既定: 5000 ms）。次の ping までに pong を返さない
     * クライアントは切断する。
     */
    heartbeatIntervalMs?: number;
    /** 送信のたびに呼び、送る内容（JSON にできる値）を作る。 */
    createMessage: () => unknown;
}

export interface PoseServerHandle {
    /** 実際に待ち受けているポート。 */
    port: number;
    /** 接続中のクライアント数。 */
    clientCount: () => number;
    close: () => Promise<void>;
}

/**
 * クライアントから受け取るメッセージの上限。サーバーは送信専用で、受け取った
 * 内容は読まずに捨てる。上限を超えるメッセージを送る接続は、ws が切断する。
 */
const MAX_INCOMING_BYTES = 1024;

/**
 * 送信待ちのバイト数がこれを超えているクライアントには、その回の送信を飛ばす。
 * 受け取りが遅いクライアントのために、古い位置・姿勢をためこまない。
 */
const MAX_BUFFERED_BYTES = 64 * 1024;

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * `Origin` ヘッダの値から、接続を許可するかを決める。
 *
 * WebSocket には同一オリジンポリシーが効かないため、何も確かめないと、利用者が
 * 開いた任意の Web ページから localhost の配信を読めてしまう。
 */
export function isOriginAllowed(
    origin: string | undefined,
    allowedOrigins: readonly string[] = [],
): boolean {
    if (allowedOrigins.includes("*")) return true;
    // ブラウザは必ず Origin を付ける。付いていなければブラウザ以外のクライアントで、
    // 到達できる範囲は待ち受けアドレスで決まる。
    if (origin === undefined) return true;
    if (allowedOrigins.includes(origin)) return true;
    let url: URL;
    try {
        url = new URL(origin);
    } catch {
        return false;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    return LOCAL_HOSTNAMES.has(url.hostname);
}

/**
 * WebSocket で、位置・姿勢を一定のレートで送る。送信専用で、クライアントから
 * 受け取ったメッセージは使わない。
 */
export function startPoseServer(
    options: PoseServerOptions,
): Promise<PoseServerHandle> {
    const {
        host,
        port,
        rateHz,
        allowedOrigins = [],
        maxClients = 8,
        heartbeatIntervalMs = 5000,
        createMessage,
    } = options;
    /** 直前の ping のあとに pong を返した（または接続したばかりの）クライアント。 */
    const alive = new WeakSet<WebSocket>();

    const server = new WebSocketServer({
        host,
        port,
        maxPayload: MAX_INCOMING_BYTES,
        // 送る内容は小さな JSON で、圧縮の利点より遅延と CPU の負担が大きい。
        perMessageDeflate: false,
        verifyClient: (
            info: { origin: string; req: IncomingMessage },
            done: (ok: boolean, code?: number, message?: string) => void,
        ) => {
            const origin = info.req.headers.origin;
            if (!isOriginAllowed(origin, allowedOrigins)) {
                console.warn(
                    `[stream] rejected connection from origin ${JSON.stringify(origin)}`,
                );
                done(false, 403, "Forbidden");
                return;
            }
            if (server.clients.size >= maxClients) {
                console.warn(
                    `[stream] rejected connection: too many clients (max ${maxClients})`,
                );
                done(false, 503, "Service Unavailable");
                return;
            }
            done(true);
        },
    });

    server.on("connection", (socket, request) => {
        const peer = `${request.socket.remoteAddress}:${request.socket.remotePort}`;
        console.info(`[stream] client connected: ${peer}`);
        alive.add(socket);
        socket.on("pong", () => alive.add(socket));
        // 送信専用。受け取ったメッセージは読まずに捨てる。
        socket.on("message", () => {});
        socket.on("error", (error) => {
            console.warn(`[stream] client error (${peer}): ${error.message}`);
        });
        socket.on("close", () => {
            console.info(`[stream] client disconnected: ${peer}`);
        });
    });

    const timer = setInterval(() => {
        if (server.clients.size === 0) return;
        const text = JSON.stringify(createMessage());
        for (const client of server.clients) {
            if (client.readyState !== WebSocket.OPEN) continue;
            if (client.bufferedAmount > MAX_BUFFERED_BYTES) continue;
            client.send(text);
        }
    }, 1000 / rateHz);

    // 相手が何も返さずに消えた接続（スリープ、回線断）は close イベントが来ず、
    // 接続数の枠を占めたままになる。定期的に ping を送り、応答がなければ切断する。
    const heartbeat = setInterval(() => {
        for (const client of server.clients) {
            if (!alive.has(client)) {
                console.warn("[stream] client did not respond, disconnecting");
                client.terminate();
                continue;
            }
            alive.delete(client);
            if (client.readyState === WebSocket.OPEN) client.ping();
        }
    }, heartbeatIntervalMs);

    return new Promise((resolve, reject) => {
        server.once("error", (error) => {
            clearInterval(timer);
            clearInterval(heartbeat);
            reject(error);
        });
        server.once("listening", () => {
            server.removeAllListeners("error");
            server.on("error", (error) => {
                console.error(
                    `[stream] websocket server error: ${error.message}`,
                );
            });
            const address = server.address();
            const listeningPort =
                typeof address === "object" && address ? address.port : port;
            console.info(
                `[stream] listening on ws ${host}:${listeningPort} (${rateHz} Hz)`,
            );
            resolve({
                port: listeningPort,
                clientCount: () => server.clients.size,
                close: () =>
                    new Promise<void>((done) => {
                        clearInterval(timer);
                        clearInterval(heartbeat);
                        for (const client of server.clients) client.terminate();
                        server.close(() => done());
                    }),
            });
        });
    });
}
