import {
    conjugate,
    fromEuler,
    fromRotationVector,
    multiply,
    type Quat,
    rotate,
    toRotationVector,
    yawOf,
} from "../math/quaternion.ts";
import type {
    AttitudeMessage,
    GimbalDeviceAttitudeMessage,
} from "../mavlink/messages.ts";
import {
    extrapolate,
    type GimbalRejectReason,
    type RollPitchFrame,
    resolveGimbalAttitude,
    type VehicleAttitude,
    type VehicleHeading,
} from "./gimbalOrientation.ts";
import { SequenceGuard } from "./sequenceGuard.ts";
import { GIMBAL_DEVICE_FLAGS } from "./yawFrame.ts";

export interface CameraOrientation {
    /** 地球固定（NED・北基準）のカメラ姿勢。 */
    q: Quat;
    /** gimbal: ジンバル姿勢から求めた。vehicle: 機体姿勢で代用した（機体固定カメラ）。 */
    source: "gimbal" | "vehicle";
}

export interface CameraOrientationEstimatorOptions {
    /** ジンバル姿勢がこの時間届かなければ、機体姿勢で代用する（既定: 1000 ms）。 */
    gimbalTimeoutMs?: number;
    /** 機体姿勢がこの時間届かなければ、向きを未定にする（既定: 3000 ms）。 */
    attitudeTimeoutMs?: number;
    /**
     * 角速度で外挿する時間の上限（既定: 300 ms）。配信が途切れたときに、
     * 最後の角速度のまま回り続けないようにする。
     */
    maxExtrapolationMs?: number;
    /**
     * ジンバル姿勢のロール・ピッチの基準（既定: earth）。vehicle にすると、
     * 機首方位基準で届くジンバル姿勢を、機体に対する姿勢として扱う。
     */
    gimbalRollPitchFrame?: RollPitchFrame;
}

/**
 * 角速度を 2 つの更新の差から推定するときの、更新間隔の上限。
 * これより離れた更新どうしでは、その間の動きを等速とみなせない。
 */
const MAX_DIFFERENCE_INTERVAL_MS = 1000;

/**
 * 角速度を差から推定するときの、更新間隔の下限。
 * 間隔が短いと、わずかな姿勢の差やタイムスタンプの誤差が大きな角速度になる。
 */
const MIN_DIFFERENCE_INTERVAL_MS = 20;

const REJECT_MESSAGES: Record<GimbalRejectReason, string> = {
    conflictingYawFrameFlags:
        "both YAW_IN_VEHICLE_FRAME and YAW_IN_EARTH_FRAME are set",
    invalidQuaternion: "invalid quaternion",
    unknownHeading:
        "yaw is relative to vehicle heading, but no vehicle heading is available",
};

const STATE_FLAGS: readonly [number, string][] = [
    [GIMBAL_DEVICE_FLAGS.RETRACT, "RETRACT"],
    [GIMBAL_DEVICE_FLAGS.NEUTRAL, "NEUTRAL"],
];

/**
 * 映像のフレームごとに、カメラの向きを求める。
 *
 * ジンバル姿勢は、受信した時点で地球固定（北基準）へ変換して持つ。機首方位基準の
 * まま持って描画時の機首方位で変換すると、ヨーを地面に固定しているジンバルが、
 * 更新の合間に機体の旋回につられて動いてしまうため。
 *
 * ジンバル姿勢の配信は 5〜10 Hz 程度で映像より粗いため、角速度で外挿する。
 * 送信元が角速度を報告しない場合（ArduPilot は機種によって NaN を送る）は、
 * 直前の更新との差から推定する。
 * ジンバル姿勢がなければ（または途絶えたら）、機体姿勢を使う（機体固定カメラ）。
 * 機体姿勢も、`ATTITUDE` の角速度（機体軸まわり）で外挿する。
 *
 * 時刻は呼び出し側が渡す単調増加の値（ms）で、受信時刻と描画時刻に同じ時計を使う。
 * ジンバルの `time_boot_ms` は送信元の時計のため、順序の判定にだけ使う。
 */
