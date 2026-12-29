#!/usr/bin/env python3
"""GStreamer のパイプラインを RTSP で配信する。

`gst-rtsp-server` を使う。パイプラインは引数で受け取り、接続したクライアント全体で
1 本を共有する（クライアントごとに画面の取り込みとエンコードを増やさない）。
起動は `server/src/streamMain.ts` から行う。
"""

import argparse
import signal
import sys

import gi

gi.require_version("Gst", "1.0")
gi.require_version("GstRtsp", "1.0")
gi.require_version("GstRtspServer", "1.0")
from gi.repository import GLib, Gst, GstRtsp, GstRtspServer  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", required=True)
    parser.add_argument("--port", required=True)
    parser.add_argument("--path", required=True)
    parser.add_argument("--launch", required=True)
    parser.add_argument("--transport", choices=["tcp", "any"], default="tcp")
    args = parser.parse_args()

    Gst.init(None)
    # 記述の誤り（存在しない要素など）は、クライアントが接続する前に検出する。
    try:
        Gst.parse_launch(args.launch)
    except GLib.Error as error:
        print(f"invalid pipeline: {error.message}", file=sys.stderr, flush=True)
        return 2

    server = GstRtspServer.RTSPServer()
    server.set_address(args.host)
    server.set_service(args.port)

    factory = GstRtspServer.RTSPMediaFactory()
    factory.set_launch(f"( {args.launch} )")
    factory.set_shared(True)
    if args.transport == "tcp":
        # 映像（RTP）を RTSP と同じ TCP 接続だけで送る。UDP を求めたクライアントには
        # 対応していないと答えるため、クライアントは TCP で接続し直す。
        factory.set_protocols(GstRtsp.RTSPLowerTrans.TCP)
    server.get_mount_points().add_factory(args.path, factory)

    if server.attach(None) == 0:
        print(
            f"failed to listen on {args.host}:{args.port}",
            file=sys.stderr,
            flush=True,
        )
        return 1

    def on_client(_server, client):
        address = client.get_connection().get_ip()
        print(f"client connected: {address}", flush=True)
        client.connect(
            "closed",
            lambda _client: print(f"client disconnected: {address}", flush=True),
        )

    server.connect("client-connected", on_client)

    loop = GLib.MainLoop()
    for signum in (signal.SIGINT, signal.SIGTERM):
        GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signum, loop.quit)
    print(
        f"serving rtsp://{args.host}:{args.port}{args.path}",
        flush=True,
    )
    loop.run()
    return 0


if __name__ == "__main__":
    sys.exit(main())
