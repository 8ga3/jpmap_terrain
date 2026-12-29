import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CameraOrientationEstimator } from "../src/gimbal/cameraOrientationEstimator.ts";
import { fromEuler } from "../src/math/quaternion.ts";
import type { AttitudeMessage } from "../src/mavlink/messages.ts";
import { gimbalMessage } from "./gimbalMessage.ts";
import { DEG, direction, forwardOf } from "./quaternionHelpers.ts";

const IN_VEHICLE = 32;
const IN_EARTH = 64;

/** 呼ぶたびに進む time_boot_ms。続けて作った機体姿勢が重複扱いにならないようにする。 */
let attitudeTimeBootMs = 0;

function attitude(
    rollDeg: number,
    pitchDeg: number,
    yawDeg: number,
): AttitudeMessage {
    attitudeTimeBootMs += 100;
    return {
        type: "attitude",
        source: { systemId: 1, componentId: 1 },
        timeBootMs: attitudeTimeBootMs,
        roll: rollDeg * DEG,
        pitch: pitchDeg * DEG,
        yaw: yawDeg * DEG,
        rollSpeed: 0,
        pitchSpeed: 0,
        yawSpeed: 0,
    };
}

/** ヨーだけを持つ北基準のジンバル姿勢。 */
function earthYaw(yawDeg: number, timeBootMs: number, yawRateDeg = 0) {
    return gimbalMessage({
        timeBootMs,
        q: [...fromEuler(0, 0, yawDeg * DEG)],
        angularVelocity: [0, 0, yawRateDeg * DEG],
        flags: IN_EARTH,
    });
}

function expectHeading(
    estimator: CameraOrientationEstimator,
    nowMs: number,
    source: "gimbal" | "vehicle",
    headingDeg: number,
    elevationDeg = 0,
): void {
    const orientation = estimator.orientationAt(nowMs);
    expect(orientation?.source).toBe(source);
    const expected = direction(headingDeg, elevationDeg);
    forwardOf(orientation?.q ?? [1, 0, 0, 0]).forEach((value, i) => {
        expect(value).toBeCloseTo(expected[i], 6);
    });
}

