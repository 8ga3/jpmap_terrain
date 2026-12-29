/**
 * FPV 表示ページ
 *
 * FPV サーバー（`server/`）から WebSocket で受け取った機体の位置とカメラの向きを、
 * グローブ地形のカメラへ適用して描く。ローカルで FPV サーバーと合わせて使うための
 * ページで、公開デモサイトには含めない（手順は `server/README.md`）。
 *
 * カメラは roiorbit デモと同じ方式で、専用の `FreeCamera` を真の ECEF 座標へ直接
 * 配置し、その視錐台で地形タイルを更新する（内蔵カメラは使わない）。
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera.js";
import { Frustum } from "@babylonjs/core/Maths/math.frustum.js";
import { Plane } from "@babylonjs/core/Maths/math.plane.js";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector.js";

import { lockCameraInput } from "../demos/shared/lockControls";
import { JpmapTerrain } from "../lib/jpmapTerrain";
import type { JpmapTerrainOptions } from "../lib/types";
import { DEG2RAD } from "../terrain/geo/ecef";
import { connectPoseClient, type PoseClientStatus } from "./poseClient";
import type { PoseMessage } from "./poseMessage";
import {
    cameraFrameToRef,
    createCameraFrame,
    depressionDegOf,
    gazePointOf,
    headingDegOf,
} from "./poseTransform";
import { type FpvViewerOptions, parseViewerOptions } from "./viewerOptions";

const MOUNT_ID = "root";
const STATUS_ID = "status";

/** 位置が届くまでの表示位置（東京駅）。 */
const INITIAL_POSITION = { lat: 35.681236, lon: 139.767125 };

/** FPV カメラの near / far clip [m]。高度 3000 m での水平線（約 200 km）まで描く。 */
const CAMERA_MIN_Z = 1;
const CAMERA_MAX_Z = 300000;
/** 視線の先に置く注視点までの距離 [m]（向きを決めるだけで、値に意味はない）。 */
const TARGET_DISTANCE_M = 1000;
/** 地形タイルを更新する間隔 [ms]（flight / roiorbit デモと同じ値）。 */
const TILE_REFRESH_INTERVAL_MS = 300;
/**
 * 視線がこの角度以上動いたら、間隔を待たずに地形タイルを更新する。ジンバルや機体が
 * 速く回ると、次の更新までに、タイルを選んでいない範囲が画面に入るため。
 */
const TILE_REFRESH_TURN_COS = Math.cos(3 * DEG2RAD);
/** 視線が動いたときの更新でも空ける最小間隔 [ms]。 */
const TILE_REFRESH_MIN_INTERVAL_MS = 50;
/**
 * カメラを地形の表面から離しておく高さ [m]。受信した高度と地形の標高には誤差があり、
 * 地上にいる機体のカメラが地形の下に入ると、地形の裏側が映るため。
 */
const GROUND_CLEARANCE_M = 2;

const STATUS_TEXT: Record<PoseClientStatus, string> = {
    connecting: "FPV サーバーへ接続中",
    open: "接続済み",
    closed: "FPV サーバーに接続できません（再接続を待っています）",
};

/** 配信用でないときだけ、接続の状態と受信した位置を画面に出す。 */
function createStatusView(options: FpvViewerOptions) {
    const element = document.getElementById(STATUS_ID);
    if (!element || options.clean) {
        element?.remove();
        return { setStatus: () => {}, setPose: () => {} };
    }
    let status: PoseClientStatus = "connecting";
    let pose: PoseMessage | null = null;
    const render = (): void => {
        const lines = [`${STATUS_TEXT[status]}（${options.wsUrl}）`];
        if (status === "open") {
            const position = pose?.position;
            lines.push(
                position
                    ? `位置: ${position.latitudeDeg.toFixed(6)}, ${position.longitudeDeg.toFixed(6)} / 高度 ${position.altitudeMslM.toFixed(1)} m`
                    : "位置: 未受信",
                pose?.camera
                    ? `カメラの向き: ${pose.camera.source === "gimbal" ? "ジンバル" : "機体"}`
                    : "カメラの向き: 未受信",
            );
        }
        element.textContent = lines.join("\n");
    };
    render();
    return {
        setStatus: (next: PoseClientStatus) => {
            status = next;
            render();
        },
        setPose: (next: PoseMessage) => {
            // 位置の表示は 1 秒に数回で足りる。毎回書き換えると描画の負担になる。
            const changed =
                !pose ||
                (pose.position === null) !== (next.position === null) ||
                pose.camera?.source !== next.camera?.source ||
                next.seq % 10 === 0;
            pose = next;
            if (changed) render();
        },
    };
}

