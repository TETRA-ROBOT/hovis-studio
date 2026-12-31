package io.github.tetrarobot.hovis.lite

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.random.Random

/** What the navigator needs from the robot. */
interface NavIO {
    fun drive(cmd: Drive)
    /** Latest PSD distance (cm), null when nothing is in range. */
    fun range(): Double?
    /** Whether the controller is playing a motion (walking). */
    fun moving(): Boolean
    fun setHead(deg: Double, ms: Int)
    fun headDeg(): Double
    fun log(msg: NavStatus)
}

enum class NavMode { IDLE, EXPLORE, SCAN, GOTO, CALIBRATE, TURN, WALK }

/** Status and log messages; the app turns them into text. [label]: null = the start point. */
enum class NavText {
    READY, STOPPED, STARTED,
    EXPLORE_LOOKING, EXPLORE_HEADING, EXPLORE_DONE, BLOCKED_ON_LEG,
    SCANNING, SCAN_DONE,
    GOTO_LEFT, GOTO_REROUTE, GOTO_SEEN_ON_WAY, GOTO_STALLED, ARRIVED, NO_PATH, GAVE_UP,
    CALIBRATING, CALIBRATED, TURN_DONE, WALK_DONE,
    LOST, LOW_BATTERY, MANUAL_TAKEOVER, ERROR, NO_SENSOR,
}

data class NavStatus(
    val mode: NavMode,
    val text: NavText,
    val a: Int = 0,
    val b: Int = 0,
    val label: String? = "",
)

data class Pose(val x: Double = 0.0, val y: Double = 0.0, val theta: Double = 0.0)

/** One reading of a look-around: angle from the heading it started at, and what was seen. */
data class ScanPoint(val rel: Double, val cm: Double?)

enum class WalkResult { DONE, BLOCKED, REPLAN, STALLED }

fun normDeg(deg: Double): Double = ((deg + 180) % 360 + 360) % 360 - 180

/**
 * Dead reckoning, mapping and simple autonomy for a walking robot with one distance sensor.
 *
 * HOVIS Lite has no wheel encoders or LiDAR, so the pose comes from "how long it has been walking"
 * (calibrated speeds) and the map from a single PSD sensor (3..40 cm). Good enough for exploring a
 * table top or a room corner, avoiding obstacles and walking to a point a metre or two away; the
 * error grows with every step, so "go home" ends near, not on, the start.
 *
 * Not thread-safe: call it from one thread (the controller's single-threaded dispatcher).
 */