export class CameraOrientationEstimator {
    private readonly gimbalTimeoutMs: number;
    private readonly attitudeTimeoutMs: number;
    private readonly maxExtrapolationMs: number;
    private readonly gimbalRollPitchFrame: RollPitchFrame;
    private attitude: {
        message: AttitudeMessage;
        receivedAtMs: number;
    } | null = null;
    private gimbal: {
        /** 地球固定（北基準）の姿勢。 */
        q: Quat;
        /** NED の軸で表した角速度 (rad/s)。 */
        angularVelocity: readonly [number, number, number];
        timeBootMs: number;
        receivedAtMs: number;
        /** この更新から外挿してよい時間の上限。 */
        extrapolationLimitMs: number;
    } | null = null;
    private readonly attitudeSequence = new SequenceGuard();
    private readonly gimbalSequence = new SequenceGuard();
    private lastSource: CameraOrientation["source"] | null = null;
    private lastRejectReason: string | null = null;
    private lastFailureFlags = 0;
    private lastStateFlags = 0;

    constructor(options: CameraOrientationEstimatorOptions = {}) {
        this.gimbalTimeoutMs = options.gimbalTimeoutMs ?? 1000;
        this.attitudeTimeoutMs = options.attitudeTimeoutMs ?? 3000;
        this.maxExtrapolationMs = options.maxExtrapolationMs ?? 300;
        this.gimbalRollPitchFrame = options.gimbalRollPitchFrame ?? "earth";
    }

    /**
     * 機体姿勢を取り込む。角度が有限でない更新と、順序が入れ替わって届いた
     * 古い更新は捨てて false を返す。
     */
    updateAttitude(message: AttitudeMessage, nowMs: number): boolean {
        const { roll, pitch, yaw } = message;
        if (![roll, pitch, yaw].every(Number.isFinite)) return false;
        const previous =
            this.attitude &&
            nowMs - this.attitude.receivedAtMs <= this.attitudeTimeoutMs
                ? this.attitude
                : null;
        const verdict = this.attitudeSequence.check(
            previous?.message.timeBootMs ?? null,
            message.timeBootMs,
            previous ? nowMs - previous.receivedAtMs : 0,
        );
        if (verdict === "reject") return false;
        this.attitude = { message, receivedAtMs: nowMs };
        return true;
    }

    /** ジンバル姿勢を取り込む。使えない更新は捨てて false を返す。 */
    updateGimbal(message: GimbalDeviceAttitudeMessage, nowMs: number): boolean {
        const result = resolveGimbalAttitude(
            message,
            this.vehicleHeadingAt(nowMs),
            this.gimbalRollPitchFrame === "vehicle"
                ? {
                      rollPitchFrame: "vehicle",
                      vehicleAttitude: this.vehicleAttitudeAt(nowMs),
                  }
                : {},
        );
        if (!result.ok) {
            // 同じ理由が続く間は、最初の 1 回だけ警告する（5〜10 Hz で届くため）。
            if (this.lastRejectReason !== result.reason) {
                this.lastRejectReason = result.reason;
                console.warn(
                    `[gimbal] discarding attitude: ${REJECT_MESSAGES[result.reason]} (flags=0x${message.flags.toString(16)}, q=${message.q.join(", ")})`,
                );
            }
            return false;
        }
        this.lastRejectReason = null;

        // 順序の入れ替わりを調べるのは、直前の更新が新しい間だけ。途絶えたあとに
        // 届いた更新は、`time_boot_ms` が巻き戻っていても（再起動）受け入れる。
        const fresh =
            this.gimbal &&
            nowMs - this.gimbal.receivedAtMs <= this.gimbalTimeoutMs
                ? this.gimbal
                : null;
        const verdict = this.gimbalSequence.check(
            fresh?.timeBootMs ?? null,
            message.timeBootMs,
            fresh ? nowMs - fresh.receivedAtMs : 0,
        );
        if (verdict === "reject") return false;
        // 再起動前の更新とは時刻がつながらないので、差を取らない。
        const previous = verdict === "reboot" ? null : fresh;
        this.warnOnStatusChange(message);

        const { q } = result.sample;
        let angularVelocity = result.sample.angularVelocity;
        let extrapolationLimitMs = this.maxExtrapolationMs;
        if (!angularVelocity && previous) {
            const intervalMs = differenceIntervalMs(
                message.timeBootMs - previous.timeBootMs,
                nowMs - previous.receivedAtMs,
            );
            angularVelocity =
                intervalMs === null
                    ? null
                    : estimateAngularVelocity(previous.q, q, intervalMs);
            if (angularVelocity && intervalMs !== null) {
                // 推定した角速度は、次の更新が来るはずの時間までしか信用しない。
                // ジンバルが急に動いて止まったとき、行き過ぎを 1 回の更新ぶんに抑える。
                extrapolationLimitMs = Math.min(
                    extrapolationLimitMs,
                    intervalMs,
                );
            }
        }
        this.gimbal = {
            q,
            angularVelocity: angularVelocity ?? [
                0,
                0,
                result.sample.fallbackYawRate,
            ],
            extrapolationLimitMs,
            timeBootMs: message.timeBootMs,
            receivedAtMs: nowMs,
        };
        return true;
    }

