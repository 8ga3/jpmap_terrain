/**
 * ArduPilot SITL（ardupilot_sitl_docker）から実際に受信した MAVLink 2 のデータグラム。
 *
 * MAVProxy の `--out udp:...` で受信した UDP データグラムをそのまま 16 進数で保存している
 * （1 データグラム = 1 フレーム）。取得手順は `server/README.md` の「SITL での検証」。
 *
 * どれも、ジンバルへ「ピッチ -30°、ヨー 60°」を指令し、機体を前進させている最中のもの。
 */

export interface SitlCapture {
    /** `ATTITUDE`（ID 30） */
    attitude: string;
    /** `GLOBAL_POSITION_INT`（ID 33） */
    globalPosition: string;
    /** `GIMBAL_DEVICE_ATTITUDE_STATUS`（ID 285） */
    gimbal: string;
}

export interface SitlCaptureSet {
    version: string;
    /** Solo ジンバル（`MNT1_TYPE 2`）。ヨーは機首方位に追従。機体は北向きで機首を 30° 下げている */
    soloFollow: SitlCapture;
    /** Solo ジンバル（`MNT1_TYPE 2`）。ヨーロック。機体は旋回中 */
    soloYawLock: SitlCapture;
    /** サーボジンバル（`MNT1_TYPE 1`）。ヨーは機首方位に追従。機体は北向きで機首を 30° 下げている */
    servoFollow: SitlCapture;
    /** サーボジンバル（`MNT1_TYPE 1`）。ヨーロック。機体は東向きで機首を 30° 下げている */
    servoYawLock: SitlCapture;
}

export const SITL_CAPTURES: SitlCaptureSet[] = [
    {
        version: "ArduCopter V4.6.3",
        soloFollow: {
            attitude:
                "fd1c00004a01011e0000702201000b38433b151806bf2d83adbb4a42feba5bce05bb1ca76c3a5455",
            globalPosition:
                "fd1c00004b01012100007022010003543015c0e15053d85e00001d4e0000ae0300000000828c29cc",
            gimbal: "fd3100005e01011d010070220100ee25563fee83043ef88565beea46f73e0000c07f0000c07f0000c07f000000002c0000000000c07f0000c07f01ebd3",
        },
        soloYawLock: {
            attitude:
                "fd1c00009f01011e0000a0970100d768fc3a17712b38006148c090926c39dbddbd3ab4c4e7399c41",
            globalPosition:
                "fd1c0000a00101210000a0970100626f3015c3e15053d85e00001e4e0000fffffeff00008e46cc83",
            gimbal: "fd310000b301011d0100a0970100ecfcf43e293a66bee64903be0dce56bf0000c07f0000c07f0000c07f000000003c0000000000c07f0000c07f017219",
        },
        servoFollow: {
            attitude:
                "fd1c0000ab01011e0000cd1201008c22363b451506bf6eb6a7bb66931c3a7cf86a3b601b8e39f47f",
            globalPosition:
                "fd1c0000ac0101210000cd12010022543015c1e15053ce5e00000e4e0000ae0300000000838c1e4c",
            gimbal: "fd310000bf01011d0100cd120100fe88523f6ed5823e4d31073bd21e023f0000c07f0000c07f0000c07f000000002c0000000000c07f0000c07f0194c4",
        },
        servoYawLock: {
            attitude:
                "fd1c00003601011e0000839b0100b8c2e03acefa05bf21b1c83fad8271ba6bce9dba8ab8653a076b",
            globalPosition:
                "fd1c0000370101210000839b0100696f3015bfe85053c45e00000a4e000000004103000017233e4b",
            gimbal: "fd3100004a01011d0100839b0100dfcc743f664f0abe347e31b935dd84be0000c07f0000c07f0000c07f000000003c0000000000c07f0000c07f01c6d4",
        },
    },
    {
        version: "ArduCopter V4.7.3",
        soloFollow: {
            attitude:
                "fd1c0000ce01011e0000e4380100cdaa5f3b511c06bf26b1adbb24e51fba7b06503a28f551ba5efe",
            globalPosition:
                "fd1c0000cf0101210000e438010031503015c1e15053ce5e00000e4e00004903ffffffff828c6ca0",
            gimbal: "fd310000e301011d0100e4380100ee25563fee83043ef88565beea46f73e0000c07f0000c07f0000c07f000000002c0000000000c07f0000c07f014c4b",
        },
        soloYawLock: {
            attitude:
                "fd1c0000cf01011e00005ca201008ac4c33acd402c3ae22b2140705c38b99f2ea43a09e6063fe5cd",
            globalPosition:
                "fd1c0000d001012100005ca201005c6f3015c2e15053ce5e0000124e0000fffffeff00005c3884e3",
            gimbal: "fd310000e401011d01005ca201009158373fbbd531be768244be16ec25bf0000c07f0000c07f0000c07f000000003c0000000000c07f0000c07f012d5b",
        },
        servoFollow: {
            attitude:
                "fd1c00009301011e00007c1a0200f3b95d3be41806bff990b2bbc08ba7b8d068083ab8d75a392aef",
            globalPosition:
                "fd1c00009401012100007c1a020011533015c1e15053d85e0000164e00009c0300000000818c2330",
            gimbal: "fd310000a701011d01007c1a0200718f523f45b4823ed5de0f3bae1c023f0000c07f0000c07f0000c07f000000002c0000000000c07f0000c07f01d014",
        },
        servoYawLock: {
            attitude:
                "fd1c00008001011e0000529e02002b45283ba30506bf8b2ec93f0866843a00454cb75cc9cd3956b7",
            globalPosition:
                "fd1c0000810101210000529e0200e072301560eb5053ce5e0000124e0000fdff890300002d236b89",
            gimbal: "fd3100009401011d0100529e0200029e743f24b80bbe89e83ab932d785be0000c07f0000c07f0000c07f000000003c0000000000c07f0000c07f012c1f",
        },
    },
];
