import { describe, expect, it } from "vitest";
import {
    extrapolate,
    resolveGimbalAttitude,
    type VehicleAttitude,
    type VehicleHeading,
} from "../src/gimbal/gimbalOrientation.ts";
import { resolveYawFrame } from "../src/gimbal/yawFrame.ts";
import { fromEuler } from "../src/math/quaternion.ts";
import type { GimbalDeviceAttitudeMessage } from "../src/mavlink/messages.ts";
import { gimbalMessage } from "./gimbalMessage.ts";
import { DEG, direction, downOf, forwardOf } from "./quaternionHelpers.ts";

const YAW_LOCK = 16;
const IN_VEHICLE = 32;
const IN_EARTH = 64;

const heading = (yawDeg: number, yawRateDeg = 0): VehicleHeading => ({
    yaw: yawDeg * DEG,
    yawRate: yawRateDeg * DEG,
});

/** メッセージを北基準へ変換し、`elapsedSec` 秒後の姿勢を求める。 */
function orientationAt(
    overrides: Partial<GimbalDeviceAttitudeMessage>,
    elapsedSec: number,
    vehicle: VehicleHeading | null,
) {
    const result = resolveGimbalAttitude(gimbalMessage(overrides), vehicle);
    if (!result.ok) throw new Error(`rejected: ${result.reason}`);
    const { q, angularVelocity } = result.sample;
    return extrapolate(q, angularVelocity ?? [0, 0, 0], elapsedSec);
}

const forwardAt = (
    overrides: Partial<GimbalDeviceAttitudeMessage>,
    elapsedSec: number,
    vehicle: VehicleHeading | null,
) => forwardOf(orientationAt(overrides, elapsedSec, vehicle));

function expectDirection(
    actual: readonly number[] | null,
    headingDeg: number,
    elevationDeg: number,
): void {
    expect(actual).not.toBeNull();
    const expected = direction(headingDeg, elevationDeg);
    actual?.forEach((value, i) => {
        expect(value).toBeCloseTo(expected[i], 6);
    });
}

describe("resolveYawFrame", () => {
    it.each([
        ["YAW_IN_EARTH_FRAME", IN_EARTH, "earth", true, false],
        [
            "YAW_IN_EARTH_FRAME + YAW_LOCK",
            IN_EARTH | YAW_LOCK,
            "earth",
            true,
            true,
        ],
        ["YAW_IN_VEHICLE_FRAME", IN_VEHICLE, "vehicle", true, false],
        [
            "YAW_IN_VEHICLE_FRAME + YAW_LOCK",
            IN_VEHICLE | YAW_LOCK,
            "vehicle",
            true,
            true,
        ],
        ["フラグなし + YAW_LOCK", YAW_LOCK, "earth", false, true],
        ["フラグなし", 0, "vehicle", false, false],
        ["関係ないフラグだけ", 1 | 2 | 4 | 8 | 128, "vehicle", false, false],
    ])("%s", (_name, flags, frame, useDeltaYaw, yawLock) => {
        expect(resolveYawFrame(flags)).toEqual({
            frame,
            useDeltaYaw,
            yawLock,
        });
    });

    it("両方のフラグが立っていれば null（仕様違反）", () => {
        expect(resolveYawFrame(IN_VEHICLE | IN_EARTH)).toBeNull();
    });
});

describe("resolveGimbalAttitude: 検証", () => {
    it("両方のフラグが立った更新を捨てる", () => {
        expect(
            resolveGimbalAttitude(
                gimbalMessage({ flags: IN_VEHICLE | IN_EARTH }),
                heading(0),
            ),
        ).toEqual({ ok: false, reason: "conflictingYawFrameFlags" });
    });

    it.each([
        ["長さ 0", [0, 0, 0, 0]],
        ["NaN を含む", [1, Number.NaN, 0, 0]],
    ] as const)("クォータニオンが不正（%s）な更新を捨てる", (_name, q) => {
        expect(
            resolveGimbalAttitude(gimbalMessage({ q: [...q] }), null),
        ).toEqual({ ok: false, reason: "invalidQuaternion" });
    });

    it("機首方位基準で機首方位が分からない更新を捨てる", () => {
        expect(
            resolveGimbalAttitude(gimbalMessage({ flags: IN_VEHICLE }), null),
        ).toEqual({ ok: false, reason: "unknownHeading" });
    });

    it("クォータニオンを正規化する", () => {
        const result = resolveGimbalAttitude(
            gimbalMessage({ q: [2, 0, 0, 0] }),
            null,
        );
        expect(result).toMatchObject({ ok: true, sample: { q: [1, 0, 0, 0] } });
    });

    it("角速度が全軸不明（NaN）なら null、一部だけ不明ならその軸を 0 にする", () => {
        const unknown = resolveGimbalAttitude(
            gimbalMessage({
                angularVelocity: [Number.NaN, Number.NaN, Number.NaN],
            }),
            null,
        );
        expect(unknown).toMatchObject({
            ok: true,
            sample: { angularVelocity: null },
        });
        const partial = resolveGimbalAttitude(
            gimbalMessage({ angularVelocity: [Number.NaN, 0.5, Number.NaN] }),
            null,
        );
        expect(partial).toMatchObject({
            ok: true,
            sample: { angularVelocity: [0, 0.5, 0] },
        });
    });
});

