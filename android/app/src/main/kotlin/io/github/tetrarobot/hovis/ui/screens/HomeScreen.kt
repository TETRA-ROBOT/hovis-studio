package io.github.tetrarobot.hovis.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import io.github.tetrarobot.hovis.R
import io.github.tetrarobot.hovis.data.Prefs
import io.github.tetrarobot.hovis.link.LinkKind
import io.github.tetrarobot.hovis.link.LinkState
import io.github.tetrarobot.hovis.link.RobotLink
import io.github.tetrarobot.hovis.studio.StudioActivity
import io.github.tetrarobot.hovis.ui.Screen
import io.github.tetrarobot.hovis.ui.components.Glyph
import io.github.tetrarobot.hovis.ui.components.GlyphIcon
import io.github.tetrarobot.hovis.ui.components.SectionCard
import io.github.tetrarobot.hovis.ui.components.StatusChip
import io.github.tetrarobot.hovis.ui.components.usbFailureText
import io.github.tetrarobot.hovis.ui.theme.HovisColors

@Composable
fun HomeScreen(link: RobotLink, prefs: Prefs, onOpen: (Screen) -> Unit, onPackets: () -> Unit) {
    val state by link.state.collectAsState()
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val wide = maxWidth >= 600.dp
        Column(
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            // Header
            Column {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        stringResource(R.string.app_title),
                        style = MaterialTheme.typography.headlineMedium,
                        modifier = Modifier.weight(1f),
                    )
                    StatusChip(state, onClick = { onOpen(Screen.CONNECT) }, modifier = Modifier.widthIn(max = 220.dp))
                }
                Text(
                    stringResource(R.string.home_subtitle),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }

            StudioCard()

            Text(stringResource(R.string.home_remote_title), style = MaterialTheme.typography.titleMedium)
            ConnectionCard(state, link, prefs, onConnect = { onOpen(Screen.CONNECT) })

            Text(stringResource(R.string.home_pick_screen), style = MaterialTheme.typography.titleMedium)
            val modes = listOf(
                ModeInfo(Screen.REMOTE, R.string.mode_remote, R.string.mode_remote_desc, Glyph.UP, HovisColors.Orange),
                ModeInfo(Screen.FIGHTER, R.string.mode_fighter, R.string.mode_fighter_desc, Glyph.TURN_RIGHT, HovisColors.Red),
                ModeInfo(Screen.MOTION, R.string.mode_motion, R.string.mode_motion_desc, Glyph.PLAY, HovisColors.Green),
                ModeInfo(Screen.SERVO, R.string.mode_servo, R.string.mode_servo_desc, Glyph.TURN_LEFT, HovisColors.Purple),
            )
            if (wide) {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    modes.forEach { ModeCard(it, onOpen, Modifier.weight(1f)) }
                }
            } else {
                modes.forEach { ModeCard(it, onOpen, Modifier.fillMaxWidth()) }
            }

            Text(stringResource(R.string.home_lite_title), style = MaterialTheme.typography.titleMedium)
            Text(
                stringResource(R.string.home_lite_subtitle),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            val liteModes = listOf(
                ModeInfo(Screen.LITE, R.string.mode_lite, R.string.mode_lite_desc, Glyph.PLAY, HovisColors.Blue),
                ModeInfo(Screen.LITE_MAP, R.string.mode_lite_map, R.string.mode_lite_map_desc, Glyph.UP, HovisColors.Green),
                ModeInfo(Screen.LITE_JOINTS, R.string.mode_lite_joints, R.string.mode_lite_joints_desc, Glyph.TURN_RIGHT, HovisColors.Purple),
                ModeInfo(Screen.LITE_GRASP, R.string.mode_lite_grasp, R.string.mode_lite_grasp_desc, Glyph.DOWN, HovisColors.Orange),
            )
            if (wide) {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    liteModes.forEach { ModeCard(it, onOpen, Modifier.weight(1f)) }
                }
            } else {
                liteModes.forEach { ModeCard(it, onOpen, Modifier.fillMaxWidth()) }
            }
            TextButton(onClick = { onOpen(Screen.LITE_SETTINGS) }) { Text(stringResource(R.string.lite_settings_screen)) }

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                SmallAction(R.string.action_packets, onPackets, Modifier.weight(1f))
                SmallAction(R.string.action_settings, { onOpen(Screen.SETTINGS) }, Modifier.weight(1f))
                SmallAction(R.string.action_help, { onOpen(Screen.HELP) }, Modifier.weight(1f))
            }
            Text(
                stringResource(R.string.home_footer),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
            )
        }
    }
}

