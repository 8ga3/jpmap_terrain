import { Vector3 } from "@babylonjs/core/Maths/math.vector.js";
import { describe, expect, it } from "vitest";

import type { PoseQuaternion } from "../src/fpv/poseMessage";
import {
    cameraFrameToRef,
    createCameraFrame,
    depressionDegOf,
    gazePointOf,
    headingDegOf,
    nedToEcefToRef,
} from "../src/fpv/poseTransform";
import { geodeticToEcef } from "../src/terrain/geo/ecef";

const DEG = Math.PI / 180;
const LAT = 35.36;
const LON = 138.73;
const ALT = 1000;

/** オイラー角（度、ZYX: ヨー → ピッチ → ロール）からクォータニオン (w, x, y, z)。 */
function fromEuler(
    rollDeg: number,
    pitchDeg: number,
    yawDeg: number,
): PoseQuaternion {
    const [cr, sr] = [
        Math.cos((rollDeg * DEG) / 2),
        Math.sin((rollDeg * DEG) / 2),
    ];
    const [cp, sp] = [
        Math.cos((pitchDeg * DEG) / 2),
        Math.sin((pitchDeg * DEG) / 2),
    ];
    const [cy, sy] = [
        Math.cos((yawDeg * DEG) / 2),
        Math.sin((yawDeg * DEG) / 2),
    ];
    return [
        cr * cp * cy + sr * sp * sy,
        sr * cp * cy - cr * sp * sy,
        cr * sp * cy + sr * cp * sy,
        cr * cp * sy - sr * sp * cy,
    ];
}

/** その地点の北・東・下（ECEF の単位ベクトル）を、位置の差分から求める。 */
function localAxes() {
    const origin = geodeticToEcef(LAT, LON, ALT);
    const step = 1e-4;
    const north = geodeticToEcef(LAT + step, LON, ALT)
        .subtract(origin)
        .normalize();
    const east = geodeticToEcef(LAT, LON + step, ALT)
        .subtract(origin)
        .normalize();
    const down = origin
        .subtract(geodeticToEcef(LAT, LON, ALT + 100))
        .normalize();
    return { origin, north, east, down };
}

/** NED の成分で表したベクトルを ECEF へ。 */
function ned(n: number, e: number, d: number): Vector3 {
    const { north, east, down } = localAxes();
    return north.scale(n).add(east.scale(e)).add(down.scale(d));
}

function expectVector(actual: Vector3, expected: Vector3, digits = 4): void {
    expect(actual.x).toBeCloseTo(expected.x, digits);
    expect(actual.y).toBeCloseTo(expected.y, digits);
    expect(actual.z).toBeCloseTo(expected.z, digits);
}

const frameOf = (q: PoseQuaternion) =>
    cameraFrameToRef(LAT, LON, ALT, q, createCameraFrame());

describe("nedToEcefToRef", () => {
    it("北・東・下が、その地点で位置を動かした向きと一致する", () => {
        const { north, east, down } = localAxes();
        const ref = new Vector3();
        expectVector(nedToEcefToRef(LAT, LON, 1, 0, 0, ref), north);
        expectVector(nedToEcefToRef(LAT, LON, 0, 1, 0, ref), east);
        expectVector(nedToEcefToRef(LAT, LON, 0, 0, 1, ref), down);
    });

    it("右手系（北 × 東 = 下）になる", () => {
        const n = nedToEcefToRef(LAT, LON, 1, 0, 0, new Vector3());
        const e = nedToEcefToRef(LAT, LON, 0, 1, 0, new Vector3());
        const d = nedToEcefToRef(LAT, LON, 0, 0, 1, new Vector3());
        expectVector(Vector3.Cross(n, e), d, 9);
    });
});

