/**
 * ポインタキャプチャの設定・解除を、失敗しても例外を投げない形で行う。
 *
 * `setPointerCapture` / `releasePointerCapture` は、対象の pointerId が
 * 「アクティブなポインタ」でない場合に `NotFoundError` を投げる。実際の指や
 * マウスの操作では起きないが、スクリプトから dispatch した合成イベント
 * （自動テスト、jsdom）では起きる。キャプチャは「要素の外へ出ても操作を
 * 継続する」ための補助であり、失敗しても押下状態の更新など後続の処理は
 * 続けるべきなので、例外は握りつぶす。
 */

/** ポインタキャプチャを設定する。設定できなかった場合は何もしない。 */
export function trySetPointerCapture(
    element: Element,
    pointerId: number,
): void {
    try {
        element.setPointerCapture?.(pointerId);
    } catch {
        // 上記のとおり、キャプチャなしで処理を続ける。
    }
}

/** ポインタキャプチャを解除する。解除できなかった場合は何もしない。 */
export function tryReleasePointerCapture(
    element: Element,
    pointerId: number,
): void {
    try {
        element.releasePointerCapture?.(pointerId);
    } catch {
        // 既にキャプチャを失っている場合など。解除済みとして扱う。
    }
}
