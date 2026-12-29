import { type ChildProcess, spawn } from "node:child_process";
import type { Command } from "./commands.ts";

export interface ManagedProcess {
    name: string;
    /** プロセスが終わったときに解決する。値は終了コード（シグナルで終わったときは null）。 */
    exited: Promise<number | null>;
    /** 終了を求め、終わるまで待つ。時間内に終わらなければ強制終了する。 */
    stop: () => Promise<void>;
}

/** 終了を求めてから、強制終了するまでの時間。 */
const KILL_TIMEOUT_MS = 3000;

/**
 * プログラムを起動する。出力は、行ごとに `[name]` を付けてこのプロセスのログへ流す。
 *
 * 起動できなかった場合（実行ファイルがないなど）も、`exited` が解決する。
 */
export function startProcess(name: string, command: Command): ManagedProcess {
    const child: ChildProcess = spawn(command.command, command.args, {
        env: { ...process.env, ...command.env },
        stdio: ["ignore", "pipe", "pipe"],
    });

    const forward = (
        stream: NodeJS.ReadableStream | null,
        log: (line: string) => void,
    ): void => {
        if (!stream) return;
        let rest = "";
        stream.setEncoding("utf8");
        stream.on("data", (chunk: string) => {
            const lines = (rest + chunk).split("\n");
            rest = lines.pop() ?? "";
            for (const line of lines) {
                if (line.trim() !== "") log(`[${name}] ${line}`);
            }
        });
        stream.on("end", () => {
            if (rest.trim() !== "") log(`[${name}] ${rest}`);
        });
    };
    forward(child.stdout, (line) => console.info(line));
    forward(child.stderr, (line) => console.warn(line));

    let finished = false;
    const exited = new Promise<number | null>((resolve) => {
        child.once("error", (error) => {
            finished = true;
            console.error(`[${name}] failed to start: ${error.message}`);
            resolve(null);
        });
        child.once("exit", (code) => {
            finished = true;
            resolve(code);
        });
    });

    return {
        name,
        exited,
        stop: async () => {
            if (finished) return;
            child.kill("SIGTERM");
            const timer = setTimeout(
                () => child.kill("SIGKILL"),
                KILL_TIMEOUT_MS,
            );
            await exited;
            clearTimeout(timer);
        },
    };
}
