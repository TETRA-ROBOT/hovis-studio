package io.github.tetrarobot.hovis.lite

import io.github.tetrarobot.hovis.protocol.Drc
import io.github.tetrarobot.hovis.protocol.Herkulex
import io.github.tetrarobot.hovis.protocol.Packet
import kotlin.math.roundToInt

/**
 * DRC-005T (HOVIS Lite controller) registers, from the "DRC Register & Protocol" appendix of
 * "C Programming with Robot". The controller answers RAM_READ / EEP_READ (ACK policy 1) and passes
 * servo commands through to its HerkuleX servos.
 */
object DrcRam {
    /** A RAM range the app polls; each fits one reply packet. */
    class Block(val addr: Int, val length: Int)

    /** Settings, errors, servo count and IDs. */
    val CONFIG = Block(0, 68)
    /** 68..105: motion/task flags, buttons, remote, voltage, temperature, ADC ports, gyro, tick. */
    val SENSORS = Block(68, 38)
    /** 106..233: status error & detail [32], then position [32]. */
    val SERVOS = Block(106, 128)

    /** RAM 22: LED control (only while a task is not driving the LEDs). */
    const val RAM_LED = 22

    /** Remote key codes the robot's task (and the old remote app) use. */
    object Key {
        const val FORWARD = 0x0E
        const val BACKWARD = 0x11
        const val LEFT = 0x0D
        const val RIGHT = 0x10
        const val STOP = 0x0F
        const val NONE = 0xFE
    }

    /** r(Status Error) bits. */
    val STATUS_BITS = listOf(0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40)

    /** r(Error Code) values, Korean and English. */
    val ERROR_CODES: Map<Int, Pair<String, String>> = mapOf(
        0x01 to ("전압이 너무 낮음" to "Voltage too low"),
        0x02 to ("전압이 너무 높음" to "Voltage too high"),
        0x03 to ("온도가 너무 높음" to "Temperature too high"),
        0x11 to ("자가 점검 중 서보 무응답" to "Servo silent in self-check"),
        0x12 to ("태스크 실행 중 서보 무응답" to "Servo silent while running a task"),
        0x21 to ("EEPROM 모델명 오류" to "EEPROM model error"),
        0x22 to ("EEPROM ID 오류" to "EEPROM ID error"),
        0x23 to ("EEPROM 데이터 손상" to "EEPROM data damaged"),
        0x31 to ("서보 상태 오류" to "Servo status error"),
        0x33 to ("서보가 너무 많음" to "Too many servos"),
        0x51 to ("서보 응답 불완전·잡음" to "Servo reply incomplete / noise"),
        0x52 to ("서보 응답 체크섬 오류" to "Servo reply checksum error"),
        0x54 to ("서보 응답 ID 오류" to "Servo reply ID error"),
        0x61 to ("PC 패킷 불완전·잡음" to "PC packet incomplete / noise"),
        0x62 to ("PC 패킷 체크섬 오류" to "PC packet checksum error"),
        0x63 to ("PC 패킷 알 수 없는 명령" to "PC packet unknown command"),
        0x66 to ("PC 패킷이 너무 김" to "PC packet too long"),
        0x67 to ("PC 패킷 크기 불일치" to "PC packet size mismatch"),
        0x68 to ("PC 수신 버퍼 가득" to "PC receive buffer full"),
        0x71 to ("레지스터 범위를 벗어난 읽기·쓰기" to "Register access out of range"),
    )

