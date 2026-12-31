package io.github.tetrarobot.hovis.ui.lite

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import io.github.tetrarobot.hovis.ui.components.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.unit.dp
import io.github.tetrarobot.hovis.R
import io.github.tetrarobot.hovis.lite.Drive
import io.github.tetrarobot.hovis.lite.DriveMode
import io.github.tetrarobot.hovis.lite.DriveMotions
import io.github.tetrarobot.hovis.lite.LiteSettings
import io.github.tetrarobot.hovis.lite.NavMode
import io.github.tetrarobot.hovis.lite.RobotModel
import io.github.tetrarobot.hovis.ui.components.SectionCard
import io.github.tetrarobot.hovis.ui.theme.HovisColors

/** HOVIS Lite: how to walk, walking-speed calibration, distance sensor, autonomy and safety. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun LiteSettingsScreen() {
    val lite = rememberLiteUi()
    WatchLite(lite)
    val st by lite.settings.collectAsState()
    val s by lite.state.collectAsState()
    fun set(change: (LiteSettings) -> LiteSettings) = lite.run { updateSettings(change) }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 10.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        LiteHeader(lite)

        SectionCard(stringResource(R.string.lite_set_robot)) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                RobotModel.entries.forEach { m ->
                    FilterChip(st.model == m, { lite.run { setModel(m) } }, { Text(robotName(m)) })
                }
            }
            Text(
                stringResource(if (st.model == RobotModel.FIGHTER) R.string.lite_set_robot_fighter_help else R.string.lite_set_robot_lite_help),
                style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }

        SectionCard(stringResource(R.string.lite_set_drive)) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChip(st.driveMode == DriveMode.REMOCON, { set { it.copy(driveMode = DriveMode.REMOCON) } }, { Text(stringResource(R.string.lite_set_mode_remocon)) })
                FilterChip(st.driveMode == DriveMode.MOTION, { set { it.copy(driveMode = DriveMode.MOTION) } }, { Text(stringResource(R.string.lite_set_mode_motion)) })
            }
            Text(
                stringResource(if (st.driveMode == DriveMode.REMOCON) R.string.lite_set_mode_remocon_help else R.string.lite_set_mode_motion_help),
                style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (st.driveMode == DriveMode.REMOCON) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(stringResource(R.string.lite_set_auto_task), style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
                    Switch(st.autoRunTask, { on -> set { it.copy(autoRunTask = on) } })
                }
            } else {
                val m = st.motions
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    MotionField(stringResource(R.string.lite_drive_forward), m.forward) { v -> set { it.copy(motions = it.motions.copy(forward = v)) } }
                    MotionField(stringResource(R.string.lite_drive_backward), m.backward) { v -> set { it.copy(motions = it.motions.copy(backward = v)) } }
                    MotionField(stringResource(R.string.lite_drive_left), m.left) { v -> set { it.copy(motions = it.motions.copy(left = v)) } }
                    MotionField(stringResource(R.string.lite_drive_right), m.right) { v -> set { it.copy(motions = it.motions.copy(right = v)) } }
                    MotionField(stringResource(R.string.lite_set_stand), m.stand) { v -> set { it.copy(motions = it.motions.copy(stand = v)) } }
                }
                if (m == DriveMotions()) Text(stringResource(R.string.lite_set_motions_empty), color = HovisColors.Orange, style = MaterialTheme.typography.bodyMedium)
            }
        }

        CalibrationCard(lite, st, s.calibration, s.nav.status.mode == NavMode.CALIBRATE)

        SectionCard(stringResource(R.string.lite_set_odom)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                NumberInput(st.odom.forward, stringResource(R.string.lite_set_speed_forward), { v -> if (v > 0) set { it.copy(odom = it.odom.copy(forward = v)) } }, Modifier.weight(1f))
                NumberInput(st.odom.backward, stringResource(R.string.lite_set_speed_backward), { v -> if (v > 0) set { it.copy(odom = it.odom.copy(backward = v)) } }, Modifier.weight(1f))
                NumberInput(st.odom.turn, stringResource(R.string.lite_set_speed_turn), { v -> if (v > 0) set { it.copy(odom = it.odom.copy(turn = v)) } }, Modifier.weight(1f))
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(R.string.lite_set_need_flag), style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                Switch(st.odom.needMotionFlag, { on -> set { it.copy(odom = it.odom.copy(needMotionFlag = on)) } })
            }
        }

        SectionCard(stringResource(R.string.lite_set_psd)) {
            if (st.model.headId != null) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(!st.psd.onHead, { set { it.copy(psd = it.psd.copy(onHead = false)) } }, { Text(stringResource(R.string.lite_set_psd_body)) })
                    FilterChip(st.psd.onHead, { set { it.copy(psd = it.psd.copy(onHead = true)) } }, { Text(stringResource(R.string.lite_set_psd_head)) })
                }
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf(0, 1, 2).forEach { p ->
                    FilterChip(st.psd.port == p, { set { it.copy(psd = it.psd.copy(port = p)) } }, {
                        Text(if (p == 0) stringResource(R.string.lite_set_port_auto) else "ADC $p")
                    })
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                NumberInput(st.psd.offset, stringResource(R.string.lite_set_psd_offset), { v -> set { it.copy(psd = it.psd.copy(offset = v)) } }, Modifier.weight(1f))
                NumberInput(st.psd.maxRange, stringResource(R.string.lite_set_psd_range), { v -> if (v in 5.0..40.0) set { it.copy(psd = it.psd.copy(maxRange = v)) } }, Modifier.weight(1f))
            }
        }

        SectionCard(stringResource(R.string.lite_set_nav)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                NumberInput(st.nav.stopDist, stringResource(R.string.lite_set_stop_dist), { v -> if (v in 5.0..35.0) set { it.copy(nav = it.nav.copy(stopDist = v)) } }, Modifier.weight(1f))
                NumberInput(st.nav.radius, stringResource(R.string.lite_set_radius), { v -> if (v in 5.0..60.0) set { it.copy(nav = it.nav.copy(radius = v)) } }, Modifier.weight(1f))
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                NumberInput(st.nav.exploreMinutes, stringResource(R.string.lite_set_explore_min), { v -> if (v in 0.5..60.0) set { it.copy(nav = it.nav.copy(exploreMinutes = v)) } }, Modifier.weight(1f))
                NumberInput(st.minVolts, stringResource(R.string.lite_set_min_volts), { v -> if (v in 5.0..9.0) set { it.copy(minVolts = v) } }, Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun MotionField(label: String, value: Int?, onValue: (Int?) -> Unit) {
    var text by rememberSaveable(value) { mutableStateOf(value?.toString() ?: "") }
    OutlinedTextField(
        value = text,
        onValueChange = { t ->
            text = t
            val n = t.toIntOrNull()
            if (t.isBlank()) onValue(null) else if (n != null && n in 0..127) onValue(n)
        },
        label = { Text(label) },
        singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        modifier = Modifier.width(110.dp),
    )
}

/** Walk for a few seconds, measure how far it went, and the app works out the walking speed. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CalibrationCard(lite: LiteUi, st: LiteSettings, cal: io.github.tetrarobot.hovis.lite.Calibration?, running: Boolean) {
    var drive by rememberSaveable { mutableStateOf(Drive.FORWARD) }
    var measured by rememberSaveable { mutableStateOf("") }
    SectionCard(stringResource(R.string.lite_cal_title)) {
        Text(stringResource(R.string.lite_cal_help), style = MaterialTheme.typography.bodyMedium)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf(Drive.FORWARD, Drive.BACKWARD, Drive.LEFT).forEach { d ->
                FilterChip(drive == d, { drive = d }, { Text(driveText(d)) })
            }
        }
        Button(onClick = { val d = drive; lite.run { calibrate(d, 5000) } }, enabled = !running) {
            Text(stringResource(if (running) R.string.lite_cal_running else R.string.lite_cal_start))
        }
        if (cal != null && !running) {
            val sec = (if (st.odom.needMotionFlag) cal.movingMs else cal.ms) / 1000.0
            Text(stringResource(R.string.lite_cal_result, cal.ms / 1000.0, cal.movingMs / 1000.0), style = MaterialTheme.typography.bodyMedium)
            val turn = cal.drive == Drive.LEFT || cal.drive == Drive.RIGHT
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    measured, { measured = it },
                    label = { Text(stringResource(if (turn) R.string.lite_cal_measured_deg else R.string.lite_cal_measured_cm)) },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    modifier = Modifier.weight(1f),
                )
                Button(
                    onClick = {
                        val v = measured.toDoubleOrNull() ?: return@Button
                        if (sec <= 0.2) return@Button
                        val speed = v / sec
                        lite.run {
                            updateSettings {
                                it.copy(
                                    odom = when (cal.drive) {
                                        Drive.FORWARD -> it.odom.copy(forward = speed)
                                        Drive.BACKWARD -> it.odom.copy(backward = speed)
                                        else -> it.odom.copy(turn = speed)
                                    },
                                )
                            }
                        }
                        measured = ""
                    },
                    enabled = measured.toDoubleOrNull() != null && sec > 0.2,
                ) { Text(stringResource(R.string.lite_cal_apply)) }
            }
            if (sec <= 0.2) Text(stringResource(R.string.lite_cal_no_motion), color = HovisColors.Red, style = MaterialTheme.typography.bodyMedium)
        }
    }
}
