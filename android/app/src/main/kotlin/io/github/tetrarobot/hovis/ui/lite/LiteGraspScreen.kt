package io.github.tetrarobot.hovis.ui.lite

import android.widget.Toast
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import io.github.tetrarobot.hovis.ui.components.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import io.github.tetrarobot.hovis.ui.components.OutlinedButton
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import io.github.tetrarobot.hovis.R
import io.github.tetrarobot.hovis.lite.GraspAction
import io.github.tetrarobot.hovis.lite.GraspPose
import io.github.tetrarobot.hovis.lite.GraspResult
import io.github.tetrarobot.hovis.link.LinkState
import io.github.tetrarobot.hovis.link.RobotLink
import io.github.tetrarobot.hovis.ui.components.SectionCard
import io.github.tetrarobot.hovis.ui.theme.HovisColors
import kotlin.math.roundToInt

/**
 * Two-arm grasp. HOVIS Lite has no hands, so it holds an object between its arms like a hug.
 * The user teaches the poses once by hand (arm torque off), then picks up and puts down with one button.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun LiteGraspScreen(link: RobotLink, onConnect: () -> Unit) {
    val lite = rememberLiteUi()
    WatchLite(lite)
    val context = LocalContext.current
    val linkState by link.state.collectAsState()
    val s by lite.state.collectAsState()
    val settings by lite.settings.collectAsState()
    val g = settings.grasp
    val msgBusy = stringResource(R.string.lite_grasp_busy)
    val msgWalking = stringResource(R.string.lite_grasp_walking)
    val msgMissing = stringResource(R.string.lite_grasp_missing)
    val msgOffline = stringResource(R.string.lite_need_connection)

    fun act(a: GraspAction) {
        lite.run {
            val r = grasp(a)
            val msg = when (r) {
                GraspResult.STARTED -> null
                GraspResult.NOT_CONNECTED -> msgOffline
                GraspResult.BUSY -> msgBusy
                GraspResult.WALKING -> msgWalking
                GraspResult.MISSING_POSES -> msgMissing
            }
            if (msg != null) android.os.Handler(android.os.Looper.getMainLooper()).post { Toast.makeText(context, msg, Toast.LENGTH_SHORT).show() }
        }
    }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 10.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        LiteHeader(lite)
        if (linkState !is LinkState.Connected && linkState != LinkState.Demo) {
            NotConnectedHint(onConnect)
            return@Column
        }

        SectionCard(stringResource(R.string.lite_grasp_title)) {
            Text(stringResource(R.string.lite_grasp_about), style = MaterialTheme.typography.bodyMedium)
            val busy = s.grasp
            if (busy != null) Text(stringResource(R.string.lite_grasp_running, actionName(busy)), color = HovisColors.Orange, style = MaterialTheme.typography.bodyLarge)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { act(GraspAction.PICK) }, modifier = Modifier.weight(1f)) { Text(actionName(GraspAction.PICK)) }
                Button(onClick = { act(GraspAction.PLACE) }, modifier = Modifier.weight(1f)) { Text(actionName(GraspAction.PLACE)) }
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf(GraspAction.OPEN, GraspAction.CLOSE, GraspAction.LIFT, GraspAction.HOME).forEach { a ->
                    OutlinedButton(onClick = { act(a) }) { Text(actionName(a)) }
                }
            }
            Button(
                onClick = { lite.run { emergencyStop() } },
                colors = ButtonDefaults.buttonColors(containerColor = HovisColors.Red),
            ) { Text(stringResource(R.string.lite_stop)) }
        }

        SectionCard(stringResource(R.string.lite_teach_title)) {
            listOf(R.string.lite_teach_step1, R.string.lite_teach_step2, R.string.lite_teach_step3, R.string.lite_teach_step4)
                .forEachIndexed { i, res -> Text("${i + 1}. " + stringResource(res), style = MaterialTheme.typography.bodyMedium) }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { val arms = g.arms; lite.run { setTorque(arms, false) } }, modifier = Modifier.weight(1f)) {
                    Text(stringResource(R.string.lite_torque_arms_off))
                }
                OutlinedButton(onClick = { val arms = g.arms; lite.run { setTorque(arms, true) } }, modifier = Modifier.weight(1f)) {
                    Text(stringResource(R.string.lite_torque_arms_on))
                }
            }
            GraspPose.entries.forEach { p ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(poseName(p), style = MaterialTheme.typography.bodyLarge)
                        val saved = g.poses[p]
                        Text(
                            saved?.entries?.sortedBy { it.key }?.joinToString(" ") { "${it.key}:${it.value.roundToInt()}°" }
                                ?: stringResource(R.string.lite_pose_not_saved),
                            style = MaterialTheme.typography.bodySmall,
                            color = if (saved == null) HovisColors.Orange else MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Button(onClick = { lite.run { capturePose(p) } }) { Text(stringResource(R.string.lite_pose_save)) }
                }
            }
        }

        SectionCard(stringResource(R.string.lite_grasp_tuning)) {
            Text(stringResource(R.string.lite_squeeze, g.squeeze.roundToInt()), style = MaterialTheme.typography.bodyMedium)
            Slider(
                value = g.squeeze.toFloat(),
                onValueChange = { v -> lite.run { updateSettings { it.copy(grasp = it.grasp.copy(squeeze = v.roundToInt().toDouble())) } } },
                valueRange = 0f..20f,
            )
            Text(stringResource(R.string.lite_grasp_speed, g.ms / 1000.0), style = MaterialTheme.typography.bodyMedium)
            Slider(
                value = g.ms.toFloat(),
                onValueChange = { v -> lite.run { updateSettings { it.copy(grasp = it.grasp.copy(ms = (v / 100).roundToInt() * 100)) } } },
                valueRange = 400f..2500f,
            )
        }
    }
}
