import { parseConfig } from "./config.ts";
import { CameraOrientationEstimator } from "./gimbal/cameraOrientationEstimator.ts";
import { MavlinkDecoder } from "./mavlink/decoder.ts";
import type { InfoMessage } from "./mavlink/messages.ts";
import { SourceFilter } from "./mavlink/sourceFilter.ts";
import { connectTcp, listenUdp } from "./mavlink/transport.ts";
import { PositionEstimator } from "./position/positionEstimator.ts";
import { buildPoseMessage } from "./stream/poseMessage.ts";
import { startPoseServer } from "./stream/poseServer.ts";

/** 受信状況をログへ出す間隔。 */
const STATS_INTERVAL_MS = 5000;

/** `uint64_t` のフィールドは BigInt で届くため、JSON にする前に文字列へ変える。 */
function stringifyFields(fields: Record<string, unknown>): string {
    return JSON.stringify(fields, (_key, value) =>
        typeof value === "bigint" ? value.toString() : value,
    );
}

/**
 * ログ専用メッセージは定期的に届くため、内容が変わったときだけ出力する。
 * `time_boot_ms` は毎回変わるので比較から外す。
 */
function createInfoLogger(): (message: InfoMessage) => void {
    const last = new Map<string, string>();
    return (message) => {
        const { timeBootMs: _timeBootMs, ...rest } = message.fields;
        const key = `${message.name}:${message.source.systemId}:${message.source.componentId}`;
        const text = stringifyFields(rest);
        if (last.get(key) === text) return;
        last.set(key, text);
        console.info(
            `[mavlink] ${message.name} from ${message.source.systemId}/${message.source.componentId}: ${text}`,
        );
    };
}

async function main(): Promise<void> {
    const config = parseConfig(process.env);
    const filter = new SourceFilter(config.filter);
    const counts = { attitude: 0, globalPosition: 0, gimbalDeviceAttitude: 0 };
    const camera = new CameraOrientationEstimator({
        gimbalTimeoutMs: config.gimbalTimeoutMs,
        gimbalRollPitchFrame: config.gimbalRollPitchFrame,
    });

    const position = new PositionEstimator();

    const decoder = new MavlinkDecoder({
        onTelemetry: (message) => {
            if (!filter.accept(message)) return;
            counts[message.type] += 1;
            if (message.type === "attitude") {
                camera.updateAttitude(message, performance.now());
            } else if (message.type === "gimbalDeviceAttitude") {
                camera.updateGimbal(message, performance.now());
            } else {
                position.update(message, performance.now());
            }
        },
        onInfo: createInfoLogger(),
    });

    const { host, port } = config;
    const transport =
        config.transport === "udp"
            ? await listenUdp({
                  host,
                  port,
                  onData: (datagram) => decoder.writeDatagram(datagram),
              })
            : connectTcp({
                  host,
                  port,
                  onData: (chunk) => decoder.write(chunk),
                  onConnect: () => decoder.reset(),
              });

    let poseSeq = 0;
    const stream = await startPoseServer({
        ...config.stream,
        createMessage: () => {
            poseSeq += 1;
            return buildPoseMessage(
                camera,
                position,
                performance.now(),
                poseSeq,
                Date.now(),
            );
        },
    }).catch(async (error: unknown) => {
        // 受信だけ動いたままプロセスが残らないようにする。
        await transport.close();
        throw error;
    });

    let lastCrcErrors = 0;
    const statsTimer = setInterval(() => {
        const cameraSource =
            camera.orientationAt(performance.now())?.source ?? "none";
        console.info(
            `[mavlink] received in last ${STATS_INTERVAL_MS} ms: attitude=${counts.attitude} globalPosition=${counts.globalPosition} gimbalDeviceAttitude=${counts.gimbalDeviceAttitude} crcErrors=${decoder.crcErrorCount - lastCrcErrors} camera=${cameraSource} streamClients=${stream.clientCount()}`,
        );
        lastCrcErrors = decoder.crcErrorCount;
        counts.attitude = 0;
        counts.globalPosition = 0;
        counts.gimbalDeviceAttitude = 0;
    }, STATS_INTERVAL_MS);

    const shutdown = async () => {
        clearInterval(statsTimer);
        await Promise.all([transport.close(), stream.close()]);
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
}

main().catch((error: unknown) => {
    console.error(
        `[main] failed to start: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
});
