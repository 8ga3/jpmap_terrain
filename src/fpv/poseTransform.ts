/**
 * FPV サーバーから受け取った位置・姿勢（NED 基準）を、グローブ地形のシーン座標
 * （真の ECEF、右手系）のカメラ位置・向きへ変換する。
 *
 * Babylon.js のカメラやエンジンに依存しない計算だけを置く。
 */
import { Vector3 } from "@babylonjs/core/Maths/math.vector.js";

import {
    DEG2RAD,
    ecefToGeodeticToRef,
    type Geodetic,
    geodeticToEcefToRef,
} from "../terrain/geo/ecef";
import type { PoseQuaternion } from "./poseMessage";

/** シーン座標（ECEF）でのカメラの位置と向き。 */
export interface CameraFrame {
    /** カメラの位置 [m] */
    position: Vector3;
    /** 視線方向（単位ベクトル） */
    forward: Vector3;
    /** 映像の上方向（単位ベクトル。視線と直交する） */
    up: Vector3;
}

export const createCameraFrame = (): CameraFrame => ({
    position: new Vector3(),
    forward: new Vector3(),
    up: new Vector3(),
});

/**
 * NED のベクトル (north, east, down) を、緯度・経度 `latDeg` / `lonDeg` の地点での
 * ECEF のベクトルへ回す。
 *
 * ECEF の軸は X → 経度 0°、Y → 東経 90°、Z → 北極（`geodeticToEcefToRef` と同じ）。
 */
export function nedToEcefToRef(
    latDeg: number,
    lonDeg: number,
    north: number,
    east: number,
    down: number,
    ref: Vector3,
): Vector3 {
    const sinLat = Math.sin(latDeg * DEG2RAD);
    const cosLat = Math.cos(latDeg * DEG2RAD);
    const sinLon = Math.sin(lonDeg * DEG2RAD);
    const cosLon = Math.cos(lonDeg * DEG2RAD);
    // 北 = (-sinφ cosλ, -sinφ sinλ, cosφ)、東 = (-sinλ, cosλ, 0)、
    // 下 = (-cosφ cosλ, -cosφ sinλ, -sinφ)
    ref.set(
        -sinLat * cosLon * north - sinLon * east - cosLat * cosLon * down,
        -sinLat * sinLon * north + cosLon * east - cosLat * sinLon * down,
        cosLat * north - sinLat * down,
    );
    return ref;
}

/** クォータニオン (w, x, y, z) でベクトルを回す（v' = q v q⁻¹）。 */
function rotateByQuaternion(
    q: PoseQuaternion,
    x: number,
    y: number,
    z: number,
): [number, number, number] {
    const [w, qx, qy, qz] = q;
    // t = 2 q_v × v、v' = v + w t + q_v × t
    const tx = 2 * (qy * z - qz * y);
    const ty = 2 * (qz * x - qx * z);
    const tz = 2 * (qx * y - qy * x);
    return [
        x + w * tx + (qy * tz - qz * ty),
        y + w * ty + (qz * tx - qx * tz),
        z + w * tz + (qx * ty - qy * tx),
    ];
}

/**
 * 緯度・経度・高度と、NED 基準のカメラの向きから、シーン座標のカメラ位置・向きを求める。
 *
 * クォータニオンは「カメラの軸（x = 前、y = 右、z = 下）から NED への回転」で、
 * 無回転なら、北を向いて水平、上が天頂になる。
 *
 * @param altitudeM 楕円体面からの高さとして扱う高度 [m]
 */
export function cameraFrameToRef(
    latDeg: number,
    lonDeg: number,
    altitudeM: number,
    q: PoseQuaternion,
    ref: CameraFrame,
): CameraFrame {
    geodeticToEcefToRef(latDeg, lonDeg, altitudeM, ref.position);
    const [fn, fe, fd] = rotateByQuaternion(q, 1, 0, 0);
    nedToEcefToRef(latDeg, lonDeg, fn, fe, fd, ref.forward).normalize();
    // カメラの上方向は、カメラの z 軸（下）の逆
    const [un, ue, ud] = rotateByQuaternion(q, 0, 0, -1);
    nedToEcefToRef(latDeg, lonDeg, un, ue, ud, ref.up).normalize();
    return ref;
}

/** 視線の方位（度、北 = 0、東 = 90、0〜360）。真上・真下を向いているときは 0。 */
export function headingDegOf(q: PoseQuaternion): number {
    const [north, east] = rotateByQuaternion(q, 1, 0, 0);
    if (Math.hypot(north, east) < 1e-6) return 0;
    const heading = Math.atan2(east, north) / DEG2RAD;
    return heading < 0 ? heading + 360 : heading;
}

/** 視線が水平より下を向いている角度（度）。下向きが正。 */
export function depressionDegOf(q: PoseQuaternion): number {
    const [, , down] = rotateByQuaternion(q, 1, 0, 0);
    return Math.asin(Math.min(1, Math.max(-1, down))) / DEG2RAD;
}

/** 地形タイルの選定に使う注視点までの距離の上限 [m]。 */
const MAX_GAZE_DISTANCE_M = 20000;
/** 注視点までの距離の下限 [m]。カメラの直下点と注視点が重ならないようにする。 */
const MIN_GAZE_DISTANCE_M = 50;
/** 地面からの高さが分からない（0 以下）ときに仮定する高さ [m]。 */
const FALLBACK_HEIGHT_M = 100;

const gazeScratch = new Vector3();
const gazeGeodetic: Geodetic = { latDeg: 0, lonDeg: 0, altMeters: 0 };

/**
 * 地形タイルの LOD 判定に渡す注視点（カメラが見ている地面のあたり）の緯度・経度。
 *
 * 地面は「カメラから `heightAboveGroundM` 下の水平面」とみなし、視線との交点を
 * 求める。水平より上を向いているときなど、交点が遠すぎる場合は、視線上の一定の
 * 距離の点を使う。
 */
export function gazePointOf(
    frame: CameraFrame,
    depressionDeg: number,
    heightAboveGroundM: number,
): { lat: number; lon: number } {
    const height =
        heightAboveGroundM > 0 ? heightAboveGroundM : FALLBACK_HEIGHT_M;
    const sin = Math.sin(depressionDeg * DEG2RAD);
    const distance =
        sin > height / MAX_GAZE_DISTANCE_M
            ? Math.max(height / sin, MIN_GAZE_DISTANCE_M)
            : MAX_GAZE_DISTANCE_M;
    frame.forward.scaleToRef(distance, gazeScratch).addInPlace(frame.position);
    ecefToGeodeticToRef(gazeScratch, gazeGeodetic);
    return { lat: gazeGeodetic.latDeg, lon: gazeGeodetic.lonDeg };
}