    /** ADC lookup table - temperature (°C by raw value 0..255). */
    private val TEMPERATURE = doubleArrayOf(-80.57,-72.89,-64.26,-58.84,-54.8,-51.55,-48.81,-46.43,-44.32,-42.41,-40.68,-39.08,-37.59,-36.2,-34.89,-33.66,-32.49,-31.37,-30.31,-29.29,-28.31,-27.36,-26.45,-25.57,-24.72,-23.89,-23.09,-22.31,-21.54,-20.8,-20.08,-19.37,-18.68,-18.0,-17.34,-16.69,-16.05,-15.42,-14.81,-14.2,-13.61,-13.02,-12.45,-11.88,-11.32,-10.76,-10.22,-9.68,-9.15,-8.62,-8.1,-7.59,-7.08,-6.58,-6.08,-5.59,-5.1,-4.62,-4.14,-3.66,-3.19,-2.72,-2.26,-1.8,-1.34,-0.89,-0.44,0.01,0.46,0.9,1.34,1.78,2.21,2.64,3.07,3.5,3.93,4.35,4.77,5.19,5.61,6.03,6.45,6.86,7.27,7.68,8.09,8.5,8.91,9.32,9.72,10.13,10.53,10.94,11.34,11.74,12.14,12.55,12.95,13.35,13.75,14.15,14.54,14.94,15.34,15.74,16.14,16.54,16.94,17.34,17.74,18.13,18.53,18.93,19.33,19.73,20.13,20.54,20.94,21.34,21.74,22.15,22.55,22.96,23.36,23.77,24.18,24.59,25.0,25.41,25.82,26.24,26.65,27.07,27.49,27.91,28.33,28.75,29.18,29.6,30.03,30.46,30.89,31.32,31.76,32.2,32.64,33.08,33.52,33.97,34.42,34.87,35.33,35.78,36.24,36.71,37.17,37.64,38.11,38.59,39.07,39.55,40.04,40.53,41.02,41.52,42.02,42.52,43.03,43.55,44.07,44.59,45.12,45.65,46.19,46.74,47.29,47.84,48.4,48.97,49.54,50.12,50.71,51.3,51.9,52.51,53.13,53.75,54.38,55.02,55.67,56.33,56.99,57.67,58.36,59.05,59.76,60.48,61.21,61.96,62.71,63.48,64.27,65.06,65.88,66.71,67.55,68.41,69.29,70.19,71.11,72.05,73.01,74.0,75.01,76.04,77.1,78.19,79.31,80.46,81.65,82.87,84.13,85.44,86.78,88.17,89.62,91.12,92.67,94.29,95.98,97.75,99.59,101.53,103.57,105.71,107.98,110.38,112.93,115.65,118.57,121.72,125.12,128.83,132.89,137.38,142.4,148.06,154.56,162.13,171.18,182.34,196.72,216.58,247.46,310.08)

    /** Input voltage raw -> volts (0.07378 V a count). */
    fun volts(raw: Int): Double = (raw * 0.07378 * 100).roundToInt() / 100.0

    fun celsius(raw: Int): Double = TEMPERATURE[raw and 0xFF]

    /** DRS-0101: 0..1023 over 333°, 512 = 0°. */
    const val DEG_PER_COUNT = 333.0 / 1024

    fun toDegrees(position: Int): Double = ((position - 512) * DEG_PER_COUNT * 10).roundToInt() / 10.0

    fun toPosition(deg: Double): Int = (512 + deg / DEG_PER_COUNT).roundToInt().coerceIn(0, 1023)

    // ---- servo commands passed through the controller -------------------------------------

    /** Moves servos together with one S_JOG: (id, position 0..1023) pairs, travel time [ms]. */
    fun moveServos(targets: List<Pair<Int, Int>>, ms: Int): ByteArray {
        val data = ArrayList<Int>()
        data += (ms / 11.2).roundToInt().coerceIn(0, 255)
        for ((id, pos) in targets) {
            val p = pos.coerceIn(0, 1023)
            data += listOf(p and 0xFF, p shr 8, 0x00, id)
        }
        return Packet.build(Herkulex.BROADCAST_ID, Herkulex.CMD_S_JOG, *data.toIntArray())
    }

    /** Torque on/off for one servo, or every servo with id 254. */
    fun torque(id: Int, on: Boolean): ByteArray =
        Herkulex.torque(id, if (on) Herkulex.TORQUE_ON else Herkulex.TORQUE_FREE)

    fun clearServoError(id: Int): ByteArray = Herkulex.clearError(id)

    // ---- replies ---------------------------------------------------------------------------

    /** Register bytes of a controller RAM/EEP read reply for [addr], or null. */
    fun readReply(f: Herkulex.Frame, cmd: Int, addr: Int, length: Int): ByteArray? {
        if (!f.isReplyTo(Drc.ID, cmd)) return null
        if (f.data.isEmpty() || (f.data[0].toInt() and 0xFF) != addr) return null
        return f.registerBytes()?.takeIf { it.size == length }
    }

    private fun ByteArray.u8(i: Int) = this[i].toInt() and 0xFF
    private fun ByteArray.u16(i: Int) = u8(i) or (u8(i + 1) shl 8)
    private fun ByteArray.s16(i: Int) = u16(i).let { if (it and 0x8000 != 0) it - 0x10000 else it }

    /** EEP 0..3 -> model "DRC-005T" and firmware "1.39". */
    fun parseInfo(b: ByteArray): Pair<String, String> {
        val model = "DRC-%03X%c".format(b.u8(0), b.u8(1).toChar()).uppercase()
        return model to "${b.u8(2)}.${b.u8(3)}"
    }