describe("cameraFrameToRef", () => {
    it("位置は緯度・経度・高度の ECEF 座標になる", () => {
        const frame = frameOf([1, 0, 0, 0]);
        expectVector(frame.position, geodeticToEcef(LAT, LON, ALT), 6);
    });

    it("無回転なら北を向いて水平で、上が天頂になる", () => {
        const frame = frameOf([1, 0, 0, 0]);
        expectVector(frame.forward, ned(1, 0, 0));
        expectVector(frame.up, ned(0, 0, -1));
    });

    it("ヨー 90° で東を向き、上は天頂のまま", () => {
        const frame = frameOf(fromEuler(0, 0, 90));
        expectVector(frame.forward, ned(0, 1, 0));
        expectVector(frame.up, ned(0, 0, -1));
    });

    it("ピッチ -30° で視線が 30° 下がり、上は前方へ倒れる", () => {
        const frame = frameOf(fromEuler(0, -30, 0));
        expectVector(
            frame.forward,
            ned(Math.cos(30 * DEG), 0, Math.sin(30 * DEG)),
        );
        expectVector(frame.up, ned(Math.sin(30 * DEG), 0, -Math.cos(30 * DEG)));
    });

    it("ピッチ -90° で真下を向き、映像の上は機首の向きになる", () => {
        const frame = frameOf(fromEuler(0, -90, 90));
        expectVector(frame.forward, ned(0, 0, 1));
        expectVector(frame.up, ned(0, 1, 0));
    });

    it("ロール +20°（右が下がる）で、視線はそのままで上が右へ倒れる", () => {
        const frame = frameOf(fromEuler(20, 0, 0));
        expectVector(frame.forward, ned(1, 0, 0));
        expectVector(frame.up, ned(0, Math.sin(20 * DEG), -Math.cos(20 * DEG)));
    });

    it("ヨー・ピッチ・ロールを組み合わせても、視線と上は直交する単位ベクトルになる", () => {
        const frame = frameOf(fromEuler(25, -40, 150));
        expect(frame.forward.length()).toBeCloseTo(1, 9);
        expect(frame.up.length()).toBeCloseTo(1, 9);
        expect(Vector3.Dot(frame.forward, frame.up)).toBeCloseTo(0, 9);
        // 視線: 方位 150°、俯角 40°
        expectVector(
            frame.forward,
            ned(
                Math.cos(40 * DEG) * Math.cos(150 * DEG),
                Math.cos(40 * DEG) * Math.sin(150 * DEG),
                Math.sin(40 * DEG),
            ),
        );
    });
});

describe("headingDegOf / depressionDegOf", () => {
    it("視線の方位を 0〜360° で返す", () => {
        expect(headingDegOf(fromEuler(0, 0, 0))).toBeCloseTo(0, 6);
        expect(headingDegOf(fromEuler(0, -30, 150))).toBeCloseTo(150, 6);
        expect(headingDegOf(fromEuler(10, 0, -90))).toBeCloseTo(270, 6);
    });

    it("真下を向いているときの方位は 0 とする", () => {
        expect(headingDegOf(fromEuler(0, -90, 45))).toBe(0);
    });

    it("下向きを正として俯角を返す", () => {
        expect(depressionDegOf(fromEuler(0, -30, 80))).toBeCloseTo(30, 6);
        expect(depressionDegOf(fromEuler(0, 15, 0))).toBeCloseTo(-15, 6);
        expect(depressionDegOf(fromEuler(0, -90, 0))).toBeCloseTo(90, 4);
    });
});

describe("gazePointOf", () => {
    /** 注視点が、カメラの直下点から北へ何 m か。 */
    const northOffsetM = (q: PoseQuaternion, height: number): number => {
        const gaze = gazePointOf(frameOf(q), depressionDegOf(q), height);
        expect(gaze.lon).toBeCloseTo(LON, 6);
        // 緯度 1° ≒ 110.9 km（この緯度での子午線弧長）
        return (gaze.lat - LAT) * 110_940;
    };

    it("視線が地面（カメラから指定の高さだけ下の面）と交わる点を返す", () => {
        // 高さ 100 m・俯角 45° → 水平距離 100 m
        const offset = northOffsetM(fromEuler(0, -45, 0), 100);
        expect(offset).toBeGreaterThan(98);
        expect(offset).toBeLessThan(102);
    });

    it("真下を向いているときは、ほぼ直下点になる", () => {
        expect(Math.abs(northOffsetM(fromEuler(0, -90, 0), 100))).toBeLessThan(
            1,
        );
    });

    it("水平や上向きでは、視線上の上限距離（20 km）の点を使う", () => {
        const level = northOffsetM(fromEuler(0, 0, 0), 100);
        expect(level).toBeGreaterThan(19_500);
        expect(level).toBeLessThan(20_500);
        const upward = northOffsetM(fromEuler(0, 30, 0), 100);
        expect(upward).toBeGreaterThan(17_000);
        expect(upward).toBeLessThan(17_700);
    });

    it("高さが 0 以下なら 100 m とみなす", () => {
        const offset = northOffsetM(fromEuler(0, -45, 0), 0);
        expect(offset).toBeGreaterThan(98);
        expect(offset).toBeLessThan(102);
    });
});
