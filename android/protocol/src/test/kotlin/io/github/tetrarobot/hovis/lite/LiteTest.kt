package io.github.tetrarobot.hovis.lite

import io.github.tetrarobot.hovis.protocol.Drc
import io.github.tetrarobot.hovis.protocol.Herkulex
import io.github.tetrarobot.hovis.protocol.Packet
import io.github.tetrarobot.hovis.protocol.hexToBytes
import io.github.tetrarobot.hovis.protocol.toHex
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.hypot
import kotlin.random.Random

/** A DRC port backed by the virtual robot, on the test's virtual clock. */
private class SimPort(val sim: VirtualDrc, val clock: () -> Long) : DrcPort {
    val sent = ArrayList<ByteArray>()
    private var last = clock()

    private fun sync() {
        val t = clock()
        sim.step((t - last).toDouble())
        last = t
    }

    override suspend fun request(packet: ByteArray, cmd: Int, label: String, log: Boolean): Herkulex.Frame? {
        sync()
        sent += packet
        delay(3) // the wire
        val reply = sim.receive(packet).firstOrNull() ?: return null
        return Herkulex.Parser().feed(reply).firstOrNull { it.isReplyTo(Drc.ID, cmd) }
    }

    override suspend fun send(packet: ByteArray, label: String, log: Boolean): Boolean {
        sync()
        sent += packet
        sim.receive(packet)
        return true
    }

    override val pollPeriodMs: Long = 60
}

@OptIn(ExperimentalCoroutinesApi::class)
class LiteTest {
    private fun dump(addr: Int) = hexToBytes(VirtualDrc.REAL_DUMP.getValue(addr))

    @Test
    fun ramReadPacketMatchesTheManual() {
        // FF FF 09 FD 14 cs1 cs2 44 26: read RAM 68, 38 bytes
        assertEquals("FF FF 09 FD 14 82 7C 44 26", Drc.ramRead(68, 38).toHex())
        val r = Drc.remocon(DrcRam.Key.FORWARD, 0, 3)
        assertTrue(Packet.isValid(r))
        assertEquals(listOf(0x61, 3, 0x0E), r.drop(7).map { it.toInt() and 0xFF })
        // the old remote app's packet is unchanged
        assertEquals(Drc.remocon(0x0E, 0, 1).toHex(), Drc.remocon(0x0E).toHex())
    }

    @Test
    fun parsesTheRealRobotsRegisters() {
        val cfg = DrcRam.parseConfig(dump(0) + dump(34))
        assertEquals(0xFD, cfg.id)
        assertEquals(0, cfg.remoteChannel)
        assertEquals((0..19).toList(), cfg.servoIds)
        assertEquals(0, cfg.statusError)

        val s = DrcRam.parseSensors(dump(68))
        assertEquals(8.26, s.volts, 0.001)
        assertEquals(30.89, s.celsius, 0.001)
        assertTrue(s.charger)
        assertEquals(0, s.playingTask)
        assertEquals(1, s.port2.type)
        assertEquals(16, s.port2.cm)
        assertNull(s.acc)
        assertEquals("DRC-005T" to "1.39", DrcRam.parseInfo(byteArrayOf(0x05, 0x54, 0x01, 0x27)))
    }

    @Test
    fun anglesRoundTrip() {
        assertEquals(512, DrcRam.toPosition(0.0))
        assertEquals(-28.9, DrcRam.toDegrees(DrcRam.toPosition(-28.9)), 0.2)
        val jog = DrcRam.moveServos(listOf(3 to 600), 900)
        assertEquals(listOf(80, 600 and 0xFF, 600 shr 8, 0, 3), jog.drop(7).map { it.toInt() and 0xFF })
    }

    @Test
    fun plansAroundAWall() {
        val g = Grid()
        // a wall across x = 60, y -30..30
        var y = -30.0
        while (y <= 30) {
            repeat(3) { g.integrate(40.0, y, 0.0, 20.0, 35.0) }
            y += 2.5
        }
        val path = g.plan(0.0 to 0.0, 120.0 to 0.0, 20.0)
        assertNotNull(path)
        assertEquals(120.0 to 0.0, path!!.last())
        assertTrue("the path goes round the wall", path.any { kotlin.math.abs(it.second) > 30 })
    }

    private fun TestScope.newController(sim: VirtualDrc, settings: LiteSettings = LiteSettings()): Pair<LiteController, SimPort> {
        val clock = { testScheduler.currentTime }
        val c = LiteController(backgroundScope, clock, settings, appChannel = { 0 })
        val port = SimPort(sim, clock)
        c.attach(port, isVirtual = true)
        c.watch()
        return c to port
    }

    @Test
    fun connectingSendsOnlyReads() = runTest {
        val (c, port) = newController(VirtualDrc())
        advanceTimeBy(3000)
        assertEquals(LiteConn.ONLINE, c.state.value.conn)
        assertEquals("DRC-005T", c.state.value.model)
        assertEquals(20, c.state.value.servos.size)
        val cmds = port.sent.map { it[4].toInt() and 0xFF }.toSet()
        assertEquals(setOf(Drc.CMD_EEP_READ, Drc.CMD_RAM_READ), cmds)
        c.detach()
    }

