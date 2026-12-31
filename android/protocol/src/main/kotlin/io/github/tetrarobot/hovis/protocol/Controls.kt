package io.github.tetrarobot.hovis.protocol

/** One on-screen control: the remocon code it sends and how often it repeats while held (0 = no repeat). */
data class Control(val key: String, val code: Int, val repeatMs: Long = 0L) {
    val repeats: Boolean get() = repeatMs > 0
}

/**
 * Codes of the old "로봇 리모콘" (car/basic remote) app. That app used plain click listeners:
 * one packet per tap, nothing repeats while held, so neither does this table.
 */
object RemoteControls {
    val FORWARD = Control("forward", 0x0E)
    val BACKWARD = Control("backward", 0x11)
    val TURN_LEFT = Control("turn_left", 0x0D)
    val TURN_RIGHT = Control("turn_right", 0x10)
    val STOP = Control("stop", 0x0F)
    val BUTTON_1 = Control("button_1", 0x01)
    val BUTTON_2 = Control("button_2", 0x02)
    val BUTTON_3 = Control("button_3", 0x03)

    val all = listOf(FORWARD, BACKWARD, TURN_LEFT, TURN_RIGHT, STOP, BUTTON_1, BUTTON_2, BUTTON_3)
}

/** Codes and repeat rules of the old HOVIS Fighter joystick app. */
object FighterControls {
    const val REPEAT_MS = 1000L
    /** The old app repeated "turn right" (0x10) a little faster. */
    const val REPEAT_TURN_RIGHT_MS = 900L

    // Main pad
    val MAIN_LEFT = Control("main_left", 0x01, REPEAT_MS)
    val MAIN_RIGHT = Control("main_right", 0x02, REPEAT_MS)
    val MAIN_UP = Control("main_up", 0x0B)
    val MAIN_DOWN = Control("main_down", 0x09)
    val MAIN_OK = Control("main_ok", 0x0F)

    // Move pad
    val MOVE_TURN_LEFT = Control("move_turn_left", 0x0D, REPEAT_MS)
    val MOVE_TURN_RIGHT = Control("move_turn_right", 0x10, REPEAT_TURN_RIGHT_MS)
    val MOVE_FRONT = Control("move_front", 0x0E, REPEAT_MS)
    val MOVE_BACK = Control("move_back", 0x11, REPEAT_MS)
    val MOVE_CENTER = Control("move_center", 0x0F)

    // Attack pad
    val ATTACK_UP = Control("attack_up", 0x03)
    val ATTACK_DOWN = Control("attack_down", 0x17)
    val ATTACK_LEFT = Control("attack_left", 0x04)
    val ATTACK_RIGHT = Control("attack_right", 0x05)
    val ATTACK_CENTER = Control("attack_center", 0x0F)

    val READY = Control("ready", 0x0F)
    val RED = Control("red", 0x06)
    val BLACK = Control("black", 0x07)
    val BLUE = Control("blue", 0x08)
    val GREEN = Control("green", 0x0A)

    val all = listOf(
        MAIN_LEFT, MAIN_RIGHT, MAIN_UP, MAIN_DOWN, MAIN_OK,
        MOVE_TURN_LEFT, MOVE_TURN_RIGHT, MOVE_FRONT, MOVE_BACK, MOVE_CENTER,
        ATTACK_UP, ATTACK_DOWN, ATTACK_LEFT, ATTACK_RIGHT, ATTACK_CENTER,
        READY, RED, BLACK, BLUE, GREEN,
    )
}

/** Bluetooth facts shared by the connect screen. */
object HovisBluetooth {
    const val SPP_UUID = "00001101-0000-1000-8000-00805F9B34FB"
    /** MAC prefixes the old apps treated as HOVIS robots (DRI-0010 modules). */
    val ROBOT_MAC_PREFIXES = listOf("00:01:95", "00:19:01")
    /** Factory defaults from the DRI-0010 manual. */
    const val DEFAULT_NAME = "HOVIS"
    const val DEFAULT_PIN = "0000"
    const val SEND_SPACING_MS = 30L
    const val CONNECT_ATTEMPTS = 5

    fun isLikelyRobot(address: String?, name: String?): Boolean {
        val mac = address?.uppercase().orEmpty()
        if (ROBOT_MAC_PREFIXES.any { mac.startsWith(it) }) return true
        return name?.contains(DEFAULT_NAME, ignoreCase = true) == true
    }
}