    /** 時刻 `nowMs` のカメラの向き。機体姿勢もジンバル姿勢もなければ null。 */
    orientationAt(nowMs: number): CameraOrientation | null {
        const orientation = this.compute(nowMs);
        const source = orientation?.source ?? null;
        if (source !== this.lastSource) {
            if (this.lastSource === "gimbal") {
                console.warn(
                    "[gimbal] gimbal attitude unavailable, falling back to vehicle attitude",
                );
            } else if (source === "gimbal") {
                console.info("[gimbal] using gimbal attitude for camera");
            }
            this.lastSource = source;
        }
        return orientation;
    }

    private compute(nowMs: number): CameraOrientation | null {
        if (this.gimbal) {
            const ageMs = nowMs - this.gimbal.receivedAtMs;
            if (ageMs <= this.gimbalTimeoutMs) {
                const q = extrapolate(
                    this.gimbal.q,
                    this.gimbal.angularVelocity,
                    this.extrapolationSec(
                        ageMs,
                        this.gimbal.extrapolationLimitMs,
                    ),
                );
                return { q, source: "gimbal" };
            }
        }
        const vehicle = this.vehicleOrientationAt(nowMs);
        return vehicle ? { q: vehicle, source: "vehicle" } : null;
    }

    /**
     * 時刻 `nowMs` の機首方位とその変化率。機体姿勢がなければ null。
     *
     * 機首方位はオイラー角のヨーで、機首が真上・真下を向く付近（ピッチ ±90°）では
     * 値が定まらない。その付近では変化率を 0 とする。
     */
    private vehicleHeadingAt(nowMs: number): VehicleHeading | null {
        const q = this.vehicleOrientationAt(nowMs);
        if (!q || !this.attitude) return null;
        const { roll, pitch, pitchSpeed, yawSpeed } = this.attitude.message;
        const cosPitch = Math.cos(pitch);
        // 機体軸まわりの角速度から、ヨーの変化率へ換算する。機体姿勢を外挿して
        // いない間（角速度が使えない、または外挿を止めてヨーを保っている）は 0。
        const yawRate =
            hasUsableRates(this.attitude.message) &&
            nowMs - this.attitude.receivedAtMs <= this.maxExtrapolationMs &&
            Math.abs(cosPitch) > 0.1
                ? (pitchSpeed * Math.sin(roll) + yawSpeed * Math.cos(roll)) /
                  cosPitch
                : 0;
        return { yaw: yawOf(q), yawRate };
    }

    /**
     * 時刻 `nowMs` の機体姿勢と、NED の軸で表した角速度。機体姿勢がなければ null。
     * 機体姿勢を外挿していない間（角速度が使えない、または外挿を止めている）は、
     * 角速度を 0 とする。
     */
    private vehicleAttitudeAt(nowMs: number): VehicleAttitude | null {
        const q = this.vehicleOrientationAt(nowMs);
        if (!q || !this.attitude) return null;
        const { rollSpeed, pitchSpeed, yawSpeed } = this.attitude.message;
        const extrapolating =
            hasUsableRates(this.attitude.message) &&
            nowMs - this.attitude.receivedAtMs <= this.maxExtrapolationMs;
        return {
            q,
            angularVelocity: extrapolating
                ? rotate(q, [rollSpeed, pitchSpeed, yawSpeed])
                : [0, 0, 0],
        };
    }

