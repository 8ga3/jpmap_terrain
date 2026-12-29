import { describe, expect, it } from "vitest";
import type { GlobalPositionMessage } from "../src/mavlink/messages.ts";
import { PositionEstimator } from "../src/position/positionEstimator.ts";

function position(
    overrides: Partial<GlobalPositionMessage> = {},
): GlobalPositionMessage {
    return {
        type: "globalPosition",
        source: { systemId: 1, componentId: 1 },
        timeBootMs: 1000,
        latitudeDeg: 35,
        longitudeDeg: 139,
        altitudeMslM: 100,
        relativeAltitudeM: 20,
        velocityNorthMps: 0,
        velocityEastMps: 0,
        velocityDownMps: 0,
        headingDeg: null,
        ...overrides,
    };
}

/** 緯度 1 度あたりの距離 (m)。 */
const METERS_PER_DEGREE = (6371008.8 * Math.PI) / 180;

describe("PositionEstimator", () => {
    it("位置が届くまでは null", () => {
        expect(new PositionEstimator().positionAt(0)).toBeNull();
    });

    it("受信した位置を返す", () => {
        const estimator = new PositionEstimator();
        expect(estimator.update(position(), 5000)).toBe(true);
        expect(estimator.positionAt(5000)).toEqual({
            latitudeDeg: 35,
            longitudeDeg: 139,
            altitudeMslM: 100,
            relativeAltitudeM: 20,
        });
    });

    it("受信からの経過時間ぶん、対地速度で外挿する", () => {
        const estimator = new PositionEstimator();
        estimator.update(
            position({
                velocityNorthMps: 10,
                velocityEastMps: 20,
                velocityDownMps: -5,
            }),
            5000,
        );
        const result = estimator.positionAt(5200);
        // 0.2 秒で 北へ 2 m、東へ 4 m、上へ 1 m
        expect(result?.latitudeDeg).toBeCloseTo(35 + 2 / METERS_PER_DEGREE, 9);
        expect(result?.longitudeDeg).toBeCloseTo(
            139 + 4 / (METERS_PER_DEGREE * Math.cos((35 * Math.PI) / 180)),
            9,
        );
        expect(result?.altitudeMslM).toBeCloseTo(101, 9);
        expect(result?.relativeAltitudeM).toBeCloseTo(21, 9);
    });

    it("外挿は上限の時間で止め、それ以降は位置を保つ", () => {
        const estimator = new PositionEstimator({ maxExtrapolationMs: 200 });
        estimator.update(position({ velocityDownMps: -5 }), 5000);
        expect(estimator.positionAt(5200)?.altitudeMslM).toBeCloseTo(101, 9);
        expect(estimator.positionAt(6000)?.altitudeMslM).toBeCloseTo(101, 9);
    });

    it("位置が一定時間届かなければ null にし、届けば戻る", () => {
        const estimator = new PositionEstimator({ positionTimeoutMs: 3000 });
        estimator.update(position(), 5000);
        expect(estimator.positionAt(8000)).not.toBeNull();
        expect(estimator.positionAt(8001)).toBeNull();
        estimator.update(position({ timeBootMs: 5000 }), 9000);
        expect(estimator.positionAt(9000)).not.toBeNull();
    });

    it.each([
        ["緯度が NaN", { latitudeDeg: Number.NaN }],
        ["緯度が範囲外", { latitudeDeg: 90.5 }],
        ["経度が範囲外", { longitudeDeg: -180.5 }],
        ["高度が無限大", { altitudeMslM: Number.POSITIVE_INFINITY }],
        [
            "緯度・経度がともに 0（位置が未確定）",
            { latitudeDeg: 0, longitudeDeg: 0 },
        ],
    ])("使えない位置は捨てる: %s", (_name, overrides) => {
        const estimator = new PositionEstimator();
        expect(estimator.update(position(overrides), 5000)).toBe(false);
        expect(estimator.positionAt(5000)).toBeNull();
    });

    it("速度が有限でなければ、その成分は外挿しない", () => {
        const estimator = new PositionEstimator();
        estimator.update(
            position({ velocityNorthMps: Number.NaN, velocityDownMps: -5 }),
            5000,
        );
        const result = estimator.positionAt(5200);
        expect(result?.latitudeDeg).toBe(35);
        expect(result?.altitudeMslM).toBeCloseTo(101, 9);
    });

    it("順序が入れ替わって届いた古い位置と、重複は捨てる", () => {
        const estimator = new PositionEstimator();
        estimator.update(position({ timeBootMs: 2000, latitudeDeg: 36 }), 5000);
        expect(
            estimator.update(
                position({ timeBootMs: 1900, latitudeDeg: 35 }),
                5010,
            ),
        ).toBe(false);
        expect(
            estimator.update(
                position({ timeBootMs: 2000, latitudeDeg: 35 }),
                5011,
            ),
        ).toBe(false);
        expect(estimator.positionAt(5011)?.latitudeDeg).toBe(36);
    });

    it("極の近くでは経度を外挿しない", () => {
        const estimator = new PositionEstimator();
        estimator.update(
            position({ latitudeDeg: 90, velocityEastMps: 100 }),
            5000,
        );
        expect(estimator.positionAt(5200)?.longitudeDeg).toBe(139);
    });
});