describe("resolveGimbalAttitude: 基準フレームの解決", () => {
    const q = fromEuler(0, -45 * DEG, 30 * DEG);

    it("北基準（YAW_IN_EARTH_FRAME）はそのまま使う", () => {
        const forward = forwardAt(
            { q: [...q], flags: IN_EARTH, deltaYaw: 60 * DEG },
            0,
            heading(100),
        );
        expectDirection(forward, 30, -45);
    });

    it("機首方位基準（YAW_IN_VEHICLE_FRAME）は delta_yaw で北基準へ変換する", () => {
        const forward = forwardAt(
            { q: [...q], flags: IN_VEHICLE, deltaYaw: 60 * DEG },
            0,
            heading(100),
        );
        expectDirection(forward, 90, -45);
    });

    it("変換してもロールとピッチは変わらない", () => {
        const earth = orientationAt(
            {
                q: [...fromEuler(90 * DEG, 0, 0)],
                flags: IN_VEHICLE,
                deltaYaw: 90 * DEG,
            },
            0,
            null,
        );
        // 東向きで右へ 90° ロール: 下方向は北を向く。
        expectDirection(forwardOf(earth), 90, 0);
        expectDirection(downOf(earth), 0, 0);
    });

    it("delta_yaw が NaN なら機体姿勢のヨーで代用する", () => {
        const forward = forwardAt(
            { q: [...q], flags: IN_VEHICLE, deltaYaw: Number.NaN },
            0,
            heading(100),
        );
        expectDirection(forward, 130, -45);
    });

    it("フラグなし + YAW_LOCK は北基準として扱う", () => {
        const forward = forwardAt(
            { q: [...q], flags: YAW_LOCK, deltaYaw: 60 * DEG },
            0,
            heading(100),
        );
        expectDirection(forward, 30, -45);
    });

    it("フラグなしは機首方位基準として扱い、delta_yaw を無視して機体姿勢のヨーを使う", () => {
        const forward = forwardAt(
            {
                q: [...q],
                flags: 0,
                angularVelocity: [0, 0, 0],
                deltaYaw: 60 * DEG,
                deltaYawVelocity: 5,
            },
            0.1,
            heading(100),
        );
        expectDirection(forward, 130, -45);
    });
});

describe("resolveGimbalAttitude: 角速度が分からないときのヨーの変化率", () => {
    const unknown = {
        angularVelocity: [Number.NaN, Number.NaN, Number.NaN],
    } as const;
    const fallbackOf = (flags: number) => {
        const result = resolveGimbalAttitude(
            gimbalMessage({
                ...unknown,
                angularVelocity: [...unknown.angularVelocity],
                flags,
            }),
            heading(90, 30),
        );
        if (!result.ok) throw new Error(`rejected: ${result.reason}`);
        return result.sample.fallbackYawRate;
    };

    it("機体に追従するジンバル（機首方位基準・ヨーロックなし）は機首方位の変化率", () => {
        expect(fallbackOf(IN_VEHICLE)).toBeCloseTo(30 * DEG, 9);
        expect(fallbackOf(0)).toBeCloseTo(30 * DEG, 9);
    });

    it("ヨーを地面に固定したジンバルと、北基準のジンバルは 0", () => {
        expect(fallbackOf(IN_VEHICLE | YAW_LOCK)).toBe(0);
        expect(fallbackOf(IN_EARTH)).toBe(0);
        expect(fallbackOf(YAW_LOCK)).toBe(0);
    });
});

describe("角速度と外挿", () => {
    it("ヨーの角速度で外挿する", () => {
        const forward = forwardAt(
            {
                q: [...fromEuler(0, 0, 30 * DEG)],
                angularVelocity: [0, 0, 20 * DEG],
            },
            0.5,
            null,
        );
        expectDirection(forward, 40, 0);
    });

    it("ピッチの角速度で外挿する", () => {
        const forward = forwardAt(
            { angularVelocity: [0, -30 * DEG, 0] },
            0.1,
            null,
        );
        expectDirection(forward, 0, -3);
    });

    it("機首方位基準の角速度は、機首方位のぶんだけ軸を回す", () => {
        // 機体は東向き。機首方位基準の y 軸（機体の右 = 南）まわりのピッチ上げは、
        // 東を向いたまま上を向く動きになる。
        const forward = forwardAt(
            {
                flags: IN_VEHICLE,
                angularVelocity: [0, 30 * DEG, 0],
                deltaYaw: 90 * DEG,
                deltaYawVelocity: 0,
            },
            0.1,
            null,
        );
        expectDirection(forward, 90, 3);
    });

    it("機首方位基準の角速度に、機首方位の変化率（delta_yaw_velocity）を足す", () => {
        // 機首方位基準でヨー 20°/s、機体は 10°/s で旋回: 0.5 秒後は 90 + 10 + 5 = 105°。
        const forward = forwardAt(
            {
                flags: IN_VEHICLE,
                angularVelocity: [0, 0, 20 * DEG],
                deltaYaw: 90 * DEG,
                deltaYawVelocity: 10 * DEG,
            },
            0.5,
            heading(0, 99),
        );
        expectDirection(forward, 105, 0);
    });

    it("delta_yaw_velocity が使えなければ、機体姿勢から求めた変化率を足す", () => {
        const withVehicle = forwardAt(
            {
                flags: IN_VEHICLE,
                angularVelocity: [0, 0, 0],
                deltaYaw: 60 * DEG,
                deltaYawVelocity: Number.NaN,
            },
            0.5,
            heading(0, 40),
        );
        expectDirection(withVehicle, 80, 0);

        const withoutVehicle = forwardAt(
            {
                flags: IN_VEHICLE,
                angularVelocity: [0, 0, 0],
                deltaYaw: 60 * DEG,
                deltaYawVelocity: Number.NaN,
            },
            0.5,
            null,
        );
        expectDirection(withoutVehicle, 60, 0);
    });
});

