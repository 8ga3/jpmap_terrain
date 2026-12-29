import type { MessageSource, TelemetryMessage } from "./messages.ts";

export interface SourceFilterOptions {
    /** 対象機体の system ID。未指定なら最初に受信した機体に固定する。 */
    systemId?: number;
    /** 機体の位置・姿勢を送る component ID。未指定なら autopilot（1）。 */
    vehicleComponentId?: number;
    /** 対象ジンバルの送信元 component ID。未指定なら最初に受信したジンバルに固定する。 */
    gimbalComponentId?: number;
    /** 対象ジンバルの `gimbal_device_id`。未指定なら最初に受信したジンバルに固定する。 */
    gimbalDeviceId?: number;
}

/** `MAV_COMP_ID_AUTOPILOT1`。 */
const AUTOPILOT_COMPONENT_ID = 1;

export interface GimbalIdentity extends MessageSource {
    gimbalDeviceId: number;
}

/**
 * 複数の機体・ジンバルが同じリンクに流れてくる場合に、対象を 1 つに絞る。
 *
 * 指定がなければ最初に受信したものに固定する。途中で別の機体へ切り替わると
 * 映像の位置が飛ぶため、固定した対象は変えない。
 *
 * 機体の位置・姿勢は 1 つの component（既定は autopilot）からだけ受け取る。
 * 同じ機体のジンバルやコンパニオンコンピュータも `ATTITUDE` を送ることがあり、
 * 混ぜると姿勢が 2 つの値の間で飛ぶため。
 */
export class SourceFilter {
    private readonly options: SourceFilterOptions;
    private readonly vehicleComponentId: number;
    private lockedSystemId: number | null;
    private lockedGimbal: GimbalIdentity | null = null;

    constructor(options: SourceFilterOptions = {}) {
        this.options = options;
        this.vehicleComponentId =
            options.vehicleComponentId ?? AUTOPILOT_COMPONENT_ID;
        this.lockedSystemId = options.systemId ?? null;
    }

    /** 固定中のジンバル。まだ受信していなければ null。 */
    get gimbal(): GimbalIdentity | null {
        return this.lockedGimbal;
    }

    /** 固定中の機体の system ID。まだ決まっていなければ null。 */
    get systemId(): number | null {
        return this.lockedSystemId;
    }

    accept(message: TelemetryMessage): boolean {
        const { systemId, componentId } = message.source;
        if (message.type !== "gimbalDeviceAttitude") {
            if (componentId !== this.vehicleComponentId) return false;
            if (this.lockedSystemId === null) {
                this.lockedSystemId = systemId;
                console.info(`[mavlink] tracking vehicle: system ${systemId}`);
            }
            return systemId === this.lockedSystemId;
        }

        // 機体が決まるまでジンバルは受け取らない。ジンバルのメッセージで機体を
        // 決めると、対象外のジンバルが先に届いたときに別の機体へ固定してしまう。
        if (systemId !== this.lockedSystemId) return false;
        const { gimbalComponentId, gimbalDeviceId } = this.options;
        if (
            gimbalComponentId !== undefined &&
            componentId !== gimbalComponentId
        ) {
            return false;
        }
        if (
            gimbalDeviceId !== undefined &&
            message.gimbalDeviceId !== gimbalDeviceId
        ) {
            return false;
        }
        if (this.lockedGimbal === null) {
            this.lockedGimbal = {
                systemId,
                componentId,
                gimbalDeviceId: message.gimbalDeviceId,
            };
            console.info(
                `[mavlink] tracking gimbal: component ${componentId}, gimbal_device_id ${message.gimbalDeviceId}`,
            );
        }
        return (
            componentId === this.lockedGimbal.componentId &&
            message.gimbalDeviceId === this.lockedGimbal.gimbalDeviceId
        );
    }
}
