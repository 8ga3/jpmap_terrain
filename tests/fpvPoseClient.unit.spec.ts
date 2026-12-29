import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    connectPoseClient,
    type PoseClientStatus,
} from "../src/fpv/poseClient";
import type { PoseMessage } from "../src/fpv/poseMessage";

/** テスト用の WebSocket。イベントはテストから手で起こす。 */
class FakeSocket {
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    closed = false;
    readonly url: string;

    constructor(url: string) {
        this.url = url;
    }

    close(): void {
        this.closed = true;
    }
}

const URL = "ws://127.0.0.1:18765";
const POSE = JSON.stringify({
    type: "pose",
    seq: 1,
    timeMs: 1000,
    position: null,
    vehicle: null,
    camera: { q: [1, 0, 0, 0], source: "vehicle" },
});

function setup(overrides: { createSocket?: (url: string) => WebSocket } = {}) {
    const sockets: FakeSocket[] = [];
    const poses: PoseMessage[] = [];
    const statuses: PoseClientStatus[] = [];
    const handle = connectPoseClient({
        url: URL,
        onPose: (message) => poses.push(message),
        onStatus: (status) => statuses.push(status),
        reconnectDelayMs: 2000,
        idleTimeoutMs: 5000,
        createSocket: (url) => {
            const socket = new FakeSocket(url);
            sockets.push(socket);
            return socket as unknown as WebSocket;
        },
        ...overrides,
    });
    return { sockets, poses, statuses, handle };
}

describe("connectPoseClient", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.spyOn(console, "warn").mockImplementation(() => {});
        vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it("接続して、受信した位置・姿勢を渡す", () => {
        const { sockets, poses, statuses } = setup();
        expect(sockets).toHaveLength(1);
        expect(sockets[0].url).toBe(URL);
        sockets[0].onopen?.();
        sockets[0].onmessage?.({ data: POSE });
        expect(statuses).toEqual(["connecting", "open"]);
        expect(poses).toHaveLength(1);
        expect(poses[0].camera?.source).toBe("vehicle");
    });

    it("形式の違うメッセージは渡さず、警告は最初の 1 回だけ出す", () => {
        const { sockets, poses } = setup();
        sockets[0].onopen?.();
        sockets[0].onmessage?.({ data: "not json" });
        sockets[0].onmessage?.({ data: '{"type":"other"}' });
        sockets[0].onmessage?.({ data: new ArrayBuffer(4) });
        expect(poses).toHaveLength(0);
        expect(console.warn).toHaveBeenCalledTimes(1);
    });

    it("切断されたら、待ち時間のあとに再接続する", () => {
        const { sockets, statuses } = setup();
        sockets[0].onopen?.();
        sockets[0].onclose?.();
        expect(statuses).toEqual(["connecting", "open", "closed"]);

        vi.advanceTimersByTime(1999);
        expect(sockets).toHaveLength(1);
        vi.advanceTimersByTime(1);
        expect(sockets).toHaveLength(2);
        expect(statuses[statuses.length - 1]).toBe("connecting");
    });

    it("サーバーが起動していない間は、接続を試み続ける", () => {
        const { sockets } = setup();
        for (let i = 0; i < 3; i++) {
            sockets[i].onerror?.();
            sockets[i].onclose?.();
            vi.advanceTimersByTime(2000);
        }
        expect(sockets).toHaveLength(4);
    });

    it("何も届かない状態が続いたら、接続を閉じて再接続する", () => {
        const { sockets, statuses } = setup();
        sockets[0].onopen?.();
        vi.advanceTimersByTime(4000);
        sockets[0].onmessage?.({ data: POSE });
        // 受信から数え直すため、まだ切らない
        vi.advanceTimersByTime(4000);
        expect(sockets[0].closed).toBe(false);

        vi.advanceTimersByTime(1000);
        expect(sockets[0].closed).toBe(true);
        expect(statuses[statuses.length - 1]).toBe("closed");
        vi.advanceTimersByTime(2000);
        expect(sockets).toHaveLength(2);
    });

    it("捨てた接続のイベントは無視する", () => {
        const { sockets, poses, statuses } = setup();
        sockets[0].onopen?.();
        vi.advanceTimersByTime(5000);
        expect(sockets[0].onmessage).toBeNull();
        expect(sockets[0].onclose).toBeNull();
        expect(poses).toHaveLength(0);
        expect(statuses.filter((status) => status === "closed")).toHaveLength(
            1,
        );
    });

    it("close したあとは再接続しない", () => {
        const { sockets, handle } = setup();
        sockets[0].onopen?.();
        handle.close();
        expect(sockets[0].closed).toBe(true);
        vi.advanceTimersByTime(60_000);
        expect(sockets).toHaveLength(1);
    });

    it("再接続を待っている間に close すると、再接続を取りやめる", () => {
        const { sockets, handle } = setup();
        sockets[0].onclose?.();
        handle.close();
        vi.advanceTimersByTime(60_000);
        expect(sockets).toHaveLength(1);
    });

    it("WebSocket を作れないときは、閉じた状態にして例外を出さない", () => {
        const { statuses } = setup({
            createSocket: () => {
                throw new Error("invalid url");
            },
        });
        expect(statuses).toEqual(["connecting", "closed"]);
        expect(console.error).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(60_000);
        expect(statuses).toEqual(["connecting", "closed"]);
    });
});
