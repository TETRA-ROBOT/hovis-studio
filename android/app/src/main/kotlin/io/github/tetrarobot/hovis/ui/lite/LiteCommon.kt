package io.github.tetrarobot.hovis.ui.lite

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import io.github.tetrarobot.hovis.ui.components.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import io.github.tetrarobot.hovis.HovisApplication
import io.github.tetrarobot.hovis.R
import io.github.tetrarobot.hovis.lite.Drive
import io.github.tetrarobot.hovis.lite.EventLevel
import io.github.tetrarobot.hovis.lite.EventText
import io.github.tetrarobot.hovis.lite.GraspAction
import io.github.tetrarobot.hovis.lite.GraspPose
import io.github.tetrarobot.hovis.lite.LiteConn
import io.github.tetrarobot.hovis.lite.LiteController
import io.github.tetrarobot.hovis.lite.LiteEvent
import io.github.tetrarobot.hovis.lite.LiteState
import io.github.tetrarobot.hovis.lite.NavStatus
import io.github.tetrarobot.hovis.lite.NavText
import io.github.tetrarobot.hovis.lite.RobotModel
import io.github.tetrarobot.hovis.ui.components.Glyph
import io.github.tetrarobot.hovis.ui.components.GlyphIcon
import io.github.tetrarobot.hovis.ui.components.HoldButton
import io.github.tetrarobot.hovis.ui.theme.HovisColors
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** The Lite controller plus the thread every call into it must run on. */
class LiteUi(val c: LiteController, private val scope: CoroutineScope, private val app: HovisApplication) {
    val state get() = c.state
    val settings get() = c.settings
    val events get() = c.events

    /** Runs [block] on the controller's thread. */
    fun run(block: LiteController.() -> Unit) {
        scope.launch { c.block() }
    }

    fun saveMap() = app.saveMap()
}

@Composable
fun rememberLiteUi(): LiteUi {
    val app = LocalContext.current.applicationContext as HovisApplication
    return remember(app) { LiteUi(app.lite, app.liteScope, app) }
}

/** Keeps the controller polling while this screen is shown. */
@Composable
fun WatchLite(lite: LiteUi) {
    DisposableEffect(lite) {
        lite.run { watch() }
        onDispose { lite.run { unwatch() } }
    }
}

val Korean: Boolean @Composable get() = stringResource(R.string.lang) == "ko"

// ---- header: connection, battery, distance, emergency stop --------------------------------

@Composable
fun connText(s: LiteState): String = when (s.conn) {
    LiteConn.OFFLINE -> stringResource(R.string.lite_conn_offline)
    LiteConn.IDENTIFYING -> stringResource(R.string.lite_conn_identifying)
    LiteConn.ONLINE -> stringResource(R.string.lite_conn_online, s.model.ifEmpty { "DRC" }, s.firmware) +
        if (s.virtual) " · " + stringResource(R.string.lite_virtual) else ""
    LiteConn.NO_REPLY -> stringResource(R.string.lite_conn_no_reply)
    LiteConn.LOST -> stringResource(R.string.lite_conn_lost)
}

fun connColor(c: LiteConn): Color = when (c) {
    LiteConn.OFFLINE -> HovisColors.Grey
    LiteConn.IDENTIFYING -> HovisColors.Orange
    LiteConn.ONLINE -> HovisColors.Green
    LiteConn.NO_REPLY, LiteConn.LOST -> HovisColors.Red
}

/** Status strip with the emergency stop; shown on top of every Lite screen. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun LiteHeader(lite: LiteUi, modifier: Modifier = Modifier) {
    val s by lite.state.collectAsState()
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        HeaderBar(lite, s)
        s.robotHint?.let { RobotHint(lite, s, it) }
    }
}

/** The servo count says another robot is connected than the one chosen in the settings. */
@Composable
private fun RobotHint(lite: LiteUi, s: LiteState, hint: RobotModel) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.large,
        color = HovisColors.Orange.copy(alpha = 0.15f),
    ) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                stringResource(R.string.lite_robot_hint, s.servos.size, robotName(hint), robotName(s.robot)),
                style = MaterialTheme.typography.bodyMedium,
            )
            Button(onClick = { lite.run { setModel(hint) } }) { Text(stringResource(R.string.lite_robot_switch, robotName(hint))) }
        }
    }
}

