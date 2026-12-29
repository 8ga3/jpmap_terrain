import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
    AttitudeMessage,
    GimbalDeviceAttitudeMessage,
} from "../src/mavlink/messages.ts";
import { SourceFilter } from "../src/mavlink/sourceFilter.ts";

function attitude(systemId: number, componentId = 1): AttitudeMessage {
    return {
        type: "attitude",
        source: { systemId, componentId },
        timeBootMs: 0,
        roll: 0,
        pitch: 0,
        yaw: 0,
        rollSpeed: 0,
        pitchSpeed: 0,
        yawSpeed: 0,
    };
}

function gimbal(
    systemId: number,
    componentId: number,
    gimbalDeviceId: number,
): GimbalDeviceAttitudeMessage {
    return {
        type: "gimbalDeviceAttitude",
        source: { systemId, componentId },
        timeBootMs: 0,
        q: [1, 0, 0, 0],
        angularVelocity: [0, 0, 0],
        flags: 0,
        failureFlags: 0,
        deltaYaw: 0,
        deltaYawVelocity: 0,
        gimbalDeviceId,
    };
}

describe("SourceFilter", () => {
    beforeEach(() => {
        vi.spyOn(console, "info").mockImplementation(() => {});
    });
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("指定がなければ最初に受信した機体に固定する", () => {
        const filter = new SourceFilter();
        expect(filter.accept(attitude(2))).toBe(true);
        expect(filter.accept(attitude(1))).toBe(false);
        expect(filter.accept(attitude(2))).toBe(true);
        expect(filter.systemId).toBe(2);
    });

    it("system ID を指定すると、その機体だけを通す", () => {
        const filter = new SourceFilter({ systemId: 1 });
        expect(filter.accept(attitude(2))).toBe(false);
        expect(filter.accept(attitude(1))).toBe(true);
    });

    it("機体の位置・姿勢は autopilot（component 1）からだけ受け取る", () => {
        const filter = new SourceFilter();
        expect(filter.accept(attitude(1, 154))).toBe(false);
        expect(filter.systemId).toBeNull();
        expect(filter.accept(attitude(1, 1))).toBe(true);
        expect(filter.accept(attitude(1, 191))).toBe(false);
    });

    it("機体の component ID を指定できる", () => {
        const filter = new SourceFilter({ vehicleComponentId: 2 });
        expect(filter.accept(attitude(1, 1))).toBe(false);
        expect(filter.accept(attitude(1, 2))).toBe(true);
    });

    it("指定がなければ最初に受信したジンバルに固定する", () => {
        const filter = new SourceFilter();
        filter.accept(attitude(1));
        expect(filter.accept(gimbal(1, 1, 1))).toBe(true);
        expect(filter.accept(gimbal(1, 1, 2))).toBe(false);
        expect(filter.accept(gimbal(1, 154, 0))).toBe(false);
        expect(filter.accept(gimbal(1, 1, 1))).toBe(true);
        expect(filter.gimbal).toEqual({
            systemId: 1,
            componentId: 1,
            gimbalDeviceId: 1,
        });
    });

    it("機体が決まる前のジンバルは通さず、機体の固定にも使わない", () => {
        const filter = new SourceFilter({ gimbalComponentId: 154 });
        expect(filter.accept(gimbal(2, 200, 0))).toBe(false);
        expect(filter.accept(gimbal(2, 154, 0))).toBe(false);
        expect(filter.systemId).toBeNull();
        expect(filter.accept(attitude(1))).toBe(true);
        expect(filter.accept(gimbal(1, 154, 0))).toBe(true);
    });

    it("system ID を指定していれば、機体より先に届いたジンバルも通す", () => {
        const filter = new SourceFilter({ systemId: 1 });
        expect(filter.accept(gimbal(1, 154, 0))).toBe(true);
    });

    it("別の機体のジンバルを通さない", () => {
        const filter = new SourceFilter();
        filter.accept(attitude(1));
        expect(filter.accept(gimbal(2, 154, 0))).toBe(false);
        expect(filter.gimbal).toBeNull();
    });

    it("component ID と gimbal_device_id の指定に合うジンバルだけを通す", () => {
        const filter = new SourceFilter({
            gimbalComponentId: 1,
            gimbalDeviceId: 2,
        });
        filter.accept(attitude(1));
        expect(filter.accept(gimbal(1, 1, 1))).toBe(false);
        expect(filter.accept(gimbal(1, 154, 2))).toBe(false);
        expect(filter.accept(gimbal(1, 1, 2))).toBe(true);
    });

    it("gimbal_device_id だけ指定した場合、最初に合った component に固定する", () => {
        const filter = new SourceFilter({ gimbalDeviceId: 0 });
        filter.accept(attitude(1));
        expect(filter.accept(gimbal(1, 154, 0))).toBe(true);
        expect(filter.accept(gimbal(1, 155, 0))).toBe(false);
    });
});
