package io.github.tetrarobot.hovis.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import io.github.tetrarobot.hovis.R
import io.github.tetrarobot.hovis.protocol.Control
import io.github.tetrarobot.hovis.protocol.FighterControls
import io.github.tetrarobot.hovis.protocol.RemoteControls
import io.github.tetrarobot.hovis.ui.components.SectionCard
import io.github.tetrarobot.hovis.ui.components.codeHex
import io.github.tetrarobot.hovis.ui.theme.HovisColors
import io.github.tetrarobot.hovis.ui.theme.MonoStyle

@Composable
fun HelpScreen() {
    Column(
        Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 10.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        SectionCard(stringResource(R.string.help_steps_title)) {
            listOf(
                R.string.help_step1, R.string.help_step2, R.string.help_step3,
                R.string.help_step4, R.string.help_step5, R.string.help_step6,
            ).forEachIndexed { i, res -> Step(i + 1, stringResource(res)) }
        }

        SectionCard(stringResource(R.string.help_codes_title)) {
            Body(stringResource(R.string.help_codes_body))
        }

        SectionCard(stringResource(R.string.help_codes_table_title)) {
            val r = RemoteControls
            CodeTable(
                listOf(
                    stringResource(R.string.remote_forward) to r.FORWARD,
                    stringResource(R.string.remote_backward) to r.BACKWARD,
                    stringResource(R.string.remote_turn_left) to r.TURN_LEFT,
                    stringResource(R.string.remote_turn_right) to r.TURN_RIGHT,
                    stringResource(R.string.remote_stop) to r.STOP,
                    stringResource(R.string.remote_button, 1) to r.BUTTON_1,
                    stringResource(R.string.remote_button, 2) to r.BUTTON_2,
                    stringResource(R.string.remote_button, 3) to r.BUTTON_3,
                ),
            )
        }

        SectionCard(stringResource(R.string.help_fighter_table_title)) {
            val f = FighterControls
            val main = stringResource(R.string.fighter_main)
            val move = stringResource(R.string.fighter_move)
            val attack = stringResource(R.string.fighter_attack)
            val up = stringResource(R.string.dir_up)
            val down = stringResource(R.string.dir_down)
            val left = stringResource(R.string.dir_left)
            val right = stringResource(R.string.dir_right)
            val center = stringResource(R.string.dir_center)
            CodeTable(
                listOf(
                    "$main · $left" to f.MAIN_LEFT,
                    "$main · $right" to f.MAIN_RIGHT,
                    "$main · $up" to f.MAIN_UP,
                    "$main · $down" to f.MAIN_DOWN,
                    "$main · OK" to f.MAIN_OK,
                    "$move · " + stringResource(R.string.remote_forward) to f.MOVE_FRONT,
                    "$move · " + stringResource(R.string.remote_backward) to f.MOVE_BACK,
                    "$move · " + stringResource(R.string.remote_turn_left) to f.MOVE_TURN_LEFT,
                    "$move · " + stringResource(R.string.remote_turn_right) to f.MOVE_TURN_RIGHT,
                    "$move · $center" to f.MOVE_CENTER,
                    "$attack · $up" to f.ATTACK_UP,
                    "$attack · $down" to f.ATTACK_DOWN,
                    "$attack · $left" to f.ATTACK_LEFT,
                    "$attack · $right" to f.ATTACK_RIGHT,
                    "$attack · $center" to f.ATTACK_CENTER,
                    "READY" to f.READY,
                    stringResource(R.string.fighter_red) to f.RED,
                    stringResource(R.string.fighter_black) to f.BLACK,
                    stringResource(R.string.fighter_blue) to f.BLUE,
                    stringResource(R.string.fighter_green) to f.GREEN,
                ),
            )
        }

        SectionCard(stringResource(R.string.help_channel_title)) {
            Body(stringResource(R.string.help_channel_body))
        }

        SectionCard(stringResource(R.string.help_trouble_title)) {
            listOf(
                R.string.connect_failed_tip1, R.string.connect_failed_tip2, R.string.connect_failed_tip3,
                R.string.connect_failed_tip4, R.string.help_trouble_reconnect, R.string.connect_location_hint,
            ).forEach { Body("• " + stringResource(it)) }
        }

        SectionCard(stringResource(R.string.mode_servo) + " · " + stringResource(R.string.servo_help_title)) {
            SERVO_HELP_STEPS.forEachIndexed { i, res -> Step(i + 1, stringResource(res)) }
        }

        SectionCard(stringResource(R.string.servo_help_trouble_title)) {
            SERVO_HELP_TIPS.forEach { Body("• " + stringResource(it)) }
        }

        SectionCard(stringResource(R.string.help_teacher_title)) {
            Body(stringResource(R.string.help_teacher_body))
        }

        SectionCard(stringResource(R.string.help_replaced_title)) {
            Body(stringResource(R.string.help_replaced_body))
        }

        Text(
            stringResource(R.string.home_footer),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(horizontal = 4.dp, vertical = 8.dp),
        )
    }
}

@Composable
private fun Body(text: String) {
    Text(text, style = MaterialTheme.typography.bodyMedium)
}

@Composable
internal fun Step(n: Int, text: String) {
    Row(verticalAlignment = Alignment.Top) {
        Box(Modifier.size(28.dp).background(HovisColors.Robot, CircleShape), contentAlignment = Alignment.Center) {
            Text("$n", color = Color.White, style = MaterialTheme.typography.labelLarge)
        }
        Spacer(Modifier.width(12.dp))
        Text(text, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f).padding(top = 2.dp))
    }
}

@Composable
private fun CodeTable(rows: List<Pair<String, Control>>) {
    val once = stringResource(R.string.help_repeat_no)
    Column {
        Row(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
            Text(stringResource(R.string.help_col_button), fontWeight = FontWeight.Bold, modifier = Modifier.weight(1.4f))
            Text(stringResource(R.string.help_col_code), fontWeight = FontWeight.Bold, modifier = Modifier.weight(0.6f))
            Text(stringResource(R.string.help_col_repeat), fontWeight = FontWeight.Bold, modifier = Modifier.weight(1.2f))
        }
        HorizontalDivider()
        rows.forEach { (label, c) ->
            Row(Modifier.fillMaxWidth().padding(vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(label, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1.4f))
                Text("0x" + c.codeHex(), style = MonoStyle, modifier = Modifier.weight(0.6f))
                Text(
                    if (c.repeats) stringResource(R.string.help_repeat_yes, c.repeatMs.toInt()) else once,
                    style = MaterialTheme.typography.bodySmall,
                    color = if (c.repeats) HovisColors.Orange else MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.weight(1.2f),
                )
            }
        }
    }
}

/** How-to for the USB servo test; shared with the card at the top of that screen. */
val SERVO_HELP_STEPS = listOf(
    R.string.servo_help_step1, R.string.servo_help_step2, R.string.servo_help_step3,
    R.string.servo_help_step4, R.string.servo_help_step5,
)
val SERVO_HELP_TIPS = listOf(
    R.string.servo_help_tip1, R.string.servo_help_tip2, R.string.servo_help_tip3,
    R.string.servo_help_tip4, R.string.servo_help_tip5,
)
