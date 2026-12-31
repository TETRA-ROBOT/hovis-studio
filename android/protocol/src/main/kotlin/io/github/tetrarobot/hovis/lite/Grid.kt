package io.github.tetrarobot.hovis.lite

import java.util.PriorityQueue
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Occupancy grid for a robot that sees with one short-range distance sensor (PSD, 3..40 cm).
 * World frame: x forward from the start pose, y to the left, heading counter-clockwise in degrees, cm.
 * Cells hold log-odds: > 0 occupied, < 0 free, 0 unknown.
 */
class Grid(sizeCm: Int = 600, val cell: Int = 5) {
    val n: Int = sizeCm / cell
    /** Cell index of world (0, 0). */
    val origin: Int = n / 2
    val cells = FloatArray(n * n)
    /** Bumped on every change, so views and caches know when to refresh. */
    @Volatile var version: Int = 0
        private set

    fun clear() {
        cells.fill(0f)
        version++
    }

    /** Replaces the cells (loading a saved map); ignored when the size differs. */
    fun load(values: FloatArray) {
        if (values.size != cells.size) return
        values.copyInto(cells)
        version++
    }

    /** World cm -> cell (i, j), or null outside. */
    fun toCell(x: Double, y: Double): Pair<Int, Int>? {
        val i = floor(x / cell).toInt() + origin
        val j = floor(y / cell).toInt() + origin
        return if (i in 0 until n && j in 0 until n) i to j else null
    }

    /** Cell centre in world cm. */
    fun toWorld(i: Int, j: Int): Pair<Double, Double> = ((i - origin + 0.5) * cell) to ((j - origin + 0.5) * cell)

    operator fun get(i: Int, j: Int): Float = if (i in 0 until n && j in 0 until n) cells[i * n + j] else 0f

    private fun add(i: Int, j: Int, delta: Float) {
        if (i !in 0 until n || j !in 0 until n) return
        val k = i * n + j
        cells[k] = (cells[k] + delta).coerceIn(-L_MAX, L_MAX)
    }

    fun occupied(i: Int, j: Int) = this[i, j] > 0.5f

    /** 0 unknown, 1 free, 2 occupied, for drawing. */
    fun stateAt(k: Int): Int = cells[k].let { if (it > 0.5f) 2 else if (it < -0.3f) 1 else 0 }

    /**
     * One distance reading from a sensor at (x, y) looking along [heading].
     * [hit]: cm to an obstacle, or null when nothing was seen within [maxRange].
     */
    fun integrate(x: Double, y: Double, heading: Double, hit: Double?, maxRange: Double) {
        ray(x, y, heading, hit, maxRange)
        // the beam is a few degrees wide: a hit lies somewhere on a short arc
        if (hit != null && hit <= maxRange) {
            for (a in intArrayOf(-6, -3, 3, 6)) {
                val r = Math.toRadians(heading + a)
                toCell(x + cos(r) * hit, y + sin(r) * hit)?.let { add(it.first, it.second, L_OCC * 0.6f) }
            }
        }
        version++
    }

    private fun ray(x: Double, y: Double, heading: Double, hit: Double?, maxRange: Double) {
        val range = if (hit == null) maxRange else minOf(hit, maxRange)
        val rad = Math.toRadians(heading)
        val dx = cos(rad)
        val dy = sin(rad)
        val step = cell / 2.0
        var last = -1
        var d = 0.0
        while (d < range - cell / 2.0) {
            val c = toCell(x + dx * d, y + dy * d) ?: break
            val key = c.first * n + c.second
            // an obstacle seen once fades slowly: a narrow beam often slides past an edge it just saw
            if (key != last) add(c.first, c.second, if (this[c.first, c.second] > 0.5f) L_FREE / 4 else L_FREE)
            last = key
            d += step
        }
        if (hit != null && hit <= maxRange) {
            toCell(x + dx * hit, y + dy * hit)?.let { add(it.first, it.second, L_OCC) }
        }
    }

    /**
     * Assumes an obstacle the sensor stopped us at goes on sideways for [halfWidth] cm (a weak mark,
     * cleared again if later readings see through it).
     */
    fun extendObstacle(x: Double, y: Double, heading: Double, hit: Double, halfWidth: Double) {
        val r = Math.toRadians(heading)
        val cx = x + cos(r) * hit
        val cy = y + sin(r) * hit
        var s = -halfWidth
        while (s <= halfWidth) {
            toCell(cx - sin(r) * s, cy + cos(r) * s)?.let { if (this[it.first, it.second] <= 0.5f) add(it.first, it.second, L_OCC * 0.7f) }
            s += cell / 2.0
        }
        version++
    }

    /** Marks the cells under the robot as free. */
    fun clearAround(x: Double, y: Double, r: Double) {
        var a = -r
        while (a <= r) {
            var b = -r
            while (b <= r) {
                if (a * a + b * b <= r * r) toCell(x + a, y + b)?.let { add(it.first, it.second, L_FREE) }
                b += cell / 2.0
            }
            a += cell / 2.0
        }
        version++
    }