/**
 * FPV カメラの視錐台で地形タイルを更新する（roiorbit デモと同じ方式）。
 * 呼び出しは一定間隔に間引き、前回の更新が終わるまでは次を始めない。
 */
function createTileRefresher(viewer: JpmapTerrain, camera: FreeCamera) {
    const rawPlanes: Plane[] = Array.from(
        { length: 6 },
        () => new Plane(0, 0, 0, 0),
    );
    const viewOnly = new Matrix();
    const transform = new Matrix();
    const planes = Array.from({ length: 6 }, () => ({
        normal: { x: 0, y: 0, z: 0 },
        d: 0,
    }));
    const cameraPosition = { x: 0, y: 0, z: 0 };
    const lastForward = new Vector3();
    let lastRefreshMs = Number.NEGATIVE_INFINITY;
    let inFlight = false;

    return (
        nowMs: number,
        forward: Vector3,
        gazeLat: number,
        gazeLon: number,
    ): void => {
        if (inFlight) return;
        const elapsedMs = nowMs - lastRefreshMs;
        const turned =
            Vector3.Dot(forward, lastForward) < TILE_REFRESH_TURN_COS &&
            elapsedMs >= TILE_REFRESH_MIN_INTERVAL_MS;
        if (elapsedMs < TILE_REFRESH_INTERVAL_MS && !turned) return;
        lastRefreshMs = nowMs;
        lastForward.copyFrom(forward);
        // view 行列の並進（ECEF の絶対位置、約 6.4e6 m）を含めたまま projection と
        // 合成すると桁落ちするため、回転だけの行列で平面を作る
        // （spec/terrain-api.md の refreshTerrainWithExternalFrustum を参照）。
        viewOnly.copyFrom(camera.getViewMatrix());
        viewOnly.setRowFromFloats(3, 0, 0, 0, 1);
        viewOnly.multiplyToRef(camera.getProjectionMatrix(), transform);
        Frustum.GetPlanesToRef(transform, rawPlanes);
        for (let i = 0; i < 6; i++) {
            const source = rawPlanes[i];
            const target = planes[i];
            target.normal.x = source.normal.x;
            target.normal.y = source.normal.y;
            target.normal.z = source.normal.z;
            target.d = source.d;
        }
        cameraPosition.x = camera.position.x;
        cameraPosition.y = camera.position.y;
        cameraPosition.z = camera.position.z;

        inFlight = true;
        void viewer
            .refreshTerrainWithExternalFrustum(
                gazeLat,
                gazeLon,
                planes,
                cameraPosition,
                0,
            )
            .catch((error: unknown) => {
                console.error(
                    `[fpv] failed to refresh terrain: ${error instanceof Error ? error.message : String(error)}`,
                );
            })
            .finally(() => {
                inFlight = false;
            });
    };
}

