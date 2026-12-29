import { SequenceGuard } from "../gimbal/sequenceGuard.ts";
import type { GlobalPositionMessage } from "../mavlink/messages.ts";

/** 機体の位置。 */
export interface VehiclePosition {
    /** 緯度（度、WGS84） */
    latitudeDeg: number;
    /** 経度（度、WGS84） */
    longitudeDeg: number;
    /** 平均海面からの高度 (m) */
    altitudeMslM: number;
    /** ホーム位置からの高度 (m) */
    relativeAltitudeM: number;
}

export interface PositionEstimatorOptions {
    /** 位置がこの時間届かなければ、位置を未定にする（既定: 3000 ms）。 */
    positionTimeoutMs?: number;
    /**
     * 速度で外挿する時間の上限（既定: 300 ms）。配信が途切れたときに、
     * 最後の速度のまま進み続けないようにする。
     */
    maxExtrapolationMs?: number;
}

/** 緯度 1 rad あたりの距離 (m)。外挿は数百 ms ぶんなので、球で近似する。 */
const EARTH_RADIUS_M = 6371008.8;
const RAD_TO_DEG = 180 / Math.PI;

/**
 * 映像のフレームごとに、機体の位置を求める。
 *
 * `GLOBAL_POSITION_INT` の配信（4〜10 Hz 程度）は映像のフレームレートより粗いため、
 * 受信からの経過時間ぶん、対地速度で外挿する。
 *
 * 時刻は呼び出し側が渡す単調増加の値（ms）で、受信時刻と描画時刻に同じ時計を使う。
 */
export class PositionEstimator {
    private readonly positionTimeoutMs: number;
    private readonly maxExtrapolationMs: number;
    private readonly sequence = new SequenceGuard();
    private latest: {
        message: GlobalPositionMessage;
        receivedAtMs: number;
    } | null = null;

    constructor(options: PositionEstimatorOptions = {}) {
        this.positionTimeoutMs = options.positionTimeoutMs ?? 3000;
        this.maxExtrapolationMs = options.maxExtrapolationMs ?? 300;
    }

    /**
     * 位置を取り込む。使えない更新は捨てて false を返す。
     *
     * - 値が有限でない、または緯度・経度が範囲外
     * - 緯度・経度がともに 0（ArduPilot は、位置が決まるまで 0 を送る）
     * - 順序が入れ替わって届いた古い更新、重複
     */
    update(message: GlobalPositionMessage, nowMs: number): boolean {
        if (!isUsable(message)) return false;
        const previous =
            this.latest &&
            nowMs - this.latest.receivedAtMs <= this.positionTimeoutMs
                ? this.latest
                : null;
        const verdict = this.sequence.check(
            previous?.message.timeBootMs ?? null,
            message.timeBootMs,
            previous ? nowMs - previous.receivedAtMs : 0,
        );
        if (verdict === "reject") return false;
        this.latest = { message, receivedAtMs: nowMs };
        return true;
    }

    /** 時刻 `nowMs` の位置。届いていないか、途絶えていれば null。 */
    positionAt(nowMs: number): VehiclePosition | null {
        if (!this.latest) return null;
        const ageMs = nowMs - this.latest.receivedAtMs;
        if (ageMs > this.positionTimeoutMs) return null;
        const {
            latitudeDeg,
            longitudeDeg,
            altitudeMslM,
            relativeAltitudeM,
            velocityNorthMps,
            velocityEastMps,
            velocityDownMps,
        } = this.latest.message;
        const dt = Math.min(Math.max(ageMs, 0), this.maxExtrapolationMs) / 1000;
        const north = finiteOrZero(velocityNorthMps) * dt;
        const east = finiteOrZero(velocityEastMps) * dt;
        const down = finiteOrZero(velocityDownMps) * dt;
        // 極の近くでは経度 1 度あたりの距離が 0 に近づくため、経度は外挿しない。
        const cosLatitude = Math.cos(latitudeDeg / RAD_TO_DEG);
        const eastDeg =
            cosLatitude > 1e-3
                ? (east / (EARTH_RADIUS_M * cosLatitude)) * RAD_TO_DEG
                : 0;
        return {
            latitudeDeg: latitudeDeg + (north / EARTH_RADIUS_M) * RAD_TO_DEG,
            longitudeDeg: longitudeDeg + eastDeg,
            altitudeMslM: altitudeMslM - down,
            relativeAltitudeM: relativeAltitudeM - down,
        };
    }
}

const finiteOrZero = (value: number) => (Number.isFinite(value) ? value : 0);

function isUsable(message: GlobalPositionMessage): boolean {
    const { latitudeDeg, longitudeDeg, altitudeMslM, relativeAltitudeM } =
        message;
    if (
        ![latitudeDeg, longitudeDeg, altitudeMslM, relativeAltitudeM].every(
            Number.isFinite,
        )
    ) {
        return false;
    }
    if (Math.abs(latitudeDeg) > 90 || Math.abs(longitudeDeg) > 180) {
        return false;
    }
    return latitudeDeg !== 0 || longitudeDeg !== 0;
}
