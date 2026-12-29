import { createSocket } from "node:dgram";
import { connect, type Socket } from "node:net";

export interface TransportHandle {
    close: () => Promise<void>;
}

export interface UdpTransportHandle extends TransportHandle {
    /** 実際に待ち受けているポート（`port: 0` を指定した場合は OS が割り当てた値）。 */
    port: number;
}

export interface TransportOptions {
    host: string;
    port: number;
    onData: (chunk: Buffer) => void;
}

export interface TcpTransportOptions extends TransportOptions {
    /** 接続が確立するたびに呼ぶ。前の接続の続きではないことを受け側へ伝える。 */
    onConnect?: () => void;
    /** 無通信とみなすまでの時間（既定: 10 秒）。 */
    idleTimeoutMs?: number;
    /** 再接続までの待ち時間（既定: 2 秒）。 */
    reconnectDelayMs?: number;
}

/** TCP が切れてから再接続するまでの待ち時間。 */
const TCP_RECONNECT_DELAY_MS = 2000;

/**
 * TCP で何も届かない状態がこの時間続いたら、切れたものとして接続し直す。
 * 相手が FIN / RST を返さずに消えた場合、close イベントが来ないため。
 * MAVLink は HEARTBEAT が約 1 Hz で流れるので、正常なら無通信にはならない。
 */
const TCP_IDLE_TIMEOUT_MS = 10000;

/**
 * UDP で MAVLink を待ち受ける。受信するだけで、送信元へは何も返さない。
 */
export function listenUdp(
    options: TransportOptions,
): Promise<UdpTransportHandle> {
    const { host, port, onData } = options;
    const socket = createSocket("udp4");
    socket.on("message", onData);
    return new Promise((resolve, reject) => {
        socket.once("error", reject);
        socket.bind(port, host, () => {
            socket.off("error", reject);
            socket.on("error", (error) => {
                console.error(`[mavlink] udp socket error: ${error.message}`);
            });
            const address = socket.address();
            console.info(
                `[mavlink] listening on udp ${address.address}:${address.port}`,
            );
            resolve({
                port: address.port,
                close: () =>
                    new Promise<void>((done) => {
                        socket.close(() => done());
                    }),
            });
        });
    });
}

/**
 * TCP で MAVLink の配信元へ接続する。受信するだけで、接続先へは何も書き込まない。
 * 切断されるか、無通信が続いたら、一定時間後に再接続する。
 */
export function connectTcp(options: TcpTransportOptions): TransportHandle {
    const {
        host,
        port,
        onData,
        onConnect,
        idleTimeoutMs = TCP_IDLE_TIMEOUT_MS,
        reconnectDelayMs = TCP_RECONNECT_DELAY_MS,
    } = options;
    let closed = false;
    let socket: Socket | null = null;
    let retryTimer: NodeJS.Timeout | null = null;

    const open = () => {
        retryTimer = null;
        const current = connect({ host, port });
        socket = current;
        current.on("connect", () => {
            console.info(`[mavlink] connected to tcp ${host}:${port}`);
            onConnect?.();
        });
        current.on("data", onData);
        current.setTimeout(idleTimeoutMs, () => {
            console.warn(
                `[mavlink] no data from tcp ${host}:${port} for ${idleTimeoutMs} ms, reconnecting`,
            );
            current.destroy();
        });
        current.on("error", (error) => {
            console.error(`[mavlink] tcp socket error: ${error.message}`);
        });
        current.on("close", () => {
            if (closed) return;
            console.warn(
                `[mavlink] tcp connection closed, retrying in ${reconnectDelayMs} ms`,
            );
            retryTimer = setTimeout(open, reconnectDelayMs);
        });
    };
    open();

    return {
        close: () => {
            closed = true;
            if (retryTimer) clearTimeout(retryTimer);
            return new Promise<void>((done) => {
                if (!socket || socket.destroyed) {
                    done();
                    return;
                }
                socket.once("close", () => done());
                socket.destroy();
            });
        },
    };
}
