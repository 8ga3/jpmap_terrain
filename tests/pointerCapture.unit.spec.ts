/**
 * `pointerCapture.ts` のunit test。
 */
import { describe, expect, it, vi } from "vitest";
import {
    tryReleasePointerCapture,
    trySetPointerCapture,
} from "../src/lib/internal/pointerCapture";

const notFound = (): never => {
    throw new DOMException("No active pointer", "NotFoundError");
};

describe("trySetPointerCapture", () => {
    it("pointerId を渡して setPointerCapture を呼ぶ", () => {
        const setPointerCapture = vi.fn();
        trySetPointerCapture({ setPointerCapture } as unknown as Element, 7);
        expect(setPointerCapture).toHaveBeenCalledWith(7);
    });

    it("setPointerCapture が例外を投げても呼び出し元へ伝えない（合成イベント）", () => {
        const element = { setPointerCapture: notFound } as unknown as Element;
        expect(() => trySetPointerCapture(element, 2)).not.toThrow();
    });

    it("setPointerCapture が未実装の要素でも例外にならない", () => {
        expect(() => trySetPointerCapture({} as Element, 1)).not.toThrow();
    });
});

describe("tryReleasePointerCapture", () => {
    it("pointerId を渡して releasePointerCapture を呼ぶ", () => {
        const releasePointerCapture = vi.fn();
        tryReleasePointerCapture(
            { releasePointerCapture } as unknown as Element,
            7,
        );
        expect(releasePointerCapture).toHaveBeenCalledWith(7);
    });

    it("releasePointerCapture が例外を投げても呼び出し元へ伝えない", () => {
        const element = {
            releasePointerCapture: notFound,
        } as unknown as Element;
        expect(() => tryReleasePointerCapture(element, 2)).not.toThrow();
    });

    it("releasePointerCapture が未実装の要素でも例外にならない", () => {
        expect(() => tryReleasePointerCapture({} as Element, 1)).not.toThrow();
    });
});
