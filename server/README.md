# FPV 配信サーバー

ドローンの MAVLink テレメトリを受信する Node.js アプリケーション。仕様は [spec/fpv-server.md](../spec/fpv-server.md)。

MAVLink を受信してカメラの向き（ジンバル姿勢）を求め、WebSocket でブラウザへ送る。表示ページがその位置・姿勢で地形を描き、Docker の構成ではその映像を RTSP で配信する。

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

サーバーは受信するだけで、ストリームの要求を送らない。TCP で直接つないでも、機体側が何も配信しない設定なら受信数は 0 のままになる。その場合は機体側の配信レートを設定するか、MAVProxy の `--out` などで中継した先を受信する。SITL での手順は下の「SITL での検証」。

### 位置・姿勢の受け取り（WebSocket）

機体の位置・姿勢とカメラの向きを、WebSocket（既定は `ws://127.0.0.1:18765`）で 30 Hz で送る。形式は [spec/fpv-server.md](../spec/fpv-server.md) の「ブラウザへの転送（WebSocket）」。

```shell
# 届いている内容を見る（Node.js 22 以降）
node -e 'new WebSocket("ws://127.0.0.1:18765").onmessage = (e) => console.log(e.data)'
```

ブラウザからは、localhost で開いたページだけが接続できる。ほかのページから接続するときは `FPV_WS_ALLOWED_ORIGINS` にそのページのオリジンを指定する。

設定できる環境変数の一覧は [spec/fpv-server.md](../spec/fpv-server.md) の「設定（環境変数）」。

## 表示ページ

FPV サーバーから受け取った位置とカメラの向きで、地形を描くページ。FPV サーバーとは別の端末で、リポジトリルートから起動する。

```shell
npm run start:fpv-viewer
```

ブラウザで <http://127.0.0.1:8081/> を開く。FPV サーバーに接続し、位置とカメラの向きが届くと、その視点の地形を描く。届くまでは東京駅の上空を表示する。左上に、接続の状態と受信した位置を出す。

- FPV サーバーが起動していない、または途中で止まったときは、2 秒ごとに接続し直す。起動の順番は問わない。
- カメラの向きは、ジンバル姿勢が届いていればジンバル、届いていなければ機体姿勢になる（左上の「カメラの向き」に出る）。
- 高度は、平均海面からの高度（`altitudeMslM`）を使う。地形より低いときは、地形の 2 m 上に置く。
- このページはローカルで使うためのもので、公開デモサイト（`npm run build` の成果物）には含めない。

表示は、URL のクエリで変える。

| クエリ | 既定値 | 内容 |
| --- | --- | --- |
| `ws` | `ws://<ページのホスト名>:18765` | FPV サーバーの WebSocket の URL |
| `clean` | `0` | `1` で、地図の切り替えボタンと左上の状態表示を出さない（配信用）。出典の表示は残る |
| `width` / `height` | ウィンドウ全体 | 描画領域の大きさ（CSS ピクセル、16〜7680）。両方を指定する |
| `fov` | `60` | 垂直方向の画角（度、10〜150）。実機のカメラに合わせる |
| `mapType` | `photo` | `photo`（写真）または `standard`（標準地図） |
| `engine` | ライブラリの既定 | `webgpu` または `webgl2` |

```text
# 1280x720、画角 80°、UI なし
http://127.0.0.1:8081/?clean=1&width=1280&height=720&fov=80
```

FPV サーバーの `FPV_WS_PORT` を変えたときは、`ws` で接続先を指定する（例: `?ws=ws://127.0.0.1:9000`）。

## 映像配信（RTSP）

機体のカメラから見える地形の映像を、H.264 にして RTSP で配信する。仮想ディスプレイ（Xvfb）上のブラウザ（Chromium）で表示ページを開き、その画面を GStreamer で取り込んでエンコードする。Linux 用で、Docker の構成（[docker/fpv/](../docker/fpv/)）で動かす。GPU は使わない（描画は SwiftShader、エンコードは `x264enc`）。

### 映像配信の起動

```shell
cd docker/fpv
docker compose up -d --build
docker compose logs -f
```

次のログが出たら、配信を始めている。

```text
[video] 1280x720 @ 15 fps, encoder "x264enc tune=zerolatency speed-preset=ultrafast bitrate=4000 key-int-max=30", rtsp://0.0.0.0:8554/fpv
[rtsp] serving rtsp://0.0.0.0:8554/fpv
```

