package io.github.tetrarobot.hovis.protocol

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PacketTest {
    @Test fun remoconTurnLeftMatchesReport() {
        assertEquals("FF FF 0A FD 1D 86 78 61 01 0D", Drc.remocon(0x0D).toHex())
    }

    @Test fun playMotionMatchesReport() {
        assertEquals("FF FF 09 FD 16 E2 1C 01 01", Drc.playMotion(1, 1).toHex())
    }

    @Test fun playTaskStopMatchesReport() {
        assertEquals("FF FF 08 FD 17 1C E2 FE", Drc.stopTask().toHex())
        assertEquals(Drc.playTask(254).toHex(), Drc.stopTask().toHex())
    }

    @Test fun everyRemoteCodeOnChannelZero() {
        // Computed separately with cs1 = XOR(size,id,cmd,data) & 0xFE, cs2 = ~cs1 & 0xFE.
        val expected = mapOf(
            0x0E to "FF FF 0A FD 1D 84 7A 61 01 0E",
            0x11 to "FF FF 0A FD 1D 9A 64 61 01 11",
            0x0D to "FF FF 0A FD 1D 86 78 61 01 0D",
            0x10 to "FF FF 0A FD 1D 9A 64 61 01 10",
            0x0F to "FF FF 0A FD 1D 84 7A 61 01 0F",
            0x01 to "FF FF 0A FD 1D 8A 74 61 01 01",
            0x02 to "FF FF 0A FD 1D 88 76 61 01 02",
            0x03 to "FF FF 0A FD 1D 88 76 61 01 03",
        )
        for ((code, hex) in expected) assertEquals("code %02X".format(code), hex, Drc.remocon(code).toHex())
    }

    @Test fun channelBytes() {
        assertEquals(0x61, Drc.channelByte(0))
        assertEquals(0x6A, Drc.channelByte(9))
        assertEquals("FF FF 0A FD 1D 8C 72 6A 01 0D", Drc.remocon(0x0D, channel = 9).toHex())
    }

    @Test(expected = IllegalArgumentException::class) fun channelTenRejected() {
        Drc.channelByte(10)
    }

    @Test fun motionAndTaskPackets() {
        assertEquals("FF FF 09 FD 16 E2 1C 01 00", Drc.playMotion(1, 0).toHex())
        assertEquals("FF FF 09 FD 16 1C E2 FE 01", Drc.stopMotion().toHex())
        assertEquals("FF FF 08 FD 17 E2 1C 00", Drc.runTask().toHex())
    }

    @Test(expected = IllegalArgumentException::class) fun motionOutOfRange() {
        Drc.playMotion(128, 1)
    }

    @Test fun builtPacketsValidate() {
        for (c in 0..0xFF) assertTrue(Packet.isValid(Drc.remocon(c)))
        for (m in 0..127) for (f in 0..1) assertTrue(Packet.isValid(Drc.playMotion(m, f)))
        val bad = Drc.remocon(1).also { it[5] = (it[5] + 2).toByte() }
        assertFalse(Packet.isValid(bad))
    }

    @Test fun checksumsAreEvenAndComplementary() {
        for (c in 0..0xFF) {
            val p = Drc.remocon(c)
            assertEquals(0, p[5].toInt() and 1)
            assertEquals(0, p[6].toInt() and 1)
            assertEquals(0xFE, (p[5].toInt() xor p[6].toInt()) and 0xFE)
        }
    }

    @Test fun hexRoundTrip() {
        assertEquals("FF FF 08 FD 17 1C E2 FE", hexToBytes("ffff08fd171ce2fe").toHex())
    }
}
