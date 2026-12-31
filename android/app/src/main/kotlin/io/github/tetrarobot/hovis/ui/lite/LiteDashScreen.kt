package io.github.tetrarobot.hovis.ui.lite

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import io.github.tetrarobot.hovis.ui.components.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import io.github.tetrarobot.hovis.ui.components.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import io.github.tetrarobot.hovis.R
import io.github.tetrarobot.hovis.data.Prefs
import io.github.tetrarobot.hovis.lite.AdcPort
import io.github.tetrarobot.hovis.lite.DrcRam
import io.github.tetrarobot.hovis.lite.LiteConn
import io.github.tetrarobot.hovis.lite.LiteState
import io.github.tetrarobot.hovis.link.LinkState
import io.github.tetrarobot.hovis.link.RobotLink
import io.github.tetrarobot.hovis.ui.components.SectionCard
import io.github.tetrarobot.hovis.ui.theme.HovisColors
import io.github.tetrarobot.hovis.ui.theme.MonoStyle
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** HOVIS Lite control room: status, hold-to-walk driving, controller commands, every sensor, events. */
@Composable
fun LiteDashScreen(link: RobotLink, prefs: Prefs, onConnect: () -> Unit) {
    val lite = rememberLiteUi()
    WatchLite(lite)
    val linkState by link.state.collectAsState()
    val s by lite.state.collectAsState()
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val wide = maxWidth >= 720.dp
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 10.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            LiteHeader(lite)
            if (linkState !is LinkState.Connected && linkState != LinkState.Demo) {
                NotConnectedHint(onConnect)
                return@Column
            }
            StatusHints(s, prefs)
            if (wide) {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        DriveCard(lite, s)
                        CommandCard(lite)
                    }
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        SensorCard(lite, s)
                        EventCard(lite)
                    }
                }
            } else {
                DriveCard(lite, s)
                SensorCard(lite, s)
                CommandCard(lite)
                EventCard(lite)
            }
        }
    }
}

@Composable
private fun StatusHints(s: LiteState, prefs: Prefs) {
    if (s.conn == LiteConn.NO_REPLY) {
        SectionCard(stringResource(R.string.lite_no_reply_title)) {
            listOf(R.string.lite_no_reply_tip1, R.string.lite_no_reply_tip2, R.string.lite_no_reply_tip3)
                .forEach { Text("• " + stringResource(it), style = MaterialTheme.typography.bodyMedium) }
        }
    }
    val robotChannel = s.config?.remoteChannel
    if (robotChannel != null && robotChannel != s.channel) {
        SectionCard(null) {
            Text(stringResource(R.string.lite_channel_mismatch, robotChannel, s.channel), style = MaterialTheme.typography.bodyLarge, color = HovisColors.Orange)
            Button(onClick = { prefs.setChannel(robotChannel) }) { Text(stringResource(R.string.lite_channel_match, robotChannel)) }
        }
    }
    val cfg = s.config
    if (cfg != null && (cfg.statusError != 0 || cfg.errorCodes.isNotEmpty())) {
        SectionCard(stringResource(R.string.lite_controller_errors)) {
            val ko = Korean
            cfg.errorCodes.forEach { c ->
                val t = DrcRam.ERROR_CODES[c]?.let { if (ko) it.first else it.second } ?: "0x%02X".format(c)
                Text("• $t", style = MaterialTheme.typography.bodyMedium, color = HovisColors.Red)
            }
            if (cfg.statusError != 0) Text("Status 0x%02X".format(cfg.statusError), style = MonoStyle)
        }
    }
}

