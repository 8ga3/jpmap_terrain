import { describe, expect, it } from "vitest";
import { FrameSplitter } from "../src/mavlink/frameSplitter.ts";
import { attitudePayload, encodeFrame, encodeFrameV1 } from "./mavlinkFrame.ts";

function attitudeFrame(timeBootMs: number, encode = encodeFrame): Buffer {
    return encode({
        msgId: 30,
        systemId: 7,
        componentId: 8,
        payload: attitudePayload({
            timeBootMs,
            roll: 0.5,
            pitch: 0.25,
            yaw: 0.125,
            rollSpeed: 1,
            pitchSpeed: 2,
            yawSpeed: 3,
        }),
    });
}

/** フレームの time_boot_ms（ペイロード先頭の uint32）を読む。 */
function timesOf(splitter: FrameSplitter, ...chunks: Buffer[]): number[] {
    return chunks
        .flatMap((chunk) => splitter.push(chunk))
        .map((frame) => frame.payload.readUInt32LE(0));
}

describe("FrameSplitter", () => {
    it("ヘッダの送信元とメッセージ ID を読む", () => {
        const [frame] = new FrameSplitter().push(attitudeFrame(1));
        expect(frame).toMatchObject({
            version: 2,
            systemId: 7,
            componentId: 8,
            messageId: 30,
        });
        expect(frame.payload.length).toBe(28);
    });

    it("MAVLink 1 のフレームを読む", () => {
        const [frame] = new FrameSplitter().push(
            attitudeFrame(9, encodeFrameV1),
        );
        expect(frame).toMatchObject({
            version: 1,
            systemId: 7,
            componentId: 8,
            messageId: 30,
        });
        expect(frame.payload.readUInt32LE(0)).toBe(9);
    });

    it("署名付きフレームの署名を読み飛ばし、次のフレームを読む", () => {
        const splitter = new FrameSplitter();
        const signed = encodeFrame({
            msgId: 30,
            signed: true,
            payload: attitudePayload({
                timeBootMs: 1,
                roll: 0,
                pitch: 0,
                yaw: 0,
                rollSpeed: 0,
                pitchSpeed: 0,
                yawSpeed: 1,
            }),
        });
        expect(
            timesOf(splitter, Buffer.concat([signed, attitudeFrame(2)])),
        ).toEqual([1, 2]);
        expect(splitter.bufferedBytes).toBe(0);
    });

    it("1 バイトずつ届いても読める", () => {
        const splitter = new FrameSplitter();
        const stream = Buffer.concat([attitudeFrame(1), attitudeFrame(2)]);
        const chunks = Array.from(stream, (byte) => Buffer.from([byte]));
        expect(timesOf(splitter, ...chunks)).toEqual([1, 2]);
    });

    it("壊れたフレームの中に偽の開始バイトがあっても、後続のフレームを失わない", () => {
        const splitter = new FrameSplitter();
        const broken = Buffer.from(attitudeFrame(1));
        // ペイロードを「長さ 200 の未知メッセージ」に見えるバイト列で上書きする。
        Buffer.from([
            0xfd, 0xc8, 0x00, 0x00, 0x00, 0x01, 0x01, 0x39, 0x30, 0x01,
        ]).copy(broken, 12);
        const valid = [2, 3, 4, 5, 6, 7].map((t) => attitudeFrame(t));
        expect(timesOf(splitter, Buffer.concat([broken, ...valid]))).toEqual([
            2, 3, 4, 5, 6, 7,
        ]);
        expect(splitter.crcErrorCount).toBeGreaterThan(0);
    });

    it("偽の開始バイトが長いフレームを名乗っても、後続のフレームをすぐに返す", () => {
        const splitter = new FrameSplitter();
        // MAVLink 1 の開始バイト + 長さ 255。続きが届くまで成立を判定できない。
        const fake = Buffer.from([0xfe, 0xff]);
        expect(
            timesOf(splitter, Buffer.concat([fake, attitudeFrame(1)])),
        ).toEqual([1]);
        expect(splitter.bufferedBytes).toBe(0);
    });

    it("途中まで届いたフレームは、続きが届いてから 1 回だけ返す", () => {
        const splitter = new FrameSplitter();
        const stream = Buffer.concat([attitudeFrame(1), attitudeFrame(2)]);
        expect(timesOf(splitter, stream.subarray(0, 60))).toEqual([1]);
        expect(timesOf(splitter, stream.subarray(60))).toEqual([2]);
        expect(timesOf(splitter, attitudeFrame(3))).toEqual([3]);
    });

    it("reset で保持中のバイト列を捨てる", () => {
        const splitter = new FrameSplitter();
        const frame = attitudeFrame(1);
        splitter.push(frame.subarray(0, 20));
        expect(splitter.bufferedBytes).toBe(20);
        splitter.reset();
        expect(timesOf(splitter, frame.subarray(20), attitudeFrame(2))).toEqual(
            [2],
        );
    });

    it("解釈できない incompat_flags を持つフレームを捨てる", () => {
        const splitter = new FrameSplitter();
        const unsupported = Buffer.from(attitudeFrame(1));
        unsupported[2] = 0x02;
        expect(
            timesOf(splitter, Buffer.concat([unsupported, attitudeFrame(2)])),
        ).toEqual([2]);
    });

    it("MAVLink でない入力が続いても、保持するバイト数が増え続けない", () => {
        const splitter = new FrameSplitter();
        const text = Buffer.from("not a mavlink stream\n".repeat(50));
        for (let i = 0; i < 100; i++) splitter.push(text);
        expect(splitter.bufferedBytes).toBe(0);

        // 開始バイトだけが続く入力でも、1 フレーム分を超えて保持しない。
        const starts = Buffer.alloc(1000, 0xfd);
        for (let i = 0; i < 100; i++) splitter.push(starts);
        expect(splitter.bufferedBytes).toBeLessThan(300);

        expect(timesOf(splitter, attitudeFrame(5))).toContain(5);
    });
});
