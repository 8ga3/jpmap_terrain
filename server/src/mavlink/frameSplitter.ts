import { MSG_ID_MAGIC_NUMBER, x25crc } from "node-mavlink";

const STX_V1 = 0xfe;
const STX_V2 = 0xfd;
const HEADER_LENGTH_V1 = 6;
const HEADER_LENGTH_V2 = 10;
const CHECKSUM_LENGTH = 2;
const SIGNATURE_LENGTH = 13;
/** MAVLink 2 の incompat_flags のうち、解釈できるもの（署名付き）。 */
const INCOMPAT_FLAG_SIGNED = 0x01;

/** CRC の検証を通った 1 フレーム。 */
export interface MavlinkFrame {
    version: 1 | 2;
    systemId: number;
    componentId: number;
    messageId: number;
    /** MAVLink 2 では末尾の 0 が切り詰められていることがある。 */
    payload: Buffer;
}

/**
 * バイト列を MAVLink のフレームに区切る。
 *
 * CRC の検証を通ったフレームだけを返す。開始バイトに見える位置でフレームとして
 * 成立しなければ、1 バイトだけ進めて探し直す。壊れたフレームの長さフィールドを
 * 信用して読み飛ばすと、後続の正しいフレームまで失うため。
 *
 * 続きのバイトを待つ必要がある位置（未完の候補）を見つけても、そこで止まらずに
 * 後ろを探し続ける。偽の開始バイトが長いフレームを名乗っていると、その長さ分が
 * 届くまで後続の正しいフレームを出せなくなるため。後ろで正しいフレームが
 * 見つかった場合、未完の候補は偽物だったとみなして捨てる。
 *
 * CRC_EXTRA が分からないメッセージは検証できないので、フレームとして扱わない。
 * 署名付きフレームは長さだけ考慮し、署名は検証しない。
 */
export class FrameSplitter {
    private buffer: Buffer = Buffer.alloc(0);
    private crcErrors = 0;

    /**
     * CRC が合わなかった回数（累計）。未完の候補より後ろは次の入力でもう一度調べるため、
     * 同じ位置を重ねて数えることがある。リンク品質の目安として使う。
     */
    get crcErrorCount(): number {
        return this.crcErrors;
    }

    /** 次の入力を待って保持しているバイト数。最大でも 1 フレーム分に収まる。 */
    get bufferedBytes(): number {
        return this.buffer.length;
    }

    /** 保持中のバイト列を捨てる。入力が不連続になったとき（再接続など）に呼ぶ。 */
    reset(): void {
        this.buffer = Buffer.alloc(0);
    }

    push(chunk: Buffer): MavlinkFrame[] {
        const data =
            this.buffer.length === 0
                ? chunk
                : Buffer.concat([this.buffer, chunk]);
        const frames: MavlinkFrame[] = [];
        let pos = 0;
        // 続きを待っている最初の候補の位置。
        let pending: number | null = null;
        while (pos < data.length) {
            const stx = data[pos];
            if (stx !== STX_V1 && stx !== STX_V2) {
                pos += 1;
                continue;
            }
            const version = stx === STX_V2 ? 2 : 1;
            const headerLength =
                version === 2 ? HEADER_LENGTH_V2 : HEADER_LENGTH_V1;
            const available = data.length - pos;
            if (available < headerLength) {
                pending ??= pos;
                pos += 1;
                continue;
            }

            const payloadLength = data[pos + 1];
            let signatureLength = 0;
            if (version === 2) {
                const incompatFlags = data[pos + 2];
                if ((incompatFlags & ~INCOMPAT_FLAG_SIGNED) !== 0) {
                    pos += 1;
                    continue;
                }
                if (incompatFlags & INCOMPAT_FLAG_SIGNED) {
                    signatureLength = SIGNATURE_LENGTH;
                }
            }
            const messageId =
                version === 2 ? data.readUIntLE(pos + 7, 3) : data[pos + 5];
            const crcExtra = MSG_ID_MAGIC_NUMBER[messageId];
            if (crcExtra === undefined) {
                pos += 1;
                continue;
            }
            const crcOffset = pos + headerLength + payloadLength;
            const frameLength =
                headerLength +
                payloadLength +
                CHECKSUM_LENGTH +
                signatureLength;
            if (available < frameLength) {
                pending ??= pos;
                pos += 1;
                continue;
            }

            // CRC の対象は、開始バイトを除くヘッダとペイロード、それに CRC_EXTRA。
            const expected = x25crc(
                data.subarray(pos + 1, crcOffset),
                0,
                0,
                crcExtra,
            );
            if (data.readUInt16LE(crcOffset) !== expected) {
                this.crcErrors += 1;
                pos += 1;
                continue;
            }
            frames.push({
                version,
                systemId: data[pos + (version === 2 ? 5 : 3)],
                componentId: data[pos + (version === 2 ? 6 : 4)],
                messageId,
                payload: data.subarray(pos + headerLength, crcOffset),
            });
            pos += frameLength;
            pending = null;
        }
        // 入力の chunk を参照し続けないよう、残りはコピーして持つ。
        this.buffer = Buffer.from(data.subarray(pending ?? pos));
        return frames;
    }
}
