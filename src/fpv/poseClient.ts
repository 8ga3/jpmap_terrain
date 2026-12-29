import { type PoseMessage, parsePoseMessage } from "./poseMessage";

export type PoseClientStatus = "connecting" | "open" | "closed";

export interface PoseClientOptions {
    /** 接続先（`ws://127.0.0.1:18765` の形）。 */
    url: string;
    onPose: (message: PoseMessage) => void;
    onStatus?: (status: PoseClientStatus) => void;
    /** 切断されてから再接続するまでの待ち時間（既定: 2000 ms）。 */
    reconnectDelayMs?: number;
    /**
     * 何も届かない状態がこの時間続いたら、切れたものとして接続し直す（既定: 5000 ms）。
     * サーバーは、位置・姿勢が分からない間も一定のレートで送り続ける。
     */
    idleTimeoutMs?: number;
    /** WebSocket の生成（テスト用に差し替える）。 */
    createSocket?: (url: string) => WebSocket;
}

export interface PoseClientHandle {
    close: () => void;
}

/**
 * FPV サーバーの WebSocket に接続し、位置・姿勢を受け取る。受信専用で、
 * サーバーへは何も送らない。切断されるか、無通信が続いたら、一定時間後に再接続する。
 */
export function connectPoseClient(
    options: PoseClientOptions,
): PoseClientHandle {
    const {
        url,
        onPose,
        onStatus,
        reconnectDelayMs = 2000,
        idleTimeoutMs = 5000,
        createSocket = (target) => new WebSocket(target),
    } = options;

    let socket: WebSocket | null = null;
    let closedByUser = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    let invalidWarned = false;

    const clearIdleTimer = (): void => {
        if (idleTimer !== null) clearTimeout(idleTimer);
        idleTimer = null;
    };

    const scheduleReconnect = (): void => {
        if (closedByUser || reconnectTimer !== null) return;
        reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            open();
        }, reconnectDelayMs);
    };

    /** いまの接続を捨てる。イベントは以後受け取らない。 */
    const dropSocket = (): void => {
        clearIdleTimer();
        if (!socket) return;
        socket.onopen = null;
        socket.onmessage = null;
        socket.onclose = null;
        socket.onerror = null;
        socket.close();
        socket = null;
    };

    const armIdleTimer = (): void => {
        clearIdleTimer();
        idleTimer = setTimeout(() => {
            console.warn(
                `[fpv] no data for ${idleTimeoutMs} ms, reconnecting to ${url}`,
            );
            dropSocket();
            onStatus?.("closed");
            scheduleReconnect();
        }, idleTimeoutMs);
    };

    function open(): void {
        if (closedByUser) return;
        onStatus?.("connecting");
        let current: WebSocket;
        try {
            current = createSocket(url);
        } catch (error) {
            // URL の形式が不正な場合など。再接続しても直らないが、設定を直して
            // 再読み込みするまで、状態が分かるようにしておく。
            console.error(
                `[fpv] failed to open ${url}: ${error instanceof Error ? error.message : String(error)}`,
            );
            onStatus?.("closed");
            return;
        }
        socket = current;
        armIdleTimer();
        current.onopen = () => {
            onStatus?.("open");
            armIdleTimer();
        };
        current.onmessage = (event: MessageEvent) => {
            armIdleTimer();
            if (typeof event.data !== "string") return;
            const message = parsePoseMessage(event.data);
            if (!message) {
                // 形式の違うサーバーにつないだ場合、毎回届くため最初の 1 回だけ出す。
                if (!invalidWarned) {
                    invalidWarned = true;
                    console.warn("[fpv] ignoring a message in unknown format");
                }
                return;
            }
            onPose(message);
        };
        // 接続に失敗したときは、error のあとに close が来る。再接続は close で行う。
        current.onerror = () => {};
        current.onclose = () => {
            if (socket !== current) return;
            dropSocket();
            onStatus?.("closed");
            scheduleReconnect();
        };
    }

    open();

    return {
        close: () => {
            closedByUser = true;
            if (reconnectTimer !== null) clearTimeout(reconnectTimer);
            reconnectTimer = null;
            dropSocket();
        },
    };
}
