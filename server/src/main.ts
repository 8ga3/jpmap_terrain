import { startFpvServer } from "./app.ts";
import { parseConfig } from "./config.ts";

async function main(): Promise<void> {
    const server = await startFpvServer(parseConfig(process.env));
    const shutdown = () => void server.close();
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
}

main().catch((error: unknown) => {
    console.error(
        `[main] failed to start: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
});
