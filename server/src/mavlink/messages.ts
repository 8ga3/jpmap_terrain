/** メッセージの送信元（MAVLink ヘッダの system ID / component ID）。 */
export interface MessageSource {
    systemId: number;
    componentId: number;
}

/** `ATTITUDE`（ID 30）。角度は NED 基準のオイラー角。 */
export interface AttitudeMessage {
    type: "attitude";
    source: MessageSource;
    timeBootMs: number;
    /** rad（-π〜π） */
    roll: number;
    /** rad（-π〜π） */
    pitch: number;
    /** rad（-π〜π、北 = 0、時計回り正） */
    yaw: number;
    /** rad/s */
    rollSpeed: number;
    /** rad/s */
    pitchSpeed: number;
    /** rad/s */
    yawSpeed: number;
}

/** `GLOBAL_POSITION_INT`（ID 33）。整数の固定小数点値を度・メートルへ換算済み。 */
export interface GlobalPositionMessage {
    type: "globalPosition";
    source: MessageSource;
    timeBootMs: number;
    /** 度 */
    latitudeDeg: number;
    /** 度 */
    longitudeDeg: number;
    /** 平均海面からの高度 (m) */
    altitudeMslM: number;
    /** ホーム位置からの高度 (m) */
    relativeAltitudeM: number;
    /** 北向きの対地速度 (m/s) */
    velocityNorthMps: number;
    /** 東向きの対地速度 (m/s) */
    velocityEastMps: number;
    /** 下向きの対地速度 (m/s) */
    velocityDownMps: number;
    /** 機首方位（度、0〜359.99）。不明のときは null */
    headingDeg: number | null;
}

/**
 * `GIMBAL_DEVICE_ATTITUDE_STATUS`（ID 285）。
 *
 * ヨーの基準フレームは `flags` で変わる。ここでは受信した値をそのまま保持し、
 * 地球固定フレームへの変換は行わない。
 */
export interface GimbalDeviceAttitudeMessage {
    type: "gimbalDeviceAttitude";
    source: MessageSource;
    timeBootMs: number;
    /** 姿勢クォータニオン (w, x, y, z) */
    q: [number, number, number, number];
    /** 角速度 (rad/s)。不明の軸は NaN */
    angularVelocity: [number, number, number];
    /** `GIMBAL_DEVICE_FLAGS` のビット集合 */
    flags: number;
    /** `GIMBAL_DEVICE_ERROR_FLAGS` のビット集合 */
    failureFlags: number;
    /** 機首方位に対する地球固定ヨーの差 (rad)。不明のときは NaN */
    deltaYaw: number;
    /** `deltaYaw` の変化率 (rad/s)。不明のときは NaN */
    deltaYawVelocity: number;
    /** 0: 送信元コンポーネント自体がジンバル。1〜6: autopilot が代理で報告するジンバルの番号 */
    gimbalDeviceId: number;
}

export type TelemetryMessage =
    AttitudeMessage | GlobalPositionMessage | GimbalDeviceAttitudeMessage;

/** 描画には使わず、ログ出力だけに使うメッセージ（ID 280 / 281 / 283）。 */
export interface InfoMessage {
    name: string;
    source: MessageSource;
    fields: Record<string, unknown>;
}