/** Opens the desktop app's screens (studio/StudioActivity.kt). */
@Composable
private fun StudioCard() {
    val context = LocalContext.current
    Surface(
        onClick = { StudioActivity.open(context) },
        shape = RoundedCornerShape(20.dp),
        color = MaterialTheme.colorScheme.primaryContainer,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("🛠️", style = MaterialTheme.typography.displaySmall)
            Spacer(Modifier.width(16.dp))
            Column(Modifier.weight(1f)) {
                Text(stringResource(R.string.home_studio_title), style = MaterialTheme.typography.titleLarge)
                Spacer(Modifier.height(2.dp))
                Text(stringResource(R.string.home_studio_desc), style = MaterialTheme.typography.bodyMedium)
            }
        }
    }
}

@Composable
private fun ConnectionCard(state: LinkState, link: RobotLink, prefs: Prefs, onConnect: () -> Unit) {
    SectionCard(title = null) {
        when (state) {
            LinkState.Idle -> {
                Text(stringResource(R.string.home_idle_hint), style = MaterialTheme.typography.bodyLarge)
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Button(onClick = onConnect, modifier = Modifier.weight(1f)) { Text(stringResource(R.string.action_connect)) }
                    OutlinedButton(onClick = { link.startDemo() }, modifier = Modifier.weight(1f)) { Text(stringResource(R.string.action_demo)) }
                }
                val lastName = prefs.lastName
                if (prefs.lastAddress != null && lastName != null) {
                    TextButton(onClick = { link.retry() }) {
                        Text(stringResource(R.string.home_reconnect_last, lastName))
                    }
                }
            }
            is LinkState.Connecting -> {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 3.dp)
                    Spacer(Modifier.width(12.dp))
                    Text(
                        stringResource(R.string.connect_connecting_to, state.name, state.attempt, state.max),
                        style = MaterialTheme.typography.bodyLarge,
                    )
                }
                OutlinedButton(onClick = { link.disconnect() }) { Text(stringResource(R.string.action_cancel)) }
            }
            is LinkState.Connected -> {
                Text(stringResource(R.string.home_connected_hint), style = MaterialTheme.typography.bodyLarge)
                OutlinedButton(onClick = { link.disconnect() }) { Text(stringResource(R.string.action_disconnect)) }
            }
            is LinkState.Failed -> {
                Text(stringResource(R.string.connect_failed_title), style = MaterialTheme.typography.titleMedium, color = HovisColors.Red)
                Text(
                    if (state.kind == LinkKind.USB) usbFailureText(state.reason) else stringResource(R.string.connect_failed_body),
                    style = MaterialTheme.typography.bodyLarge,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Button(onClick = { link.retry() }, modifier = Modifier.weight(1f)) { Text(stringResource(R.string.action_retry)) }
                    OutlinedButton(onClick = onConnect, modifier = Modifier.weight(1f)) { Text(stringResource(R.string.action_connect)) }
                }
                TextButton(onClick = { link.startDemo() }) { Text(stringResource(R.string.action_demo)) }
            }
            LinkState.Demo -> {
                Text(stringResource(R.string.home_demo_hint), style = MaterialTheme.typography.bodyLarge)
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Button(onClick = onConnect, modifier = Modifier.weight(1f)) { Text(stringResource(R.string.action_connect)) }
                    OutlinedButton(onClick = { link.disconnect() }, modifier = Modifier.weight(1f)) { Text(stringResource(R.string.action_demo_stop)) }
                }
            }
        }
    }
}

@Composable
private fun SmallAction(label: Int, onClick: () -> Unit, modifier: Modifier) {
    OutlinedButton(
        onClick = onClick,
        modifier = modifier,
        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 6.dp, vertical = 8.dp),
    ) {
        Text(stringResource(label), maxLines = 1, softWrap = false)
    }
}

private class ModeInfo(val screen: Screen, val title: Int, val desc: Int, val glyph: Glyph, val color: Color)

@Composable
private fun ModeCard(info: ModeInfo, onOpen: (Screen) -> Unit, modifier: Modifier) {
    Surface(
        onClick = { onOpen(info.screen) },
        shape = RoundedCornerShape(20.dp),
        color = MaterialTheme.colorScheme.surfaceContainer,
        shadowElevation = 1.dp,
        modifier = modifier,
    ) {
        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Surface(shape = RoundedCornerShape(16.dp), color = info.color, modifier = Modifier.size(56.dp)) {
                Column(verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                    GlyphIcon(info.glyph, Color.White, size = 34.dp)
                }
            }
            Spacer(Modifier.width(16.dp))
            Column(Modifier.weight(1f)) {
                Text(stringResource(info.title), style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.height(2.dp))
                Text(
                    stringResource(info.desc),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}
