import { resolve } from "node:path";
import { defineConfig } from "vite";

/**
 * FPV 表示ページ（`server/viewer/`）用の Vite 設定。
 *
 * FPV 表示ページは FPV サーバーが動いていないと何も表示できないため、公開デモサイト
 * （`vite.config.ts` の `public/*.html`）には含めず、別の `root` とポートで配信する。
 * ローカルの開発サーバーとして使うだけで、ビルド成果物は作らない。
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
    // elevationWorker を `{ type: "module" }` で起動するため（`vite.config.ts` と同じ）。
    worker: {
        format: "es",
    },
});
