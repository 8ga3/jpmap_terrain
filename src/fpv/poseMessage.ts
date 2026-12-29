/**
 * FPV サーバーが WebSocket で送る位置・姿勢（`spec/fpv-server.md` の
 * 「ブラウザへの転送（WebSocket）」）。
 *
 * サーバー側の型（`server/src/stream/poseMessage.ts`）は Node.js 用のコードに依存する
 * ため import せず、受信した値を検証してからこの型にする。
 */

/** クォータニオン (w, x, y, z)。地球固定の NED（x = 北、y = 東、z = 下）基準。 */
export type PoseQuaternion = readonly [number, number, number, number];

export interface PosePosition {
    /** 緯度（度、WGS84） */
    latitudeDeg: number;
    /** 経度（度、WGS84） */
    longitudeDeg: number;
    /** 平均海面からの高度 (m) */
    altitudeMslM: number;
    /** ホーム位置からの高度 (m) */
    relativeAltitudeM: number;
}

export interface PoseMessage {
    seq: number;
    /** 送信時刻（Unix 時刻、ms） */
    timeMs: number;
    position: PosePosition | null;
    /** 機体姿勢 */
    vehicle: { q: PoseQuaternion } | null;
    /** カメラの向き */
    camera: { q: PoseQuaternion; source: "gimbal" | "vehicle" } | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

const isFiniteNumber = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value);

/** 長さ 1 に正規化したクォータニオン。形式が違うか、長さが 0 に近ければ null。 */
function parseQuaternion(value: unknown): PoseQuaternion | null {
    if (!Array.isArray(value) || value.length !== 4) return null;
    if (!value.every(isFiniteNumber)) return null;
    const [w, x, y, z] = value as number[];
    const norm = Math.hypot(w, x, y, z);
    if (norm < 1e-6) return null;
    return [w / norm, x / norm, y / norm, z / norm];
}

function parsePosition(value: unknown): PosePosition | null {
    if (!isRecord(value)) return null;
    const { latitudeDeg, longitudeDeg, altitudeMslM, relativeAltitudeM } =
        value;
    if (
        !isFiniteNumber(latitudeDeg) ||
        !isFiniteNumber(longitudeDeg) ||
        !isFiniteNumber(altitudeMslM) ||
        !isFiniteNumber(relativeAltitudeM)
    ) {
        return null;
    }
    if (Math.abs(latitudeDeg) > 90 || Math.abs(longitudeDeg) > 180) {
        return null;
    }
    return { latitudeDeg, longitudeDeg, altitudeMslM, relativeAltitudeM };
}

/**
 * 受信したテキストを検証して `PoseMessage` にする。
 *
 * JSON でない、`type` が `"pose"` でないなど、メッセージ全体が使えなければ null。
 * 項目ごとの値が不正なときは、その項目だけを「分からない」（null）として扱う。
 */
export function parsePoseMessage(text: string): PoseMessage | null {
    let data: unknown;
    try {
        data = JSON.parse(text);
    } catch {
        return null;
    }
    if (!isRecord(data) || data.type !== "pose") return null;
    if (!isFiniteNumber(data.seq) || !isFiniteNumber(data.timeMs)) return null;

    const vehicleQ = isRecord(data.vehicle)
        ? parseQuaternion(data.vehicle.q)
        : null;
    let camera: PoseMessage["camera"] = null;
    if (isRecord(data.camera)) {
        const q = parseQuaternion(data.camera.q);
        const { source } = data.camera;
        if (q && (source === "gimbal" || source === "vehicle")) {
            camera = { q, source };
        }
    }
    return {
        seq: data.seq,
        timeMs: data.timeMs,
        position: parsePosition(data.position),
        vehicle: vehicleQ ? { q: vehicleQ } : null,
        camera,
    };
}
