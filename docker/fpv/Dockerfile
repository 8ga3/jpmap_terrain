# FPV 配信サーバー（MAVLink 受信 + 表示ページの映像を RTSP で配信）のイメージ。
#
# ビルドコンテキストはリポジトリルート（`compose.yaml` 側で `context: ../..` を指定）。
# GPU を使わない構成（WebGL は SwiftShader、エンコードは x264enc）で、
# amd64 / arm64 のどちらでもビルドできる。
#
# Node.js のバージョンは `.tool-versions` に合わせる。
ARG NODE_VERSION=26.15.1

# ---- 表示ページのビルド ----
FROM node:${NODE_VERSION}-bookworm-slim AS viewer

WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/package.json
# `prepare`（husky）は Git の作業ツリーが要るため、スクリプトは実行しない。
RUN npm ci --ignore-scripts

COPY tsconfig.json vite.fpv.config.ts ./
COPY src src
COPY assets assets
COPY server/viewer server/viewer
RUN npm run build:fpv-viewer

# ---- 実行用 ----
FROM node:${NODE_VERSION}-bookworm-slim

# - xvfb: 仮想ディスプレイ
# - chromium: 表示ページを開くブラウザ
# - fonts-noto-cjk: 出典の表示（日本語）に使うフォント
# - gstreamer1.0-*: 画面の取り込み（-x の ximagesrc）、H.264 エンコード（-ugly の
#   x264enc）、RTP（-good）、h264parse（-bad）
# - gir1.2-gst-rtsp-server-1.0 / python3-gi: RTSP サーバー（`rtspServer.py`）
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        xvfb \
        chromium \
        fonts-noto-cjk \
        gstreamer1.0-tools \
        gstreamer1.0-x \
        gstreamer1.0-plugins-base \
        gstreamer1.0-plugins-good \
        gstreamer1.0-plugins-bad \
        gstreamer1.0-plugins-ugly \
        gir1.2-gst-rtsp-server-1.0 \
        python3-gi \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/package.json
RUN npm ci --ignore-scripts --omit=dev --workspace server \
    && npm cache clean --force

COPY server/src server/src
COPY --from=viewer /app/server/viewer/dist server/viewer/dist

# root では動かさない。ブラウザのプロファイルと X11 のソケットは /tmp に作る
# （`compose.yaml` で tmpfs にする）。
USER node
ENV HOME=/home/node

# コンテナの外から届くよう、すべてのアドレスで待ち受ける。外へ公開する範囲は、
# `compose.yaml` のポートの割り当てで決める。
ENV FPV_MAVLINK_HOST=0.0.0.0 \
    FPV_RTSP_HOST=0.0.0.0

# MAVLink（UDP）と RTSP
EXPOSE 14550/udp 8554/tcp

CMD ["node", "server/src/streamMain.ts"]