    /** RAM 0..67. */
    fun parseConfig(b: ByteArray): DrcConfig {
        val count = minOf(32, b.u8(34))
        val ch = b.u8(8)
        return DrcConfig(
            id = b.u8(0),
            ackPolicy = b.u8(1),
            minVolts = volts(b.u8(5)),
            maxVolts = volts(b.u8(6)),
            maxCelsius = celsius(b.u8(7)),
            remoteChannel = if (ch in 0x61..0x6A) ch - 0x61 else null,
            statusError = b.u8(16),
            errorCodes = (17..21).map { b.u8(it) }.filter { it != 0 },
            servoIds = (0 until count).map { b.u8(35 + it) },
        )
    }

    private fun port(type: Int, value: Int): AdcPort {
        val cm = when (type) {
            1 -> if (value in 3 until 40) value else null // PSD: 3..40 cm, anything else = nothing in range
            2 -> if (value != 0) null else 10 // digital: 0 = something within ~10 cm
            else -> null
        }
        return AdcPort(type, value, cm)
    }

    /** RAM 68..105. */
    fun parseSensors(b: ByteArray): DrcSensors {
        fun at(addr: Int) = addr - SENSORS.addr
        val accGyro = b.u8(at(85)) == 1
        val key = b.u8(at(75))
        val dir = b.u8(at(99)).let { if (it and 0x80 != 0) it - 0x100 else it }
        return DrcSensors(
            playingMotion = b.u8(at(68)) == 1,
            playingTask = b.u8(at(69)),
            charger = b.u8(at(70)) == 1,
            buttons = b.u8(at(73)),
            remoteKey = if (key == Key.NONE) null else key,
            volts = volts(b.u8(at(76))),
            celsius = celsius(b.u8(at(77))),
            light = b.u8(at(78)),
            port1 = port(b.u8(at(79)), b.u16(at(81))),
            port2 = port(b.u8(at(80)), b.u16(at(83))),
            acc = if (accGyro) listOf(86, 88, 90).map { (b.s16(at(it)) / 265.0 * 100).roundToInt() / 100.0 } else null,
            gyro = if (accGyro) listOf(92, 94, 96).map { (b.s16(at(it)) / 32768.0 * 2000 * 10).roundToInt() / 10.0 } else null,
            soundCount = b.u8(at(98)),
            soundDirection = dir,
            touch = b.u8(at(100)) == 1,
            tick = b.u16(at(101)),
        )
    }

    /** RAM 106..233 for the servos in r(Servo ID[]). */
    fun parseServos(b: ByteArray, ids: List<Int>): List<ServoState> = ids.mapIndexed { n, id ->
        val error = b.u8(2 * n)
        val position = b.u16(64 + 2 * n) and 0x1FFF // keep the low 13 bits
        ServoState(id, error, b.u8(2 * n + 1), missing = error == 0x80, position = position, deg = toDegrees(position))
    }
}

data class DrcConfig(
    val id: Int,
    val ackPolicy: Int,
    val minVolts: Double,
    val maxVolts: Double,
    val maxCelsius: Double,
    /** The remote channel the controller listens on (0..9), from RAM 8. */
    val remoteChannel: Int?,
    val statusError: Int,
    val errorCodes: List<Int>,
    val servoIds: List<Int>,
)

/** One ADC port: type 0 none, 1 PSD (cm), 2 digital distance, 3 DRX-0001M. */
data class AdcPort(val type: Int, val value: Int, val cm: Int?)

data class DrcSensors(
    val playingMotion: Boolean,
    /** 0 stopped, 1 running, 3 debug. */
    val playingTask: Int,
    val charger: Boolean,
    /** bit 0 MODE, 1 OK, 2 UP, 3 DOWN, 4 LEFT, 5 RIGHT. */
    val buttons: Int,
    val remoteKey: Int?,
    val volts: Double,
    val celsius: Double,
    val light: Int,
    val port1: AdcPort,
    val port2: AdcPort,
    /** g, when the acc/gyro module is fitted. */
    val acc: List<Double>?,
    /** deg/s. */
    val gyro: List<Double>?,
    val soundCount: Int,
    /** -2 (left) .. 2 (right). */
    val soundDirection: Int,
    val touch: Boolean,
    val tick: Int,
)

data class ServoState(
    val id: Int,
    val error: Int,
    val detail: Int,
    /** The controller could not talk to this servo. */
    val missing: Boolean,
    val position: Int,
    val deg: Double,
)
