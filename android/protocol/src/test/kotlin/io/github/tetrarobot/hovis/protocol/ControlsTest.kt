package io.github.tetrarobot.hovis.protocol

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ControlsTest {
    @Test fun remoteCodesMatchOldApp() {
        assertEquals(0x0E, RemoteControls.FORWARD.code)
        assertEquals(0x11, RemoteControls.BACKWARD.code)
        assertEquals(0x0D, RemoteControls.TURN_LEFT.code)
        assertEquals(0x10, RemoteControls.TURN_RIGHT.code)
        assertEquals(0x0F, RemoteControls.STOP.code)
        assertEquals(listOf(1, 2, 3), listOf(RemoteControls.BUTTON_1, RemoteControls.BUTTON_2, RemoteControls.BUTTON_3).map { it.code })
        // The old remote used onClick: one packet per tap, no repeat.
        assertTrue(RemoteControls.all.none { it.repeats })
        assertEquals(8, RemoteControls.all.map { it.key }.toSet().size)
    }

    @Test fun fighterTableMatchesReport() {
        val f = FighterControls
        val expected = listOf(
            f.MAIN_LEFT to (0x01 to 1000L), f.MAIN_RIGHT to (0x02 to 1000L),
            f.MAIN_UP to (0x0B to 0L), f.MAIN_DOWN to (0x09 to 0L), f.MAIN_OK to (0x0F to 0L),
            f.MOVE_TURN_LEFT to (0x0D to 1000L), f.MOVE_TURN_RIGHT to (0x10 to 900L),
            f.MOVE_FRONT to (0x0E to 1000L), f.MOVE_BACK to (0x11 to 1000L), f.MOVE_CENTER to (0x0F to 0L),
            f.ATTACK_UP to (0x03 to 0L), f.ATTACK_DOWN to (0x17 to 0L), f.ATTACK_LEFT to (0x04 to 0L),
            f.ATTACK_RIGHT to (0x05 to 0L), f.ATTACK_CENTER to (0x0F to 0L), f.READY to (0x0F to 0L),
            f.RED to (0x06 to 0L), f.BLACK to (0x07 to 0L), f.BLUE to (0x08 to 0L), f.GREEN to (0x0A to 0L),
        )
        assertEquals(f.all.size, expected.size)
        for ((c, v) in expected) {
            assertEquals(c.key, v.first, c.code)
            assertEquals(c.key, v.second, c.repeatMs)
        }
    }

    @Test fun likelyRobotDetection() {
        assertTrue(HovisBluetooth.isLikelyRobot("00:01:95:12:34:56", null))
        assertTrue(HovisBluetooth.isLikelyRobot("00:19:01:aa:bb:cc", "x"))
        assertTrue(HovisBluetooth.isLikelyRobot("11:22:33:44:55:66", "HOVIS"))
        assertFalse(HovisBluetooth.isLikelyRobot("11:22:33:44:55:66", "Galaxy Buds"))
        assertFalse(HovisBluetooth.isLikelyRobot(null, null))
    }
}