VLC で `rtsp://127.0.0.1:8554/fpv` を開く（「メディア」→「ネットワークストリームを開く」、またはコマンドで `vlc rtsp://127.0.0.1:8554/fpv`）。位置・姿勢が届くまでは、東京駅の上空が映る。

```shell
# 映像の形式を確かめる
ffprobe rtsp://127.0.0.1:8554/fpv

# 止める
docker compose down
```

- 再生を始めてから映像が出るまで、最大 2 秒かかる（キーフレームの間隔）。地形は、タイルを読み込みながら少しずつ細かくなる。
- コンテナは、地理院タイルを取得するためにインターネットへ接続する。
- 起動時に `[xvfb] _XSERVTransmkdir: ERROR: euid != 0,directory /tmp/.X11-unix will not be created.` が出るが、動作には影響しない（root ではないユーザーで動かしているため）。
- 配信は、接続したクライアント全体で 1 本を共有する。画面の取り込みとエンコードは、クライアントがいる間だけ動く。ブラウザの描画は、クライアントがいなくても続ける。
- 視点が速く回ると、新しく視界に入った遠くの地形の読み込みが追いつかず、読み込みが終わるまで青い面や地形の断面が映ることがある。
- ブラウザ・Xvfb・RTSP サーバーのどれかが終了したら、全体を終了する。`compose.yaml` の `restart: unless-stopped` で、コンテナごと起動し直す。設定の誤りで起動できないときは再起動を繰り返すため、`docker compose logs` で原因を確かめる。

### MAVLink の受け取り

コンテナは、UDP の 14550 で MAVLink を待ち受ける。`compose.yaml` は、このポートをホストの `127.0.0.1:14550` に割り当てる。

- ホストで動くプログラムからは、`127.0.0.1:14550` へ送る。
- 別のコンテナ（SITL など）からは、FPV のネットワークにそのコンテナをつなぎ、サービス名 `fpv` 宛てに送る。ホストを経由しないため、Docker の種類によらず届く。

  ```shell
  # 例: ardupilot_sitl_docker のコンテナを FPV のネットワークにつなぐ
  docker network connect jpmap-terrain-fpv_default ardupilot-sitl
  # sim_vehicle.py の --mavproxy-args で、送り先を fpv にする
  #   --mavproxy-args="--out udp:fpv:14550 --streamrate 10 ..."
  ```

- Colima（macOS）は、ホストからコンテナへの UDP のポート転送に対応していないため、ホストの `127.0.0.1:14550` へ送っても届かない（実測）。上のようにコンテナ同士をつなぐか、TCP で接続する。
- TCP で接続するときは、接続先を環境変数で指定する。

  ```shell
  FPV_MAVLINK_TRANSPORT=tcp FPV_MAVLINK_HOST=host.docker.internal FPV_MAVLINK_PORT=5762 docker compose up -d
  ```

受信できていれば、ログの `[mavlink] received in last 5000 ms: ...` の数が 0 でなくなる。

### QGroundControl で見る

