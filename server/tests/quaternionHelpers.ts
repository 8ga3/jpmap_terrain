import { multiply, type Quat } from "../src/math/quaternion.ts";

export const DEG = Math.PI / 180;

/** ベクトルを q で回す（v' = q v q⁻¹）。 */
export function rotate(
    q: Quat,
    v: readonly [number, number, number],
): [number, number, number] {
    const conjugate: Quat = [q[0], -q[1], -q[2], -q[3]];
    const [, x, y, z] = multiply(multiply(q, [0, ...v]), conjugate);
    return [x, y, z];
}

/** カメラの視線（機体・ジンバルの前方向）を NED のベクトルで返す。 */
export const forwardOf = (q: Quat) => rotate(q, [1, 0, 0]);

/** カメラの下方向を NED のベクトルで返す。 */
export const downOf = (q: Quat) => rotate(q, [0, 0, 1]);

/** 方位角（北 = 0、東 = 90°）と俯仰角（上向きが正）から、視線の NED ベクトルを作る。 */
export function direction(
    headingDeg: number,
    elevationDeg: number,
): [number, number, number] {
    const h = headingDeg * DEG;
    const e = elevationDeg * DEG;
    return [Math.cos(e) * Math.cos(h), Math.cos(e) * Math.sin(h), -Math.sin(e)];
}
