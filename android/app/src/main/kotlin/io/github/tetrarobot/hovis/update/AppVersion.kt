package io.github.tetrarobot.hovis.update

/**
 * A release version such as `1.2.1`, read from a tag (`v1.2.1`) or a versionName.
 * Only the numbers count: `1.10.0` is newer than `1.9.3`, and `1.2` equals `1.2.0`.
 */
class AppVersion private constructor(private val parts: List<Int>) : Comparable<AppVersion> {

    override fun compareTo(other: AppVersion): Int {
        for (i in 0 until maxOf(parts.size, other.parts.size)) {
            val d = parts.getOrElse(i) { 0 }.compareTo(other.parts.getOrElse(i) { 0 })
            if (d != 0) return d
        }
        return 0
    }

    override fun equals(other: Any?) = other is AppVersion && compareTo(other) == 0
    override fun hashCode() = parts.dropLastWhile { it == 0 }.hashCode()
    override fun toString() = parts.joinToString(".")

    companion object {
        private val PATTERN = Regex("""^[vV]?(\d+(?:\.\d+)*)(?:[-+].*)?$""")

        /** `v1.2.1`, `1.2.1` or `1.2.1-beta` → 1.2.1; anything else → null. */
        fun parse(text: String?): AppVersion? {
            val m = PATTERN.matchEntire(text?.trim() ?: return null) ?: return null
            val parts = m.groupValues[1].split('.').map { it.toIntOrNull() ?: return null }
            return AppVersion(parts)
        }

        /** True when [latest] parses and is newer than [current]; an unreadable current version counts as old. */
        fun isNewer(latest: String?, current: String?): Boolean {
            val l = parse(latest) ?: return false
            val c = parse(current) ?: return true
            return l > c
        }
    }
}