async function start(): Promise<void> {
    const mount = document.getElementById(MOUNT_ID);
    if (!mount) throw new Error(`#${MOUNT_ID} mount element not found`);
    const options = parseViewerOptions(location.search, location.hostname);
    if (options.size) {
        mount.style.width = `${options.size.width}px`;
        mount.style.height = `${options.size.height}px`;
    }

    const terrainOptions: JpmapTerrainOptions = {
        ...(options.engine ? { engine: options.engine } : {}),
        ...INITIAL_POSITION,
        mapType: options.mapType,
        viewMode: "3d",
        // カメラは受信した位置・姿勢だけで動かす。
        enablePan: false,
        enableKeyboardPan: false,
    };
    const viewer = await JpmapTerrain.create(mount, terrainOptions);
    // 視点を操作する UI は使えないため、常に出さない。出典の表示は残す。
    viewer.showCompass = false;
    viewer.showZoomButtons = false;
    viewer.showLocateMe = false;
    viewer.showViewModeButton = false;
    viewer.showScaleBar = false;
    viewer.showMapToggle = !options.clean;

    const scene = viewer.__debugScene;
    if (!scene) throw new Error("scene not available");

    // 地形タイルの細かさは、内蔵カメラの画角で決まる。描画に使うカメラと同じ画角に
    // しておかないと、望遠では粗く、広角では細かすぎるタイルが選ばれる。
    if (scene.activeCamera) scene.activeCamera.fov = options.fovDeg * DEG2RAD;

    const camera = new FreeCamera("fpv-camera", Vector3.Zero(), scene);
    camera.minZ = CAMERA_MIN_Z;
    camera.maxZ = CAMERA_MAX_Z;
    camera.fov = options.fovDeg * DEG2RAD;
    camera.inputs.clear();

    const frame = createCameraFrame();
    const target = new Vector3();
    const refreshTiles = createTileRefresher(viewer, camera);
    const status = createStatusView(options);
    /** 最後に受信した位置とカメラの向き。片方だけ届かなくなっても、前の値を使い続ける。 */
    let position: PoseMessage["position"] = null;
    let cameraPose: PoseMessage["camera"] = null;
    let applied = false;

    const applyPose = (): void => {
        if (!position || !cameraPose) return;
        // 標高が読み込めていない地点（null）では、受信した高度をそのまま使う。
        const groundM = viewer.terrainElevAt(
            position.latitudeDeg,
            position.longitudeDeg,
        );
        const altitudeM =
            groundM === null
                ? position.altitudeMslM
                : Math.max(position.altitudeMslM, groundM + GROUND_CLEARANCE_M);
        cameraFrameToRef(
            position.latitudeDeg,
            position.longitudeDeg,
            altitudeM,
            cameraPose.q,
            frame,
        );
        camera.position.copyFrom(frame.position);
        // 映像の上方向をそのまま渡すことで、ロールも反映する。
        camera.upVector.copyFrom(frame.up);
        frame.forward
            .scaleToRef(TARGET_DISTANCE_M, target)
            .addInPlace(frame.position);
        camera.setTarget(target);

        if (!applied) {
            // 最初の位置・姿勢が決まってから、内蔵カメラと入れ替える。
            applied = true;
            viewer.detachTileCamera();
            scene.activeCamera = camera;
            lockCameraInput(viewer);
        }
        const gaze = gazePointOf(
            frame,
            depressionDegOf(cameraPose.q),
            position.relativeAltitudeM,
        );
        refreshTiles(performance.now(), frame.forward, gaze.lat, gaze.lon);
    };

    connectPoseClient({
        url: options.wsUrl,
        onStatus: status.setStatus,
        onPose: (message) => {
            status.setPose(message);
            if (message.position) position = message.position;
            if (message.camera) cameraPose = message.camera;
        },
    });

    // 受信のたびではなく描画のたびに適用する。受信が描画より速くても、
    // カメラの更新は 1 フレームに 1 回で足りる。
    scene.onBeforeRenderObservable.add(applyPose);

    // 開発ビルドでだけ、確認用に内部状態を公開する（デモと同じ規約）。
    if (process.env.NODE_ENV !== "production") {
        const debug = window as unknown as Record<string, unknown>;
        debug.viewer = viewer;
        debug.scene = scene;
        debug.fpvCamera = camera;
        debug.fpvHeadingDeg = () =>
            cameraPose ? headingDegOf(cameraPose.q) : null;
    }
}

// `#root` がない環境（テストなど）では起動しない。
if (
    typeof document !== "undefined" &&
    document.getElementById(MOUNT_ID) !== null
) {
    start().catch((error: unknown) => {
        console.error(
            `[fpv] failed to start: ${error instanceof Error ? error.message : String(error)}`,
        );
    });
}