@Composable
private fun DriveCard(lite: LiteUi, s: LiteState) {
    val settings by lite.settings.collectAsState()
    SectionCard(stringResource(R.string.lite_drive_title)) {
        Text(
            stringResource(
                if (settings.driveMode == io.github.tetrarobot.hovis.lite.DriveMode.REMOCON) R.string.lite_drive_hint_remocon else R.string.lite_drive_hint_motion,
                s.channel,
            ),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        DrivePad(lite, Modifier.fillMaxWidth())
        Text(stringResource(R.string.lite_drive_deadman), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CommandCard(lite: LiteUi) {
    var motion by rememberSaveable { mutableIntStateOf(1) }
    var melody by rememberSaveable { mutableIntStateOf(1) }
    var led by rememberSaveable { mutableIntStateOf(0) }
    SectionCard(stringResource(R.string.lite_commands_title)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = { lite.run { runTask() } }, modifier = Modifier.weight(1f)) { Text(stringResource(R.string.lite_task_run)) }
            OutlinedButton(onClick = { lite.run { stopTask() } }, modifier = Modifier.weight(1f)) { Text(stringResource(R.string.lite_task_stop)) }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
            NumberInput(motion.toDouble(), stringResource(R.string.lite_motion_no), { motion = it.toInt().coerceIn(0, 127) }, Modifier.width(120.dp), decimals = false)
            Button(onClick = { val m = motion; lite.run { playMotion(m) } }) { Text(stringResource(R.string.lite_play)) }
            OutlinedButton(onClick = { lite.run { stopMotion() } }) { Text(stringResource(R.string.lite_stop)) }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
            NumberInput(melody.toDouble(), stringResource(R.string.lite_melody_no), { melody = it.toInt().coerceIn(1, 63) }, Modifier.width(120.dp), decimals = false)
            Button(onClick = { val m = melody; lite.run { buzz(m) } }) { Text(stringResource(R.string.lite_play)) }
        }
        Text(stringResource(R.string.lite_led), style = MaterialTheme.typography.labelLarge)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            listOf(1 to R.string.lite_led_green, 2 to R.string.lite_led_blue, 4 to R.string.lite_led_red).forEach { (bit, name) ->
                FilterChip(
                    selected = led and bit != 0,
                    onClick = {
                        led = led xor bit
                        val v = led
                        lite.run { led(v) }
                    },
                    label = { Text(stringResource(name)) },
                )
            }
        }
        TextButton(onClick = { lite.run { clearServoErrors() } }) { Text(stringResource(R.string.lite_clear_servo_errors)) }
    }
}

@Composable
private fun portText(p: AdcPort): String = when (p.type) {
    0 -> stringResource(R.string.lite_port_none)
    1 -> stringResource(R.string.lite_port_psd) + " · " + (p.cm?.let { "$it cm" } ?: stringResource(R.string.lite_nothing_near))
    2 -> stringResource(R.string.lite_port_digital) + " · " + (if (p.cm != null) stringResource(R.string.lite_something_near) else stringResource(R.string.lite_nothing_near))
    else -> "DRX-0001M · ${p.value}"
}

@Composable
private fun SensorCard(lite: LiteUi, s: LiteState) {
    val sn = s.sensors
    // the last 60 s of distance and battery voltage
    val distance = remember { mutableStateListOf<Pair<Long, Double?>>() }
    val volts = remember { mutableStateListOf<Pair<Long, Double?>>() }
    LaunchedEffect(sn) {
        if (sn == null) return@LaunchedEffect
        val now = System.currentTimeMillis()
        distance += now to s.range
        volts += now to sn.volts
        while (distance.isNotEmpty() && now - distance.first().first > 60_000) distance.removeAt(0)
        while (volts.isNotEmpty() && now - volts.first().first > 60_000) volts.removeAt(0)
    }
    SectionCard(stringResource(R.string.lite_sensors_title)) {
        if (sn == null) {
            Text(stringResource(R.string.lite_waiting_data), style = MaterialTheme.typography.bodyMedium)
            return@SectionCard
        }
        ValueRow(stringResource(R.string.lite_battery), "%.2f V".format(sn.volts) + if (sn.charger) " · " + stringResource(R.string.lite_charger) else "")
        ValueRow(stringResource(R.string.lite_temperature), "%.1f °C".format(sn.celsius))
        ValueRow(stringResource(R.string.lite_light), sn.light.toString())
        ValueRow("ADC 1", portText(sn.port1))
        ValueRow("ADC 2", portText(sn.port2))
        Chart(stringResource(R.string.lite_distance_chart), distance, 0.0, 40.0, HovisColors.Blue)
        Chart(stringResource(R.string.lite_voltage_chart), volts, 6.0, 9.0, HovisColors.Green)
        ValueRow(stringResource(R.string.lite_task), stringResource(if (sn.playingTask != 0) R.string.lite_running else R.string.lite_not_running))
        ValueRow(stringResource(R.string.lite_motion), stringResource(if (sn.playingMotion) R.string.lite_playing else R.string.lite_not_playing))
        val names = listOf("MODE", "OK", "UP", "DOWN", "LEFT", "RIGHT").filterIndexed { i, _ -> sn.buttons and (1 shl i) != 0 }
        ValueRow(stringResource(R.string.lite_buttons), names.joinToString(" ").ifEmpty { "–" })
        ValueRow(stringResource(R.string.lite_remote_key), sn.remoteKey?.let { "0x%02X".format(it) } ?: "–")
        ValueRow(
            stringResource(R.string.lite_gyro),
            if (sn.acc == null) stringResource(R.string.lite_not_fitted)
            else "acc ${sn.acc!!.joinToString(" ")} g · gyro ${sn.gyro!!.joinToString(" ")} °/s",
        )
        ValueRow(stringResource(R.string.lite_sound), "${sn.soundCount} · ${sn.soundDirection}")
        ValueRow(stringResource(R.string.lite_touch), if (sn.touch) "●" else "–")
        val bad = s.servos.filter { it.error != 0 }
        ValueRow(
            stringResource(R.string.lite_servos),
            stringResource(R.string.lite_servo_summary, s.servos.size, bad.count { it.missing }, bad.count { !it.missing }),
            if (bad.isEmpty()) Color.Unspecified else HovisColors.Red,
        )
        ValueRow(stringResource(R.string.lite_reads), "${s.reads} / ${s.timeouts}")
    }
}

@Composable
private fun Chart(title: String, points: List<Pair<Long, Double?>>, lo: Double, hi: Double, color: Color) {
    val grid = MaterialTheme.colorScheme.outlineVariant
    Column {
        Text(title, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Canvas(Modifier.fillMaxWidth().height(56.dp)) {
            drawLine(grid, Offset(0f, size.height), Offset(size.width, size.height))
            if (points.size < 2) return@Canvas
            val t1 = points.last().first
            val t0 = t1 - 60_000
            val path = Path()
            var pen = false
            for ((t, v) in points) {
                if (v == null) { pen = false; continue }
                val x = ((t - t0) / 60_000f) * size.width
                val y = size.height - ((v.coerceIn(lo, hi) - lo) / (hi - lo)).toFloat() * size.height
                if (pen) path.lineTo(x, y) else path.moveTo(x, y)
                pen = true
            }
            drawPath(path, color, style = Stroke(width = 3f))
        }
    }
}

@Composable
private fun EventCard(lite: LiteUi) {
    val events by lite.events.collectAsState()
    val fmt = remember { SimpleDateFormat("HH:mm:ss", Locale.getDefault()) }
    SectionCard(stringResource(R.string.lite_events_title)) {
        if (events.isEmpty()) Text("–", style = MaterialTheme.typography.bodyMedium)
        events.take(12).forEach { e ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(fmt.format(Date(e.timeMs)), style = MonoStyle, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(eventText(e), style = MaterialTheme.typography.bodyMedium, color = levelColor(e.level))
            }
        }
    }
}
