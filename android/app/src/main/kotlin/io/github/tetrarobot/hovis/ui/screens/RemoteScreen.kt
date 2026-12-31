package io.github.tetrarobot.hovis.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.tetrarobot.hovis.R
import io.github.tetrarobot.hovis.data.Prefs
import io.github.tetrarobot.hovis.link.RobotLink
import io.github.tetrarobot.hovis.protocol.RemoteControls
import io.github.tetrarobot.hovis.ui.components.ControlKey
import io.github.tetrarobot.hovis.ui.components.DPad
import io.github.tetrarobot.hovis.ui.components.Glyph
import io.github.tetrarobot.hovis.ui.components.KeySpec
import io.github.tetrarobot.hovis.ui.components.LastPacketBar
import io.github.tetrarobot.hovis.ui.components.rememberHaptics
import io.github.tetrarobot.hovis.ui.theme.HovisColors

/** The old "로봇 리모콘" layout: a drive pad on the left, buttons 1·2·3 on the right. */
@Composable
fun RemoteScreen(link: RobotLink, prefs: Prefs) {
    val haptics = rememberHaptics(prefs)
    val press = { haptics.buzz(100) }
    val send = { c: io.github.tetrarobot.hovis.protocol.Control -> link.sendRemocon(c) }
    val r = RemoteControls

    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            Modifier.fillMaxWidth().weight(1f),
            horizontalArrangement = Arrangement.SpaceEvenly,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            DPad(
                up = KeySpec(r.FORWARD, stringResource(R.string.remote_forward), Glyph.UP),
                down = KeySpec(r.BACKWARD, stringResource(R.string.remote_backward), Glyph.DOWN),
                left = KeySpec(r.TURN_LEFT, stringResource(R.string.remote_turn_left), Glyph.TURN_LEFT),
                right = KeySpec(r.TURN_RIGHT, stringResource(R.string.remote_turn_right), Glyph.TURN_RIGHT),
                center = KeySpec(r.STOP, stringResource(R.string.remote_stop), Glyph.STOP, HovisColors.Red),
                onSend = send,
                onPress = press,
                modifier = Modifier.fillMaxHeight(),
            )
            Row(
                Modifier.weight(1f).fillMaxHeight().padding(start = 24.dp),
                horizontalArrangement = Arrangement.spacedBy(20.dp, Alignment.CenterHorizontally),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                val buttons = listOf(
                    r.BUTTON_1 to HovisColors.Orange,
                    r.BUTTON_2 to HovisColors.Green,
                    r.BUTTON_3 to HovisColors.ButtonBlue,
                )
                buttons.forEachIndexed { i, (control, color) ->
                    Box(Modifier.weight(1f).widthIn(max = 150.dp).aspectRatio(1f)) {
                        ControlKey(
                            KeySpec(control, stringResource(R.string.remote_button, i + 1), color = color, text = "${i + 1}"),
                            onSend = send,
                            onPress = press,
                            shape = CircleShape,
                            textSize = 34.sp,
                            modifier = Modifier.fillMaxSize(),
                        )
                    }
                }
            }
        }
        Text(
            stringResource(R.string.remote_hint),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        LastPacketBar(link)
    }
}