    @Test
    fun aHeldButtonThatIsNotRefreshedStops() = runTest {
        val sim = VirtualDrc()
        val (c, _) = newController(sim)
        advanceTimeBy(500)
        c.drive(Drive.FORWARD) // pressed once, never refreshed
        advanceTimeBy(5000)
        assertEquals(Drive.STOP, c.state.value.drive)
        // 0.7 s dead-man + one remote-key hold of 250 ms at 4 cm/s
        assertTrue("walked ${sim.x} cm", sim.x in 1.0..6.0)
        c.detach()
    }

    @Test
    fun walksToAPointBehindAWall() = runTest {
        val wall = VirtualDrc.box(-60.0, -150.0, 400.0, 300.0) + listOf(VirtualDrc.Segment(70.0, -25.0, 70.0, 25.0))
        val sim = VirtualDrc(room = wall, noise = 0.05, random = Random(7))
        val (c, _) = newController(sim)
        advanceTimeBy(1000)
        assertTrue(c.goTo(130.0, 0.0, "goal"))
        var t = 0
        while (c.navigator.busy && t < 600) {
            advanceTimeBy(1000)
            t++
        }
        val status = c.state.value.nav.status
        assertEquals(NavText.ARRIVED, status.text)
        assertTrue("ended ${hypot(sim.x - 130, sim.y)} cm off", hypot(sim.x - 130, sim.y) < 35)
        c.detach()
    }

    @Test
    fun graspNeedsTaughtPosesThenPlaysThem() = runTest {
        val sim = VirtualDrc()
        val (c, port) = newController(sim)
        advanceTimeBy(1000)
        assertEquals(GraspResult.MISSING_POSES, c.grasp(GraspAction.PICK))
        c.setTorque(LiteJoints.ARM_IDS, false)
        advanceTimeBy(200)
        for ((pose, deg) in listOf(GraspPose.OPEN to -60.0, GraspPose.CLOSE to -20.0, GraspPose.LIFT to -40.0)) {
            for (id in LiteJoints.ARM_IDS) sim.pushServo(id, deg)
            advanceTimeBy(300)
            assertTrue(c.capturePose(pose))
        }
        val before = port.sent.size
        assertEquals(GraspResult.STARTED, c.grasp(GraspAction.PICK))
        assertEquals(GraspResult.BUSY, c.grasp(GraspAction.PICK))
        advanceTimeBy(6000)
        assertNull(c.state.value.grasp)
        val jogs = port.sent.drop(before).count { (it[4].toInt() and 0xFF) == Herkulex.CMD_S_JOG }
        assertEquals(4, jogs) // open, close, squeeze, lift
        c.detach()
    }

    @Test
    fun fighterHasItsOwnJointsAndSpeeds() {
        val s = LiteSettings().withModel(RobotModel.FIGHTER)
        assertEquals(RobotModel.FIGHTER, s.model)
        assertEquals(17.0, s.odom.forward, 0.0)
        assertEquals(13.0, s.odom.backward, 0.0)
        assertEquals(80.0, s.odom.turn, 0.0)
        assertTrue(!s.psd.onHead)
        // the Fighter's ready pose holds its elbows near -139 deg, past the Lite's limit
        assertEquals(-139.0, LiteJoints.clamp(2, -139.0, RobotModel.FIGHTER), 0.0)
        assertEquals(-115.0, LiteJoints.clamp(2, -139.0, RobotModel.LITE), 0.0)
        assertEquals(17, LiteJoints.joints(RobotModel.FIGHTER).size)
        assertEquals(RobotModel.FIGHTER, RobotModel.ofServoCount(17))
        assertEquals(s, s.withModel(RobotModel.FIGHTER)) // choosing it again keeps a calibration
    }

    @Test
    fun fighterIsRecognisedAndDoesNotWalkBlind() = runTest {
        val sim = VirtualDrc(speedForward = 17.0, speedBackward = 13.0, speedTurn = 80.0, model = RobotModel.FIGHTER)
        val (c, port) = newController(sim)
        advanceTimeBy(2000)
        val st = c.state.value
        assertEquals(LiteConn.ONLINE, st.conn)
        assertEquals(17, st.servos.size)
        assertEquals(RobotModel.FIGHTER, st.robotHint)
        assertTrue(!st.hasRangeSensor)

        val before = port.sent.size
        assertTrue(!c.explore())
        assertTrue(!c.goTo(50.0, 0.0))
        advanceTimeBy(2000)
        assertEquals(NavText.NO_SENSOR, c.state.value.nav.status.text)
        assertTrue(port.sent.drop(before).all { (it[4].toInt() and 0xFF) in setOf(Drc.CMD_EEP_READ, Drc.CMD_RAM_READ) })
        assertEquals(0.0, sim.x, 0.0)

        c.setModel(RobotModel.FIGHTER)
        advanceTimeBy(500)
        assertNull(c.state.value.robotHint)
        assertEquals(17.0, c.settings.value.odom.forward, 0.0)
        // driving by hand still works
        repeat(8) { c.drive(Drive.FORWARD); advanceTimeBy(250) }
        c.drive(Drive.STOP)
        advanceTimeBy(2000)
        assertTrue("walked ${sim.x} cm", sim.x > 15)
        c.detach()
    }
}
