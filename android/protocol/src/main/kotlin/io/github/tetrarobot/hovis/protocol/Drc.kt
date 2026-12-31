package io.github.tetrarobot.hovis.protocol

/**
 * Commands for the HOVIS DRC robot controller (ID 0xFD), as used by the old
 * "로봇 리모콘" and "HOVIS Fighter" Android apps.
 */
object Drc {
    /** Packet ID of the DRC controller itself. */
    const val ID: Int = 0xFD

    const val CMD_EEP_WRITE = 0x11
    const val CMD_EEP_READ = 0x12
    const val CMD_RAM_WRITE = 0x13
    const val CMD_RAM_READ = 0x14
    const val CMD_CON_CHECK = 0x15
    const val CMD_PLAY_MOTION = 0x16
    const val CMD_PLAY_TASK = 0x17
    const val CMD_PLAY_BUZZ = 0x18
    const val CMD_STAT = 0x19
    const val CMD_REMOCON = 0x1D

    /** Number of selectable remote channels (0..9). */
    const val CHANNEL_COUNT = 10
    const val DEFAULT_CHANNEL = 0
    private const val CHANNEL_BASE = 0x61

    const val MOTION_MIN = 0
    const val MOTION_MAX = 127
    /** Motion / task number that means "stop". */
    const val STOP = 254
    const val TASK_RUN = 0

    /** Channel 0..9 -> channel byte 0x61..0x6A. */
    fun channelByte(channel: Int): Int {
        require(channel in 0 until CHANNEL_COUNT) { "channel must be 0..9: $channel" }
        return CHANNEL_BASE + channel
    }

    /**
     * REMOCON: `FF FF 0A FD 1D cs1 cs2 [channel byte] [length] [code]`.
     * The DRC keeps a key in RAM 75 for 250 ms, so a held key is sent again every 125 ms with
     * [length] (in 125 ms units) one higher each time.
     */
    fun remocon(code: Int, channel: Int = DEFAULT_CHANNEL, length: Int = 1): ByteArray {
        require(code in 0..0xFF) { "code must be a byte: $code" }
        return Packet.build(ID, CMD_REMOCON, channelByte(channel), length.coerceIn(0, 240), code)
    }

    /** STAT: the controller answers with its status error and error code. */
    fun stat(): ByteArray = Packet.build(ID, CMD_STAT)

    fun ramRead(addr: Int, length: Int): ByteArray = Packet.build(ID, CMD_RAM_READ, addr, length)

    fun ramWrite(addr: Int, vararg values: Int): ByteArray = Packet.build(ID, CMD_RAM_WRITE, addr, values.size, *values)

    fun eepRead(addr: Int, length: Int): ByteArray = Packet.build(ID, CMD_EEP_READ, addr, length)

    /** PLAY_BUZZ: plays melody [no] (1..63) stored in the controller. */
    fun playBuzz(no: Int): ByteArray = Packet.build(ID, CMD_PLAY_BUZZ, 0, no.coerceIn(0, 0xFF))

    /**
     * PLAY_MOTION: `FF FF 09 FD 16 cs1 cs2 [motion] [flag]`.
     * The old library sent flag 0 for its `isAll = true` call and 1 otherwise; what the DRC does
     * with the flag is not confirmed on hardware (believed to be "go through the ready pose").
     */
    fun playMotion(motion: Int, flag: Int): ByteArray {
        require(motion in MOTION_MIN..MOTION_MAX || motion == STOP) { "motion must be 0..127 or 254: $motion" }
        require(flag == 0 || flag == 1) { "flag must be 0 or 1: $flag" }
        return Packet.build(ID, CMD_PLAY_MOTION, motion, flag)
    }

    fun stopMotion(flag: Int = 1): ByteArray = playMotion(STOP, flag)

    /** PLAY_TASK: `FF FF 08 FD 17 cs1 cs2 [task]`. 0 runs the task, 254 stops it. */
    fun playTask(task: Int): ByteArray {
        require(task in 0..0xFF) { "task must be a byte: $task" }
        return Packet.build(ID, CMD_PLAY_TASK, task)
    }

    fun runTask(): ByteArray = playTask(TASK_RUN)
    fun stopTask(): ByteArray = playTask(STOP)
}
