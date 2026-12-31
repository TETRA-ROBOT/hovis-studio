package io.github.tetrarobot.hovis.protocol

import kotlin.math.roundToInt

/**
 * HerkuleX smart servo (DRS-0101 … DRS-0602) commands, sent straight to the servo bus over a
 * USB-serial adapter. Same packet frame as [Packet]; register addresses and models follow
 * herkulex-playground (src/core/protocol.js, models.js, status.js).
 */
object Herkulex {
    const val BROADCAST_ID = 0xFE
    const val MAX_ID = 0xFD
    const val ACK_FLAG = 0x40
    const val MAX_PLAYTIME_MS = 2856

    const val CMD_EEP_WRITE = 0x01
    const val CMD_EEP_READ = 0x02
    const val CMD_RAM_WRITE = 0x03
    const val CMD_RAM_READ = 0x04
    const val CMD_I_JOG = 0x05
    const val CMD_S_JOG = 0x06
    const val CMD_STAT = 0x07
    const val CMD_ROLLBACK = 0x08
    const val CMD_REBOOT = 0x09

    val CMD_NAMES = mapOf(
        CMD_EEP_WRITE to "EEP_WRITE", CMD_EEP_READ to "EEP_READ", CMD_RAM_WRITE to "RAM_WRITE",
        CMD_RAM_READ to "RAM_READ", CMD_I_JOG to "I_JOG", CMD_S_JOG to "S_JOG", CMD_STAT to "STAT",
        CMD_ROLLBACK to "ROLLBACK", CMD_REBOOT to "REBOOT",
    )

    // EEP
    const val EEP_MODEL = 0
    const val EEP_BAUD = 4
    const val EEP_ID = 6

    // RAM
    const val RAM_ID = 0
    const val RAM_ACK_POLICY = 1
    const val RAM_MAX_TEMPERATURE = 5
    const val RAM_STATUS_ERROR = 48
    const val RAM_STATUS_DETAIL = 49
    const val RAM_TORQUE = 52
    const val RAM_LED = 53
    const val RAM_VOLTAGE = 54
    const val RAM_TEMPERATURE = 55
    const val RAM_CAL_POSITION = 58
    const val RAM_ABS_POSITION = 60
    const val RAM_PWM = 64

    const val TORQUE_FREE = 0x00
    const val TORQUE_BRAKE = 0x40
    const val TORQUE_ON = 0x60

    /** Baud rates the servos support; 115200 is the factory default. */
    val BAUD_RATES = listOf(57600, 115200, 200000, 250000, 400000, 500000, 666666, 1000000)
    const val DEFAULT_BAUD = 115200

    /** LED dies: green 1, blue 2, red 4. */
    enum class Color(val bits: Int) { OFF(0), GREEN(1), BLUE(2), CYAN(3), RED(4), YELLOW(5), PINK(6), WHITE(7) }

    fun ramWrite(id: Int, addr: Int, vararg values: Int): ByteArray =
        Packet.build(id, CMD_RAM_WRITE, addr, values.size, *values)

    fun ramRead(id: Int, addr: Int, length: Int): ByteArray = Packet.build(id, CMD_RAM_READ, addr, length)

    fun eepWrite(id: Int, addr: Int, vararg values: Int): ByteArray =
        Packet.build(id, CMD_EEP_WRITE, addr, values.size, *values)

    fun eepRead(id: Int, addr: Int, length: Int): ByteArray = Packet.build(id, CMD_EEP_READ, addr, length)

    fun stat(id: Int): ByteArray = Packet.build(id, CMD_STAT)

    fun reboot(id: Int): ByteArray = Packet.build(id, CMD_REBOOT)

    fun torque(id: Int, mode: Int): ByteArray = ramWrite(id, RAM_TORQUE, mode)

    fun led(id: Int, color: Color): ByteArray = ramWrite(id, RAM_LED, color.bits)

    /** Clears Status Error / Status Detail so the servo accepts torque again. */
    fun clearError(id: Int): ByteArray = ramWrite(id, RAM_STATUS_ERROR, 0, 0)

    /** Ack policy 1 = reply only to READ and STAT, which is what this app expects. */
    fun ackReadOnly(id: Int): ByteArray = ramWrite(id, RAM_ACK_POLICY, 1)

    fun msToPlaytime(ms: Int): Int = if (ms <= 0) 0 else (ms.coerceAtMost(MAX_PLAYTIME_MS) / 11.2).toInt()

    /** S_JOG to one servo: go to [position] in [playtimeMs]. */
    fun moveTo(id: Int, position: Int, playtimeMs: Int, color: Color = Color.OFF): ByteArray {
        require(position in 0..0x7FFF) { "position out of range: $position" }
        return Packet.build(id, CMD_S_JOG, msToPlaytime(playtimeMs), position and 0xFF, position shr 8, color.bits shl 2, id)
    }

    /** S_JOG in wheel (continuous rotation) mode: speed -1023..1023, 0 stops. */
    fun spin(id: Int, speed: Int, color: Color = Color.OFF): ByteArray {
        val s = speed.coerceIn(-1023, 1023)
        val value = if (s < 0) (-s) or 0x4000 else s
        return Packet.build(id, CMD_S_JOG, 0, value and 0xFF, value shr 8, (color.bits shl 2) or 0x02, id)
    }

    // ---- replies -------------------------------------------------------------------------

