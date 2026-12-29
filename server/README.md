# FPV 配信サーバー

ドローンの MAVLink テレメトリを受信する Node.js アプリケーション。仕様は [spec/fpv-server.md](../spec/fpv-server.md)。

現在実装しているのは、MAVLink の受信と、カメラの向き（ジンバル姿勢）の計算まで。ブラウザへの転送と映像配信は未実装。

## 起動

リポジトリルートで依存関係を入れてから起動する（`server/` は npm workspace）。

```shell
npm ci
npm start --workspace server
```

既定では UDP の `127.0.0.1:14550` で待ち受け、5 秒ごとに受信数と、カメラの向きの出どころ（`gimbal` / `vehicle` / `none`）をログへ出す。

```shell
# ほかのホスト・コンテナから UDP で受信する（信頼できるネットワークに限る）
FPV_MAVLINK_HOST=0.0.0.0 npm start --workspace server

# SITL の TCP ポートへ接続する
FPV_MAVLINK_TRANSPORT=tcp FPV_MAVLINK_HOST=127.0.0.1 FPV_MAVLINK_PORT=5760 npm start --workspace server
```

サーバーは受信するだけで、ストリームの要求を送らない。TCP で直接つないでも、機体側が何も配信しない設定なら受信数は 0 のままになる。その場合は機体側の配信レート（ArduPilot では `SRx_*` パラメータ）を設定するか、MAVProxy の `--out` などで中継した先を受信する。SITL での具体的な手順は未検証。

設定できる環境変数の一覧は [spec/fpv-server.md](../spec/fpv-server.md) の「設定（環境変数）」。

## 検証

リポジトリルートのコマンドが `server/` も対象にする。

```shell
npm run lint
npm run typecheck
npm run test:unit
```

## ライセンス

このディレクトリのコードはリポジトリと同じ Apache-2.0。

MAVLink のパースに [node-mavlink](https://github.com/ArduPilot/node-mavlink)（LGPL）を使っている。`node-mavlink` は改変せず、npm の依存関係として実行時に読み込むだけで、このリポジトリにはコードを含めていない。サーバーを `node_modules` ごと（Docker イメージなどで）再配布する場合は、LGPL の条件（ライセンス文の同梱、利用者が `node-mavlink` を差し替えられること）を満たす必要がある。