    /**
     * Cells to keep out of: 1 = occupied grown by [radius] cm (never crossed); 2 = unknown and within
     * twice that of an obstacle (one forward-looking sensor sees the face of an obstacle, not its
     * sides, so it probably goes on where it has not been seen; avoided strongly but crossable).
     */
    fun inflated(radius: Double): ByteArray {
        val r = ceil(radius / cell).toInt()
        val ru = 2 * r
        val out = ByteArray(n * n)
        for (i in 0 until n) for (j in 0 until n) {
            if (!occupied(i, j)) continue
            for (a in -ru..ru) for (b in -ru..ru) {
                if (a * a + b * b > ru * ru) continue
                val ii = i + a
                val jj = j + b
                if (ii in 0 until n && jj in 0 until n && cells[ii * n + jj] == 0f) out[ii * n + jj] = 2
            }
        }
        for (i in 0 until n) for (j in 0 until n) {
            if (!occupied(i, j)) continue
            for (a in -r..r) for (b in -r..r) {
                if (a * a + b * b > r * r) continue
                val ii = i + a
                val jj = j + b
                if (ii in 0 until n && jj in 0 until n) out[ii * n + jj] = 1
            }
        }
        return out
    }

    /**
     * A* over the inflated grid, 8-connected; unknown cells are allowed but cost more than free ones.
     * Returns world waypoints (start excluded, the last one is [to]), or null when there is no way.
     */
    fun plan(from: Pair<Double, Double>, to: Pair<Double, Double>, radius: Double): List<Pair<Double, Double>>? {
        val s = toCell(from.first, from.second) ?: return null
        val g = toCell(to.first, to.second) ?: return null
        val blocked = inflated(radius)
        val start = s.first * n + s.second
        val goal = g.first * n + g.second
        blocked[start] = 0 // never trapped by our own cell
        if (blocked[goal].toInt() == 1) return null
        val gScore = FloatArray(n * n) { Float.POSITIVE_INFINITY }
        val came = IntArray(n * n) { -1 }
        val closed = BooleanArray(n * n)
        fun h(k: Int) = hypot((k / n - g.first).toDouble(), (k % n - g.second).toDouble()).toFloat()
        val open = PriorityQueue<Pair<Float, Int>>(compareBy { it.first })
        gScore[start] = 0f
        open.add(h(start) to start)
        val sqrt2 = sqrt(2.0).toFloat()
        while (open.isNotEmpty()) {
            val k = open.poll().second
            if (closed[k]) continue
            if (k == goal) break
            closed[k] = true
            val i = k / n
            val j = k % n
            for (a in -1..1) for (b in -1..1) {
                if (a == 0 && b == 0) continue
                val ii = i + a
                val jj = j + b
                if (ii !in 0 until n || jj !in 0 until n) continue
                val kk = ii * n + jj
                if (blocked[kk].toInt() == 1 || closed[kk]) continue
                val unknown = if (cells[kk] == 0f) 1.5f else 0f // prefer space already seen to be free
                val cost = gScore[k] + (if (a != 0 && b != 0) sqrt2 else 1f) + unknown + (if (blocked[kk].toInt() == 2) 40f else 0f)
                if (cost < gScore[kk]) {
                    gScore[kk] = cost
                    came[kk] = k
                    open.add(cost + h(kk) to kk)
                }
            }
        }
        if (came[goal] < 0 && goal != start) return null
        val path = ArrayList<Int>()
        var k = goal
        while (k != start && k >= 0) {
            path += k
            k = came[k]
        }
        path.reverse()
        // string-pulling: from each kept point jump to the farthest cell still in clear sight
        val out = ArrayList<Pair<Double, Double>>()
        var at = start
        var t = 0
        while (t < path.size) {
            var far = t
            for (u in path.size - 1 downTo t + 1) {
                if (lineFree(blocked, at, path[u], strict = true)) { far = u; break }
            }
            at = path[far]
            t = far + 1
            out += if (t >= path.size) to else toWorld(at / n, at % n)
        }
        if (out.isEmpty()) out += to
        return out
    }

    /** Whether the straight line between two cells crosses no blocked cell ([strict]: nor a "probably blocked" one). */
    fun lineFree(blocked: ByteArray, a: Int, b: Int, strict: Boolean = false): Boolean {
        val i0 = a / n
        val j0 = a % n
        val i1 = b / n
        val j1 = b % n
        val steps = max(abs(i1 - i0), abs(j1 - j0)) * 2
        val div = if (steps == 0) 1 else steps
        for (s in 0..steps) {
            val i = (i0 + (i1 - i0) * s.toDouble() / div).roundToInt()
            val j = (j0 + (j1 - j0) * s.toDouble() / div).roundToInt()
            val v = blocked[i * n + j].toInt()
            if (v == 1 || (strict && v == 2)) return false
        }
        return true
    }

    companion object {
        const val L_OCC = 0.9f
        const val L_FREE = -0.4f
        const val L_MAX = 4f
    }
}
