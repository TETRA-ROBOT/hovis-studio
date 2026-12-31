package io.github.tetrarobot.hovis.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import io.github.tetrarobot.hovis.R
import io.github.tetrarobot.hovis.data.Prefs
import io.github.tetrarobot.hovis.link.RobotLink
import io.github.tetrarobot.hovis.protocol.Control
import io.github.tetrarobot.hovis.protocol.FighterControls
import io.github.tetrarobot.hovis.ui.components.ControlKey
import io.github.tetrarobot.hovis.ui.components.DPad
import io.github.tetrarobot.hovis.ui.components.Glyph
import io.github.tetrarobot.hovis.ui.components.KeySpec
import io.github.tetrarobot.hovis.ui.components.LastPacketBar
import io.github.tetrarobot.hovis.ui.components.rememberHaptics
import io.github.tetrarobot.hovis.ui.theme.HovisColors

/**
 * The old HOVIS Fighter joystick: move pad (left), main pad + READY (middle),
 * attack pad + four colour buttons (right). Every key fires on touch-down; ringed keys repeat.
 */
@Composable
fun FighterScreen(link: RobotLink, prefs: Prefs) {
    val haptics = rememberHaptics(prefs)
    val press = { haptics.buzz(50) }
    val send = { c: Control -> link.sendRemocon(c) }
    val f = FighterControls
    val up = stringResource(R.string.dir_up)
    val down = stringResource(R.string.dir_down)
    val left = stringResource(R.string.dir_left)
    val right = stringResource(R.string.dir_right)
    val center = stringResource(R.string.dir_center)

    Column(Modifier.fillMaxSize().padding(horizontal = 12.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(
            Modifier.fillMaxWidth().weight(1f),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            // Move pad
            DPad(
                up = KeySpec(f.MOVE_FRONT, stringResource(R.string.remote_forward), Glyph.UP),
                down = KeySpec(f.MOVE_BACK, stringResource(R.string.remote_backward), Glyph.DOWN),
                left = KeySpec(f.MOVE_TURN_LEFT, stringResource(R.string.remote_turn_left), Glyph.TURN_LEFT),
                right = KeySpec(f.MOVE_TURN_RIGHT, stringResource(R.string.remote_turn_right), Glyph.TURN_RIGHT),
                center = KeySpec(f.MOVE_CENTER, center, Glyph.STOP, HovisColors.BlueLight),
                onSend = send, onPress = press,
                title = stringResource(R.string.fighter_move),
                modifier = Modifier.fillMaxHeight(),
            )

            // Main pad + READY
            Column(
                Modifier.weight(1f).fillMaxHeight().padding(horizontal = 8.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                DPad(
                    up = KeySpec(f.MAIN_UP, up, Glyph.UP),
                    down = KeySpec(f.MAIN_DOWN, down, Glyph.DOWN),
                    left = KeySpec(f.MAIN_LEFT, left, Glyph.LEFT),
                    right = KeySpec(f.MAIN_RIGHT, right, Glyph.RIGHT),
                    center = KeySpec(f.MAIN_OK, stringResource(R.string.dir_ok), color = HovisColors.BlueLight, text = "OK"),
                    onSend = send, onPress = press,
                    title = stringResource(R.string.fighter_main),
                    baseColor = HovisColors.PadBase.copy(alpha = 0.7f),
                    modifier = Modifier.weight(1f),
                )
                ControlKey(
                    KeySpec(f.READY, stringResource(R.string.fighter_ready), color = HovisColors.Yellow, text = "READY"),
                    onSend = send, onPress = press,
                    shape = RoundedCornerShape(26.dp),
                    modifier = Modifier.height(52.dp).widthIn(min = 150.dp),
                )
            }

            // Attack pad + colour buttons
            Column(
                Modifier.weight(1f).fillMaxHeight(),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                DPad(
                    up = KeySpec(f.ATTACK_UP, up, Glyph.UP, AttackKey),
                    down = KeySpec(f.ATTACK_DOWN, down, Glyph.DOWN, AttackKey),
                    left = KeySpec(f.ATTACK_LEFT, left, Glyph.LEFT, AttackKey),
                    right = KeySpec(f.ATTACK_RIGHT, right, Glyph.RIGHT, AttackKey),
                    center = KeySpec(f.ATTACK_CENTER, center, Glyph.STOP, HovisColors.BlueLight),
                    onSend = send, onPress = press,
                    title = stringResource(R.string.fighter_attack),
                    modifier = Modifier.weight(1f),
                )
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    listOf(
                        KeySpec(f.BLUE, stringResource(R.string.fighter_blue), color = HovisColors.ButtonBlue),
                        KeySpec(f.BLACK, stringResource(R.string.fighter_black), color = HovisColors.Black),
                        KeySpec(f.RED, stringResource(R.string.fighter_red), color = HovisColors.Red),
                        KeySpec(f.GREEN, stringResource(R.string.fighter_green), color = HovisColors.Green),
                    ).forEach { spec ->
                        ControlKey(
                            spec, onSend = send, onPress = press,
                            shape = CircleShape,
                            modifier = Modifier.weight(1f, fill = false).widthIn(max = 52.dp).aspectRatio(1f),
                        )
                    }
                }
            }
        }
        Text(
            stringResource(R.string.fighter_hint),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        LastPacketBar(link)
    }
}

private val AttackKey = androidx.compose.ui.graphics.Color(0xFFFADBD8)
