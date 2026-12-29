/**
 * テスト用の MAVLink 2 フレーム生成。
 *
 * デコーダが使うライブラリと同じ実装で生成すると、フィールドの並びの誤りを
 * 検出できない。MAVLink の仕様（ワイヤ形式・X25 CRC・CRC_EXTRA）から直接組み立てる。
 */

/** 各メッセージの CRC_EXTRA（メッセージ定義から決まる固定値）。 */
const CRC_EXTRA: Record<number, number> = {
    30: 39, // ATTITUDE
    33: 104, // GLOBAL_POSITION_INT
    74: 20, // VFR_HUD
    281: 48, // GIMBAL_MANAGER_STATUS
    285: 137, // GIMBAL_DEVICE_ATTITUDE_STATUS
};

function x25(bytes: Uint8Array): number {
    let crc = 0xffff;
    for (const byte of bytes) {
        let tmp = byte ^ (crc & 0xff);
        tmp = (tmp ^ (tmp << 4)) & 0xff;
        crc = ((crc >> 8) ^ (tmp << 8) ^ (tmp << 3) ^ (tmp >> 4)) & 0xffff;
    }
    return crc;
}

export interface FrameOptions {
    msgId: number;
    payload: Buffer;
    systemId?: number;
    componentId?: number;
    seq?: number;
    /** MAVLink 2 の規定どおり、ペイロード末尾の 0 を切り詰める（既定: true）。 */
    truncate?: boolean;
    /** 署名付きフレームにする（署名の中身は検証されないためダミー）。 */
    signed?: boolean;
}

export function encodeFrame(options: FrameOptions): Buffer {
    const {
        msgId,
        systemId = 1,
        componentId = 1,
        seq = 0,
        truncate = true,
        signed = false,
    } = options;
    let payload = options.payload;
    if (truncate) {
        let length = payload.length;
        while (length > 1 && payload[length - 1] === 0) length -= 1;
        payload = payload.subarray(0, length);
    }
    const header = Buffer.from([
        0xfd,
        payload.length,
        signed ? 0x01 : 0, // incompat_flags
        0, // compat_flags
        seq,
        systemId,
        componentId,
        msgId & 0xff,
        (msgId >> 8) & 0xff,
        (msgId >> 16) & 0xff,
    ]);
    const crc = x25(
        Buffer.concat([
            header.subarray(1),
            payload,
            Buffer.from([CRC_EXTRA[msgId]]),
        ]),
    );
    return Buffer.concat([
        header,
        payload,
        Buffer.from([crc & 0xff, crc >> 8]),
        signed ? Buffer.alloc(13, 0xab) : Buffer.alloc(0),
    ]);
}

/** MAVLink 1 のフレームを生成する（ペイロードは切り詰めない）。 */
export function encodeFrameV1(options: FrameOptions): Buffer {
    const { msgId, payload, systemId = 1, componentId = 1, seq = 0 } = options;
    const header = Buffer.from([
        0xfe,
        payload.length,
        seq,
        systemId,
        componentId,
        msgId,
    ]);
    const crc = x25(
        Buffer.concat([
            header.subarray(1),
            payload,
            Buffer.from([CRC_EXTRA[msgId]]),
        ]),
    );
    return Buffer.concat([
        header,
        payload,
        Buffer.from([crc & 0xff, crc >> 8]),
    ]);
}

export interface AttitudeFields {
    timeBootMs: number;
    roll: number;
    pitch: number;
    yaw: number;
    rollSpeed: number;
    pitchSpeed: number;
    yawSpeed: number;
}

export function attitudePayload(f: AttitudeFields): Buffer {
    const b = Buffer.alloc(28);
    b.writeUInt32LE(f.timeBootMs, 0);
    b.writeFloatLE(f.roll, 4);
    b.writeFloatLE(f.pitch, 8);
    b.writeFloatLE(f.yaw, 12);
    b.writeFloatLE(f.rollSpeed, 16);
    b.writeFloatLE(f.pitchSpeed, 20);
    b.writeFloatLE(f.yawSpeed, 24);
    return b;
}

export interface GlobalPositionFields {
    timeBootMs: number;
    /** degE7 */
    lat: number;
    /** degE7 */
    lon: number;
    /** mm */
    alt: number;
    /** mm */
    relativeAlt: number;
    /** cm/s */
    vx: number;
    /** cm/s */
    vy: number;
    /** cm/s */
    vz: number;
    /** cdeg */
    hdg: number;
}

export function globalPositionPayload(f: GlobalPositionFields): Buffer {
    const b = Buffer.alloc(28);
    b.writeUInt32LE(f.timeBootMs, 0);
    b.writeInt32LE(f.lat, 4);
    b.writeInt32LE(f.lon, 8);
    b.writeInt32LE(f.alt, 12);
    b.writeInt32LE(f.relativeAlt, 16);
    b.writeInt16LE(f.vx, 20);
    b.writeInt16LE(f.vy, 22);
    b.writeInt16LE(f.vz, 24);
    b.writeUInt16LE(f.hdg, 26);
    return b;
}

export interface GimbalFields {
    timeBootMs: number;
    q: [number, number, number, number];
    angularVelocity: [number, number, number];
    failureFlags: number;
    flags: number;
    /** 拡張フィールド。省略すると、拡張フィールドを持たない旧形式（40 バイト）で生成する。 */
    extension?: {
        deltaYaw: number;
        deltaYawVelocity: number;
        gimbalDeviceId: number;
    };
}

export function gimbalPayload(f: GimbalFields): Buffer {
    const b = Buffer.alloc(f.extension ? 49 : 40);
    b.writeUInt32LE(f.timeBootMs, 0);
    f.q.forEach((value, i) => {
        b.writeFloatLE(value, 4 + i * 4);
    });
    f.angularVelocity.forEach((value, i) => {
        b.writeFloatLE(value, 20 + i * 4);
    });
    b.writeUInt32LE(f.failureFlags, 32);
    b.writeUInt16LE(f.flags, 36);
    // target_system / target_component（オフセット 38, 39）は 0 のまま。
    if (f.extension) {
        b.writeFloatLE(f.extension.deltaYaw, 40);
        b.writeFloatLE(f.extension.deltaYawVelocity, 44);
        b.writeUInt8(f.extension.gimbalDeviceId, 48);
    }
    return b;
}
