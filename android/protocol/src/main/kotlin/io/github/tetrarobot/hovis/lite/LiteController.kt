package io.github.tetrarobot.hovis.lite

import io.github.tetrarobot.hovis.protocol.Drc
import io.github.tetrarobot.hovis.protocol.Herkulex
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.sign

/** The wire to a DRC: Bluetooth, USB-serial, or the virtual robot. */
interface DrcPort {
    /** Sends [packet] and waits for the controller's reply to [cmd]; null on timeout or when the link is down. */
    suspend fun request(packet: ByteArray, cmd: Int, label: String, log: Boolean = false): Herkulex.Frame?

    /** Sends a packet that gets no reply. False when the link is down or the write failed. */
    suspend fun send(packet: ByteArray, label: String, log: Boolean = true): Boolean

    /** How often to read the sensors (Bluetooth is slower than a cable). */
    val pollPeriodMs: Long
}

enum class LiteConn { OFFLINE, IDENTIFYING, ONLINE, NO_REPLY, LOST }

enum class EventLevel { INFO, WARN, ERROR }

enum class EventText {
    CONNECTED, NO_REPLY, REPLY_AGAIN, LOST, TASK_STARTED, MANUAL_TAKEOVER, LOW_BATTERY, ESTOP,
    POSE_SAVED, POSE_UNREADABLE, GRASP_DONE, GRASP_STOPPED, MAP_SAVED, NAV,
}

data class LiteEvent(val timeMs: Long, val level: EventLevel, val text: EventText, val arg: String = "", val nav: NavStatus? = null)

enum class GraspResult { STARTED, NOT_CONNECTED, BUSY, WALKING, MISSING_POSES }

/** A calibration walk: commanded for [ms]; the controller reported a motion playing for [movingMs]. */
data class Calibration(val drive: Drive, val ms: Long, val movingMs: Long)

/** The map as cell states (0 unknown, 1 free, 2 occupied), safe to draw from another thread. */
class MapView(val version: Int, val n: Int, val cell: Int, val origin: Int, val states: ByteArray)

data class NavView(
    val pose: Pose = Pose(),
    val status: NavStatus = NavStatus(NavMode.IDLE, NavText.READY),
    val path: List<Pair<Double, Double>> = emptyList(),
    val goal: Pair<Double, Double>? = null,
    val scan: List<ScanPoint> = emptyList(),
    val mapping: Boolean = true,
    val sensor: Triple<Double, Double, Double> = Triple(0.0, 0.0, 0.0),
    val trail: List<Pair<Double, Double>> = emptyList(),
)

data class LiteState(
    val conn: LiteConn = LiteConn.OFFLINE,
    val virtual: Boolean = false,
    val model: String = "",
    val firmware: String = "",
    /** The robot chosen in the settings. */
    val robot: RobotModel = RobotModel.LITE,
    /** The robot the servo count points to, when it is not [robot]. */
    val robotHint: RobotModel? = null,
    /** A distance sensor is plugged in (autonomy needs one). */
    val hasRangeSensor: Boolean = false,
    val config: DrcConfig? = null,
    val sensors: DrcSensors? = null,
    val servos: List<ServoState> = emptyList(),
    /** PSD distance (cm), null when nothing is in range or no sensor. */
    val range: Double? = null,
    val drive: Drive = Drive.STOP,
    val channel: Int = 0,
    val nav: NavView = NavView(),
    val map: MapView? = null,
    val grasp: GraspAction? = null,
    val calibration: Calibration? = null,
    val reads: Int = 0,
    val timeouts: Int = 0,
)

/**
 * HOVIS Lite control: polls the DRC's registers, drives it (remote keys or stored motions) with a
 * dead-man timer, moves joints, runs the two-arm grasp and the navigator.
 *
 * Every method must be called on [scope]'s thread (a single-threaded dispatcher): the class keeps
 * no locks. Nothing that moves the robot is sent until the user asks for it.
 */
