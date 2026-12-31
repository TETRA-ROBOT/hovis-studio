package io.github.tetrarobot.hovis.protocol

/**
 * HerkuleX-style packet used by the HOVIS DRC controller:
 *
 * `FF FF size id cmd cs1 cs2 data...`
 *
 * - size = 7 + data.size (the whole packet, header included)
 * - cs1  = (size XOR id XOR cmd XOR every data byte) AND 0xFE
 * - cs2  = (NOT cs1) AND 0xFE
 */
object Packet {
    const val HEADER: Int = 0xFF
    const val MIN_SIZE: Int = 7
    const val MAX_SIZE: Int = 0xDF

    fun build(id: Int, cmd: Int, data: ByteArray = ByteArray(0)): ByteArray {
        requireByte(id, "id")
        requireByte(cmd, "cmd")
        val size = MIN_SIZE + data.size
        require(size <= MAX_SIZE) { "packet too long: $size bytes" }
        val (cs1, cs2) = checksum(size, id, cmd, data)
        val out = ByteArray(size)
        out[0] = HEADER.toByte()
        out[1] = HEADER.toByte()
        out[2] = size.toByte()
        out[3] = id.toByte()
        out[4] = cmd.toByte()
        out[5] = cs1.toByte()
        out[6] = cs2.toByte()
        data.copyInto(out, MIN_SIZE)
        return out
    }

    fun build(id: Int, cmd: Int, vararg data: Int): ByteArray =
        build(id, cmd, ByteArray(data.size) { requireByte(data[it], "data[$it]"); data[it].toByte() })

    /** Returns (cs1, cs2) for the given header fields and payload. */
    fun checksum(size: Int, id: Int, cmd: Int, data: ByteArray): Pair<Int, Int> {
        var x = size xor id xor cmd
        for (b in data) x = x xor (b.toInt() and 0xFF)
        val cs1 = x and 0xFE
        val cs2 = cs1.inv() and 0xFE
        return cs1 to cs2
    }

    /** True if [bytes] is one complete packet with a valid header, size and checksum. */
    fun isValid(bytes: ByteArray): Boolean {
        if (bytes.size < MIN_SIZE) return false
        if (bytes[0].u() != HEADER || bytes[1].u() != HEADER) return false
        if (bytes[2].u() != bytes.size) return false
        val data = bytes.copyOfRange(MIN_SIZE, bytes.size)
        val (cs1, cs2) = checksum(bytes[2].u(), bytes[3].u(), bytes[4].u(), data)
        return bytes[5].u() == cs1 && bytes[6].u() == cs2
    }

    private fun Byte.u(): Int = toInt() and 0xFF

    private fun requireByte(v: Int, name: String) =
        require(v in 0..0xFF) { "$name out of byte range: $v" }
}

/** `FF FF 0A FD ...` style upper-case hex with single spaces. */
fun ByteArray.toHex(): String = joinToString(" ") { "%02X".format(it.toInt() and 0xFF) }

/** Parses "FF FF 0a" / "ffff0a" into bytes (used by tests). */
fun hexToBytes(text: String): ByteArray {
    val clean = text.filter { !it.isWhitespace() }
    require(clean.length % 2 == 0) { "odd hex length" }
    return ByteArray(clean.length / 2) { clean.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
}
