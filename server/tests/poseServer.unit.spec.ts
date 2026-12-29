import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { CameraOrientationEstimator } from "../src/gimbal/cameraOrientationEstimator.ts";
import { fromEuler } from "../src/math/quaternion.ts";
import { PositionEstimator } from "../src/position/positionEstimator.ts";
import {
    buildPoseMessage,
    type PoseMessage,
} from "../src/stream/poseMessage.ts";
import {
    isOriginAllowed,
    type PoseServerHandle,
    type PoseServerOptions,
    startPoseServer,
} from "../src/stream/poseServer.ts";
import { gimbalMessage } from "./gimbalMessage.ts";
import { DEG } from "./quaternionHelpers.ts";

const IN_EARTH = 64;

let servers: PoseServerHandle[] = [];
let sockets: WebSocket[] = [];

async function start(
    options: Partial<PoseServerOptions> = {},
): Promise<PoseServerHandle> {
    let seq = 0;
    const server = await startPoseServer({
        host: "127.0.0.1",
        port: 0,
        rateHz: 50,
        createMessage: () => {
            seq += 1;
            return { seq };
        },
        ...options,
    });
    servers.push(server);
    return server;
}

function connect(
    server: PoseServerHandle,
    origin?: string,
    autoPong = true,
): WebSocket {
    const socket = new WebSocket(`ws://127.0.0.1:${server.port}`, {
        origin,
        autoPong,
    });
    sockets.push(socket);
    return socket;
}

/** `count` 件のメッセージと、それぞれの受信時刻 (ms) を集める。 */
function collect(
    socket: WebSocket,
    count: number,
): Promise<{ messages: unknown[]; times: number[] }> {
    return new Promise((resolve, reject) => {
        const messages: unknown[] = [];
        const times: number[] = [];
        socket.on("error", reject);
        socket.on("message", (data) => {
            messages.push(JSON.parse(data.toString()));
            times.push(performance.now());
            if (messages.length === count) resolve({ messages, times });
        });
    });
}

/** 接続の結果。拒否されたときは、HTTP のステータスコードを返す。 */
function outcome(socket: WebSocket): Promise<"open" | number> {
    return new Promise((resolve, reject) => {
        socket.on("open", () => resolve("open"));
        socket.on("unexpected-response", (_request, response) => {
            resolve(response.statusCode ?? 0);
        });
        socket.on("error", reject);
    });
}

const closed = (socket: WebSocket) =>
    new Promise<number>((resolve) => {
        socket.on("close", (code) => resolve(code));
    });