describe("resolveGimbalAttitude: ロール・ピッチが機体基準のジンバル", () => {
    const vehicleAttitude = (
        rollDeg: number,
        pitchDeg: number,
        yawDeg: number,
        angularVelocity: [number, number, number] = [0, 0, 0],
    ): VehicleAttitude => ({
        q: fromEuler(rollDeg * DEG, pitchDeg * DEG, yawDeg * DEG),
        angularVelocity,
    });
    const resolve = (
        overrides: Partial<GimbalDeviceAttitudeMessage>,
        attitude: VehicleAttitude | null,
        vehicle: VehicleHeading | null = heading(0),
    ) =>
        resolveGimbalAttitude(
            gimbalMessage({ flags: IN_VEHICLE, ...overrides }),
            vehicle,
            { rollPitchFrame: "vehicle", vehicleAttitude: attitude },
        );
    const sampleOf = (...args: Parameters<typeof resolve>) => {
        const result = resolve(...args);
        if (!result.ok) throw new Error(`rejected: ${result.reason}`);
        return result.sample;
    };

    it("正面を向いたジンバルは、機体のピッチと機首方位に従う", () => {
        const { q } = sampleOf({}, vehicleAttitude(0, -30, 45));
        expectDirection(forwardOf(q), 45, -30);
    });

    it("右を向いたジンバルは、機体のロールのぶんだけ視線が下がる", () => {
        const { q } = sampleOf(
            { q: [...fromEuler(0, 0, 90 * DEG)] },
            vehicleAttitude(20, 0, 0),
        );
        expectDirection(forwardOf(q), 90, -20);
    });

    it("機体が水平なら、水平基準として扱った結果と同じになる", () => {
        const message: Partial<GimbalDeviceAttitudeMessage> = {
            flags: IN_VEHICLE,
            q: [...fromEuler(0, -30 * DEG, 60 * DEG)],
        };
        const { q } = sampleOf(message, vehicleAttitude(0, 0, 100));
        expectDirection(forwardOf(q), 160, -30);
        expectDirection(forwardAt(message, 0, heading(100)), 160, -30);
    });

    it("delta_yaw は使わず、機体姿勢を使う", () => {
        const { q } = sampleOf(
            { deltaYaw: 90 * DEG },
            vehicleAttitude(0, 0, 10),
        );
        expectDirection(forwardOf(q), 10, 0);
    });

    it("機体姿勢が分からなければ使えない", () => {
        expect(resolve({}, null)).toEqual({
            ok: false,
            reason: "unknownHeading",
        });
    });

    it("ヨーが北基準で届く更新には適用しない", () => {
        const { q } = sampleOf(
            { flags: IN_EARTH, q: [...fromEuler(0, 0, 120 * DEG)] },
            vehicleAttitude(0, -30, 45),
        );
        expectDirection(forwardOf(q), 120, 0);
    });

    it("角速度は機体の軸から NED の軸へ回し、機体の角速度を足す", () => {
        // 機首が東向き: 機体の x 軸（前）は NED の東
        const { angularVelocity } = sampleOf(
            { angularVelocity: [1, 0, 0] },
            vehicleAttitude(0, 0, 90, [0, 0, 0.5]),
        );
        expect(angularVelocity?.[0]).toBeCloseTo(0, 9);
        expect(angularVelocity?.[1]).toBeCloseTo(1, 9);
        expect(angularVelocity?.[2]).toBeCloseTo(0.5, 9);
    });

    it("角速度が分からないときのヨーの変化率は、水平基準のジンバルと同じ", () => {
        const unknown: [number, number, number] = [NaN, NaN, NaN];
        const attitude = vehicleAttitude(0, 0, 90);
        const follow = sampleOf(
            { angularVelocity: unknown },
            attitude,
            heading(90, 30),
        );
        expect(follow.angularVelocity).toBeNull();
        expect(follow.fallbackYawRate).toBeCloseTo(30 * DEG, 9);
        const lock = sampleOf(
            { angularVelocity: unknown, flags: IN_VEHICLE | YAW_LOCK },
            attitude,
            heading(90, 30),
        );
        expect(lock.fallbackYawRate).toBe(0);
    });
});
