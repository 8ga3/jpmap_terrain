import { describe, expect, it } from "vitest";

import { parsePoseMessage } from "../src/fpv/poseMessage";

/** FPV サーバーが送る形（`spec/fpv-server.md`）のメッセージ。 */
const serverMessage = () => ({
    type: "pose",
    seq: 12,
    timeMs: 1_700_000_000_000,
    position: {
        latitudeDeg: 35.5495,
        longitudeDeg: 139.781,
        altitudeMslM: 24.3,
        relativeAltitudeM: 20,
    },
    vehicle: { q: [1, 0, 0, 0] },
    camera: { q: [0.5, 0.5, 0.5, 0.5], source: "gimbal" },
});

const parse = (value: unknown) => parsePoseMessage(JSON.stringify(value));

describe("parsePoseMessage", () => {
    it("FPV サーバーが送る形のメッセージを読める", () => {
        const message = parse(serverMessage());
        expect(message).toEqual({
            seq: 12,
            timeMs: 1_700_000_000_000,
            position: {
                latitudeDeg: 35.5495,
                longitudeDeg: 139.781,
                altitudeMslM: 24.3,
                relativeAltitudeM: 20,
            },
            vehicle: { q: [1, 0, 0, 0] },
            camera: { q: [0.5, 0.5, 0.5, 0.5], source: "gimbal" },
        });
    });

    it("位置・姿勢が null のメッセージは、そのまま null として読む", () => {
        const message = parse({
            ...serverMessage(),
            position: null,
            vehicle: null,
            camera: null,
        });
        expect(message).toMatchObject({
            seq: 12,
            position: null,
            vehicle: null,
            camera: null,
        });
    });

    it("JSON でないテキストや pose 以外のメッセージは null", () => {
        expect(parsePoseMessage("not json")).toBeNull();
        expect(parse({ ...serverMessage(), type: "other" })).toBeNull();
        expect(parse([1, 2, 3])).toBeNull();
        expect(parse(null)).toBeNull();
        expect(parse({ ...serverMessage(), seq: "1" })).toBeNull();
    });

    it("クォータニオンを長さ 1 に正規化する", () => {
        const message = parse({
            ...serverMessage(),
            camera: { q: [2, 0, 0, 0], source: "vehicle" },
        });
        expect(message?.camera).toEqual({ q: [1, 0, 0, 0], source: "vehicle" });
    });

    it("不正なクォータニオンの項目だけを null にする", () => {
        for (const q of [[0, 0, 0, 0], [1, 0, 0], [1, 0, 0, "0"], "x", null]) {
            const message = parse({
                ...serverMessage(),
                vehicle: { q },
                camera: { q, source: "gimbal" },
            });
            expect(message?.vehicle).toBeNull();
            expect(message?.camera).toBeNull();
            expect(message?.position).not.toBeNull();
        }
    });

    it("source が不明なカメラの向きは null にする", () => {
        const message = parse({
            ...serverMessage(),
            camera: { q: [1, 0, 0, 0], source: "unknown" },
        });
        expect(message?.camera).toBeNull();
    });

    it("範囲外や数値でない位置は null にする", () => {
        const base = serverMessage();
        const invalid = [
            { ...base.position, latitudeDeg: 91 },
            { ...base.position, longitudeDeg: -181 },
            { ...base.position, altitudeMslM: null },
            { ...base.position, relativeAltitudeM: "20" },
            "position",
        ];
        for (const position of invalid) {
            const message = parse({ ...base, position });
            expect(message?.position).toBeNull();
            expect(message?.camera).not.toBeNull();
        }
    });
});