describe("startPoseServer", () => {
    beforeEach(() => {
        vi.spyOn(console, "info").mockImplementation(() => {});
        vi.spyOn(console, "warn").mockImplementation(() => {});
    });
    afterEach(async () => {
        for (const socket of sockets) socket.terminate();
        await Promise.all(servers.map((server) => server.close()));
        servers = [];
        sockets = [];
        vi.restoreAllMocks();
    });

    it("設定したレートで、createMessage の内容を JSON で送る", async () => {
        const server = await start({ rateHz: 50 });
        const { messages, times } = await collect(connect(server), 26);
        // 連番で届く（送信の抜け・重複がない）
        const first = (messages[0] as { seq: number }).seq;
        expect(messages).toEqual(
            Array.from({ length: 26 }, (_, i) => ({ seq: first + i })),
        );
        // 50 Hz で 25 間隔 = 500 ms。タイマーの揺らぎを見込む
        const elapsedMs = (times.at(-1) ?? 0) - (times[0] ?? 0);
        expect(elapsedMs).toBeGreaterThan(400);
        expect(elapsedMs).toBeLessThan(700);
    });

    it("レートを変えると、送信間隔が変わる", async () => {
        const server = await start({ rateHz: 10 });
        const { times } = await collect(connect(server), 4);
        // 10 Hz で 3 間隔 = 300 ms
        const elapsedMs = (times.at(-1) ?? 0) - (times[0] ?? 0);
        expect(elapsedMs).toBeGreaterThan(240);
        expect(elapsedMs).toBeLessThan(450);
    });

    it("複数のクライアントへ同じ内容を送る", async () => {
        const server = await start();
        const a = connect(server);
        const b = connect(server);
        await Promise.all([outcome(a), outcome(b)]);
        expect(server.clientCount()).toBe(2);
        const [fromA, fromB] = await Promise.all([
            collect(a, 1),
            collect(b, 1),
        ]);
        expect(fromA.messages).toEqual(fromB.messages);
    });

    it("クライアントがいない間は、送る内容を作らない", async () => {
        const createMessage = vi.fn(() => ({}));
        await start({ createMessage });
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(createMessage).not.toHaveBeenCalled();
    });

    it("クライアントから受け取ったメッセージは無視し、送信を続ける", async () => {
        const server = await start();
        const socket = connect(server);
        await outcome(socket);
        socket.send("hello");
        const { messages } = await collect(socket, 3);
        expect(messages).toHaveLength(3);
    });

    it("上限を超えるメッセージを送ったクライアントは切断する", async () => {
        const server = await start();
        const socket = connect(server);
        await outcome(socket);
        socket.send("x".repeat(2000));
        // 1009: Message Too Big
        expect(await closed(socket)).toBe(1009);
    });

    it("localhost 以外のページ（Origin）からの接続を拒否する", async () => {
        const server = await start();
        expect(await outcome(connect(server, "https://evil.example"))).toBe(
            403,
        );
        expect(server.clientCount()).toBe(0);
    });

    it("Origin のない接続と、localhost のページからの接続は許可する", async () => {
        const server = await start();
        expect(await outcome(connect(server))).toBe("open");
        expect(await outcome(connect(server, "http://localhost:5173"))).toBe(
            "open",
        );
    });

    it("allowedOrigins に指定したページからの接続は許可する", async () => {
        const server = await start({
            allowedOrigins: ["https://viewer.example"],
        });
        expect(await outcome(connect(server, "https://viewer.example"))).toBe(
            "open",
        );
        expect(await outcome(connect(server, "https://other.example"))).toBe(
            403,
        );
    });

    it("同時接続数の上限を超えた接続を拒否する", async () => {
        const server = await start({ maxClients: 1 });
        expect(await outcome(connect(server))).toBe("open");
        expect(await outcome(connect(server))).toBe(503);
    });

    it("ping に応答しないクライアントを切断し、応答するクライアントは残す", async () => {
        const server = await start({ heartbeatIntervalMs: 50 });
        const responsive = connect(server);
        const silent = connect(server, undefined, false);
        await Promise.all([outcome(responsive), outcome(silent)]);
        const silentClosed = closed(silent);
        await silentClosed;
        // ping を数回やり取りしたあとも、応答するクライアントは残っている
        await new Promise((resolve) => setTimeout(resolve, 200));
        expect(server.clientCount()).toBe(1);
        expect(responsive.readyState).toBe(WebSocket.OPEN);
    });

    it("close すると、接続中のクライアントを切断して待ち受けをやめる", async () => {
        const server = await start();
        const socket = connect(server);
        await outcome(socket);
        const closing = closed(socket);
        await server.close();
        await closing;
        await expect(outcome(connect(server))).rejects.toThrow();
    });

    it("ポートが使用中なら、起動に失敗する", async () => {
        const server = await start();
        await expect(start({ port: server.port })).rejects.toThrow(
            /EADDRINUSE/,
        );
    });
});

describe("isOriginAllowed", () => {
    it.each([
        [undefined, true],
        ["http://localhost", true],
        ["http://localhost:5173", true],
        ["https://127.0.0.1:8443", true],
        ["http://[::1]:3000", true],
        ["https://evil.example", false],
        // DNS リバインディング: 名前が localhost を指していても、Origin は元の名前のまま
        ["http://localhost.evil.example", false],
        ["http://127.0.0.1.evil.example", false],
        // file:// のページなど
        ["null", false],
        ["chrome-extension://abcdef", false],
        ["", false],
    ])("origin=%s → %s", (origin, expected) => {
        expect(isOriginAllowed(origin)).toBe(expected);
    });

    it("* を指定すると、すべて許可する", () => {
        expect(isOriginAllowed("https://evil.example", ["*"])).toBe(true);
        expect(isOriginAllowed("null", ["*"])).toBe(true);
    });
});

