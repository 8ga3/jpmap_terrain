import { describe, expect, it } from "vitest";
import { parseConfig } from "../src/config.ts";

describe("parseConfig", () => {
    it("既定値は localhost の UDP 14550", () => {
        expect(parseConfig({})).toEqual({
            transport: "udp",
            host: "127.0.0.1",
            port: 14550,
            filter: {
                systemId: undefined,
                vehicleComponentId: undefined,
                gimbalComponentId: undefined,
                gimbalDeviceId: undefined,
            },
            gimbalTimeoutMs: 1000,
            gimbalRollPitchFrame: "earth",
            stream: {
                host: "127.0.0.1",
                port: 18765,
                rateHz: 30,
                allowedOrigins: [],
            },
        });
    });

    it("TCP の既定ポートは 5760", () => {
        expect(parseConfig({ FPV_MAVLINK_TRANSPORT: "tcp" })).toMatchObject({
            transport: "tcp",
            port: 5760,
        });
    });

    it("環境変数の指定を反映する", () => {
        expect(
            parseConfig({
                FPV_MAVLINK_TRANSPORT: "udp",
                FPV_MAVLINK_HOST: "0.0.0.0",
                FPV_MAVLINK_PORT: "14551",
                FPV_MAVLINK_SYSTEM_ID: "3",
                FPV_MAVLINK_COMPONENT_ID: "2",
                FPV_GIMBAL_COMPONENT_ID: "154",
                FPV_GIMBAL_DEVICE_ID: "0",
                FPV_GIMBAL_TIMEOUT_MS: "2500",
                FPV_GIMBAL_ROLL_PITCH_FRAME: "vehicle",
                FPV_WS_HOST: "0.0.0.0",
                FPV_WS_PORT: "9000",
                FPV_WS_RATE_HZ: "60",
                FPV_WS_ALLOWED_ORIGINS:
                    "http://example.com:8080, https://viewer.example",
            }),
        ).toEqual({
            transport: "udp",
            host: "0.0.0.0",
            port: 14551,
            filter: {
                systemId: 3,
                vehicleComponentId: 2,
                gimbalComponentId: 154,
                gimbalDeviceId: 0,
            },
            gimbalTimeoutMs: 2500,
            gimbalRollPitchFrame: "vehicle",
            stream: {
                host: "0.0.0.0",
                port: 9000,
                rateHz: 60,
                allowedOrigins: [
                    "http://example.com:8080",
                    "https://viewer.example",
                ],
            },
        });
    });

    it.each([
        ["FPV_MAVLINK_TRANSPORT", "serial"],
        ["FPV_MAVLINK_PORT", "0"],
        ["FPV_MAVLINK_PORT", "65536"],
        ["FPV_MAVLINK_PORT", "abc"],
        ["FPV_MAVLINK_SYSTEM_ID", "256"],
        ["FPV_MAVLINK_COMPONENT_ID", "0"],
        ["FPV_GIMBAL_COMPONENT_ID", "1.5"],
        ["FPV_GIMBAL_DEVICE_ID", "7"],
        ["FPV_GIMBAL_TIMEOUT_MS", "199"],
        ["FPV_GIMBAL_ROLL_PITCH_FRAME", "body"],
        ["FPV_WS_PORT", "0"],
        ["FPV_WS_RATE_HZ", "0"],
        ["FPV_WS_RATE_HZ", "121"],
        ["FPV_WS_ALLOWED_ORIGINS", "example.com"],
        ["FPV_WS_ALLOWED_ORIGINS", "http://example.com/path"],
    ])("%s=%s は変数名を含むエラーになる", (name, value) => {
        expect(() => parseConfig({ [name]: value })).toThrow(name);
    });

    it("FPV_WS_ALLOWED_ORIGINS は * を受け付ける", () => {
        expect(
            parseConfig({ FPV_WS_ALLOWED_ORIGINS: "*" }).stream.allowedOrigins,
        ).toEqual(["*"]);
    });
});
