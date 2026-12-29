import { resolve } from "node:path";
import { defineConfig } from "vite";

/**
 * FPV 表示ページ（`server/viewer/`）用の Vite 設定。
 *
 * FPV 表示ページは FPV サーバーが動いていないと何も表示できないため、公開デモサイト
 * （`vite.config.ts` の `public/*.html`）には含めず、別の `root` とポートで配信する。
 * `npm run build:fpv-viewer` の成果物（`server/viewer/dist/`）は、映像配信
 * （`server/src/streamMain.ts`）がブラウザに開かせるページで、公開デモサイトの
 * 成果物（`dist/`）とは別に置く。
 */
export default defineConfig({
    root: "server/viewer",
    publicDir: false,
    // デモと依存最適化キャッシュを分ける（`vite.tests.config.ts` と同じ理由）。
    cacheDir: resolve(import.meta.dirname, "node_modules/.vite-fpv"),
    resolve: {
        alias: {
            "/src": resolve(import.meta.dirname, "src"),
        },
    },
    optimizeDeps: {
        entries: ["index.html"],
    },
    server: {
        // FPV サーバーの WebSocket は、localhost のページからの接続だけを許可する。
        host: "127.0.0.1",
        port: 8081,
        strictPort: true,
        fs: {
            // `root` の外にある `src/` と `node_modules/` を読めるようにする。
            allow: [import.meta.dirname],
        },
    },
    build: {
        // `root`（`server/viewer/`）基準。`.gitignore` の `dist` で除外される。
        outDir: "dist",
        emptyOutDir: true,
        // Babylon.js 本体が既定の警告閾値を超える（`vite.config.ts` と同じ）。
        chunkSizeWarningLimit: 3000,
    },
    // elevationWorker を `{ type: "module" }` で起動するため（`vite.config.ts` と同じ）。
    worker: {
        format: "es",
    },
});