    /** One parsed packet: [data] is everything after the two checksum bytes. */
    class Frame(val id: Int, val cmd: Int, val data: ByteArray, val raw: ByteArray) {
        val isAck: Boolean get() = cmd and ACK_FLAG != 0
        fun isReplyTo(id: Int, cmd: Int): Boolean = isAck && this.id == id && (this.cmd and ACK_FLAG.inv()) == cmd

        /** READ reply data: `addr len values… statusError statusDetail`. */
        fun registerBytes(): ByteArray? {
            if (data.size < 4) return null
            val len = data[1].toInt() and 0xFF
            if (data.size < 2 + len) return null
            return data.copyOfRange(2, 2 + len)
        }

        val statusError: Int get() = if (data.size >= 2) data[data.size - 2].toInt() and 0xFF else 0
        val statusDetail: Int get() = if (data.size >= 2) data[data.size - 1].toInt() and 0xFF else 0
    }

    /** Splits a byte stream into valid frames; keeps partial bytes for the next [feed]. */
    class Parser {
        private var buf = ByteArray(0)

        fun feed(bytes: ByteArray, count: Int = bytes.size): List<Frame> {
            buf += bytes.copyOf(count)
            val out = mutableListOf<Frame>()
            var pos = 0
            while (true) {
                val start = indexOfHeader(pos)
                if (start < 0) {
                    val keep = if (buf.size > pos && buf.last().toInt() and 0xFF == Packet.HEADER) 1 else 0
                    buf = buf.copyOfRange(buf.size - keep, buf.size)
                    return out
                }
                pos = start
                if (buf.size - pos < Packet.MIN_SIZE) break
                val size = buf[pos + 2].toInt() and 0xFF
                if (size < Packet.MIN_SIZE || size > Packet.MAX_SIZE) { pos++; continue }
                if (buf.size - pos < size) break
                val frame = buf.copyOfRange(pos, pos + size)
                if (!Packet.isValid(frame)) { pos++; continue }
                out += Frame(frame[3].toInt() and 0xFF, frame[4].toInt() and 0xFF, frame.copyOfRange(Packet.MIN_SIZE, size), frame)
                pos += size
            }
            buf = buf.copyOfRange(pos, buf.size)
            return out
        }

        fun clear() { buf = ByteArray(0) }

        private fun indexOfHeader(from: Int): Int {
            for (i in from until buf.size - 1) {
                if (buf[i].toInt() and 0xFF == Packet.HEADER && buf[i + 1].toInt() and 0xFF == Packet.HEADER) return i
            }
            return -1
        }
    }

    // ---- models --------------------------------------------------------------------------

    class Model(val name: String, val maxPosition: Int, val center: Int, val degPerCount: Double, val positionMask: Int) {
        /** Angle in degrees (0 = centre) -> raw position, clamped to ±[SAFE_ANGLE]. */
        fun angleToPosition(angle: Double): Int =
            ((angle.coerceIn(-SAFE_ANGLE, SAFE_ANGLE) / degPerCount).roundToInt() + center).coerceIn(0, maxPosition)

        fun positionToAngle(position: Int): Double = ((position - center) * degPerCount * 10).roundToInt() / 10.0

        /** DRS-04xx/06xx report 0.1 V per count; 01xx/02xx 0.074 V. */
        fun volts(raw: Int): Double = raw * if (name.startsWith("DRS-04") || name.startsWith("DRS-06")) 0.1 else 0.074
    }

    const val SAFE_ANGLE = 150.0

    val MODELS: Map<String, Model> = listOf(
        Model("DRS-0101", 1023, 512, 0.325, 0x03FF),
        Model("DRS-0201", 1023, 512, 0.325, 0x03FF),
        Model("DRS-0102", 32767, 16384, 0.02778, 0x7FFF),
        Model("DRS-0401", 2047, 1024, 0.163, 0x7FFF),
        Model("DRS-0402", 32767, 16384, 0.02778, 0x7FFF),
        Model("DRS-0601", 2047, 1024, 0.163, 0x7FFF),
        Model("DRS-0602", 32767, 16384, 0.02778, 0x7FFF),
    ).associateBy { it.name }

    val DEFAULT_MODEL: Model = MODELS.getValue("DRS-0101")

    /** EEP 0 and 1 hold the model digits, e.g. (6, 2) -> DRS-0602. */
    fun modelFromEep(model1: Int, model2: Int): Model? = MODELS["DRS-%02d%02d".format(model1, model2)]

    // ---- status --------------------------------------------------------------------------

    /** Status Error bits with the labels HerkuleX Manager uses. */
    val ERROR_FLAGS = listOf(
        0x01 to "VIn", 0x02 to "Pos Limit", 0x04 to "Temp", 0x08 to "Packet",
        0x10 to "Overload", 0x20 to "Driver", 0x40 to "EEP",
    )
    val DETAIL_FLAGS = listOf(
        0x01 to "Moving", 0x02 to "Inpos", 0x04 to "CHKSUM", 0x08 to "CMD",
        0x10 to "ADDR", 0x20 to "GBG", 0x40 to "MTR_ON",
    )

    fun errorNames(statusError: Int): List<String> = ERROR_FLAGS.filter { statusError and it.first != 0 }.map { it.second }
    fun detailNames(statusDetail: Int): List<String> = DETAIL_FLAGS.filter { statusDetail and it.first != 0 }.map { it.second }

    /** `STAT ACK` style name for the packet log. */
    fun commandName(cmd: Int): String {
        val base = cmd and ACK_FLAG.inv()
        val name = CMD_NAMES[base] ?: "0x%02X".format(base)
        return if (cmd and ACK_FLAG != 0) "$name ACK" else name
    }
}
