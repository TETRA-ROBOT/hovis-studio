package io.github.tetrarobot.hovis.lite

/** How walking commands reach the robot. */
enum class DriveMode {
    /** Remote keys (like the remote app); the robot's own task turns them into walking. */
    REMOCON,
    /** Stored motion numbers played one after another while a direction is held. */
    MOTION,
}

enum class Drive { FORWARD, BACKWARD, LEFT, RIGHT, STOP }

/** Dead reckoning: how fast the robot walks (calibrated by the user). */
data class OdomSettings(
    val forward: Double = 4.0, // cm/s
    val backward: Double = 3.0, // cm/s
    val turn: Double = 20.0, // deg/s
    /** Count time only while the controller says a motion is playing (RAM 68). */
    val needMotionFlag: Boolean = true,
) {
    companion object {
        /**
         * Starting speeds for each robot. The Lite's are a guess until calibrated. The Fighter's were
         * measured on a real robot with the default task (2026-12-22): about 20 cm forward with the
         * motion flag on for 1.2 s, the same back in 1.5 s, and about 80 deg in a 1 s turn.
         */
        fun defaultsFor(model: RobotModel): OdomSettings = when (model) {
            RobotModel.LITE -> OdomSettings()
            RobotModel.FIGHTER -> OdomSettings(forward = 17.0, backward = 13.0, turn = 80.0)
        }
    }
}

data class PsdSettings(
    /** Where the distance sensor is: on the body (turns with the robot) or on the head (turns with servo 18). */
    val onHead: Boolean = false,
    /** cm ahead of the robot's centre. */
    val offset: Double = 6.0,
    /** +1 when a positive head angle looks left, -1 when it looks right. */
    val headSign: Int = 1,
    val maxRange: Double = 35.0,
    /** ADC port 1 or 2; 0 = whichever has a distance sensor. */
    val port: Int = 0,
)

data class NavSettings(
    /** Stop walking when something is this close (cm). */
    val stopDist: Double = 15.0,
    /** Keep the body this far from obstacles when planning (cm). */
    val radius: Double = 20.0,
    /** Longest straight walk while exploring (cm). */
    val legMax: Double = 80.0,
    /** Head sweep step when the sensor is on the head (deg). */
    val scanStep: Double = 20.0,
    val turnTol: Double = 12.0,
    val arriveTol: Double = 10.0,
    val exploreMinutes: Double = 5.0,
    /** An obstacle seen at one point is assumed to be this wide on each side (cm). */
    val obstacleWidth: Double = 20.0,
)

/** Motion numbers for [DriveMode.MOTION]; null = not set. */
data class DriveMotions(
    val forward: Int? = null,
    val backward: Int? = null,
    val left: Int? = null,
    val right: Int? = null,
    /** Played after stopping, to stand up straight. */
    val stand: Int? = null,
) {
    fun of(d: Drive): Int? = when (d) {
        Drive.FORWARD -> forward
        Drive.BACKWARD -> backward
        Drive.LEFT -> left
        Drive.RIGHT -> right
        Drive.STOP -> stand
    }
}

/** Two-arm grasp: arm servo poses (deg by servo ID) taught by hand. */
data class GraspSettings(
    val arms: List<Int> = LiteJoints.ARM_IDS,
    val poses: Map<GraspPose, Map<Int, Double>> = emptyMap(),
    /** Extra degrees past the close pose, so the arms press on the object. */
    val squeeze: Double = 8.0,
    val ms: Int = 900,
)

enum class GraspPose { HOME, OPEN, CLOSE, LIFT }

enum class GraspAction { PICK, PLACE, OPEN, CLOSE, LIFT, HOME }

data class Spot(val name: String, val x: Double, val y: Double)

data class LiteSettings(
    /** The robot the joint names, limits and starting speeds are for. */
    val model: RobotModel = RobotModel.LITE,
    val driveMode: DriveMode = DriveMode.REMOCON,
    /** Remote mode: start the robot's task when it is not running. */
    val autoRunTask: Boolean = true,
    val motions: DriveMotions = DriveMotions(),
    val odom: OdomSettings = OdomSettings(),
    val psd: PsdSettings = PsdSettings(),
    val nav: NavSettings = NavSettings(),
    val grasp: GraspSettings = GraspSettings(),
    val spots: List<Spot> = emptyList(),
    /** Autonomy stops when the battery stays under this (V) and the charger is not plugged in. */
    val minVolts: Double = 7.0,
    /** A held drive button must be refreshed within this, or the robot stops (ms). */
    val deadmanMs: Long = 700,
) {
    /** Switches robot: its joint table and its starting walking speeds (a calibration is replaced). */
    fun withModel(m: RobotModel): LiteSettings =
        if (m == model) this
        else copy(model = m, odom = OdomSettings.defaultsFor(m).copy(needMotionFlag = odom.needMotionFlag), psd = if (m.headId == null) psd.copy(onHead = false) else psd)
}