describe("CameraOrientationEstimator", () => {
    let warn: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        vi.spyOn(console, "info").mockImplementation(() => {});
    });
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("機体姿勢もジンバル姿勢もなければ null", () => {
        expect(new CameraOrientationEstimator().orientationAt(0)).toBeNull();
    });

    it("ジンバルのメッセージがなければ、機体姿勢をそのまま使う", () => {
        const estimator = new CameraOrientationEstimator();
        estimator.updateAttitude(attitude(0, 10, 45), 0);
        expectHeading(estimator, 0, "vehicle", 45, 10);
        expect(warn).not.toHaveBeenCalled();
    });

    it("ジンバル姿勢があれば、機体姿勢ではなくジンバル姿勢を使う", () => {
        const estimator = new CameraOrientationEstimator();
        estimator.updateAttitude(attitude(0, 10, 45), 0);
        estimator.updateGimbal(earthYaw(120, 1000), 5000);
        expectHeading(estimator, 5000, "gimbal", 120);
    });

    it("受信からの経過時間ぶん、角速度で外挿する", () => {
        const estimator = new CameraOrientationEstimator();
        estimator.updateGimbal(earthYaw(100, 1000, 50), 5000);
        expectHeading(estimator, 5000, "gimbal", 100);
        expectHeading(estimator, 5100, "gimbal", 105);
        expectHeading(estimator, 5200, "gimbal", 110);
    });

    it("外挿は上限の時間で止め、それ以降は向きを保つ", () => {
        const estimator = new CameraOrientationEstimator({
            maxExtrapolationMs: 200,
            gimbalTimeoutMs: 1000,
        });
        estimator.updateGimbal(earthYaw(100, 1000, 50), 5000);
        expectHeading(estimator, 5200, "gimbal", 110);
        expectHeading(estimator, 5900, "gimbal", 110);
    });

    it("gimbalRollPitchFrame が vehicle なら、機首方位基準のジンバル姿勢に機体のロール・ピッチも掛ける", () => {
        const forward = gimbalMessage({ timeBootMs: 1000, flags: IN_VEHICLE });
        const earth = new CameraOrientationEstimator();
        earth.updateAttitude(attitude(0, -30, 45), 5000);
        earth.updateGimbal(forward, 5000);
        expectHeading(earth, 5000, "gimbal", 45, 0);

        const vehicle = new CameraOrientationEstimator({
            gimbalRollPitchFrame: "vehicle",
        });
        vehicle.updateAttitude(attitude(0, -30, 45), 5000);
        vehicle.updateGimbal(forward, 5000);
        expectHeading(vehicle, 5000, "gimbal", 45, -30);
    });

    it("ジンバル姿勢が一定時間届かなければ機体姿勢へフォールバックし、届けば戻る", () => {
        const estimator = new CameraOrientationEstimator({
            gimbalTimeoutMs: 1000,
        });
        estimator.updateAttitude(attitude(0, 0, 45), 5000);
        estimator.updateGimbal(earthYaw(120, 1000), 5000);
        expectHeading(estimator, 6000, "gimbal", 120);
        expectHeading(estimator, 6001, "vehicle", 45);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][0]).toContain("falling back");

        estimator.updateGimbal(earthYaw(130, 3000), 7000);
        expectHeading(estimator, 7000, "gimbal", 130);
    });

    it("機首方位基準で delta_yaw が不明なら、受信時点の機体姿勢のヨーで変換する", () => {
        const estimator = new CameraOrientationEstimator();
        const relative = (timeBootMs: number) =>
            gimbalMessage({
                timeBootMs,
                q: [...fromEuler(0, -30 * DEG, 10 * DEG)],
                flags: IN_VEHICLE,
            });
        // 機首方位が分からない間は、ジンバル姿勢を使えない。
        expect(estimator.updateGimbal(relative(1000), 0)).toBe(false);
        expect(warn.mock.calls[0][0]).toContain("no vehicle heading");
        expect(estimator.orientationAt(0)).toBeNull();

        estimator.updateAttitude(attitude(0, 0, 90), 10);
        expect(estimator.updateGimbal(relative(1100), 10)).toBe(true);
        expectHeading(estimator, 10, "gimbal", 100, -30);
    });

    it("ヨーを地面に固定したジンバルは、更新の合間に機体が旋回しても動かない", () => {
        // ArduPilot のヨーロック: YAW_LOCK | YAW_IN_VEHICLE_FRAME、角速度と delta_yaw は NaN。
        // 機体は 30°/s で旋回し、ジンバルは北から 120° を向き続ける。
        const estimator = new CameraOrientationEstimator();
        const turning = (yawDeg: number) => ({
            ...attitude(0, 0, yawDeg),
            yawSpeed: 30 * DEG,
        });
        const locked = (relativeYawDeg: number, timeBootMs: number) =>
            gimbalMessage({
                timeBootMs,
                q: [...fromEuler(0, 0, relativeYawDeg * DEG)],
                angularVelocity: [Number.NaN, Number.NaN, Number.NaN],
                flags: 4 | 8 | 16 | IN_VEHICLE,
            });
        estimator.updateAttitude(turning(0), 0);
        estimator.updateGimbal(locked(120, 1000), 0);
        expectHeading(estimator, 150, "gimbal", 120);

        estimator.updateAttitude(turning(6), 200);
        estimator.updateGimbal(locked(114, 1200), 200);
        expectHeading(estimator, 200, "gimbal", 120);
        expectHeading(estimator, 350, "gimbal", 120);
    });

    it("機体に追従するジンバルは、更新の合間も機体の旋回についていく", () => {
        // 機首方位基準で正面（相対ヨー 0）を向き続けるジンバル。機体は 30°/s で旋回。
        const estimator = new CameraOrientationEstimator();
        const turning = (yawDeg: number) => ({
            ...attitude(0, 0, yawDeg),
            yawSpeed: 30 * DEG,
        });
        const follow = (timeBootMs: number) =>
            gimbalMessage({
                timeBootMs,
                angularVelocity: [Number.NaN, Number.NaN, Number.NaN],
                flags: 4 | 8 | IN_VEHICLE,
            });
        estimator.updateAttitude(turning(0), 0);
        estimator.updateGimbal(follow(1000), 0);
        estimator.updateAttitude(turning(6), 200);
        estimator.updateGimbal(follow(1200), 200);
        expectHeading(estimator, 200, "gimbal", 6);
        expectHeading(estimator, 300, "gimbal", 9);
    });

    it("ArduPilot の形式（機首方位基準・delta_yaw と角速度が NaN）を扱える", () => {
        // ROLL_LOCK | PITCH_LOCK | YAW_IN_VEHICLE_FRAME。機体は東向き、ジンバルは 45° 下向き。
        const estimator = new CameraOrientationEstimator();
        estimator.updateAttitude(attitude(0, 0, 90), 0);
        estimator.updateGimbal(
            gimbalMessage({
                source: { systemId: 1, componentId: 1 },
                q: [...fromEuler(0, -45 * DEG, 0)],
                angularVelocity: [Number.NaN, Number.NaN, Number.NaN],
                flags: 4 | 8 | IN_VEHICLE,
                gimbalDeviceId: 1,
            }),
            0,
        );
        expectHeading(estimator, 0, "gimbal", 90, -45);
    });

    it("角速度が不明なら、直前の更新との差から推定して外挿する", () => {
        const estimator = new CameraOrientationEstimator();
        const unknownRate = (yawDeg: number, timeBootMs: number) => ({
            ...earthYaw(yawDeg, timeBootMs),
            angularVelocity: [Number.NaN, Number.NaN, Number.NaN] as [
                number,
                number,
                number,
            ],
        });
        estimator.updateGimbal(unknownRate(100, 1000), 5000);
        // 1 つ目の更新だけでは角速度が分からないので、外挿しない。
        expectHeading(estimator, 5100, "gimbal", 100);

        // 200 ms で 10° 回った = 50°/s。
        estimator.updateGimbal(unknownRate(110, 1200), 5200);
        expectHeading(estimator, 5200, "gimbal", 110);
        expectHeading(estimator, 5300, "gimbal", 115);
    });

    it("同じ time_boot_ms の重複を捨て、推定した角速度を保つ", () => {
        const estimator = new CameraOrientationEstimator();
        const unknownRate = (yawDeg: number, timeBootMs: number) => ({
            ...earthYaw(yawDeg, timeBootMs),
            angularVelocity: [Number.NaN, Number.NaN, Number.NaN] as [
                number,
                number,
                number,
            ],
        });
        estimator.updateGimbal(unknownRate(100, 1000), 5000);
        estimator.updateGimbal(unknownRate(110, 1200), 5200);
        expect(estimator.updateGimbal(unknownRate(110, 1200), 5201)).toBe(
            false,
        );
        expectHeading(estimator, 5300, "gimbal", 115);
    });

    it("推定した角速度での外挿は、更新 1 回ぶんの間隔で止める", () => {
        const estimator = new CameraOrientationEstimator();
        const unknownRate = (yawDeg: number, timeBootMs: number) => ({
            ...earthYaw(yawDeg, timeBootMs),
            angularVelocity: [Number.NaN, Number.NaN, Number.NaN] as [
                number,
                number,
                number,
            ],
        });
        // 100 ms で 90° 動いた（900°/s）。次の更新が遅れても、行き過ぎは 90° まで。
        estimator.updateGimbal(unknownRate(0, 1000), 5000);
        estimator.updateGimbal(unknownRate(90, 1100), 5100);
        expectHeading(estimator, 5150, "gimbal", 135);
        expectHeading(estimator, 5200, "gimbal", 180);
        expectHeading(estimator, 5400, "gimbal", 180);
    });

    it("更新の間隔が短すぎれば、差から角速度を推定しない", () => {
        const estimator = new CameraOrientationEstimator();
        const unknownRate = (yawDeg: number, timeBootMs: number) => ({
            ...earthYaw(yawDeg, timeBootMs),
            angularVelocity: [Number.NaN, Number.NaN, Number.NaN] as [
                number,
                number,
                number,
            ],
        });
        estimator.updateGimbal(unknownRate(100, 1000), 5000);
        estimator.updateGimbal(unknownRate(100.1, 1001), 5001);
        expectHeading(estimator, 5200, "gimbal", 100.1);
    });

    it("順序が入れ替わって届いた古い ATTITUDE を捨てる", () => {
        const estimator = new CameraOrientationEstimator();
        const at = (yawDeg: number, timeBootMs: number) => ({
            ...attitude(0, 0, yawDeg),
            timeBootMs,
        });
        estimator.updateAttitude(at(50, 1020), 0);
        expect(estimator.updateAttitude(at(48, 1000), 5)).toBe(false);
        expect(estimator.updateAttitude(at(50, 1020), 6)).toBe(false);
        expectHeading(estimator, 6, "vehicle", 50);
        expect(estimator.updateAttitude(at(50, 1040), 30)).toBe(true);
        // 大きな巻き戻りと、途絶えたあとの更新は、再起動として受け入れる。
        expect(estimator.updateAttitude(at(10, 100), 50)).toBe(false);
        expect(estimator.updateAttitude(at(10, 100), 4000)).toBe(true);
        estimator.updateAttitude(at(20, 900000), 4010);
        expect(estimator.updateAttitude(at(30, 200), 4020)).toBe(true);
        expectHeading(estimator, 4020, "vehicle", 30);
    });

    it("time_boot_ms を進めない送信元の更新も受け入れ、受信間隔で角速度を推定する", () => {
        const estimator = new CameraOrientationEstimator();
        const unknownRate = (yawDeg: number) => ({
            ...earthYaw(yawDeg, 0),
            angularVelocity: [Number.NaN, Number.NaN, Number.NaN] as [
                number,
                number,
                number,
            ],
        });
        estimator.updateGimbal(unknownRate(100), 5000);
        expect(estimator.updateGimbal(unknownRate(110), 5200)).toBe(true);
        expectHeading(estimator, 5300, "gimbal", 115);

        const at = (yawDeg: number) => ({
            ...attitude(0, 0, yawDeg),
            timeBootMs: 0,
        });
        estimator.updateAttitude(at(10), 6000);
        expect(estimator.updateAttitude(at(20), 6100)).toBe(true);
    });

    it("受信間隔が time_boot_ms の間隔と大きく食い違えば、差から角速度を推定しない", () => {
        const unknownRate = (yawDeg: number, timeBootMs: number) => ({
            ...earthYaw(yawDeg, timeBootMs),
            angularVelocity: [Number.NaN, Number.NaN, Number.NaN] as [
                number,
                number,
                number,
            ],
        });
        // 100 ms 間隔の更新が、まとめて 22 ms 間隔で届いた。
        const batched = new CameraOrientationEstimator();
        batched.updateGimbal(unknownRate(100, 1000), 5000);
        batched.updateGimbal(unknownRate(110, 1100), 5022);
        expectHeading(batched, 5100, "gimbal", 110);

        // 100 ms 間隔の更新が、300 ms 遅れて届いた。
        const delayed = new CameraOrientationEstimator();
        delayed.updateGimbal(unknownRate(100, 1000), 5000);
        delayed.updateGimbal(unknownRate(110, 1100), 5300);
        expectHeading(delayed, 5400, "gimbal", 110);
    });

    it("機体姿勢の外挿を止めたあとは、機首方位の変化率をジンバルの角速度に足さない", () => {
        const estimator = new CameraOrientationEstimator({
            maxExtrapolationMs: 300,
        });
        estimator.updateAttitude(
            { ...attitude(0, 0, 0), yawSpeed: 60 * DEG },
            0,
        );
        // 機体のヨーは 300 ms ぶん（18°）で止まっている。
        estimator.updateGimbal(
            gimbalMessage({ flags: IN_VEHICLE, angularVelocity: [0, 0, 0] }),
            2000,
        );
        expectHeading(estimator, 2000, "gimbal", 18);
        expectHeading(estimator, 2200, "gimbal", 18);
    });

    it("古い time_boot_ms の更新が続いたら、再起動として受け入れる", () => {
        const estimator = new CameraOrientationEstimator();
        const unknownRate = (yawDeg: number, timeBootMs: number) => ({
            ...earthYaw(yawDeg, timeBootMs),
            angularVelocity: [Number.NaN, Number.NaN, Number.NaN] as [
                number,
                number,
                number,
            ],
        });
        // 起動 4 秒で再起動し、time_boot_ms が 300 から数え直しになった。
        estimator.updateGimbal(unknownRate(120, 4000), 0);
        expect(estimator.updateGimbal(unknownRate(40, 300), 100)).toBe(false);
        expect(estimator.updateGimbal(unknownRate(40, 400), 200)).toBe(false);
        expect(estimator.updateGimbal(unknownRate(40, 500), 300)).toBe(true);
        // 再起動前の更新との差からは、角速度を推定しない。
        expectHeading(estimator, 400, "gimbal", 40);

        const at = (yawDeg: number, timeBootMs: number) => ({
            ...attitude(0, 0, yawDeg),
            timeBootMs,
        });
        estimator.updateAttitude(at(10, 4000), 1000);
        expect(estimator.updateAttitude(at(20, 300), 1100)).toBe(false);
        expect(estimator.updateAttitude(at(20, 400), 1200)).toBe(false);
        expect(estimator.updateAttitude(at(20, 500), 1300)).toBe(true);
    });

    it("入れ替わって届いた古い更新 1 つでは、再起動とみなさない", () => {
        const estimator = new CameraOrientationEstimator();
        estimator.updateGimbal(earthYaw(100, 1000), 0);
        expect(estimator.updateGimbal(earthYaw(90, 900), 10)).toBe(false);
        expect(estimator.updateGimbal(earthYaw(101, 1100), 100)).toBe(true);
        expect(estimator.updateGimbal(earthYaw(90, 950), 110)).toBe(false);
        expect(estimator.updateGimbal(earthYaw(90, 960), 120)).toBe(false);
        expectHeading(estimator, 120, "gimbal", 101);
    });

    it("角速度を推定できないとき、機体に追従するジンバルは機体の旋回で外挿する", () => {
        // ArduPilot の追従モード。更新がまとめて届き、差からは角速度を推定できない。
        const estimator = new CameraOrientationEstimator();
        const follow = (timeBootMs: number) =>
            gimbalMessage({
                timeBootMs,
                angularVelocity: [Number.NaN, Number.NaN, Number.NaN],
                flags: 4 | 8 | IN_VEHICLE,
            });
        estimator.updateAttitude(
            { ...attitude(0, 0, 0), yawSpeed: 30 * DEG },
            0,
        );
        estimator.updateGimbal(follow(1000), 0);
        expectHeading(estimator, 100, "gimbal", 3);
        estimator.updateGimbal(follow(1100), 102);
        estimator.updateGimbal(follow(1200), 104);
        expectHeading(estimator, 204, "gimbal", 30 * 0.104 + 3);
    });

    it("ATTITUDE の角速度が一部でも不明なら、機首方位の変化率を使わない", () => {
        const estimator = new CameraOrientationEstimator();
        estimator.updateAttitude(
            {
                ...attitude(0, 0, 0),
                rollSpeed: Number.NaN,
                yawSpeed: 30 * DEG,
            },
            0,
        );
        estimator.updateGimbal(
            gimbalMessage({ flags: IN_VEHICLE, angularVelocity: [0, 0, 0] }),
            0,
        );
        expectHeading(estimator, 200, "gimbal", 0);
    });

    it("2 Hz の配信でも、差から角速度を推定する", () => {
        const estimator = new CameraOrientationEstimator();
        const unknownRate = (yawDeg: number, timeBootMs: number) => ({
            ...earthYaw(yawDeg, timeBootMs),
            angularVelocity: [Number.NaN, Number.NaN, Number.NaN] as [
                number,
                number,
                number,
            ],
        });
        estimator.updateGimbal(unknownRate(100, 1000), 5000);
        estimator.updateGimbal(unknownRate(110, 1505), 5505);
        expectHeading(estimator, 5605, "gimbal", 110 + 10 / 5.05);
    });

    it("再起動で time_boot_ms が巻き戻った更新では、外挿の時間が負にならない", () => {
        const estimator = new CameraOrientationEstimator();
        const unknownRate = (yawDeg: number, timeBootMs: number) => ({
            ...earthYaw(yawDeg, timeBootMs),
            angularVelocity: [Number.NaN, Number.NaN, Number.NaN] as [
                number,
                number,
                number,
            ],
        });
        estimator.updateGimbal(unknownRate(100, 60000), 5000);
        expect(estimator.updateGimbal(unknownRate(40, 500), 5100)).toBe(true);
        expectHeading(estimator, 5200, "gimbal", 40);
    });

    it("更新の間隔が空きすぎていれば、差から角速度を推定しない", () => {
        const unknownRate = (yawDeg: number, timeBootMs: number) => ({
            ...earthYaw(yawDeg, timeBootMs),
            angularVelocity: [Number.NaN, Number.NaN, Number.NaN] as [
                number,
                number,
                number,
            ],
        });
        const slow = new CameraOrientationEstimator({ gimbalTimeoutMs: 3000 });
        slow.updateGimbal(unknownRate(100, 1000), 5000);
        slow.updateGimbal(unknownRate(110, 2500), 6500);
        expectHeading(slow, 6600, "gimbal", 110);
    });

    it("送信元が角速度を報告していれば、差からの推定ではなく報告値を使う", () => {
        const estimator = new CameraOrientationEstimator();
        estimator.updateGimbal(earthYaw(100, 1000, 0), 5000);
        estimator.updateGimbal(earthYaw(110, 1200, 0), 5200);
        expectHeading(estimator, 5300, "gimbal", 110);
    });

    it("機体姿勢を ATTITUDE の角速度（機体軸まわり）で外挿する", () => {
        const estimator = new CameraOrientationEstimator();
        estimator.updateAttitude(
            { ...attitude(0, 0, 45), yawSpeed: 20 * DEG },
            1000,
        );
        expectHeading(estimator, 1000, "vehicle", 45);
        expectHeading(estimator, 1100, "vehicle", 47);

        // 右へ 90° ロールした機体の pitchSpeed は、機首を右（東）へ向ける。
        estimator.updateAttitude(
            { ...attitude(90, 0, 0), pitchSpeed: 20 * DEG },
            2000,
        );
        expectHeading(estimator, 2100, "vehicle", 2);
    });

    it("機首方位基準のジンバルは、受信時点まで外挿した機体のヨーで北基準へ変換する", () => {
        const estimator = new CameraOrientationEstimator();
        estimator.updateAttitude(
            { ...attitude(0, 0, 90), yawSpeed: 30 * DEG },
            0,
        );
        // 受信（100 ms 後）の時点で、機体のヨーは 93° まで進んでいる。
        estimator.updateGimbal(
            gimbalMessage({
                q: [...fromEuler(0, 0, 10 * DEG)],
                flags: IN_VEHICLE,
            }),
            100,
        );
        expectHeading(estimator, 100, "gimbal", 103);
    });

    it("角度が有限でない ATTITUDE を捨てる", () => {
        const estimator = new CameraOrientationEstimator();
        estimator.updateAttitude(attitude(0, 0, 45), 0);
        expect(estimator.updateAttitude(attitude(0, 0, Number.NaN), 10)).toBe(
            false,
        );
        expectHeading(estimator, 10, "vehicle", 45);
    });

    it("機体姿勢が一定時間届かなければ、向きを未定にする", () => {
        const estimator = new CameraOrientationEstimator({
            attitudeTimeoutMs: 3000,
        });
        estimator.updateAttitude(attitude(0, 0, 45), 0);
        expectHeading(estimator, 3000, "vehicle", 45);
        expect(estimator.orientationAt(3001)).toBeNull();

        // 機首方位基準のジンバルは、機首方位が古くなったら使わない。
        expect(
            estimator.updateGimbal(
                gimbalMessage({ timeBootMs: 9000, flags: IN_VEHICLE }),
                3500,
            ),
        ).toBe(false);
        expect(estimator.orientationAt(3500)).toBeNull();
        // 北基準のジンバルは、機体姿勢がなくても使える。
        estimator.updateGimbal(earthYaw(120, 9100), 3600);
        expectHeading(estimator, 3600, "gimbal", 120);
    });

    it("途絶えたあとに届いた更新は、time_boot_ms が少し巻き戻っていても受け入れる", () => {
        const estimator = new CameraOrientationEstimator({
            gimbalTimeoutMs: 1000,
        });
        estimator.updateGimbal(earthYaw(120, 6000), 0);
        expect(estimator.updateGimbal(earthYaw(90, 1500), 2000)).toBe(true);
        expectHeading(estimator, 2000, "gimbal", 90);
    });

    it("両方のフラグが立った更新を捨て、続く間は 1 回だけ警告する", () => {
        const estimator = new CameraOrientationEstimator();
        estimator.updateAttitude(attitude(0, 0, 45), 0);
        estimator.updateGimbal(earthYaw(120, 1000), 0);
        const invalid = gimbalMessage({
            timeBootMs: 1100,
            q: [...fromEuler(0, 0, 10 * DEG)],
            flags: IN_VEHICLE | IN_EARTH,
        });
        expect(estimator.updateGimbal(invalid, 100)).toBe(false);
        expect(estimator.updateGimbal(invalid, 200)).toBe(false);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][0]).toContain("YAW_IN_VEHICLE_FRAME");
        // 捨てた更新は反映されず、前の姿勢のまま。
        expectHeading(estimator, 200, "gimbal", 120);

        // 正常な更新を挟むと、次の不正な更新でもう一度警告する。
        expect(estimator.updateGimbal(earthYaw(120, 1200), 300)).toBe(true);
        estimator.updateGimbal(invalid, 400);
        expect(warn).toHaveBeenCalledTimes(2);
    });

    it("順序が入れ替わって届いた古い更新を捨てる", () => {
        const estimator = new CameraOrientationEstimator();
        estimator.updateGimbal(earthYaw(120, 2000), 0);
        expect(estimator.updateGimbal(earthYaw(90, 1900), 10)).toBe(false);
        expectHeading(estimator, 10, "gimbal", 120);
    });

    it("time_boot_ms が大きく巻き戻った更新は、再起動として受け入れる", () => {
        const estimator = new CameraOrientationEstimator();
        estimator.updateGimbal(earthYaw(120, 600000), 0);
        expect(estimator.updateGimbal(earthYaw(90, 500), 10)).toBe(true);
        expectHeading(estimator, 10, "gimbal", 90);
    });

    it("failure_flags は変化したときだけ警告し、描画は続ける", () => {
        const estimator = new CameraOrientationEstimator();
        const failing = (timeBootMs: number, failureFlags: number) => ({
            ...earthYaw(120, timeBootMs),
            failureFlags,
        });
        expect(estimator.updateGimbal(failing(1000, 0x20), 0)).toBe(true);
        estimator.updateGimbal(failing(1100, 0x20), 100);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][0]).toContain("0x20");
        expectHeading(estimator, 100, "gimbal", 120);

        estimator.updateGimbal(failing(1200, 0), 200);
        expect(warn).toHaveBeenCalledTimes(1);
        estimator.updateGimbal(failing(1300, 0x40), 300);
        expect(warn).toHaveBeenCalledTimes(2);
    });

    it("RETRACT / NEUTRAL は立ったときだけ警告し、描画は続ける", () => {
        const estimator = new CameraOrientationEstimator();
        const withFlags = (timeBootMs: number, flags: number) => ({
            ...earthYaw(120, timeBootMs),
            flags: IN_EARTH | flags,
        });
        expect(estimator.updateGimbal(withFlags(1000, 1), 0)).toBe(true);
        estimator.updateGimbal(withFlags(1100, 1), 100);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][0]).toContain("RETRACT");
        expectHeading(estimator, 100, "gimbal", 120);

        estimator.updateGimbal(withFlags(1200, 0), 200);
        expect(warn).toHaveBeenCalledTimes(1);
        estimator.updateGimbal(withFlags(1300, 2), 300);
        expect(warn.mock.calls[1][0]).toContain("NEUTRAL");
    });
});
