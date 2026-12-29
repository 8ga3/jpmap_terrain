/**
 * クォータニオン (w, x, y, z)。MAVLink と同じ並びで、(1, 0, 0, 0) が無回転。
 *
 * 座標系は NED（x = 北 / 前、y = 東 / 右、z = 下）の右手系。`multiply(a, b)` は
 * 「b の回転のあとに、基準フレームの軸まわりで a の回転を掛ける」合成になる。
 */
export type Quat = readonly [number, number, number, number];

export const IDENTITY: Quat = [1, 0, 0, 0];

export function multiply(a: Quat, b: Quat): Quat {
    const [aw, ax, ay, az] = a;
    const [bw, bx, by, bz] = b;
    return [
        aw * bw - ax * bx - ay * by - az * bz,
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
    ];
}

/** 長さ 1 に正規化する。長さが 0 か、有限でない成分を含むときは null。 */
export function normalize(q: Quat): Quat | null {
    const norm = Math.hypot(q[0], q[1], q[2], q[3]);
    if (!Number.isFinite(norm) || norm < 1e-6) return null;
    return [q[0] / norm, q[1] / norm, q[2] / norm, q[3] / norm];
}

/** z 軸（下向き）まわりの回転。正の値で、上から見て時計回り（北から東へ）。 */
export function fromYaw(yaw: number): Quat {
    return [Math.cos(yaw / 2), 0, 0, Math.sin(yaw / 2)];
}

/** 航空機のオイラー角（ヨー → ピッチ → ロールの順に回す Z-Y-X）から作る。 */
export function fromEuler(roll: number, pitch: number, yaw: number): Quat {
    const cr = Math.cos(roll / 2);
    const sr = Math.sin(roll / 2);
    const cp = Math.cos(pitch / 2);
    const sp = Math.sin(pitch / 2);
    const cy = Math.cos(yaw / 2);
    const sy = Math.sin(yaw / 2);
    return [
        cr * cp * cy + sr * sp * sy,
        sr * cp * cy - cr * sp * sy,
        cr * sp * cy + sr * cp * sy,
        cr * cp * sy - sr * sp * cy,
    ];
}

/** 逆回転（単位クォータニオンの共役）。 */
export function conjugate(q: Quat): Quat {
    return [q[0], -q[1], -q[2], -q[3]];
}

/** ベクトルを q で回す（v' = q v q⁻¹）。 */
export function rotate(
    q: Quat,
    v: readonly [number, number, number],
): [number, number, number] {
    const [, x, y, z] = multiply(
        multiply(q, [0, v[0], v[1], v[2]]),
        conjugate(q),
    );
    return [x, y, z];
}

/** ヨー（z 軸まわりの角度、rad）を取り出す。`fromEuler` の逆。 */
export function yawOf(q: Quat): number {
    const [w, x, y, z] = q;
    return Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
}

/** 回転ベクトル（向きが回転軸、長さが回転角 rad、最短の向き）へ変換する。 */
export function toRotationVector(q: Quat): [number, number, number] {
    // q と -q は同じ回転。w を正にそろえて、回転角を π 以下にする。
    const sign = q[0] < 0 ? -1 : 1;
    const w = Math.min(q[0] * sign, 1);
    const sinHalf = Math.hypot(q[1], q[2], q[3]);
    if (sinHalf < 1e-12) return [0, 0, 0];
    const scale = (2 * Math.atan2(sinHalf, w) * sign) / sinHalf;
    return [q[1] * scale, q[2] * scale, q[3] * scale];
}

/** 回転ベクトル（向きが回転軸、長さが回転角 rad）から作る。 */
export function fromRotationVector(x: number, y: number, z: number): Quat {
    const angle = Math.hypot(x, y, z);
    if (angle < 1e-12) return IDENTITY;
    const scale = Math.sin(angle / 2) / angle;
    return [Math.cos(angle / 2), x * scale, y * scale, z * scale];
}
