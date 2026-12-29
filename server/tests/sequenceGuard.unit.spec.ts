import { describe, expect, it } from "vitest";
import { SequenceGuard } from "../src/gimbal/sequenceGuard.ts";

describe("SequenceGuard", () => {
    it("直前の更新がなければ受け入れる", () => {
        expect(new SequenceGuard().check(null, 1000, 0)).toBe("accept");
    });

    it("時刻が進んでいれば受け入れ、古ければ捨てる", () => {
        const guard = new SequenceGuard();
        expect(guard.check(1000, 1100, 100)).toBe("accept");
        expect(guard.check(1100, 1050, 5)).toBe("reject");
        expect(guard.check(1100, 1200, 100)).toBe("accept");
    });

    it("時刻が進む送信元の、同じ時刻の更新は遅れて届いても重複として捨てる", () => {
        const guard = new SequenceGuard();
        expect(guard.check(1000, 1100, 100)).toBe("accept");
        expect(guard.check(1100, 1100, 2)).toBe("reject");
        expect(guard.check(1100, 1100, 30)).toBe("reject");
    });

    it("時刻を進めない送信元の更新は受け入れ、ほぼ同時に届いたものだけ重複として捨てる", () => {
        const guard = new SequenceGuard();
        expect(guard.check(0, 0, 100)).toBe("accept");
        expect(guard.check(0, 0, 5)).toBe("reject");
        expect(guard.check(0, 0, 100)).toBe("accept");
    });

    it("5 秒以上の巻き戻りは再起動として受け入れる", () => {
        const guard = new SequenceGuard();
        expect(guard.check(600000, 500, 100)).toBe("reboot");
    });

    it("小さな巻き戻りは、時刻が進み続ける古い更新が 3 回続いたら再起動とみなす", () => {
        const guard = new SequenceGuard();
        expect(guard.check(4000, 300, 100)).toBe("reject");
        expect(guard.check(4000, 400, 200)).toBe("reject");
        expect(guard.check(4000, 500, 300)).toBe("reboot");
        expect(guard.check(500, 600, 100)).toBe("accept");
    });

    it("古い更新が短時間にまとめて届いた場合は、再起動とみなさない", () => {
        // 遅い経路から t=1000, 1100, 1200 が続けて届いた。
        const guard = new SequenceGuard();
        expect(guard.check(1300, 1000, 50)).toBe("reject");
        expect(guard.check(1300, 1100, 51)).toBe("reject");
        expect(guard.check(1300, 1200, 52)).toBe("reject");
        expect(guard.check(1300, 1400, 100)).toBe("accept");
    });

    it("50 Hz の配信でも、再起動を 100 ms ほどで検知する", () => {
        const guard = new SequenceGuard();
        const verdicts = [0, 1, 2, 3, 4, 5].map((i) =>
            guard.check(4000, 300 + i * 20, 20 + i * 20),
        );
        expect(verdicts).toEqual([
            "reject",
            "reject",
            "reject",
            "reject",
            "reject",
            "reboot",
        ]);
    });

    it("途絶えたあとは、時刻を進めない送信元かどうかを判定し直す", () => {
        const guard = new SequenceGuard();
        expect(guard.check(1000, 1100, 100)).toBe("accept");
        expect(guard.check(null, 0, 0)).toBe("accept");
        expect(guard.check(0, 0, 100)).toBe("accept");
    });

    it("古い更新の時刻が進んでいなければ、再起動とみなさない", () => {
        // 同じメッセージが 3 経路で届いた場合。
        const duplicated = new SequenceGuard();
        expect(duplicated.check(4000, 3900, 5)).toBe("reject");
        expect(duplicated.check(4000, 3900, 10)).toBe("reject");
        expect(duplicated.check(4000, 3900, 15)).toBe("reject");
        expect(duplicated.check(4000, 3900, 20)).toBe("reject");

        // 新しい更新を挟むと、数え直す。
        const interleaved = new SequenceGuard();
        expect(interleaved.check(4000, 3700, 5)).toBe("reject");
        expect(interleaved.check(4000, 3800, 10)).toBe("reject");
        expect(interleaved.check(4000, 4100, 100)).toBe("accept");
        expect(interleaved.check(4100, 3900, 5)).toBe("reject");
        expect(interleaved.check(4100, 3950, 10)).toBe("reject");
    });

    it("再起動後は、時刻を進めない送信元かどうかを判定し直す", () => {
        const guard = new SequenceGuard();
        expect(guard.check(1000, 1100, 100)).toBe("accept");
        expect(guard.check(600000, 0, 100)).toBe("reboot");
        expect(guard.check(0, 0, 100)).toBe("accept");
    });
});
