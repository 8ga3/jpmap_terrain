import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type FpvServer, startFpvServer } from "./app.ts";
import { parseConfig } from "./config.ts";
import {
    buildBrowserCommand,
    buildRtspCommand,
    buildViewerUrl,
    buildXvfbCommand,
} from "./video/commands.ts";
import {
    type StaticServerHandle,
    startStaticServer,
} from "./video/staticServer.ts";
import { type ManagedProcess, startProcess } from "./video/supervisor.ts";
import { parseVideoConfig } from "./video/videoConfig.ts";

/**
 * 映像配信つきの起動処理。
 *
 * MAVLink の受信と WebSocket での転送（`main.ts` と同じ）に加えて、仮想ディスプレイ
 * （Xvfb）上のブラウザで表示ページを開き、その画面を GStreamer で H.264 にして
 * RTSP で配信する。Linux 用（`docker/fpv/` の構成で動かす）。
 */

/** 仮想ディスプレイが使えるようになるまで待つ時間。 */
const XVFB_WAIT_MS = 5000;
const XVFB_POLL_MS = 100;

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Xvfb が作る X11 のソケット（`:99` なら `/tmp/.X11-unix/X99`）ができるまで待つ。 */
async function waitForDisplay(display: string): Promise<void> {
    const socket = `/tmp/.X11-unix/X${display.slice(1)}`;
    for (let waited = 0; waited < XVFB_WAIT_MS; waited += XVFB_POLL_MS) {
        if (await stat(socket).catch(() => null)) return;
        await sleep(XVFB_POLL_MS);
    }
    throw new Error(`display ${display} did not become ready`);
}

async function main(): Promise<void> {
    const env = { ...process.env };
    const video = parseVideoConfig(
        env,
        resolve(import.meta.dirname, "../viewer/dist"),
    );
    // 位置・姿勢は、映像のフレームごとに 1 回届けば足りる。
    env.FPV_WS_RATE_HZ ||= String(video.fps);
    const config = parseConfig(env);

    if (!(await stat(join(video.viewer.dir, "index.html")).catch(() => null))) {
        throw new Error(
            `viewer page not found in ${video.viewer.dir} (run "npm run build:fpv-viewer")`,
        );
    }

    const processes: ManagedProcess[] = [];
    let server: FpvServer | null = null;
    let viewer: StaticServerHandle | null = null;
    let userDataDir: string | null = null;
    let stopping = false;

    const shutdown = async (exitCode: number): Promise<void> => {
        if (stopping) return;
        stopping = true;
        // 起動した順の逆に止める（ブラウザ → 画面の順）。
        for (const child of [...processes].reverse()) await child.stop();
        await Promise.allSettled([server?.close(), viewer?.close()]);
        if (userDataDir) {
            await rm(userDataDir, { recursive: true, force: true }).catch(
                () => {},
            );
        }
        // 止めたプロセスの子（ブラウザの描画プロセスなど）が出力のパイプを持ったまま
        // 残ると、このプロセスが終わらない。起動した側が起動し直せるよう、必ず終わる。
        process.exit(exitCode);
    };
    process.once("SIGINT", () => void shutdown(0));
    process.once("SIGTERM", () => void shutdown(0));

    /** どれか 1 つでも終わったら、全体を止める（再起動は、起動した側に任せる）。 */
    const supervise = (child: ManagedProcess): void => {
        if (stopping) {
            // 起動の途中で終了が始まった場合。ここで止めないと、誰も止めない。
            void child.stop();
            return;
        }
        processes.push(child);
        void child.exited.then((code) => {
            if (stopping) return;
            console.error(
                `[video] ${child.name} exited unexpectedly (code ${code}), shutting down`,
            );
            void shutdown(1);
        });
    };

    try {
        server = await startFpvServer(config);
        viewer = await startStaticServer({
            dir: video.viewer.dir,
            host: "127.0.0.1",
            port: video.viewer.port,
        });

        if (stopping) return;
        supervise(startProcess("xvfb", buildXvfbCommand(video)));
        await waitForDisplay(video.display);
        if (stopping) return;

        userDataDir = await mkdtemp(join(tmpdir(), "fpv-browser-"));
        if (stopping) {
            await rm(userDataDir, { recursive: true, force: true });
            return;
        }
        const url = buildViewerUrl(
            video,
            config.stream.host,
            config.stream.port,
        );
        supervise(
            startProcess(
                "browser",
                buildBrowserCommand(video, url, userDataDir),
            ),
        );
        supervise(
            startProcess(
                "rtsp",
                buildRtspCommand(
                    video,
                    resolve(import.meta.dirname, "video/rtspServer.py"),
                ),
            ),
        );
        console.info(
            `[video] ${video.width}x${video.height} @ ${video.fps} fps, encoder "${video.encoder}", rtsp://${video.rtsp.host}:${video.rtsp.port}${video.rtsp.path}`,
        );
    } catch (error) {
        // `shutdown` はプロセスを終わらせるため、原因は先に出しておく。
        console.error(
            `[video] failed to start: ${error instanceof Error ? error.message : String(error)}`,
        );
        await shutdown(1);
    }
}

main().catch((error: unknown) => {
    console.error(
        `[video] failed to start: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
});
