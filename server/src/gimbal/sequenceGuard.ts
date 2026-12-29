/** `time_boot_ms` がこれ以上巻き戻ったら、順序の入れ替わりではなく再起動とみなす。 */
const REBOOT_THRESHOLD_MS = 5000;

/**
 * `time_boot_ms` を進めない送信元で、同じ値の更新を重複（同じメッセージが 2 経路で
 * 届いた）とみなす受信間隔の上限。
 */
const DUPLICATE_WINDOW_MS = 20;

/**
 * 古い更新がこの回数続き、その `time_boot_ms` が進み続けていたら、送信元の再起動
 * （`time_boot_ms` の小さな巻き戻り）とみなす。
 */
const REBOOT_AFTER_CONSECUTIVE_OLD = 3;

/**
 * 再起動とみなすには、古い更新がこの時間以上にわたって届き続けている必要がある。
 * 遅い経路から古い更新がまとめて届いた場合（短時間に集中する）と区別する。
 */
const REBOOT_MIN_SPAN_MS = 100;

export type SequenceVerdict =
    /** 直前の更新の続きとして受け入れる。 */
    | "accept"
    /** 重複か、順序の入れ替わり。捨てる。 */
    | "reject"
    /** 送信元の再起動。受け入れるが、直前の更新とは時刻がつながらない。 */
    | "reboot";

/**
 * 送信元の `time_boot_ms` を見て、更新を受け入れるかを決める。
 *
 * UDP では順序が入れ替わったり、同じメッセージが複数の経路で届いたりする。
 * 古い姿勢で新しい姿勢を上書きしないよう、直前より古い更新と重複を捨てる。
 * 一方で、送信元が再起動すると `time_boot_ms` は巻き戻るので、それは受け入れる。
 */
export class SequenceGuard {
    /** 送信元の `time_boot_ms` が進むのを見たことがあるか。 */
    private clockAdvances = false;
    private oldCount = 0;
    private lastOldTimeBootMs = 0;
    /** 続いている古い更新のうち、最初のものを受信したときの `receiveIntervalMs`。 */
    private firstOldReceiveIntervalMs = 0;

    /**
     * @param previousTimeBootMs 直前に受け入れた更新の値。直前の更新がないか、
     *   途絶えている（比べる意味がない）なら null。
     * @param receiveIntervalMs 直前に受け入れた更新からの受信間隔。
     */
    check(
        previousTimeBootMs: number | null,
        timeBootMs: number,
        receiveIntervalMs: number,
    ): SequenceVerdict {
        if (previousTimeBootMs === null) {
            // 途絶えたあとは、送信元が再起動しているかもしれない。
            this.clockAdvances = false;
            return this.accepted("accept");
        }
        const behind = previousTimeBootMs - timeBootMs;
        if (behind < 0) {
            this.clockAdvances = true;
            return this.accepted("accept");
        }
        if (behind === 0) {
            // 時刻を進めない送信元（常に 0 を送るなど）の更新は、別の更新として扱う。
            if (
                !this.clockAdvances &&
                receiveIntervalMs >= DUPLICATE_WINDOW_MS
            ) {
                return this.accepted("accept");
            }
            return "reject";
        }
        if (behind >= REBOOT_THRESHOLD_MS) return this.accepted("reboot");

        // 小さな巻き戻り。古い更新どうしで時刻が進み続けていれば、再起動後の
        // 新しい流れ。入れ替わって届いただけの古い更新は、そうならない。
        if (this.oldCount > 0 && timeBootMs > this.lastOldTimeBootMs) {
            this.oldCount += 1;
        } else {
            this.oldCount = 1;
            this.firstOldReceiveIntervalMs = receiveIntervalMs;
        }
        this.lastOldTimeBootMs = timeBootMs;
        if (
            this.oldCount < REBOOT_AFTER_CONSECUTIVE_OLD ||
            receiveIntervalMs - this.firstOldReceiveIntervalMs <
                REBOOT_MIN_SPAN_MS
        ) {
            return "reject";
        }
        return this.accepted("reboot");
    }

    private accepted<T extends SequenceVerdict>(verdict: T): T {
        this.oldCount = 0;
        if (verdict === "reboot") this.clockAdvances = false;
        return verdict;
    }
}