class Navigator(
    private val io: NavIO,
    private val settings: () -> LiteSettings,
    private val scope: CoroutineScope,
    private val clock: () -> Long,
    private val random: Random = Random.Default,
) {
    val grid = Grid(600, 5)
    var pose = Pose()
    var cmd: Drive = Drive.STOP
        private set
    val trail = ArrayList<Pair<Double, Double>>().apply { add(0.0 to 0.0) }
    var path: List<Pair<Double, Double>> = emptyList()
        private set
    var goal: Pair<Double, Double>? = null
        private set
    var status = NavStatus(NavMode.IDLE, NavText.READY)
        private set
    var mapping = true
    var lastScan: List<ScanPoint> = emptyList()
        private set

    private var job: Job? = null
    private var blocked: ByteArray? = null
    private var blockedVersion = -1
    private var lastUpdate = clock()
    private var prevFlag = 0
    private var lastMove = Drive.STOP
    private var stoppedAt = 0L

    val busy: Boolean get() = status.mode != NavMode.IDLE

    /** The drive command changed (manual or automatic). */
    fun setCommand(c: Drive) {
        if (c == cmd) return
        integrate() // the old command ran until now
        if (cmd != Drive.STOP) {
            lastMove = cmd
            stoppedAt = clock()
        }
        cmd = c
    }

    /** Called after every sensor poll: integrates the pose and adds the reading to the map. */
    fun update() {
        integrate()
        if (mapping && cmd != Drive.LEFT && cmd != Drive.RIGHT) observe()
    }

    private fun integrate() {
        val now = clock()
        val dt = min(500L, now - lastUpdate).coerceAtLeast(0)
        lastUpdate = now
        val s = settings().odom
        // the flag is sampled once a poll: average the two ends of the interval (trapezoid), so a
        // move that started or stopped in between counts half instead of all or nothing
        val flag = if (io.moving()) 1 else 0
        val share = if (s.needMotionFlag) (flag + prevFlag) / 2.0 else 1.0
        prevFlag = flag
        val sec = dt / 1000.0 * share
        // after a stop the robot finishes the step it is in: while the flag says it is still moving,
        // keep counting the last move
        val tail = s.needMotionFlag && cmd == Drive.STOP && now - stoppedAt < 3000
        val move = if (cmd != Drive.STOP) cmd else if (tail) lastMove else Drive.STOP
        if (move == Drive.STOP || sec <= 0) return
        val p = pose
        pose = when (move) {
            Drive.LEFT -> p.copy(theta = normDeg(p.theta + s.turn * sec))
            Drive.RIGHT -> p.copy(theta = normDeg(p.theta - s.turn * sec))
            else -> {
                val v = (if (move == Drive.FORWARD) s.forward else -s.backward) * sec
                val r = Math.toRadians(p.theta)
                p.copy(x = p.x + v * cos(r), y = p.y + v * sin(r))
            }
        }
        val last = trail.last()
        if (hypot(pose.x - last.first, pose.y - last.second) > 3) {
            trail += pose.x to pose.y
            if (trail.size > 2000) trail.subList(0, trail.size - 2000).clear()
        }
    }

    /** Where the sensor is and where it looks: x, y, heading. */
    fun sensorPose(): Triple<Double, Double, Double> {
        val s = settings().psd
        val r = Math.toRadians(pose.theta)
        val heading = pose.theta + if (s.onHead) s.headSign * io.headDeg() else 0.0
        return Triple(pose.x + cos(r) * s.offset, pose.y + sin(r) * s.offset, heading)
    }

    fun observe() {
        val s = settings().psd
        val cm = io.range()
        val (x, y, h) = sensorPose()
        grid.integrate(x, y, h, if (cm != null && cm <= s.maxRange) cm else null, s.maxRange)
    }

    fun resetPose() {
        pose = Pose()
        trail.clear()
        trail += 0.0 to 0.0
    }

    fun clearMap() {
        grid.clear()
        resetPose()
        path = emptyList()
        goal = null
    }

    // ---- behaviours ----------------------------------------------------------------------

    fun setStatus(mode: NavMode, text: NavText, a: Int = 0, b: Int = 0, label: String? = "") {
        status = NavStatus(mode, text, a, b, label)
    }

    /** Stops whatever behaviour is running. */
    fun stop(reason: NavText = NavText.STOPPED) {
        job?.cancel()
        job = null
        io.drive(Drive.STOP)
        path = emptyList()
        goal = null
        setStatus(NavMode.IDLE, reason)
    }

    /** Runs a behaviour; a new one cancels the old. The body returns the final status. */
    fun runBehaviour(mode: NavMode, body: suspend () -> NavStatus): Job {
        job?.cancel()
        setStatus(mode, NavText.STARTED)
        lateinit var self: Job
        self = scope.launch {
            try {
                val done = body()
                if (job === self) {
                    status = done.copy(mode = NavMode.IDLE)
                    io.log(status)
                }
            } finally {
                if (job === self) {
                    io.drive(Drive.STOP)
                    path = emptyList()
                    job = null
                    if (status.mode != NavMode.IDLE) setStatus(NavMode.IDLE, NavText.STOPPED)
                }
            }
        }
        job = self
        return self
    }

    private suspend fun wait(ms: Long) = delay(ms)

    /** Turns in place by [deg] (left +), closed on the odometry heading. */
    suspend fun turnBy(deg: Double) {
        val s = settings().odom
        if (abs(deg) < 3) return
        val expected = abs(deg) / s.turn * 1000
        val deadline = clock() + (expected * 3).toLong() + 3000
        var turned = 0.0
        var prev = pose.theta
        io.drive(if (deg > 0) Drive.LEFT else Drive.RIGHT)
        // count the rotation as it accumulates, so 180° and more work too
        while (abs(turned) < abs(deg) - 2 && clock() < deadline) {
            wait(40)
            turned += normDeg(pose.theta - prev)
            prev = pose.theta
        }
        io.drive(Drive.STOP)
        wait(400)
    }

    suspend fun face(heading: Double) = turnBy(normDeg(heading - pose.theta))

    /**
     * Walks forward up to [cm], stopping early for an obstacle, or when [stillClear] says the way
     * ahead is no longer free.
     */
    suspend fun walk(cm: Double, stillClear: (() -> Boolean)? = null): WalkResult {
        val s = settings()
        val start = pose
        val deadline = clock() + (cm / s.odom.forward * 1000 * 2.5).toLong() + 4000
        var checked = clock()
        io.drive(Drive.FORWARD)
        while (true) {
            val r = io.range()
            if (r != null && r < s.nav.stopDist) { io.drive(Drive.STOP); return WalkResult.BLOCKED }
            if (stillClear != null && clock() - checked > 300) {
                checked = clock()
                if (!stillClear()) { io.drive(Drive.STOP); return WalkResult.REPLAN }
            }
            if (hypot(pose.x - start.x, pose.y - start.y) >= cm) { io.drive(Drive.STOP); return WalkResult.DONE }
            if (clock() > deadline) { io.drive(Drive.STOP); return WalkResult.STALLED }
            wait(40)
        }
    }

    /** Steps back a little (by odometry) to get room to turn. */
    suspend fun backUp(cm: Double) {
        val s = settings().odom
        val start = pose
        val deadline = clock() + (cm / s.backward * 1000 * 2.5).toLong() + 2000
        io.drive(Drive.BACKWARD)
        while (hypot(pose.x - start.x, pose.y - start.y) < cm && clock() < deadline) wait(40)
        io.drive(Drive.STOP)
        wait(300)
    }

    /** Looks around and maps every reading: a head sensor sweeps the head, a body sensor turns the robot once around. */
    suspend fun scanAround(): List<ScanPoint> {
        val s = settings()
        val out = ArrayList<ScanPoint>()
        if (s.psd.onHead) {
            val step = max(10.0, s.nav.scanStep)
            var a = -80.0
            while (a <= 80.0) {
                io.setHead(a * s.psd.headSign, 250)
                wait(450)
                observe()
                out += ScanPoint(a, io.range())
                a += step
            }
            io.setHead(0.0, 250)
            wait(300)
        } else {
            val heading0 = pose.theta
            repeat(8) {
                wait(250)
                observe()
                out += ScanPoint(normDeg(pose.theta - heading0), io.range())
                turnBy(45.0)
            }
            face(heading0)
        }
        lastScan = out
        return out
    }

    /** Unknown cells along a ray, to steer exploring toward what has not been seen yet. */
    private fun unknownAlong(heading: Double, from: Double, to: Double): Int {
        var n = 0
        val r = Math.toRadians(heading)
        var d = from
        while (d < to) {
            val c = grid.toCell(pose.x + cos(r) * d, pose.y + sin(r) * d)
            if (c != null && grid[c.first, c.second] == 0f) n++
            d += grid.cell
        }
        return n
    }

    /** Scans, then picks the open direction that leads to the most unexplored space. */
    private suspend fun chooseDirection(): Double {
        val s = settings()
        var best: Pair<Double, Double>? = null
        for (r in scanAround()) {
            val open = r.cm ?: (s.psd.maxRange + 15)
            if (open < s.nav.stopDist + 7) continue
            val score = open + unknownAlong(pose.theta + r.rel, open, open + 100) * 2 - abs(r.rel) * 0.05 + random.nextDouble() * 3
            if (best == null || score > best.second) best = r.rel to score
        }
        return best?.first ?: 180.0
    }

    /** Wanders, avoiding obstacles and filling in the map. */
    fun explore(minutes: Double? = null): Job = runBehaviour(NavMode.EXPLORE) {
        val s = settings()
        val until = clock() + ((minutes ?: s.nav.exploreMinutes) * 60000).toLong()
        var legs = 0
        while (clock() < until) {
            setStatus(NavMode.EXPLORE, NavText.EXPLORE_LOOKING, legs + 1)
            val rel = chooseDirection()
            setStatus(NavMode.EXPLORE, NavText.EXPLORE_HEADING, rel.roundToInt())
            turnBy(rel)
            val r = walk(s.nav.legMax)
            legs++
            if (r == WalkResult.BLOCKED) io.log(NavStatus(NavMode.EXPLORE, NavText.BLOCKED_ON_LEG, legs))
        }
        NavStatus(NavMode.IDLE, NavText.EXPLORE_DONE, legs)
    }

    /** Looks around once without moving away. */
    fun scan(): Job = runBehaviour(NavMode.SCAN) {
        setStatus(NavMode.SCAN, NavText.SCANNING)
        val r = scanAround()
        NavStatus(NavMode.IDLE, NavText.SCAN_DONE, r.size, r.count { it.cm != null })
    }

    /** Plans a path on the map and walks it, replanning when something blocks the way. [label] null = the start point. */
    fun goTo(target: Pair<Double, Double>, label: String? = ""): Job = runBehaviour(NavMode.GOTO) body@{
        val s = settings()
        goal = target
        fun dist() = hypot(target.first - pose.x, target.second - pose.y)
        repeat(6) {
            if (dist() <= s.nav.arriveTol) { goal = null; return@body NavStatus(NavMode.IDLE, NavText.ARRIVED, label = label) }
            // keep paths further from obstacles than the distance the sensor stops us at
            val clearance = max(s.nav.radius, s.nav.stopDist + 5)
            grid.clearAround(pose.x, pose.y, min(clearance, 15.0))
            val planned = grid.plan(pose.x to pose.y, target, clearance)
                ?: run { goal = null; return@body NavStatus(NavMode.IDLE, NavText.NO_PATH, label = label) }
            path = planned
            var blockedOnWay = false
            while (path.isNotEmpty()) {
                val (wx, wy) = path[0]
                val left = hypot(wx - pose.x, wy - pose.y)
                if (left <= s.nav.arriveTol) { path = path.drop(1); continue }
                setStatus(NavMode.GOTO, NavText.GOTO_LEFT, dist().roundToInt(), label = label)
                val heading = Math.toDegrees(atan2(wy - pose.y, wx - pose.x))
                if (abs(normDeg(heading - pose.theta)) > s.nav.turnTol) face(heading)
                // short legs, so the heading gets corrected on the way; give up the leg as soon as
                // what the sensor sees puts an obstacle across it
                when (walk(min(left, 40.0)) { legClear(wx to wy, clearance) }) {
                    WalkResult.BLOCKED -> { blockedOnWay = true }
                    WalkResult.REPLAN -> { io.log(NavStatus(NavMode.GOTO, NavText.GOTO_SEEN_ON_WAY)); blockedOnWay = true }
                    WalkResult.STALLED -> { io.log(NavStatus(NavMode.GOTO, NavText.GOTO_STALLED)); blockedOnWay = true }
                    WalkResult.DONE -> {}
                }
                if (blockedOnWay) break
            }
            if (!blockedOnWay && dist() <= s.nav.arriveTol) { goal = null; return@body NavStatus(NavMode.IDLE, NavText.ARRIVED, label = label) }
            if (blockedOnWay) {
                setStatus(NavMode.GOTO, NavText.GOTO_REROUTE, label = label)
                observe()
                val cm = io.range()
                if (cm != null) {
                    // the sensor sees one spot of it: assume it goes on to both sides
                    val (x, y, h) = sensorPose()
                    grid.extendObstacle(x, y, h, cm, s.nav.obstacleWidth)
                }
                backUp(8.0)
            }
        }
        goal = null
        NavStatus(NavMode.IDLE, NavText.GAVE_UP, label = label)
    }

    /** Whether the straight line from the robot to a waypoint is still clear on the map. */
    private fun legClear(to: Pair<Double, Double>, clearance: Double): Boolean {
        if (blockedVersion != grid.version || blocked == null) {
            blocked = grid.inflated(clearance)
            blockedVersion = grid.version
        }
        val a = grid.toCell(pose.x, pose.y) ?: return true
        val b = grid.toCell(to.first, to.second) ?: return true
        val n = grid.n
        val bl = blocked!!.copyOf()
        bl[a.first * n + a.second] = 0 // the robot's own cell never counts
        return grid.lineFree(bl, a.first * n + a.second, b.first * n + b.second)
    }

    /** Walks back to where the map started. */
    fun goHome(): Job = goTo(0.0 to 0.0, null)

    /** Calibration: walks [drive] for [ms], then reports how long the controller said it was moving. */
    fun driveFor(drive: Drive, ms: Long, onDone: (movingMs: Long) -> Unit = {}): Job = runBehaviour(NavMode.CALIBRATE) {
        setStatus(NavMode.CALIBRATE, NavText.CALIBRATING, (ms / 1000).toInt(), label = drive.name)
        var moving = 0L
        var last = clock()
        io.drive(drive)
        val end = clock() + ms
        while (clock() < end) {
            wait(50)
            val now = clock()
            if (io.moving()) moving += now - last
            last = now
        }
        io.drive(Drive.STOP)
        wait(1500)
        onDone(moving)
        NavStatus(NavMode.IDLE, NavText.CALIBRATED, ms.toInt(), moving.toInt(), drive.name)
    }

    fun turn(deg: Double): Job = runBehaviour(NavMode.TURN) {
        turnBy(deg)
        NavStatus(NavMode.IDLE, NavText.TURN_DONE)
    }
}