class LiteController(
    private val scope: CoroutineScope,
    private val clock: () -> Long,
    initial: LiteSettings,
    /** The remote channel the app uses (the same as the remote screen's). */
    private val appChannel: () -> Int,
    private val save: (LiteSettings) -> Unit = {},
) {
    private val _settings = MutableStateFlow(initial)
    val settings: StateFlow<LiteSettings> = _settings.asStateFlow()

    private val _state = MutableStateFlow(LiteState())
    val state: StateFlow<LiteState> = _state.asStateFlow()

    private val _events = MutableStateFlow<List<LiteEvent>>(emptyList())
    /** Newest first. */
    val events: StateFlow<List<LiteEvent>> = _events.asStateFlow()

    private var port: DrcPort? = null
    private var virtual = false
    private var conn = LiteConn.OFFLINE
    private var model = ""
    private var firmware = ""
    private var config: DrcConfig? = null
    private var sensors: DrcSensors? = null
    private var servos: List<ServoState> = emptyList()
    private var reads = 0
    private var timeouts = 0
    private var fails = 0
    private var lowVoltSince = 0L
    private var calibration: Calibration? = null

    private var pollJob: Job? = null
    private var driveJob: Job? = null
    private var graspJob: Job? = null
    private var grasping: GraspAction? = null
    private var watchers = 0

    // drive state
    private var driveCmd = Drive.STOP
    private var manual = false
    private var lastManual = 0L
    private var driveLen = 0
    private var stopSent = true
    private var lastMotion = 0L
    private var lastTaskStart = -TASK_RETRY_MS

    private var mapCache: MapView? = null
    private var mapAt = 0L
    private var trailCache: List<Pair<Double, Double>> = emptyList()

    val navigator: Navigator = Navigator(
        io = object : NavIO {
            override fun drive(cmd: Drive) = setDrive(cmd, manualCommand = false)
            override fun range(): Double? = this@LiteController.range()
            override fun moving(): Boolean = sensors?.playingMotion == true
            override fun setHead(deg: Double, ms: Int) {
                val head = _settings.value.model.headId ?: return
                scope.launch { moveJoints(mapOf(head to deg), ms) }
            }
            override fun headDeg(): Double {
                val head = _settings.value.model.headId ?: return 0.0
                return servos.firstOrNull { it.id == head }?.deg ?: 0.0
            }
            override fun log(msg: NavStatus) = event(if (msg.text == NavText.GAVE_UP || msg.text == NavText.NO_PATH) EventLevel.WARN else EventLevel.INFO, EventText.NAV, nav = msg)
        },
        settings = { _settings.value },
        scope = scope,
        clock = clock,
    )

    val connected: Boolean get() = port != null && (conn == LiteConn.ONLINE || conn == LiteConn.LOST)

    // ---- settings -------------------------------------------------------------------------

    fun updateSettings(change: (LiteSettings) -> LiteSettings) {
        val s = change(_settings.value)
        _settings.value = s
        save(s)
    }

    // ---- link ----------------------------------------------------------------------------

    /** A link to a robot came up (or demo mode started). Sends only reads. */
    fun attach(p: DrcPort, isVirtual: Boolean) {
        if (port === p) return
        detach()
        port = p
        virtual = isVirtual
        conn = LiteConn.IDENTIFYING
        reads = 0
        timeouts = 0
        fails = 0
        publish()
        driveJob = scope.launch {
            while (isActive) {
                driveTick()
                delay(DRIVE_TICK_MS)
            }
        }
        updatePolling()
    }

    /** The link went away. */
    fun detach() {
        if (port == null) return
        navigator.stop()
        graspJob?.cancel()
        pollJob?.cancel()
        driveJob?.cancel()
        pollJob = null
        driveJob = null
        port = null
        conn = LiteConn.OFFLINE
        driveCmd = Drive.STOP
        stopSent = true
        navigator.setCommand(Drive.STOP)
        sensors = null
        config = null
        servos = emptyList()
        model = ""
        firmware = ""
        publish()
    }

    /** A Lite screen is open: keep the registers fresh. Call [unwatch] when it closes. */
    fun watch() {
        watchers++
        updatePolling()
    }

    fun unwatch() {
        watchers = max(0, watchers - 1)
    }

    private fun wanted() = watchers > 0 || navigator.busy || driveCmd != Drive.STOP || grasping != null

    private fun updatePolling() {
        if (port == null || pollJob?.isActive == true || !wanted()) return
        pollJob = scope.launch { pollLoop() }
    }

    private suspend fun identify(p: DrcPort): Boolean {
        val eepF = p.request(Drc.eepRead(0, 4), Drc.CMD_EEP_READ, "EEP_READ 0+4", log = true)
            ?: p.request(Drc.eepRead(0, 4), Drc.CMD_EEP_READ, "EEP_READ 0+4", log = true)
            ?: return false
        DrcRam.readReply(eepF, Drc.CMD_EEP_READ, 0, 4)?.let { val (m, f) = DrcRam.parseInfo(it); model = m; firmware = f }
        readConfig(p)
        return true
    }

    private suspend fun readConfig(p: DrcPort) {
        val b = DrcRam.CONFIG
        val f = p.request(Drc.ramRead(b.addr, b.length), Drc.CMD_RAM_READ, "RAM_READ ${b.addr}+${b.length}") ?: return
        DrcRam.readReply(f, Drc.CMD_RAM_READ, b.addr, b.length)?.let { config = DrcRam.parseConfig(it) }
    }

    private suspend fun pollLoop() {
        var n = 0
        var nextIdentify = 0L
        while (true) {
            val p = port ?: return
            if (!wanted()) { publish(); pollJob = null; return }
            val t0 = clock()
            if (conn == LiteConn.IDENTIFYING || conn == LiteConn.NO_REPLY) {
                if (t0 >= nextIdentify) {
                    if (identify(p)) {
                        conn = LiteConn.ONLINE
                        event(EventLevel.INFO, EventText.CONNECTED, "$model|$firmware|${config?.servoIds?.size ?: 0}")
                    } else {
                        if (conn != LiteConn.NO_REPLY) event(EventLevel.ERROR, EventText.NO_REPLY)
                        conn = LiteConn.NO_REPLY
                        nextIdentify = clock() + 3000
                    }
                    publish()
                }
                if (conn != LiteConn.ONLINE) { delay(200); continue }
            }
            val sb = DrcRam.SENSORS
            val sf = p.request(Drc.ramRead(sb.addr, sb.length), Drc.CMD_RAM_READ, "RAM_READ ${sb.addr}+${sb.length}")
            val s = sf?.let { DrcRam.readReply(it, Drc.CMD_RAM_READ, sb.addr, sb.length) }
            if (s != null) {
                sensors = DrcRam.parseSensors(s)
                reads++
                fails = 0
                if (conn == LiteConn.LOST) { conn = LiteConn.ONLINE; event(EventLevel.INFO, EventText.REPLY_AGAIN) }
            } else {
                timeouts++
                if (++fails >= 6 && conn == LiteConn.ONLINE) {
                    conn = LiteConn.LOST
                    event(EventLevel.ERROR, EventText.LOST)
                    if (navigator.busy) navigator.stop(NavText.LOST)
                }
            }
            val cfg = config
            if (n % 2 == 0 && cfg != null) {
                val vb = DrcRam.SERVOS
                p.request(Drc.ramRead(vb.addr, vb.length), Drc.CMD_RAM_READ, "RAM_READ ${vb.addr}+${vb.length}")
                    ?.let { DrcRam.readReply(it, Drc.CMD_RAM_READ, vb.addr, vb.length) }
                    ?.let { servos = DrcRam.parseServos(it, cfg.servoIds) }
            }
            if (n % 20 == 19) readConfig(p)
            navigator.update()
            checkSafety()
            publish()
            n++
            delay(max(10, p.pollPeriodMs - (clock() - t0)))
        }
    }

    private fun checkSafety() {
        val s = sensors ?: return
        val min = _settings.value.minVolts
        if (s.volts > 1 && s.volts < min && !s.charger) {
            if (lowVoltSince == 0L) lowVoltSince = clock()
            if (clock() - lowVoltSince > 3000 && navigator.busy) {
                navigator.stop(NavText.LOW_BATTERY)
                event(EventLevel.WARN, EventText.LOW_BATTERY, "%.2f".format(s.volts))
            }
        } else lowVoltSince = 0L
    }

    private fun rangePort(s: DrcSensors): AdcPort = when (_settings.value.psd.port) {
        1 -> s.port1
        2 -> s.port2
        else -> if (s.port1.type == 1 || s.port1.type == 2) s.port1 else s.port2
    }

    /** PSD distance in cm, from the port in the settings (or whichever has a distance sensor). */
    fun range(): Double? {
        val s = sensors ?: return null
        return rangePort(s).cm?.toDouble()
    }

    /** False when the controller reports no distance sensor on the port it would be read from. */
    fun hasRangeSensor(): Boolean {
        val s = sensors ?: return false
        val t = rangePort(s).type
        return t == 1 || t == 2
    }

    /** Another robot, when the controller's servo count says so: the user should switch to it. */
    private fun modelHint(): RobotModel? {
        val n = config?.servoIds?.size ?: return null
        val m = RobotModel.ofServoCount(n) ?: return null
        return m.takeIf { it != _settings.value.model }
    }

    /** Switches robot (joint table and starting walking speeds). */
    fun setModel(m: RobotModel) {
        updateSettings { it.withModel(m) }
        publish()
    }

    /** The channel remote keys go out on: the app's (so the remote screen and this agree). */
    fun channel(): Int = appChannel()

    // ---- driving -------------------------------------------------------------------------

    /**
     * Manual drive: call again at least every [LiteSettings.deadmanMs] while the button is held,
     * or the robot stops by itself. A manual command stops any autonomy.
     */
    fun drive(cmd: Drive) = setDrive(cmd, manualCommand = true)

    private fun setDrive(cmd: Drive, manualCommand: Boolean) {
        if (port == null) return
        if (manualCommand) {
            lastManual = clock()
            if (navigator.busy && cmd != Drive.STOP) {
                navigator.stop(NavText.MANUAL_TAKEOVER)
                event(EventLevel.INFO, EventText.MANUAL_TAKEOVER)
            }
        }
        if (cmd != driveCmd) {
            driveLen = 0
            stopSent = false
        }
        driveCmd = cmd
        manual = manualCommand
        navigator.setCommand(cmd)
        updatePolling()
        scope.launch { driveTick() }
        publish()
    }

    private suspend fun driveTick() {
        val p = port ?: return
        if (!connected) return
        val s = _settings.value
        if (driveCmd != Drive.STOP && manual && clock() - lastManual > s.deadmanMs) {
            driveCmd = Drive.STOP
            stopSent = false
            navigator.setCommand(Drive.STOP)
            publish()
        }
        if (driveCmd == Drive.STOP) {
            if (!stopSent) {
                stopSent = true
                sendStop(p)
            }
            return
        }
        when (s.driveMode) {
            DriveMode.REMOCON -> {
                // the robot's task turns remote keys into walking: start it if it is not running
                if (s.autoRunTask && sensors?.playingTask == 0 && clock() - lastTaskStart > TASK_RETRY_MS) {
                    lastTaskStart = clock()
                    p.send(Drc.runTask(), "PLAY_TASK RUN")
                    event(EventLevel.INFO, EventText.TASK_STARTED)
                }
                driveLen = minOf(240, driveLen + 1)
                p.send(Drc.remocon(keyOf(driveCmd), channel(), driveLen), "REMOCON ${driveCmd.name}", log = driveLen == 1)
            }
            DriveMode.MOTION -> {
                val no = s.motions.of(driveCmd) ?: return
                if (sensors?.playingMotion != true && clock() - lastMotion > 400) {
                    lastMotion = clock()
                    p.send(Drc.playMotion(no, 0), "PLAY_MOTION $no")
                }
            }
        }
    }

    private suspend fun sendStop(p: DrcPort) {
        val s = _settings.value
        if (s.driveMode == DriveMode.REMOCON) {
            p.send(Drc.remocon(DrcRam.Key.STOP, channel(), 1), "REMOCON STOP")
        } else {
            p.send(Drc.stopMotion(0), "PLAY_MOTION STOP")
            s.motions.stand?.let { p.send(Drc.playMotion(it, 0), "PLAY_MOTION $it") }
        }
    }

    /** Stops everything that moves: autonomy, walking, a playing motion, the grasp. */
    fun emergencyStop() {
        navigator.stop()
        graspJob?.cancel()
        driveCmd = Drive.STOP
        stopSent = true
        navigator.setCommand(Drive.STOP)
        event(EventLevel.WARN, EventText.ESTOP)
        publish()
        val p = port ?: return
        scope.launch {
            p.send(Drc.stopMotion(0), "PLAY_MOTION STOP")
            p.send(Drc.remocon(DrcRam.Key.STOP, channel(), 1), "REMOCON STOP")
        }
    }

    // ---- other controller commands -------------------------------------------------------

    fun playMotion(no: Int) = sendLater(Drc.playMotion(no, 0), "PLAY_MOTION $no")
    fun stopMotion() = sendLater(Drc.stopMotion(0), "PLAY_MOTION STOP")
    fun runTask() = sendLater(Drc.runTask(), "PLAY_TASK RUN")
    fun stopTask() = sendLater(Drc.stopTask(), "PLAY_TASK STOP")
    fun buzz(no: Int) = sendLater(Drc.playBuzz(no), "PLAY_BUZZ $no")
    fun led(bits: Int) = sendLater(Drc.ramWrite(DrcRam.RAM_LED, bits and 7), "LED $bits")
    fun remoteKey(code: Int) = sendLater(Drc.remocon(code, channel(), 1), "REMOCON %02X".format(code))

    fun clearServoErrors() {
        val p = port ?: return
        val ids = servos.map { it.id }
        scope.launch { for (id in ids) p.send(DrcRam.clearServoError(id), "CLEAR ERROR $id") }
    }

    private fun sendLater(packet: ByteArray, label: String) {
        val p = port ?: return
        scope.launch { p.send(packet, label) }
    }

    // ---- joints --------------------------------------------------------------------------

    /** Moves joints (deg by servo ID, clamped to their limits) together in [ms]. Turns their torque on. */
    suspend fun moveJoints(degById: Map<Int, Double>, ms: Int) {
        val p = port ?: return
        val model = _settings.value.model
        val targets = degById.map { (id, deg) -> id to DrcRam.toPosition(LiteJoints.clamp(id, deg, model)) }
        for ((id, _) in targets) p.send(DrcRam.torque(id, true), "TORQUE ON $id", log = false)
        p.send(DrcRam.moveServos(targets, ms), "S_JOG ${targets.joinToString(",") { it.first.toString() }}")
    }

    fun setJoint(id: Int, deg: Double, ms: Int = 500) {
        scope.launch { moveJoints(mapOf(id to deg), ms) }
    }

    /** Torque for [ids]; null = every servo. */
    fun setTorque(ids: List<Int>?, on: Boolean) {
        val p = port ?: return
        scope.launch {
            if (ids == null) p.send(DrcRam.torque(Herkulex.BROADCAST_ID, on), if (on) "TORQUE ON ALL" else "TORQUE OFF ALL")
            else for (id in ids) p.send(DrcRam.torque(id, on), if (on) "TORQUE ON $id" else "TORQUE OFF $id")
        }
    }

    // ---- grasp (two arms) ----------------------------------------------------------------

    /** Saves the arms' current angles as [pose]. False when the positions could not be read. */
    fun capturePose(pose: GraspPose): Boolean {
        val arms = _settings.value.grasp.arms
        val now = servos.filter { it.id in arms && !it.missing }.associate { it.id to it.deg }
        if (now.size < arms.size) {
            event(EventLevel.WARN, EventText.POSE_UNREADABLE)
            return false
        }
        updateSettings { it.copy(grasp = it.grasp.copy(poses = it.grasp.poses + (pose to now))) }
        event(EventLevel.INFO, EventText.POSE_SAVED, pose.name)
        return true
    }

    /** The close pose pushed a little further, so the arms press on the object. */
    private fun squeezed(g: GraspSettings): Map<Int, Double> {
        val close = g.poses[GraspPose.CLOSE] ?: return emptyMap()
        val open = g.poses[GraspPose.OPEN] ?: emptyMap()
        return close.mapValues { (id, deg) ->
            val o = open[id] ?: deg
            deg + sign(deg - o) * (if (abs(deg - o) > 2) g.squeeze else 0.0)
        }
    }

    fun missingPoses(action: GraspAction): List<GraspPose> {
        val need = when (action) {
            GraspAction.PICK -> listOf(GraspPose.OPEN, GraspPose.CLOSE, GraspPose.LIFT)
            GraspAction.PLACE -> listOf(GraspPose.OPEN, GraspPose.CLOSE)
            GraspAction.OPEN -> listOf(GraspPose.OPEN)
            GraspAction.CLOSE -> listOf(GraspPose.CLOSE)
            GraspAction.LIFT -> listOf(GraspPose.LIFT)
            GraspAction.HOME -> listOf(GraspPose.HOME)
        }
        return need.filter { it !in _settings.value.grasp.poses }
    }

    fun grasp(action: GraspAction): GraspResult {
        if (!connected) return GraspResult.NOT_CONNECTED
        if (grasping != null) return GraspResult.BUSY
        if (navigator.busy || driveCmd != Drive.STOP || sensors?.playingMotion == true) return GraspResult.WALKING
        if (missingPoses(action).isNotEmpty()) return GraspResult.MISSING_POSES
        val g = _settings.value.grasp
        grasping = action
        updatePolling()
        publish()
        graspJob = scope.launch {
            suspend fun step(pose: Map<Int, Double>?, ms: Int) {
                if (pose == null) return
                moveJoints(pose, ms)
                delay(ms + 150L)
            }
            try {
                val p = g.poses
                when (action) {
                    GraspAction.PICK -> {
                        step(p[GraspPose.OPEN], g.ms)
                        step(p[GraspPose.CLOSE], g.ms)
                        step(squeezed(g), 400)
                        step(p[GraspPose.LIFT], g.ms) // taught while holding the object, so it keeps the grip
                    }
                    GraspAction.PLACE -> {
                        if (p[GraspPose.LIFT] != null) step(squeezed(g), g.ms)
                        step(p[GraspPose.CLOSE], 400)
                        step(p[GraspPose.OPEN], g.ms)
                        step(p[GraspPose.HOME], g.ms)
                    }
                    GraspAction.CLOSE -> {
                        step(p[GraspPose.CLOSE], g.ms)
                        step(squeezed(g), 400)
                    }
                    GraspAction.OPEN -> step(p[GraspPose.OPEN], g.ms)
                    GraspAction.LIFT -> step(p[GraspPose.LIFT], g.ms)
                    GraspAction.HOME -> step(p[GraspPose.HOME], g.ms)
                }
                event(EventLevel.INFO, EventText.GRASP_DONE, action.name)
            } catch (e: CancellationException) {
                event(EventLevel.WARN, EventText.GRASP_STOPPED, action.name)
                throw e
            } finally {
                grasping = null
                publish()
            }
        }
        return GraspResult.STARTED
    }

    // ---- autonomy ------------------------------------------------------------------------

    private fun startNav(start: () -> Unit): Boolean {
        if (!connected) return false
        start()
        updatePolling()
        publish()
        return true
    }

    /**
     * Autonomy that walks on its own needs the distance sensor: without one the robot would walk
     * into whatever is in front of it (the HOVIS Fighter has none by default).
     */
    private fun startSensedNav(start: () -> Unit): Boolean {
        if (connected && !hasRangeSensor()) {
            navigator.setStatus(NavMode.IDLE, NavText.NO_SENSOR)
            event(EventLevel.WARN, EventText.NAV, nav = navigator.status)
            publish()
            return false
        }
        return startNav(start)
    }

    fun explore(minutes: Double? = null) = startSensedNav { navigator.explore(minutes) }
    fun scan() = startSensedNav { navigator.scan() }
    fun goTo(x: Double, y: Double, label: String = "") = startSensedNav { navigator.goTo(x to y, label) }
    fun goHome() = startSensedNav { navigator.goHome() }
    fun turn(deg: Double) = startNav { navigator.turn(deg) }

    fun calibrate(drive: Drive, ms: Long) = startNav {
        navigator.driveFor(drive, ms) { moving -> calibration = Calibration(drive, ms, moving) }
    }

    fun stopNav() {
        navigator.stop()
        publish()
    }

    fun setMapping(on: Boolean) {
        navigator.mapping = on
        publish()
    }

    fun clearMap() {
        navigator.clearMap()
        mapCache = null
        publish()
    }

    fun resetPose() {
        navigator.resetPose()
        publish()
    }

    fun addSpot(name: String) {
        val p = navigator.pose
        updateSettings { s -> s.copy(spots = s.spots.filter { it.name != name } + Spot(name, p.x, p.y)) }
    }

    fun removeSpot(name: String) = updateSettings { s -> s.copy(spots = s.spots.filter { it.name != name }) }

    /** The map's cells and the pose, for saving. */
    fun exportMap(): Pair<FloatArray, Pose> = navigator.grid.cells.copyOf() to navigator.pose

    fun importMap(cells: FloatArray, pose: Pose) {
        navigator.grid.load(cells)
        navigator.pose = pose
        mapCache = null
        publish()
    }

    fun mapSaved() = event(EventLevel.INFO, EventText.MAP_SAVED)

    // ---- state ---------------------------------------------------------------------------

    private fun event(level: EventLevel, text: EventText, arg: String = "", nav: NavStatus? = null) {
        val e = LiteEvent(clock(), level, text, arg, nav)
        _events.value = (listOf(e) + _events.value).take(100)
    }

    fun clearEvents() {
        _events.value = emptyList()
    }

    private fun mapView(): MapView {
        val g = navigator.grid
        val cached = mapCache
        if (cached != null && (cached.version == g.version || clock() - mapAt < 250)) return cached
        val states = ByteArray(g.n * g.n) { g.stateAt(it).toByte() }
        mapAt = clock()
        return MapView(g.version, g.n, g.cell, g.origin, states).also { mapCache = it }
    }

    /** Recomputes [state]; called after every poll and command. */
    fun publish() {
        val nav = navigator
        if (trailCache.size != nav.trail.size || trailCache.lastOrNull() != nav.trail.lastOrNull()) trailCache = nav.trail.toList()
        _state.value = LiteState(
            conn = conn,
            virtual = virtual,
            model = model,
            firmware = firmware,
            robot = _settings.value.model,
            robotHint = modelHint(),
            hasRangeSensor = hasRangeSensor(),
            config = config,
            sensors = sensors,
            servos = servos,
            range = range(),
            drive = driveCmd,
            channel = channel(),
            nav = NavView(nav.pose, nav.status, nav.path, nav.goal, nav.lastScan, nav.mapping, nav.sensorPose(), trailCache),
            map = mapView(),
            grasp = grasping,
            calibration = calibration,
            reads = reads,
            timeouts = timeouts,
        )
    }

    companion object {
        const val DRIVE_TICK_MS = 125L
        private const val TASK_RETRY_MS = 1500L

        fun keyOf(d: Drive): Int = when (d) {
            Drive.FORWARD -> DrcRam.Key.FORWARD
            Drive.BACKWARD -> DrcRam.Key.BACKWARD
            Drive.LEFT -> DrcRam.Key.LEFT
            Drive.RIGHT -> DrcRam.Key.RIGHT
            Drive.STOP -> DrcRam.Key.STOP
        }
    }
}
