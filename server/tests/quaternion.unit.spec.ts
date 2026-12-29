import { describe, expect, it } from "vitest";
import {
    conjugate,
    fromEuler,
    fromRotationVector,
    fromYaw,
    IDENTITY,
    multiply,
    normalize,
    toRotationVector,
    yawOf,
} from "../src/math/quaternion.ts";
import {
    DEG,
    direction,
    downOf,
    forwardOf,
    rotate,
} from "./quaternionHelpers.ts";

function expectVector(
    actual: readonly number[],
    expected: readonly number[],
): void {
    actual.forEach((value, i) => {
        expect(value).toBeCloseTo(expected[i], 6);
    });
}

describe("quaternion", () => {
    it("fromYaw: 正のヨーで前方向が北から東へ回る", () => {
        expectVector(forwardOf(fromYaw(90 * DEG)), [0, 1, 0]);
    });

    it("fromEuler: 正のピッチで機首が上がる（NED では z が負）", () => {
        expectVector(forwardOf(fromEuler(0, 30 * DEG, 0)), direction(0, 30));
    });

    it("fromEuler: 正のロールで右に傾く（下方向が左へ振れる）", () => {
        // 右へ 90° ロールすると、機体の下方向は西（-y）を向く。
        expectVector(downOf(fromEuler(90 * DEG, 0, 0)), [0, -1, 0]);
    });

    it("fromEuler: ヨー → ピッチ → ロールの順に回す", () => {
        const q = fromEuler(20 * DEG, -40 * DEG, 130 * DEG);
        expectVector(forwardOf(q), direction(130, -40));
        const composed = multiply(
            fromYaw(130 * DEG),
            multiply(fromEuler(0, -40 * DEG, 0), fromEuler(20 * DEG, 0, 0)),
        );
        expectVector(q, composed);
    });

    it("multiply(a, b): b のあとに、基準フレームの軸まわりで a を掛ける", () => {
        // 機首を 30° 上げてから北基準で 90° 回すと、東向きで 30° 上を向く。
        const q = multiply(fromYaw(90 * DEG), fromEuler(0, 30 * DEG, 0));
        expectVector(forwardOf(q), direction(90, 30));
    });

    it("fromRotationVector: 軸と角度から作る", () => {
        expectVector(fromRotationVector(0, 0, 90 * DEG), fromYaw(90 * DEG));
        expectVector(
            fromRotationVector(0, 30 * DEG, 0),
            fromEuler(0, 30 * DEG, 0),
        );
        expect(fromRotationVector(0, 0, 0)).toEqual(IDENTITY);
        expectVector(
            rotate(fromRotationVector(Math.PI, 0, 0), [0, 1, 0]),
            [0, -1, 0],
        );
    });

    it("conjugate: 逆回転になる", () => {
        const q = fromEuler(20 * DEG, -40 * DEG, 130 * DEG);
        expectVector(multiply(q, conjugate(q)), IDENTITY);
    });

    it("yawOf: fromEuler のヨーを取り出す", () => {
        expect(yawOf(fromEuler(20 * DEG, -40 * DEG, 130 * DEG))).toBeCloseTo(
            130 * DEG,
            9,
        );
        expect(yawOf(fromEuler(0, 0, -170 * DEG))).toBeCloseTo(-170 * DEG, 9);
    });

    it("toRotationVector: fromRotationVector の逆で、最短の向きを返す", () => {
        expectVector(
            toRotationVector(fromRotationVector(0.1, -0.2, 0.3)),
            [0.1, -0.2, 0.3],
        );
        expect(toRotationVector(IDENTITY)).toEqual([0, 0, 0]);
        // -q は q と同じ回転。270° の回転は、逆向きの 90° として返す。
        const q = fromYaw(270 * DEG);
        expectVector(toRotationVector(q), [0, 0, -90 * DEG]);
        expectVector(toRotationVector([-q[0], -q[1], -q[2], -q[3]]), [
            0,
            0,
            -90 * DEG,
        ]);
    });

    it("normalize: 長さ 1 にする。不正な値は null", () => {
        expectVector(normalize([2, 0, 0, 0]) ?? [], [1, 0, 0, 0]);
        expect(normalize([0, 0, 0, 0])).toBeNull();
        expect(normalize([Number.NaN, 0, 0, 1])).toBeNull();
    });
});