SITL の機体を QGroundControl（QGC）で飛ばしながら、その映像を QGC の画面に出す手順。QGC 5.1（macOS）、ArduPilot 4.7 の SITL（[ardupilot_sitl_docker](https://github.com/8ga3/ardupilot_sitl_docker)）、Colima の組み合わせで確かめた。

1. FPV のコンテナを起動する（上の「映像配信の起動」）。
2. SITL のコンテナを起動し、FPV のネットワークにつなぐ。

   ```shell
   # ardupilot_sitl_docker のディレクトリで
   docker compose up -d
   docker network connect jpmap-terrain-fpv_default ardupilot-sitl
   ```

3. QGC を起動する（UDP の 14550 で待ち受ける）。
4. ジンバル付きの機体を起動する。MAVLink の送り先を、FPV のコンテナと QGC の 2 つにする。

   ```shell
   docker exec -it ardupilot-sitl ./Tools/autotest/sim_vehicle.py \
     -v ArduCopter -f X \
     -l 35.5236,138.7460,835,180 \
     --no-rebuild --wipe-eeprom --sysid=1 --instance=0 \
     -M --add-param-file=params/gimbal-solo.parm \
     --mavproxy-args="--out udp:fpv:14550 --out udp:host.docker.internal:14550 --state-basedir=/tmp/mavlink-sitl"
   ```

   `-l` は開始地点（緯度,経度,標高,機首の方位）。上の例は河口湖の北岸。標高は実際の地表に合わせる（映像の視点は地表より下にならないよう補正するが、高すぎると宙に浮いた位置から始まる）。

5. QGC の設定を変える（初回だけ）。
   - 「Application Settings」→「General」→「Video」で、Source を `RTSP Video Stream`、RTSP URL を `rtsp://127.0.0.1:8554/fpv` にする。
   - 「Application Settings」→「Fly View」で、`Enable on Screen Camera Control` を有効にする。
6. Fly 画面で離陸する。左下の小さい画面をクリックすると、映像と地図が入れ替わる。
   - 映像をドラッグすると、ジンバルが動いてカメラの向きが変わる。
   - 地図をクリックして「Go to location」を選ぶと、機体が移動する。

地上にいる間は、地面だけが映る。

### 設定

`docker compose up` を実行するシェルの環境変数（または `docker/fpv/.env`）で指定する。

| 変数 | 既定値 | 内容 |
| --- | --- | --- |
| `FPV_VIDEO_WIDTH` / `FPV_VIDEO_HEIGHT` | `1280` / `720` | 映像の大きさ（px、偶数） |
| `FPV_VIDEO_FPS` | `15` | フレームレート（1〜60） |
| `FPV_VIDEO_ENCODER` | `x264enc tune=zerolatency speed-preset=ultrafast bitrate=4000 key-int-max=30` | H.264 エンコーダ。GStreamer の要素 1 つと、そのプロパティ（`名前=値`） |
| `FPV_VIEWER_FOV` | `60` | 垂直方向の画角（度、10〜150）。実機のカメラに合わせる |
| `FPV_VIEWER_MAP_TYPE` | `photo` | `photo`（写真）または `standard`（標準地図） |
| `FPV_GIMBAL_ROLL_PITCH_FRAME` | `earth` | ジンバル姿勢のロール・ピッチの基準（「SITL での検証」を参照） |
| `FPV_MAVLINK_TRANSPORT` / `FPV_MAVLINK_HOST` / `FPV_MAVLINK_PORT` | `udp` / `0.0.0.0` / `14550` | MAVLink の受け取り方（上の「MAVLink の受け取り」） |

ここにない変数（[spec/fpv-server.md](../spec/fpv-server.md) の「設定（環境変数）」）を使うときは、`compose.yaml` の `environment` に足す。

```shell
# 640x360、10 fps、OpenH264 でエンコードする
FPV_VIDEO_WIDTH=640 FPV_VIDEO_HEIGHT=360 FPV_VIDEO_FPS=10 \
  FPV_VIDEO_ENCODER="openh264enc bitrate=2000000" docker compose up -d
```

### 負荷とエンコーダの差し替え

GPU を使わない構成では、描画とエンコードの両方を CPU で行う。Apple M シリーズ上の Docker（arm64、Colima、CPU 6 個を割り当て）での実測は次のとおり。

- コンテナの CPU 使用率は 520〜570 %（5〜6 コア分）、メモリは約 600 MB。CPU のほとんどはブラウザの描画（SwiftShader）が使い、映像の大きさやクライアントの有無では変わらなかった。エンコード（x264、`ultrafast`）は数 % だった。
- 旋回し続ける視点を 30 fps で配信したとき、20 秒（600 フレーム）のうち、前のフレームと絵が違ったのは 1280x720 で 537、960x540 で 556、640x360 で 549 フレームだった（約 27 fps で描画できている）。

CPU が足りないマシンでは、映像のフレームレートは保たれるが、同じ画面が続けて送られて動きが粗くなる。その場合は、大きさとフレームレートを下げる。

`FPV_VIDEO_ENCODER` で、エンコーダの要素を差し替えられる。値はパイプラインの `videoconvert ! video/x-raw,format=I420` と `h264parse` の間に入る。

| エンコーダ | 指定の例 | 使える環境 |
| --- | --- | --- |
| x264（既定） | `x264enc tune=zerolatency speed-preset=ultrafast bitrate=4000 key-int-max=30` | どこでも（`bitrate` は kbit/s） |
| OpenH264 | `openh264enc bitrate=2000000` | どこでも（`bitrate` は bit/s） |
| NVIDIA（NVENC） | `nvh264enc bitrate=4000` | NVIDIA の GPU とドライバ、NVIDIA Container Toolkit |
| VA-API（Intel / AMD） | `vah264enc bitrate=4000` | `/dev/dri` をコンテナに渡した Linux |

動作を確かめたのは x264 と OpenH264 だけ。NVENC と VA-API は、GPU をコンテナへ渡す設定（`compose.yaml` の `deploy.resources` や `devices`）と、イメージへのドライバの追加が別に要る。イメージにない要素を指定すると、`[rtsp] invalid pipeline: no element "..."` を出して終了する。

GPU で描画もさせるときは、`FPV_BROWSER_GL=gpu` を `compose.yaml` の `environment` に足す（SwiftShader を使う引数を外し、描画エンジンの選択を表示ページに任せる）。未検証。

### 公開する範囲

- RTSP には認証も暗号化もない。接続できれば、誰でも映像（機体が見ている場所）を見られる。
- `compose.yaml` は、RTSP（8554/tcp）と MAVLink（14550/udp）を `127.0.0.1` に割り当てるため、既定ではこのマシンからしか使えない。ほかのマシンから再生するときは、信頼できるネットワークに限って、`ports` の `127.0.0.1:` を外す。
- 映像（RTP）は、RTSP と同じ TCP 接続で送る（RTP over RTSP）。使うポートは 8554/tcp の 1 つだけ。UDP での受信を求めたプレーヤーには対応していないと答えるため、VLC や ffmpeg は設定なしで TCP に切り替わる。
- UDP でも送るには `FPV_RTSP_TRANSPORT=any` を指定するが、UDP のポートはその都度決まるため、Docker のポートの割り当てを通しては届かない。
- ブラウザは、コンテナの中で Chromium のサンドボックスなし（`--no-sandbox`）で動かす。開くのは、同じコンテナで配信する表示ページと地理院タイルだけ。コンテナは root ではないユーザーで動かす。

### 映像に映る地図の取り扱い

映像には地理院タイル（国土地理院）の地図・写真が映る。映像の右下に、出典（「地理院タイル」）を常に表示している。

- 映像や、そこから切り出した画像を配信・公開・再配布するときは、[国土地理院コンテンツ利用規約](https://www.gsi.go.jp/kikakuchousei/kikakuchousei40182.html)と[地理院タイルの利用について](https://maps.gsi.go.jp/development/ichiran.html)に従い、出典を明記する。映像の中の出典表示を、切り抜きや重ね合わせで隠さない。
- 写真（`photo`）には、国土地理院以外が撮影・提供したデータを含むズームレベルがある。出典の書き方は、上の「地理院タイル一覧」の各タイルの説明に従う。
- タイルはコンテナのブラウザが視点に合わせてその都度取得する。まとめて取得する使い方（大量の一括ダウンロード）にはしない。

### Docker を使わずに動かす（Linux）

`Xvfb`、`chromium`、GStreamer（`gst-rtsp-server` と Python の GObject バインディングを含む）を入れた Linux なら、リポジトリルートから直接起動できる。必要なパッケージは [docker/fpv/Dockerfile](../docker/fpv/Dockerfile) を参照。

```shell
npm ci
npm run build:fpv-viewer
npm run start:stream --workspace server
```

この場合、RTSP は既定で `127.0.0.1:8554` だけで待ち受ける（`FPV_RTSP_HOST` で変える）。Docker を使わない起動は未検証。Xvfb を認証なしで起動するため、同じマシンのほかのユーザーが画面を読み、ブラウザへ入力を送れる。ほかのユーザーがいないマシンに限って使う。

## SITL での検証

実機がなくても、ArduPilot SITL（4.6 / 4.7）のジンバル付き機体から受信できる。SITL の Docker 構成は [ardupilot_sitl_docker](https://github.com/8ga3/ardupilot_sitl_docker) を使う（このリポジトリには含めない）。

以下は ArduCopter V4.6.3 / V4.7.3、macOS の Docker Desktop で確かめた手順。

### 1. SITL のコンテナを起動する

`ardupilot_sitl_docker` のディレクトリで実行する。

```shell
# ArduPilot 4.7（既定）
docker compose up -d

# ArduPilot 4.6
docker compose build --build-arg ARDUPILOT_VERSION=ArduPilot-4.6
docker compose up -d --no-build
```

### 2. ジンバル付きの機体を起動する

`-M` で SITL のジンバルシミュレータを有効にし、`MNT1_TYPE 2`（Solo ジンバル）を追加のパラメータファイルで渡す。パラメータファイルは、`ardupilot_sitl_docker` のイメージに `params/gimbal-solo.parm` として入っている。4.6 / 4.7 とも同じ手順。

```shell
docker exec -it ardupilot-sitl \
  ./Tools/autotest/sim_vehicle.py \
  -v ArduCopter \
  -f X \
  -l 35.54863,139.78096,4.2,45 \
  --no-rebuild \
  --wipe-eeprom \
  --sysid=1 \
  --instance=0 \
  -M \
  --add-param-file=params/gimbal-solo.parm \
  --mavproxy-args="--out udp:host.docker.internal:14550 --out udp:host.docker.internal:14551 --streamrate 10 --state-basedir=/tmp/mavlink-sitl"
```

- `-l` は `緯度,経度,高度,機首方向`。緯度・経度は日本国内（地理院タイルの範囲）にし、高度はその地点の標高に合わせる。合っていないと、機体が地面の下にめり込んだ位置から始まる。
- `--out` を 2 つ書くと、MAVProxy が同じ内容を両方へ送る。上の例では 14550 を QGroundControl、14551 を FPV サーバーに使う。QGroundControl を使わないなら `--out` は 1 つでよい。
- `--streamrate 10` は配信レート（Hz）。省略すると 4 Hz になる。`GIMBAL_DEVICE_ATTITUDE_STATUS` / `ATTITUDE` / `GLOBAL_POSITION_INT` のどれも、この値で届く。
- 起動時に MAVProxy が `Failed to load module: No module named 'gimbal'` を出すが、受信には影響しない。
- `params/gimbal-solo.parm` がないと言われる場合は、イメージが古い。`ardupilot_sitl_docker` を更新してビルドし直す。

`-M` と `MNT1_TYPE 2` の代わりに `--add-param-file=Tools/autotest/default_params/copter-gimbal.parm`（サーボジンバル、`MNT1_TYPE 1`）でもジンバル姿勢は届くが、ロール・ピッチが機体に対する角度で届く（「実測結果」を参照）。

この構成では、FPV サーバーを `FPV_GIMBAL_ROLL_PITCH_FRAME=vehicle` を付けて起動する。付けないと、機体が傾いている間は映像の向きがずれる。Solo ジンバルでは付けない（付けると逆にずれる）。

### 3. FPV サーバーを起動する

```shell
FPV_MAVLINK_PORT=14551 npm start --workspace server
```

Docker Desktop（macOS）では、`host.docker.internal` 宛ての送信はホストの `127.0.0.1` に届くため、待ち受けアドレスは既定（`127.0.0.1`）のままでよい。受信できていれば、次のログが出る。

```text
[mavlink] tracking vehicle: system 1
[mavlink] tracking gimbal: component 1, gimbal_device_id 1
[gimbal] using gimbal attitude for camera
[mavlink] received in last 5000 ms: attitude=50 globalPosition=50 gimbalDeviceAttitude=50 crcErrors=0 camera=gimbal streamClients=0
```

Linux の Docker Engine では、`host.docker.internal` はホストのブリッジ側のアドレス（`host-gateway`）を指すため、`127.0.0.1` では受信できないはず（未検証）。その場合は `FPV_MAVLINK_HOST` にブリッジ側のアドレスか `0.0.0.0` を指定する。

### 4. ジンバルを動かす

QGroundControl のジンバル操作か、`MAV_CMD_DO_GIMBAL_MANAGER_PITCHYAW`（ID 1000）で動かす。実測では次の指令を使った（`param1` = ピッチ、`param2` = ヨー、`param5` = フラグ。単位は度）。

| 指令 | 動き |
| --- | --- |
| ピッチ -30、ヨー 60、フラグ 0 | 機首から右へ 60° を向き、機体の旋回に追従する |
| ピッチ -30、ヨー 60、フラグ 16（`YAW_LOCK`） | 北から 60° の方位を向き、機体が旋回しても向きを保つ |

### TCP で直接つなぐ（MAVProxy を通さない）

`sim_vehicle.py` に `--no-mavproxy` を付けると、SITL の TCP ポート（5760）だけが開く。この場合の注意:

- `ardupilot_sitl_docker` の `compose.yaml` はポートを公開していない。ホストからつなぐには、同梱のサンプルを `compose.override.yaml` としてコピーしてから、コンテナを起動する。5760 が `127.0.0.1` に公開される。

  ```shell
  cp compose.override.tcp.example.yaml compose.override.yaml
  ```

- SITL は、5760 に接続されるまで起動を待つ。
- 配信レートのパラメータを設定しないと、`HEARTBEAT` しか届かない。追加のパラメータファイルに次の 3 つを書くと、`ATTITUDE` / `GLOBAL_POSITION_INT` / `GIMBAL_DEVICE_ATTITUDE_STATUS` がその値（Hz）で届く（3 つとも 10 にして確かめた）。

| ArduPilot | パラメータ |
| --- | --- |
| 4.6 | `SR0_EXTRA1` / `SR0_EXTRA3` / `SR0_POSITION` |
| 4.7 | `MAV1_EXTRA1` / `MAV1_EXTRA3` / `MAV1_POSITION`（4.7 には `SR0_*` がない） |

```shell
FPV_MAVLINK_TRANSPORT=tcp FPV_MAVLINK_HOST=127.0.0.1 FPV_MAVLINK_PORT=5760 npm start --workspace server
```

### 地形との衝突

- この SITL は、飛行中に山へ突っ込んでも止まらない（地形との衝突を判定しない）。FPV 映像では地面の中を飛ぶことになる。
- QGroundControl を接続して地形データを SITL 側へアップロードすると、山に突っ込んだところで墜落と判定されて止まる。飛行経路を確認するときは、QGroundControl を接続するかどうかで挙動が変わる。

### 実測結果

ArduCopter V4.6.3 / V4.7.3 で同じ結果だった。

| 項目 | 結果 |
| --- | --- |
| `GIMBAL_DEVICE_ATTITUDE_STATUS` の配信 | 配信される。autopilot（component 1）が代理で送り、`gimbal_device_id` は 1。ストリームの要求は不要（MAVProxy が要求する） |
| 配信レート | MAVProxy の `--streamrate` と同じ（既定 4 Hz、`--streamrate 10` で 10 Hz）。TCP 直結では配信レートのパラメータの値 |
| `flags` | 機首方位に追従: `0x2c`（`ROLL_LOCK` / `PITCH_LOCK` / `YAW_IN_VEHICLE_FRAME`）。ヨーロック: `0x3c`（`YAW_LOCK` が加わる）。`YAW_IN_EARTH_FRAME` と、フレームのフラグがどちらもない状態は出なかった |
| ヨーの基準 | 常に機首方位。ヨーロック中も、機首方位に対する角度で届く（機体の旋回に合わせて値が変わり、機首方位を足すと一定になる） |
| ロール・ピッチの基準 | Solo ジンバル（`MNT1_TYPE 2`）: 水平基準。機体が 30° 傾いても、指令した -30° のまま。サーボジンバル（`MNT1_TYPE 1`）: 機体に対するサーボの角度。機首を 30° 下げると、ピッチ -30° の指令に対して約 -15°（ヨー 60° のとき）が届く。`FPV_GIMBAL_ROLL_PITCH_FRAME=vehicle` で、指令の方向とのずれが 15〜26° から 4〜10° に、映像の水平線の傾きが 15〜25° から 3° 以下になる |
| 角速度・`delta_yaw` | どちらの構成でも、すべて NaN |
| `GIMBAL_MANAGER_INFORMATION` / `GIMBAL_MANAGER_STATUS` / `GIMBAL_DEVICE_INFORMATION` | 要求しない限り届かない |
| MAVLink の分岐 | `--out` を 2 つ指定すると、ジンバルのメッセージも含めて両方に同じ内容が届く（2 つのポートで受信して確認。QGroundControl の実物はつないでいない） |
| TCP 直結 | 配信レートのパラメータを設定しなければ `HEARTBEAT` だけ。設定すれば、ストリームの要求なしで届く |

実測したバイト列は [tests/sitlCaptures.ts](tests/sitlCaptures.ts) に保存し、[tests/sitlCaptures.unit.spec.ts](tests/sitlCaptures.unit.spec.ts) で読んでいる。

## 検証

リポジトリルートのコマンドが `server/` も対象にする。

```shell
npm run lint
npm run typecheck
npm run test:unit
```

## ライセンス

このディレクトリのコードはリポジトリと同じ Apache-2.0。

MAVLink のパースに [node-mavlink](https://github.com/ArduPilot/node-mavlink)（LGPL）を使っている。`node-mavlink` は改変せず、npm の依存関係として実行時に読み込むだけで、このリポジトリにはコードを含めていない。

サーバーを `node_modules` ごと（Docker イメージなどで）再配布する場合は、LGPL の条件（ライセンス文の同梱、利用者が `node-mavlink` を差し替えられること）を満たす必要がある。
