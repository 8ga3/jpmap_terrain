import type { CameraOrientationEstimator } from "../gimbal/cameraOrientationEstimator.ts";
import type { Quat } from "../math/quaternion.ts";
import type {
    PositionEstimator,
    VehiclePosition,
} from "../position/positionEstimator.ts";

/** クォータニオン (w, x, y, z)。NED（x = 北、y = 東、z = 下）基準。 */
export type PoseQuaternion = [number, number, number, number];

/**
 * ブラウザへ送る、ある時刻の機体の位置・姿勢とカメラの向き。
 *
 * 姿勢はすべて地球固定（NED・北基準）で、ジンバルの基準フレームの解決は済んでいる。
 * 分からない項目は null。
 */
export interface PoseMessage {
    type: "pose";
    /** 送信ごとに 1 ずつ増える番号。受け側が抜けを数えるのに使う。 */
    seq: number;
    /** 送信時刻（Unix 時刻、ms）。 */
    timeMs: number;
    position: VehiclePosition | null;
    /** 機体姿勢。 */
    vehicle: { q: PoseQuaternion } | null;
    /**
     * カメラの向き。gimbal: ジンバル姿勢から求めた。
     * vehicle: ジンバル姿勢がなく、機体姿勢で代用した（`vehicle.q` と同じ値）。
     */
    camera: { q: PoseQuaternion; source: "gimbal" | "vehicle" } | null;
}

const toArray = (q: Quat): PoseQuaternion => [q[0], q[1], q[2], q[3]];

/**
 * 時刻 `nowMs`（推定器へ渡しているのと同じ単調増加の時計）の位置・姿勢をまとめる。
 */
export function buildPoseMessage(
    camera: CameraOrientationEstimator,
    position: PositionEstimator,
    nowMs: number,
    seq: number,
    timeMs: number,
): PoseMessage {
    const vehicle = camera.vehicleOrientationAt(nowMs);
    const orientation = camera.orientationAt(nowMs);
    return {
        type: "pose",
        seq,
        timeMs,
        position: position.positionAt(nowMs),
        vehicle: vehicle ? { q: toArray(vehicle) } : null,
        camera: orientation
            ? { q: toArray(orientation.q), source: orientation.source }
            : null,
    };
}
