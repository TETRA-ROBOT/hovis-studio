package io.github.tetrarobot.hovis.protocol

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Vectors captured from the C++ herkulex_driver (herkulex-playground/test/protocol_vectors.json). */
class HerkulexTest {
    private fun hex(s: String) = hexToBytes(s)

    @Test fun ramWriteVectors() {
        assertArrayEquals(hex("ffff0a01035ca2340160"), Herkulex.torque(1, Herkulex.TORQUE_ON))
        assertArrayEquals(hex("ffff0a010338c6350104"), Herkulex.led(1, Herkulex.Color.RED))
        assertArrayEquals(hex("ffff0b01033ac430020000"), Herkulex.clearError(1))
    }

    @Test fun otherCommandVectors() {
        assertArrayEquals(hex("ffff0705090af4"), Herkulex.reboot(5))
        assertArrayEquals(hex("ffff0adb01d02e060107"), Herkulex.eepWrite(219, Herkulex.EEP_ID, 7))
        assertArrayEquals(hex("ffff09010434ca3a02"), Herkulex.ramRead(1, Herkulex.RAM_CAL_POSITION, 2))
        assertArrayEquals(hex("ffff07fd07fc02"), Herkulex.stat(253))
    }

    @Test fun jogVectors() {
        assertArrayEquals(hex("ffff0c01060cf25958020401"), Herkulex.moveTo(1, 600, 1000, Herkulex.Color.GREEN))
        assertArrayEquals(hex("ffff0c0106ae502c8a020001"), Herkulex.moveTo(1, 650, 500))
        assertArrayEquals(hex("ffff0c03067c82002c411a03"), Herkulex.spin(3, -300, Herkulex.Color.PINK))
    }

    @Test fun angleConversion() {
        val m = Herkulex.DEFAULT_MODEL
        assertEquals(650, m.angleToPosition(45.0))
        assertEquals(512, m.angleToPosition(0.0))
        assertEquals(0.0, m.positionToAngle(512), 0.0)
        assertEquals("DRS-0602", Herkulex.modelFromEep(6, 2)?.name)
    }

    @Test fun parserSplitsStreamAndSkipsGarbage() {
        // STAT ACK from ID 1: data = statusError 0, statusDetail 0x42
        val ack = Packet.build(1, Herkulex.CMD_STAT or Herkulex.ACK_FLAG, 0x00, 0x42)
        val read = Packet.build(1, Herkulex.CMD_RAM_READ or Herkulex.ACK_FLAG, 58, 2, 0x00, 0x02, 0x00, 0x42)
        val stream = byteArrayOf(0x12, 0xFF.toByte()) + ack + read
        val p = Herkulex.Parser()
        val first = p.feed(stream.copyOfRange(0, 9))
        val rest = p.feed(stream.copyOfRange(9, stream.size))
        val frames = first + rest
        assertEquals(2, frames.size)
        assertTrue(frames[0].isReplyTo(1, Herkulex.CMD_STAT))
        assertEquals(0x42, frames[0].statusDetail)
        val regs = frames[1].registerBytes()
        assertNotNull(regs)
        assertEquals(512, (regs!![0].toInt() and 0xFF) or ((regs[1].toInt() and 0xFF) shl 8))
        assertEquals(listOf("Inpos", "MTR_ON"), Herkulex.detailNames(frames[1].statusDetail))
    }
}
