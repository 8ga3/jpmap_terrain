# FPV 配信サーバー仕様

`server/` は、ドローンの MAVLink テレメトリを受信し、その位置・姿勢で描いた地形の映像を配信するための Node.js アプリケーション。ライブラリ本体（npm 公開物）には含めない。

現在実装しているのは MAVLink の受信までで、受信した値は受信数のログ出力にだけ使う。ブラウザへの転送と映像配信は未実装。

## 構成

| パス | 役割 |
| --- | --- |
| `server/src/main.ts` | 起動処理。設定を読み、受信経路とデコーダをつなぐ |
| `server/src/config.ts` | 環境変数から設定を読む（`parseConfig`） |
| `server/src/mavlink/transport.ts` | UDP の待ち受け（`listenUdp`）と TCP の接続（`connectTcp`） |
| `server/src/mavlink/frameSplitter.ts` | バイト列を MAVLink のフレームに区切り、CRC を検証する（`FrameSplitter`） |
| `server/src/mavlink/decoder.ts` | フレームから対象メッセージを取り出す（`MavlinkDecoder`） |
| `server/src/mavlink/sourceFilter.ts` | 対象の機体・ジンバルを 1 つに絞る（`SourceFilter`） |
| `server/src/mavlink/messages.ts` | 取り出したメッセージの型 |

TypeScript は Node.js の型除去でそのまま実行し、ビルド工程は持たない。このため `server/tsconfig.json` で `erasableSyntaxOnly` を有効にし、相対 import は `.ts` 拡張子まで書く。

## 受信

- 受信専用。UDP は待ち受けるだけ、TCP は接続するだけで、機体側へは何も送信しない。
- UDP は指定したアドレス・ポートで待ち受ける。TCP は指定したホスト・ポートへ接続し、切断されたら 2 秒後に再接続する。何も届かない状態が 10 秒続いた場合も、切れたものとして接続し直す。
- 送信しないため、配信するメッセージとレートは機体側（または MAVProxy などの中継）の設定で決まる。サーバーからストリームを要求することはない。
- 5 秒ごとに、対象メッセージの受信数と CRC エラー数をログへ出す。

## フレームの区切り

- MAVLink 1 / 2 の両方を読む。MAVLink 2 の署名付きフレームは長さだけ考慮し、署名は検証しない。
- CRC の検証を通ったフレームだけを使う。開始バイトに見える位置でフレームとして成立しなければ、1 バイトだけ進めて探し直す。壊れたフレームの長さフィールドに従って読み飛ばすと、後続の正しいフレームまで失うため。
- 続きのバイトを待つ必要がある候補を見つけても、その後ろで正しいフレームが見つかればすぐに使う（候補は偽物とみなして捨てる）。偽の開始バイトのせいで後続のフレームが遅れないようにするため。
- CRC_EXTRA が分からないメッセージ ID は検証できないので、フレームとして扱わない。
- 次の入力を待って保持するのは、最大でも 1 フレーム分。MAVLink でない入力が続いてもメモリは増えない。
- UDP はデータグラムごとに区切り、使い残したバイト列を次のデータグラムへ持ち越さない。TCP は接続し直すたびに、保持中のバイト列を捨てる。

## 対象メッセージ

| メッセージ | 用途 | 出力の型 |
| --- | --- | --- |
| `ATTITUDE`（ID 30） | 機体姿勢 | `AttitudeMessage` |
| `GLOBAL_POSITION_INT`（ID 33） | 機体位置 | `GlobalPositionMessage` |
| `GIMBAL_DEVICE_ATTITUDE_STATUS`（ID 285） | ジンバルの実姿勢 | `GimbalDeviceAttitudeMessage` |
| `GIMBAL_MANAGER_INFORMATION`（ID 280） / `GIMBAL_MANAGER_STATUS`（ID 281） / `GIMBAL_DEVICE_INFORMATION`（ID 283） | ログ出力のみ（内容が変わったときだけ出す） | `InfoMessage` |

単位の扱い:

- 角度・角速度は MAVLink のまま（rad、rad/s）。
- `GLOBAL_POSITION_INT` は度（`lat` / `lon` ÷ 1e7）、メートル（`alt` / `relative_alt` ÷ 1000）、m/s（`vx` / `vy` / `vz` ÷ 100）へ換算する。`hdg` は度（÷ 100）とし、不明（`UINT16_MAX`）のときは `null`。
- `GIMBAL_DEVICE_ATTITUDE_STATUS` のクォータニオンは受信した値のまま保持する。ヨーの基準フレームは `flags` で変わるが、この段階では変換しない。角速度と `delta_yaw` の NaN（不明）もそのまま渡す。
- 拡張フィールド（`delta_yaw` / `delta_yaw_velocity` / `gimbal_device_id`）を持たない送信元では、これらは 0 になる（MAVLink 2 の規定）。

## 対象の機体・ジンバルの選択

同じリンクに複数の機体・ジンバルが流れてくる場合、対象を 1 つに絞る。

- 機体: system ID で識別する。指定がなければ、最初に受信した機体に固定する。
- 機体の位置・姿勢は、1 つの component（既定は autopilot の 1）からだけ受け取る。同じ機体のジンバルやコンパニオンコンピュータが送る `ATTITUDE` を混ぜないため。
- ジンバル: 送信元の component ID と `gimbal_device_id` の組で識別する。指定がなければ、対象機体で最初に受信したジンバルに固定する。機体が決まるまでは、ジンバルのメッセージを受け取らない。
- 固定した対象は、プロセスを再起動するまで変えない。

## 設定（環境変数）

| 変数 | 既定値 | 内容 |
| --- | --- | --- |
| `FPV_MAVLINK_TRANSPORT` | `udp` | `udp` または `tcp` |
| `FPV_MAVLINK_HOST` | `127.0.0.1` | udp: 待ち受けるアドレス。tcp: 接続先のホスト |
| `FPV_MAVLINK_PORT` | udp: `14550` / tcp: `5760` | udp: 待ち受けるポート。tcp: 接続先のポート |
| `FPV_MAVLINK_SYSTEM_ID` | （最初に受信した機体） | 対象機体の system ID（1〜255） |
| `FPV_MAVLINK_COMPONENT_ID` | `1` | 機体の位置・姿勢を送る component ID（1〜255） |
| `FPV_GIMBAL_COMPONENT_ID` | （最初に受信したジンバル） | 対象ジンバルの送信元 component ID（1〜255） |
| `FPV_GIMBAL_DEVICE_ID` | （最初に受信したジンバル） | 対象ジンバルの `gimbal_device_id`（0〜6） |

UDP の待ち受けは既定で localhost に限る。MAVLink（署名なし）は送信元を検証できず、待ち受けを広げると同じネットワークの誰でも偽の位置・姿勢を送り込めるため。別のホストやコンテナから受信するときは、信頼できるネットワークに限って `FPV_MAVLINK_HOST=0.0.0.0` などを指定する。

値が不正なときは、変数名を含むエラーを出して起動しない。
