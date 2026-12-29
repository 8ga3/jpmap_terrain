import type { EngineType, MapType } from "../lib/types";

/** FPV 表示ページの設定（URL のクエリ文字列で指定する）。 */
export interface FpvViewerOptions {
    /** FPV サーバーの WebSocket の URL。 */
    wsUrl: string;
    /** 配信用の表示（操作 UI と状態表示を出さない）。 */
    clean: boolean;
    /** 描画領域の大きさ（CSS ピクセル）。指定がなければウィンドウ全体。 */
    size: { width: number; height: number } | null;
    /** 垂直方向の画角（度）。 */
    fovDeg: number;
    mapType: MapType;
    engine: EngineType | undefined;
}

/** FPV サーバーの WebSocket の既定ポート（`FPV_WS_PORT` の既定値）。 */
const DEFAULT_WS_PORT = 18765;
const DEFAULT_FOV_DEG = 60;
const MIN_FOV_DEG = 10;
const MAX_FOV_DEG = 150;
const MIN_SIZE = 16;
const MAX_SIZE = 7680;

function parseNumber(
    params: URLSearchParams,
    name: string,
    min: number,
    max: number,
): number | null {
    const raw = params.get(name);
    if (raw === null || raw.trim() === "") return null;
    const value = Number(raw);
    return Number.isFinite(value) && value >= min && value <= max
        ? value
        : null;
}

/**
 * クエリ文字列から設定を読む。範囲外・不正な値は既定値にする。
 *
 * | クエリ | 既定値 | 内容 |
 * | --- | --- | --- |
 * | `ws` | `ws://<ページのホスト名>:18765` | FPV サーバーの WebSocket の URL |
 * | `clean` | `0` | `1` で、操作 UI と状態表示を出さない（配信用） |
 * | `width` / `height` | ウィンドウ全体 | 描画領域の大きさ（両方を指定する） |
 * | `fov` | `60` | 垂直方向の画角（度、10〜150） |
 * | `mapType` | `photo` | `photo`（写真）または `standard`（標準地図） |
 * | `engine` | ライブラリの既定 | `webgpu` または `webgl2` |
 */
export function parseViewerOptions(
    search: string,
    hostname: string,
): FpvViewerOptions {
    const params = new URLSearchParams(search);
    const width = parseNumber(params, "width", MIN_SIZE, MAX_SIZE);
    const height = parseNumber(params, "height", MIN_SIZE, MAX_SIZE);
    const engine = params.get("engine");
    // IPv6 のホスト名（`[::1]`）は、そのまま URL に使える形で届く。
    const host = hostname === "" ? "127.0.0.1" : hostname;
    return {
        wsUrl: params.get("ws") || `ws://${host}:${DEFAULT_WS_PORT}`,
        clean: params.get("clean") === "1",
        size:
            width !== null && height !== null
                ? { width: Math.round(width), height: Math.round(height) }
                : null,
        fovDeg:
            parseNumber(params, "fov", MIN_FOV_DEG, MAX_FOV_DEG) ??
            DEFAULT_FOV_DEG,
        mapType: params.get("mapType") === "standard" ? "standard" : "photo",
        engine:
            engine === "webgpu"
                ? "webgpu"
                : engine === "webgl" || engine === "webgl2"
                  ? "webgl2"
                  : undefined,
    };
}
