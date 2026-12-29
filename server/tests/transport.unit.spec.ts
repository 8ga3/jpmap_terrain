import { createSocket } from "node:dgram";
import { createServer, type Socket } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MavlinkDecoder } from "../src/mavlink/decoder.ts";
import type { TelemetryMessage } from "../src/mavlink/messages.ts";
import { connectTcp, listenUdp } from "../src/mavlink/transport.ts";
import { attitudePayload, encodeFrame } from "./mavlinkFrame.ts";

const FRAME = encodeFrame({
    msgId: 30,
    payload: attitudePayload({
        timeBootMs: 1,
        roll: 0.5,
        pitch: 0,
        yaw: 0,
        rollSpeed: 0,
        pitchSpeed: 0,
        yawSpeed: 0,
    }),
});

/** 最初のメッセージが届くまで待つデコーダ。 */
function createReceiver() {
    let resolve: (message: TelemetryMessage) => void = () => {};
    const first = new Promise<TelemetryMessage>((r) => {
        resolve = r;
    });
    const decoder = new MavlinkDecoder({ onTelemetry: resolve });
    return { first, onData: (chunk: Buffer) => decoder.write(chunk) };
}

describe("transport", () => {
    beforeEach(() => {
        vi.spyOn(console, "info").mockImplementation(() => {});
        vi.spyOn(console, "warn").mockImplementation(() => {});
    });
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("UDP で受信したデータグラムをデコーダへ渡す", async () => {
        const { first, onData } = createReceiver();
        const transport = await listenUdp({
            host: "127.0.0.1",
            port: 0,
            onData,
        });
        const sender = createSocket("udp4");
        try {
            sender.send(FRAME, transport.port, "127.0.0.1");
            expect(await first).toMatchObject({ type: "attitude", roll: 0.5 });
        } finally {
            sender.close();
            await transport.close();
        }
    });

    it("TCP で接続先から受信し、接続先へは何も書き込まない", async () => {
        let receivedBytes = 0;
        const sockets: Socket[] = [];
        const server = createServer((socket) => {
            sockets.push(socket);
            socket.on("data", (chunk) => {
                receivedBytes += chunk.length;
            });
            socket.write(FRAME);
        });
        await new Promise<void>((done) => {
            server.listen(0, "127.0.0.1", done);
        });
        const address = server.address();
        if (address === null || typeof address === "string") {
            throw new Error("unexpected server address");
        }

        const { first, onData } = createReceiver();
        const transport = connectTcp({
            host: "127.0.0.1",
            port: address.port,
            onData,
        });
        try {
            expect(await first).toMatchObject({ type: "attitude", roll: 0.5 });
            await transport.close();
            expect(receivedBytes).toBe(0);
        } finally {
            for (const socket of sockets) socket.destroy();
            await new Promise<void>((done) => {
                server.close(() => done());
            });
        }
    });

    it("TCP で無通信が続いたら接続し直す", async () => {
        let connections = 0;
        const sockets: Socket[] = [];
        const { first, onData } = createReceiver();
        // 1 回目の接続では何も送らず、2 回目の接続でフレームを送る。
        const server = createServer((socket) => {
            sockets.push(socket);
            connections += 1;
            if (connections === 2) socket.write(FRAME);
        });
        await new Promise<void>((done) => {
            server.listen(0, "127.0.0.1", done);
        });
        const address = server.address();
        if (address === null || typeof address === "string") {
            throw new Error("unexpected server address");
        }
        let connects = 0;
        const transport = connectTcp({
            host: "127.0.0.1",
            port: address.port,
            onData,
            onConnect: () => {
                connects += 1;
            },
            idleTimeoutMs: 50,
            reconnectDelayMs: 10,
        });
        try {
            expect(await first).toMatchObject({ type: "attitude" });
            expect(connections).toBe(2);
            expect(connects).toBe(2);
        } finally {
            await transport.close();
            for (const socket of sockets) socket.destroy();
            await new Promise<void>((done) => {
                server.close(() => done());
            });
        }
    });
});