    /**
     * 時刻 `nowMs` の機体姿勢。`ATTITUDE` の角速度は機体軸まわりなので、
     * 姿勢の右から掛けて外挿する。届いていないか、途絶えていれば null。
     */
    private vehicleOrientationAt(nowMs: number): Quat | null {
        if (!this.attitude) return null;
        const ageMs = nowMs - this.attitude.receivedAtMs;
        if (ageMs > this.attitudeTimeoutMs) return null;
        const { roll, pitch, yaw, rollSpeed, pitchSpeed, yawSpeed } =
            this.attitude.message;
        const q = fromEuler(roll, pitch, yaw);
        if (!hasUsableRates(this.attitude.message)) return q;
        const dt = this.extrapolationSec(ageMs, this.maxExtrapolationMs);
        return multiply(
            q,
            fromRotationVector(rollSpeed * dt, pitchSpeed * dt, yawSpeed * dt),
        );
    }

    private extrapolationSec(ageMs: number, limitMs: number): number {
        return Math.min(Math.max(ageMs, 0), limitMs) / 1000;
    }

    /** 故障フラグと RETRACT / NEUTRAL は、変化したときに警告するだけで描画は続ける。 */
    private warnOnStatusChange(message: GimbalDeviceAttitudeMessage): void {
        if (message.failureFlags !== this.lastFailureFlags) {
            this.lastFailureFlags = message.failureFlags;
            if (message.failureFlags !== 0) {
                console.warn(
                    `[gimbal] failure flags changed: 0x${message.failureFlags.toString(16)}`,
                );
            }
        }
        const stateMask = STATE_FLAGS.reduce((mask, [bit]) => mask | bit, 0);
        const stateFlags = message.flags & stateMask;
        if (stateFlags !== this.lastStateFlags) {
            this.lastStateFlags = stateFlags;
            const names = STATE_FLAGS.filter(([bit]) => stateFlags & bit).map(
                ([, name]) => name,
            );
            if (names.length > 0) {
                console.warn(`[gimbal] gimbal is in ${names.join(" / ")}`);
            }
        }
    }
}

/** `ATTITUDE` の角速度が 3 軸とも有限なら true。 */
function hasUsableRates(message: AttitudeMessage): boolean {
    const { rollSpeed, pitchSpeed, yawSpeed } = message;
    return [rollSpeed, pitchSpeed, yawSpeed].every(Number.isFinite);
}

/**
 * 角速度の推定に使う更新間隔 (ms)。信用できなければ null。
 *
 * 基本は送信元の `time_boot_ms` の差（配送の揺らぎを受けない）。ただし、機首方位基準の
 * 姿勢は受信時刻の機首方位で北基準へ変換しているため、受信間隔と大きく食い違うときは
 * 2 つの姿勢の時間差が分からない。`time_boot_ms` を進めない送信元では受信間隔を使う。
 */
function differenceIntervalMs(
    timeBootIntervalMs: number,
    receiveIntervalMs: number,
): number | null {
    if (timeBootIntervalMs === 0) return receiveIntervalMs;
    if (timeBootIntervalMs < 0) return null;
    const ratio = receiveIntervalMs / timeBootIntervalMs;
    return ratio >= 0.5 && ratio <= 1.5 ? timeBootIntervalMs : null;
}

/**
 * 2 つの更新の差から、NED の軸で表した角速度 (rad/s) を推定する。
 * 更新の間隔が短すぎるか、空きすぎていれば null（推定しない）。
 */
function estimateAngularVelocity(
    previous: Quat,
    current: Quat,
    intervalMs: number,
): [number, number, number] | null {
    if (
        intervalMs < MIN_DIFFERENCE_INTERVAL_MS ||
        intervalMs > MAX_DIFFERENCE_INTERVAL_MS
    ) {
        return null;
    }
    const [x, y, z] = toRotationVector(multiply(current, conjugate(previous)));
    const dt = intervalMs / 1000;
    return [x / dt, y / dt, z / dt];
}
