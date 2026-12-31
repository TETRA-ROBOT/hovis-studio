package io.github.tetrarobot.hovis.ui.lite

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import io.github.tetrarobot.hovis.ui.components.OutlinedButton
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import io.github.tetrarobot.hovis.R
import io.github.tetrarobot.hovis.lite.LiteJoints
import io.github.tetrarobot.hovis.lite.RobotModel
import io.github.tetrarobot.hovis.lite.ServoState
import io.github.tetrarobot.hovis.link.LinkState
import io.github.tetrarobot.hovis.link.RobotLink
import io.github.tetrarobot.hovis.ui.components.SectionCard
import io.github.tetrarobot.hovis.ui.theme.HovisColors

/** Every servo's angle and state; move one with a slider, turn torque on or off. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun LiteJointsScreen(link: RobotLink, onConnect: () -> Unit) {
    val lite = rememberLiteUi()
    WatchLite(lite)
    val linkState by link.state.collectAsState()
    val s by lite.state.collectAsState()
    var ms by rememberSaveable { mutableIntStateOf(600) }
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 10.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        LiteHeader(lite)
        if (linkState !is LinkState.Connected && linkState != LinkState.Demo) {
            NotConnectedHint(onConnect)
            return@Column
        }
        SectionCard(null) {
            Text(stringResource(R.string.lite_joints_warning), style = MaterialTheme.typography.bodyMedium, color = HovisColors.Orange)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { lite.run { setTorque(null, true) } }) { Text(stringResource(R.string.lite_torque_all_on)) }
                OutlinedButton(onClick = { lite.run { setTorque(null, false) } }) { Text(stringResource(R.string.lite_torque_all_off)) }
                OutlinedButton(onClick = { lite.run { setTorque(LiteJoints.ARM_IDS, false) } }) { Text(stringResource(R.string.lite_torque_arms_off)) }
                OutlinedButton(onClick = { lite.run { clearServoErrors() } }) { Text(stringResource(R.string.lite_clear_servo_errors)) }
            }
            Text(stringResource(R.string.lite_move_time), style = MaterialTheme.typography.labelLarge)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                listOf(300, 600, 1000, 2000).forEach { t ->
                    FilterChip(selected = ms == t, onClick = { ms = t }, label = { Text("%.1f s".format(t / 1000.0)) })
                }
            }
        }
        if (s.servos.isEmpty()) {
            Text(stringResource(R.string.lite_waiting_data), style = MaterialTheme.typography.bodyMedium)
            return@Column
        }
        val groups = listOf(
            LiteJoints.Group.ARM to R.string.lite_group_arms,
            LiteJoints.Group.LEG to R.string.lite_group_legs,
            LiteJoints.Group.BODY to R.string.lite_group_body,
            LiteJoints.Group.OTHER to R.string.lite_group_other,
        )
        for ((g, title) in groups) {
            val list = s.servos.filter { LiteJoints.joint(it.id, s.robot).group == g }
            if (list.isEmpty()) continue
            SectionCard(stringResource(title)) {
                list.forEach { sv -> JointRow(lite, sv, ms, s.robot) }
            }
        }
    }
}

@Composable
private fun JointRow(lite: LiteUi, sv: ServoState, ms: Int, robot: RobotModel) {
    val j = LiteJoints.joint(sv.id, robot)
    var dragging by remember { mutableStateOf(false) }
    var value by remember { mutableFloatStateOf(sv.deg.toFloat()) }
    if (!dragging) value = sv.deg.toFloat()
    Column {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("${sv.id} · ${j.name(Korean)}", style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
            val (txt, color) = when {
                sv.missing -> stringResource(R.string.lite_servo_missing) to HovisColors.Red
                sv.error != 0 -> "E %02X".format(sv.error) to HovisColors.Red
                else -> "%.1f°".format(if (dragging) value.toDouble() else sv.deg) to MaterialTheme.colorScheme.onSurface
            }
            Text(txt, style = MaterialTheme.typography.labelLarge, color = color)
        }
        Slider(
            value = value.coerceIn(j.min.toFloat(), j.max.toFloat()),
            onValueChange = { dragging = true; value = it },
            onValueChangeFinished = {
                val deg = value.toDouble()
                lite.run { setJoint(sv.id, deg, ms) }
                dragging = false
            },
            valueRange = j.min.toFloat()..j.max.toFloat(),
            enabled = !sv.missing,
        )
    }
}
