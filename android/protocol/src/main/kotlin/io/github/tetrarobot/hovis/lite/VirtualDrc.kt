package io.github.tetrarobot.hovis.lite

import io.github.tetrarobot.hovis.protocol.Drc
import io.github.tetrarobot.hovis.protocol.Herkulex
import io.github.tetrarobot.hovis.protocol.Packet
import io.github.tetrarobot.hovis.protocol.hexToBytes
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.random.Random

/**
 * A virtual HOVIS Lite behind a DRC-005T, for demo mode and tests. It answers STAT / RAM_READ /
 * EEP_READ like the real controller, "runs its task" (walks while forward/back/turn remote keys
 * keep arriving), moves servos on S_JOG, and measures distance with a PSD sensor in a small room.
 */
class VirtualDrc(
    private val psd: () -> PsdSettings = { PsdSettings() },
    var speedForward: Double = 4.0,
    var speedBackward: Double = 3.0,
    var speedTurn: Double = 20.0,
    private val room: List<Segment> = ROOM,
    private val noise: Double = 0.0,
    private val random: Random = Random.Default,
    /** FIGHTER: 17 servos and no distance sensor. */
    val model: RobotModel = RobotModel.LITE,
) {
    data class Segment(val x1: Double, val y1: Double, val x2: Double, val y2: Double)

    private class Servo(var deg: Double) {
        var from = deg
        var to = deg
        var t0 = 0.0
        var ms = 0.0
        var torque = true
    }

    val ram = ByteArray(256)
    /** The true pose (the app only sees its own dead-reckoning estimate). */
    var x = 0.0
    var y = 0.0
    var theta = 0.0
    var bumped = false
        private set
    private val servos = STAND.map { Servo(it) }
    private var remoteKey = DrcRam.Key.NONE
    private var remoteUntil = 0.0
    private var motionUntil = 0.0
    private var now = 0.0
    private val parser = Herkulex.Parser()

    init {
        for ((addr, hex) in REAL_DUMP) hexToBytes(hex).copyInto(ram, addr)
        if (model != RobotModel.LITE) {
            ram[34] = model.servoCount.toByte()
            for (n in 0 until 32) ram[35 + n] = (if (n < model.servoCount) n else 0xFE).toByte()
        }
        ram[16] = 0
        writeServoRam()
    }

    /** Advances the simulation by [dtMs]. */
    fun step(dtMs: Double) {
        if (dtMs <= 0) return
        now += dtMs
        val taskRunning = u(69) == 1
        val held = if (now < remoteUntil) remoteKey else DrcRam.Key.NONE
        var walking = false
        if (taskRunning && held in WALK_KEYS) {
            walking = true
            val s = dtMs / 1000
            val jitter = 1 + if (noise > 0) (random.nextDouble() * 2 - 1) * noise else 0.0
            when (held) {
                DrcRam.Key.LEFT -> theta += speedTurn * s * jitter
                DrcRam.Key.RIGHT -> theta -= speedTurn * s * jitter
                else -> {
                    val v = (if (held == DrcRam.Key.FORWARD) speedForward else -speedBackward) * s * jitter
                    val nx = x + v * cos(Math.toRadians(theta))
                    val ny = y + v * sin(Math.toRadians(theta))
                    if (clearance(nx, ny) > 9) { x = nx; y = ny; bumped = false } else bumped = true
                }
            }
            theta = normDeg(theta)
        }
        ram[68] = if (walking || now < motionUntil) 1 else 0
        if (held == DrcRam.Key.NONE) ram[74] = 0
        ram[75] = held.toByte()
        for (sv in servos) {
            if (!sv.torque) continue
            val k = if (sv.ms > 0) min(1.0, (now - sv.t0) / sv.ms) else 1.0
            sv.deg = sv.from + (sv.to - sv.from) * k
        }
        writeServoRam()
        if (model == RobotModel.FIGHTER) {
            ram[80] = 0 // nothing on ADC port 2
            put16(83, 0)
        } else {
            ram[80] = 1 // PSD on ADC port 2
            put16(83, measure())
        }
        put16(101, (now / 1.6).toInt() % 60000)
    }

    /** PSD reading in cm: 3..40, 0 when nothing is in range. */
    fun measure(): Int {
        val m = psd()
        var heading = theta
        if (m.onHead) heading += m.headSign * servos[LiteJoints.HEAD_ID].deg
        val r = Math.toRadians(theta)
        val sx = x + cos(r) * m.offset
        val sy = y + sin(r) * m.offset
        // an IR distance sensor's beam is a few degrees wide: the nearest of three rays
        val d = listOf(-6.0, 0.0, 6.0).minOf { raycast(sx, sy, heading + it) }
        return if (d > 40) 0 else maxOf(3, d.roundToInt())
    }

    /** Takes bytes the app sent; returns the reply frames (the controller answers reads only). */
    fun receive(bytes: ByteArray): List<ByteArray> = parser.feed(bytes).mapNotNull { handle(it) }

    private fun reply(cmd: Int, data: List<Int>): ByteArray = Packet.build(Drc.ID, cmd or Herkulex.ACK_FLAG, *data.toIntArray())

    private fun handle(f: Herkulex.Frame): ByteArray? {
        val d = f.data.map { it.toInt() and 0xFF }
        if (f.id == Drc.ID) {
            when (f.cmd) {
                Drc.CMD_STAT -> return reply(f.cmd, listOf(u(16), u(17)))
                Drc.CMD_RAM_READ -> {
                    val (addr, len) = d
                    return reply(f.cmd, listOf(addr, len) + (addr until addr + len).map { u(it) } + listOf(0, 0))
                }
                Drc.CMD_EEP_READ -> {
                    val eep = listOf(0x05, 0x54, 0x01, 0x27, 0x10, 0, 0)
                    val (addr, len) = d
                    return reply(f.cmd, listOf(addr, len) + (addr until addr + len).map { eep.getOrElse(it) { 0 } } + listOf(0, 0))
                }
                Drc.CMD_RAM_WRITE -> {
                    val (addr, len) = d
                    for (k in 0 until len) if (addr + k in 22..23) ram[addr + k] = d[2 + k].toByte()
                }
                Drc.CMD_PLAY_MOTION -> motionUntil = if (d[0] == Drc.STOP) 0.0 else now + if (d[1] != 0) 600 else 2000
                Drc.CMD_PLAY_TASK -> {
                    if (d[0] == Drc.TASK_RUN) ram[69] = 1
                    if (d[0] == Drc.STOP) { ram[69] = 0; remoteUntil = 0.0 }
                }
                Drc.CMD_REMOCON -> if (d[0] == u(8)) {
                    // its task stops walking at once on the stop key; other keys are held for 250 ms
                    remoteKey = d[2]
                    remoteUntil = if (d[2] == DrcRam.Key.STOP) 0.0 else now + 250
                    ram[74] = d[1].toByte()
                }
            }
            return null
        }
        // servo commands passed through the controller
        if (f.cmd == Herkulex.CMD_S_JOG) {
            val ms = d[0] * 11.2
            var o = 1
            while (o + 4 <= d.size) {
                servos.getOrNull(d[o + 3])?.let { sv ->
                    sv.from = sv.deg
                    sv.to = DrcRam.toDegrees(d[o] or (d[o + 1] shl 8))
                    sv.t0 = now
                    sv.ms = ms
                }
                o += 4
            }
        } else if (f.cmd == Herkulex.CMD_RAM_WRITE && d.getOrNull(0) == Herkulex.RAM_TORQUE) {
            val on = d[2] == Herkulex.TORQUE_ON
            val targets = if (f.id == Herkulex.BROADCAST_ID) servos else listOfNotNull(servos.getOrNull(f.id))
            for (sv in targets) { sv.torque = on; sv.from = sv.deg; sv.to = sv.deg; sv.ms = 0.0 }
        }
        return null
    }

    /** Moves a servo by hand (an arm with its torque off). */
    fun pushServo(id: Int, deg: Double) {
        servos.getOrNull(id)?.takeIf { !it.torque }?.let { it.deg = deg; it.from = deg; it.to = deg }
        writeServoRam()
    }

    private fun writeServoRam() {
        val count = u(34)
        for (n in 0 until min(count, 32)) {
            val sv = servos.getOrNull(u(35 + n)) ?: continue
            ram[106 + 2 * n] = 0
            ram[107 + 2 * n] = 0
            put16(170 + 2 * n, 0x6000 or DrcRam.toPosition(sv.deg))
        }
    }

    private fun raycast(x: Double, y: Double, deg: Double): Double {
        val dx = cos(Math.toRadians(deg))
        val dy = sin(Math.toRadians(deg))
        var best = Double.POSITIVE_INFINITY
        for (s in room) {
            val ex = s.x2 - s.x1
            val ey = s.y2 - s.y1
            val den = dx * ey - dy * ex
            if (abs(den) < 1e-9) continue
            val t = ((s.x1 - x) * ey - (s.y1 - y) * ex) / den
            val u = ((s.x1 - x) * dy - (s.y1 - y) * dx) / den
            if (t >= 0 && u in 0.0..1.0 && t < best) best = t
        }
        return best
    }

    private fun clearance(x: Double, y: Double): Double = room.minOf { s ->
        val ex = s.x2 - s.x1
        val ey = s.y2 - s.y1
        val t = (((x - s.x1) * ex + (y - s.y1) * ey) / (ex * ex + ey * ey)).coerceIn(0.0, 1.0)
        hypot(s.x1 + t * ex - x, s.y1 + t * ey - y)
    }

    private fun u(addr: Int) = ram[addr].toInt() and 0xFF

    private fun put16(addr: Int, v: Int) {
        ram[addr] = (v and 0xFF).toByte()
        ram[addr + 1] = ((v shr 8) and 0xFF).toByte()
    }

    companion object {
        /** RAM read from a real HOVIS Lite (DRC-005T firmware 1.39), by block start. */
        val REAL_DUMP = mapOf(
            0 to "FD 01 03 7F 01 5F 88 DF 61 04 50 BB 38 01 7D 00 00 00 00 00 00 00 00 00 00 00 FF FF FF FF FF FF 02 02",
            34 to "14 00 01 02 03 04 05 06 07 08 09 0A 0B 0C 0D 0E 0F 10 11 12 13 FE FE FE FE FE FE FE FE FE FE FE FE FE",
            68 to "00 00 01 00 00 00 00 FE 70 8E DF 00 01 00 00 10 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 0B 3A 00",
        )

        /** Standing pose (deg by servo ID). */
        private val STAND = listOf(-90.0, -90.0, 0.0, 90.0, 90.0, 0.0) + List(14) { 0.0 }

        private val WALK_KEYS = setOf(DrcRam.Key.FORWARD, DrcRam.Key.BACKWARD, DrcRam.Key.LEFT, DrcRam.Key.RIGHT)

        fun box(x: Double, y: Double, w: Double, h: Double) = listOf(
            Segment(x, y, x + w, y), Segment(x + w, y, x + w, y + h),
            Segment(x + w, y + h, x, y + h), Segment(x, y + h, x, y),
        )

        /** A 3.2 m x 2.4 m room; the robot starts 60 cm from the back wall facing +x. */
        val ROOM: List<Segment> = box(-60.0, -120.0, 320.0, 240.0) +
            box(80.0, -30.0, 30.0, 60.0) + // a box straight ahead
            box(170.0, 50.0, 40.0, 40.0) +
            box(150.0, -110.0, 25.0, 45.0)
    }
}