@Composable
fun robotName(m: RobotModel): String = stringResource(
    when (m) {
        RobotModel.LITE -> R.string.robot_lite
        RobotModel.FIGHTER -> R.string.robot_fighter
    },
)

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun HeaderBar(lite: LiteUi, s: LiteState) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.large,
        color = HovisColors.Card,
        border = androidx.compose.foundation.BorderStroke(1.dp, HovisColors.Line),
    ) {
        Row(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Spacer(Modifier.size(10.dp).clip(CircleShape).background(connColor(s.conn)))
                    Spacer(Modifier.width(8.dp))
                    Text(connText(s), style = MaterialTheme.typography.labelLarge)
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    val sn = s.sensors
                    if (sn != null) {
                        val low = sn.volts < lite.settings.value.minVolts && !sn.charger
                        Text(
                            "🔋 %.2f V".format(sn.volts) + if (sn.charger) " ⚡" else "",
                            style = MaterialTheme.typography.bodyMedium,
                            color = if (low) HovisColors.Red else MaterialTheme.colorScheme.onSurface,
                        )
                        Text("🌡 %.1f °C".format(sn.celsius), style = MaterialTheme.typography.bodyMedium)
                    }
                    Text(
                        stringResource(R.string.lite_distance_short) + " " +
                            (s.range?.let { "%.0f cm".format(it) } ?: when {
                                sn == null -> "–"
                                !s.hasRangeSensor -> stringResource(R.string.lite_no_sensor_short)
                                else -> stringResource(R.string.lite_nothing_near)
                            }),
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    if (s.drive != Drive.STOP) Text(driveText(s.drive), style = MaterialTheme.typography.bodyMedium, color = HovisColors.Orange)
                }
            }
            Button(
                onClick = { lite.run { emergencyStop() } },
                colors = ButtonDefaults.buttonColors(containerColor = HovisColors.Red, contentColor = Color.White),
            ) { Text(stringResource(R.string.lite_estop)) }
        }
    }
}

@Composable
fun driveText(d: Drive): String = stringResource(
    when (d) {
        Drive.FORWARD -> R.string.lite_drive_forward
        Drive.BACKWARD -> R.string.lite_drive_backward
        Drive.LEFT -> R.string.lite_drive_left
        Drive.RIGHT -> R.string.lite_drive_right
        Drive.STOP -> R.string.lite_drive_stop
    },
)

// ---- drive pad: walks while held ------------------------------------------------------------

/**
 * Hold-to-walk pad. A held key is refreshed every 150 ms; letting go (or the finger sliding off,
 * or the app losing focus) sends stop, and the controller stops by itself 0.7 s after the last refresh.
 */
@Composable
fun DrivePad(lite: LiteUi, modifier: Modifier = Modifier, key: Dp = 72.dp) {
    val s by lite.state.collectAsState()
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        DriveKey(lite, Drive.FORWARD, Glyph.UP, s.drive == Drive.FORWARD, key)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            DriveKey(lite, Drive.LEFT, Glyph.TURN_LEFT, s.drive == Drive.LEFT, key)
            HoldButton(
                onFire = { lite.run { drive(Drive.STOP) } },
                color = HovisColors.Red,
                shape = CircleShape,
                description = stringResource(R.string.lite_drive_stop),
                modifier = Modifier.size(key),
            ) { GlyphIcon(Glyph.STOP, Color.White, size = key * 0.4f) }
            DriveKey(lite, Drive.RIGHT, Glyph.TURN_RIGHT, s.drive == Drive.RIGHT, key)
        }
        DriveKey(lite, Drive.BACKWARD, Glyph.DOWN, s.drive == Drive.BACKWARD, key)
    }
}

@Composable
private fun DriveKey(lite: LiteUi, d: Drive, glyph: Glyph, active: Boolean, size: Dp) {
    HoldButton(
        onFire = { lite.run { drive(d) } },
        onUp = { lite.run { drive(Drive.STOP) } },
        color = if (active) HovisColors.Robot else HovisColors.PadKey,
        shape = RoundedCornerShape(18.dp),
        description = driveText(d),
        repeatMs = 150,
        modifier = Modifier.size(size),
    ) { GlyphIcon(glyph, if (active) Color.White else HovisColors.Black, size = size * 0.45f) }
}

// ---- texts ---------------------------------------------------------------------------------

@Composable
fun poseName(p: GraspPose): String = stringResource(
    when (p) {
        GraspPose.HOME -> R.string.lite_pose_home
        GraspPose.OPEN -> R.string.lite_pose_open
        GraspPose.CLOSE -> R.string.lite_pose_close
        GraspPose.LIFT -> R.string.lite_pose_lift
    },
)

@Composable
fun actionName(a: GraspAction): String = stringResource(
    when (a) {
        GraspAction.PICK -> R.string.lite_grasp_pick
        GraspAction.PLACE -> R.string.lite_grasp_place
        GraspAction.OPEN -> R.string.lite_grasp_open
        GraspAction.CLOSE -> R.string.lite_grasp_close
        GraspAction.LIFT -> R.string.lite_grasp_lift
        GraspAction.HOME -> R.string.lite_grasp_home
    },
)

@Composable
private fun targetName(label: String?): String = when {
    label == null -> stringResource(R.string.lite_target_home)
    label.isEmpty() -> stringResource(R.string.lite_target_point)
    else -> label
}