describe("buildPoseMessage", () => {
    const attitude = (rollDeg: number, pitchDeg: number, yawDeg: number) =>
        ({
            type: "attitude",
            source: { systemId: 1, componentId: 1 },
            timeBootMs: 1000,
            roll: rollDeg * DEG,
            pitch: pitchDeg * DEG,
            yaw: yawDeg * DEG,
            rollSpeed: 0,
            pitchSpeed: 0,
            yawSpeed: 0,
        }) as const;
    const position = {
        type: "globalPosition",
        source: { systemId: 1, componentId: 1 },
        timeBootMs: 1000,
        latitudeDeg: 35.5,
        longitudeDeg: 139.75,
        altitudeMslM: 120,
        relativeAltitudeM: 20,
        velocityNorthMps: 0,
        velocityEastMps: 0,
        velocityDownMps: 0,
        headingDeg: 90,
    } as const;

    function expectQuat(
        actual: readonly number[] | undefined,
        expected: readonly number[],
    ): void {
        expect(actual).toHaveLength(4);
        expected.forEach((value, i) => {
            expect(actual?.[i]).toBeCloseTo(value, 9);
        });
    }

    it("何も届いていなければ、すべて null", () => {
        expect(
            buildPoseMessage(
                new CameraOrientationEstimator(),
                new PositionEstimator(),
                5000,
                7,
                1700000000000,
            ),
        ).toEqual({
            type: "pose",
            seq: 7,
            timeMs: 1700000000000,
            position: null,
            vehicle: null,
            camera: null,
        });
    });

    it("ジンバルのデータがないとき、カメラ姿勢は機体姿勢になる", () => {
        const camera = new CameraOrientationEstimator();
        const positions = new PositionEstimator();
        camera.updateAttitude(attitude(5, -10, 90), 5000);
        positions.update(position, 5000);
        const message = buildPoseMessage(camera, positions, 5000, 1, 0);
        expect(message.position).toEqual({
            latitudeDeg: 35.5,
            longitudeDeg: 139.75,
            altitudeMslM: 120,
            relativeAltitudeM: 20,
        });
        const expected = fromEuler(5 * DEG, -10 * DEG, 90 * DEG);
        expectQuat(message.vehicle?.q, expected);
        expectQuat(message.camera?.q, expected);
        expect(message.camera?.source).toBe("vehicle");
    });

    it("ジンバルのデータがあれば、カメラ姿勢はジンバル姿勢（北基準）になる", () => {
        const camera = new CameraOrientationEstimator();
        camera.updateAttitude(attitude(0, 0, 90), 5000);
        camera.updateGimbal(
            gimbalMessage({
                q: [...fromEuler(0, -30 * DEG, 150 * DEG)],
                flags: IN_EARTH,
            }),
            5000,
        );
        const message = buildPoseMessage(
            camera,
            new PositionEstimator(),
            5000,
            1,
            0,
        );
        expectQuat(message.vehicle?.q, fromEuler(0, 0, 90 * DEG));
        expectQuat(message.camera?.q, fromEuler(0, -30 * DEG, 150 * DEG));
        expect(message.camera?.source).toBe("gimbal");
        expect(message.position).toBeNull();
    });

    it("WebSocket で、JSON として期待どおりの形式で届く", async () => {
        const camera = new CameraOrientationEstimator();
        const positions = new PositionEstimator();
        const now = performance.now();
        camera.updateAttitude(attitude(0, 0, 0), now);
        positions.update(position, now);
        let seq = 0;
        const server = await start({
            createMessage: () => {
                seq += 1;
                return buildPoseMessage(camera, positions, now, seq, 1234);
            },
        });
        const { messages } = await collect(connect(server), 1);
        const message = messages[0] as PoseMessage;
        expect(message).toEqual({
            type: "pose",
            seq: 1,
            timeMs: 1234,
            position: {
                latitudeDeg: 35.5,
                longitudeDeg: 139.75,
                altitudeMslM: 120,
                relativeAltitudeM: 20,
            },
            vehicle: { q: [1, 0, 0, 0] },
            camera: { q: [1, 0, 0, 0], source: "vehicle" },
        });
    });
});