@Composable
fun navText(n: NavStatus): String = when (n.text) {
    NavText.READY -> stringResource(R.string.nav_ready)
    NavText.STOPPED -> stringResource(R.string.nav_stopped)
    NavText.STARTED -> stringResource(R.string.nav_started)
    NavText.EXPLORE_LOOKING -> stringResource(R.string.nav_explore_looking, n.a)
    NavText.EXPLORE_HEADING -> stringResource(R.string.nav_explore_heading, n.a)
    NavText.EXPLORE_DONE -> stringResource(R.string.nav_explore_done, n.a)
    NavText.BLOCKED_ON_LEG -> stringResource(R.string.nav_blocked_on_leg, n.a)
    NavText.SCANNING -> stringResource(R.string.nav_scanning)
    NavText.SCAN_DONE -> stringResource(R.string.nav_scan_done, n.a, n.b)
    NavText.GOTO_LEFT -> stringResource(R.string.nav_goto_left, targetName(n.label), n.a)
    NavText.GOTO_REROUTE -> stringResource(R.string.nav_goto_reroute)
    NavText.GOTO_SEEN_ON_WAY -> stringResource(R.string.nav_goto_seen)
    NavText.GOTO_STALLED -> stringResource(R.string.nav_goto_stalled)
    NavText.ARRIVED -> stringResource(R.string.nav_arrived, targetName(n.label))
    NavText.NO_PATH -> stringResource(R.string.nav_no_path, targetName(n.label))
    NavText.GAVE_UP -> stringResource(R.string.nav_gave_up, targetName(n.label))
    NavText.CALIBRATING -> stringResource(R.string.nav_calibrating, n.a)
    NavText.CALIBRATED -> stringResource(R.string.nav_calibrated, n.a / 1000.0, n.b / 1000.0)
    NavText.TURN_DONE -> stringResource(R.string.nav_turn_done)
    NavText.WALK_DONE -> stringResource(R.string.nav_walk_done)
    NavText.LOST -> stringResource(R.string.lite_conn_lost)
    NavText.LOW_BATTERY -> stringResource(R.string.nav_low_battery)
    NavText.MANUAL_TAKEOVER -> stringResource(R.string.ev_manual)
    NavText.ERROR -> stringResource(R.string.nav_error)
    NavText.NO_SENSOR -> stringResource(R.string.nav_no_sensor)
}

@Composable
fun eventText(e: LiteEvent): String = when (e.text) {
    EventText.CONNECTED -> e.arg.split('|').let { stringResource(R.string.ev_connected, it.getOrElse(0) { "" }, it.getOrElse(1) { "" }, it.getOrElse(2) { "" }) }
    EventText.NO_REPLY -> stringResource(R.string.lite_conn_no_reply)
    EventText.REPLY_AGAIN -> stringResource(R.string.ev_reply_again)
    EventText.LOST -> stringResource(R.string.ev_lost)
    EventText.TASK_STARTED -> stringResource(R.string.ev_task_started)
    EventText.MANUAL_TAKEOVER -> stringResource(R.string.ev_manual)
    EventText.LOW_BATTERY -> stringResource(R.string.ev_low_battery, e.arg)
    EventText.ESTOP -> stringResource(R.string.lite_estop)
    EventText.POSE_SAVED -> stringResource(R.string.ev_pose_saved, GraspPose.entries.firstOrNull { it.name == e.arg }?.let { poseName(it) } ?: e.arg)
    EventText.POSE_UNREADABLE -> stringResource(R.string.ev_pose_unreadable)
    EventText.GRASP_DONE -> stringResource(R.string.ev_grasp_done, GraspAction.entries.firstOrNull { it.name == e.arg }?.let { actionName(it) } ?: e.arg)
    EventText.GRASP_STOPPED -> stringResource(R.string.ev_grasp_stopped)
    EventText.MAP_SAVED -> stringResource(R.string.ev_map_saved)
    EventText.NAV -> e.nav?.let { navText(it) } ?: ""
}

fun levelColor(l: EventLevel): Color = when (l) {
    EventLevel.INFO -> HovisColors.Blue
    EventLevel.WARN -> HovisColors.Orange
    EventLevel.ERROR -> HovisColors.Red
}

// ---- small inputs ----------------------------------------------------------------------------

/** A number field that reports only valid values. */
@Composable
fun NumberInput(
    value: Double,
    label: String,
    onValue: (Double) -> Unit,
    modifier: Modifier = Modifier,
    decimals: Boolean = true,
) {
    var text by remember(value) { mutableStateOf(if (decimals) value.toString().removeSuffix(".0") else value.toInt().toString()) }
    OutlinedTextField(
        value = text,
        onValueChange = { t ->
            text = t
            t.toDoubleOrNull()?.let(onValue)
        },
        label = { Text(label) },
        singleLine = true,
        isError = text.toDoubleOrNull() == null,
        keyboardOptions = KeyboardOptions(keyboardType = if (decimals) KeyboardType.Decimal else KeyboardType.Number),
        modifier = modifier,
    )
}

/** A label and a value on one line. */
@Composable
fun ValueRow(label: String, value: String, color: Color = Color.Unspecified) {
    Row(Modifier.fillMaxWidth()) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
        Text(value, style = MaterialTheme.typography.bodyLarge, color = color)
    }
}

/** Shown instead of a screen's controls when no robot is connected. */
@Composable
fun NotConnectedHint(onConnect: () -> Unit) {
    Box(Modifier.fillMaxWidth().padding(8.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(stringResource(R.string.lite_need_connection), style = MaterialTheme.typography.bodyLarge)
            Button(onClick = onConnect) { Text(stringResource(R.string.action_connect)) }
        }
    }
}
