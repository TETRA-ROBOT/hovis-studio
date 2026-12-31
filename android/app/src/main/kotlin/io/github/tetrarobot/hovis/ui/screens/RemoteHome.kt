package io.github.tetrarobot.hovis.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.tetrarobot.hovis.R
import io.github.tetrarobot.hovis.data.Prefs
import io.github.tetrarobot.hovis.link.LinkKind
import io.github.tetrarobot.hovis.link.LinkState
import io.github.tetrarobot.hovis.link.RobotLink
import io.github.tetrarobot.hovis.ui.Screen
import io.github.tetrarobot.hovis.ui.components.Button
import io.github.tetrarobot.hovis.ui.components.OutlinedButton
import io.github.tetrarobot.hovis.ui.components.SectionCard
import io.github.tetrarobot.hovis.ui.components.StatusChip
import io.github.tetrarobot.hovis.ui.components.usbFailureText
import io.github.tetrarobot.hovis.ui.theme.HovisColors

private class Tile(val emoji: String, val title: Int, val desc: Int?, val open: () -> Unit)

/** The first screen of the 🕹️ tab: the robot, and everything the phone can do with it. [alone]: there is no Studio around it. */
@Composable
fun RemoteHome(link: RobotLink, prefs: Prefs, alone: Boolean, onOpen: (Screen) -> Unit, onPackets: () -> Unit) {
    val state by link.state.collectAsState()
    fun tile(emoji: String, title: Int, desc: Int?, screen: Screen) = Tile(emoji, title, desc) { onOpen(screen) }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val columns = when {
            maxWidth >= 840.dp -> 4
            maxWidth >= 560.dp -> 3
            else -> 2
        }
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(10.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (alone) Text(stringResource(R.string.app_title), style = MaterialTheme.typography.headlineSmall)
            RobotCard(state, link, prefs, onConnect = { onOpen(Screen.CONNECT) })

            SectionCard("🕹️ " + stringResource(R.string.home_pick_screen)) {
                Tiles(
                    columns,
                    tile("🎮", R.string.mode_remote, R.string.mode_remote_desc, Screen.REMOTE),
                    tile("🥊", R.string.mode_fighter, R.string.mode_fighter_desc, Screen.FIGHTER),
                    tile("🎬", R.string.mode_motion, R.string.mode_motion_desc, Screen.MOTION),
                )
            }

            SectionCard("🤖 " + stringResource(R.string.home_lite_title)) {
                Text(
                    stringResource(R.string.home_lite_subtitle),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Tiles(
                    columns,
                    tile("📊", R.string.mode_lite, R.string.mode_lite_desc, Screen.LITE),
                    tile("🗺️", R.string.mode_lite_map, R.string.mode_lite_map_desc, Screen.LITE_MAP),
                    tile("🎚️", R.string.mode_lite_joints, R.string.mode_lite_joints_desc, Screen.LITE_JOINTS),
                    tile("🤲", R.string.mode_lite_grasp, R.string.mode_lite_grasp_desc, Screen.LITE_GRASP),
                )
            }

            SectionCard("🧰 " + stringResource(R.string.home_tools_title)) {
                Tiles(
                    columns,
                    tile("🔧", R.string.mode_servo, null, Screen.SERVO),
                    Tile("📜", R.string.action_packets, null, onPackets),
                    tile("⚙️", R.string.settings_title, null, Screen.SETTINGS),
                    tile("📐", R.string.lite_settings_screen, null, Screen.LITE_SETTINGS),
                    tile("❓", R.string.help_title, null, Screen.HELP),
                )
            }
        }
    }
}

@Composable
private fun Tiles(columns: Int, vararg tiles: Tile) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        tiles.toList().chunked(columns).forEach { row ->
            Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                row.forEach { TileCard(it, Modifier.weight(1f).fillMaxHeight()) }
                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
private fun TileCard(tile: Tile, modifier: Modifier) {
    Surface(
        onClick = tile.open,
        shape = MaterialTheme.shapes.medium,
        color = HovisColors.Card,
        border = BorderStroke(1.dp, HovisColors.Line),
        modifier = modifier,
    ) {
        if (tile.desc == null) {
            Row(Modifier.padding(horizontal = 12.dp, vertical = 11.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(tile.emoji, fontSize = 18.sp)
                Spacer(Modifier.width(8.dp))
                Text(stringResource(tile.title), style = MaterialTheme.typography.labelLarge)
            }
        } else {
            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(tile.emoji, fontSize = 26.sp, lineHeight = 32.sp)
                Text(stringResource(tile.title), style = MaterialTheme.typography.titleMedium)
                Text(stringResource(tile.desc), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun RobotCard(state: LinkState, link: RobotLink, prefs: Prefs, onConnect: () -> Unit) {
    SectionCard(title = null) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("🔌 " + stringResource(R.string.connect_title), style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
            StatusChip(state, onClick = onConnect)
        }
        when (state) {
            LinkState.Idle -> {
                Text(stringResource(R.string.home_idle_hint), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = onConnect, modifier = Modifier.weight(1f)) { Text(stringResource(R.string.action_connect)) }
                    OutlinedButton(onClick = { link.startDemo() }, modifier = Modifier.weight(1f)) { Text("🧪 " + stringResource(R.string.action_demo)) }
                }
                val lastName = prefs.lastName
                if (prefs.lastAddress != null && lastName != null) {
                    TextButton(onClick = { link.retry() }) { Text(stringResource(R.string.home_reconnect_last, lastName)) }
                }
            }
            is LinkState.Connecting -> {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 3.dp)
                    Spacer(Modifier.width(12.dp))
                    Text(stringResource(R.string.connect_connecting_to, state.name, state.attempt, state.max), style = MaterialTheme.typography.bodyLarge)
                }
                OutlinedButton(onClick = { link.disconnect() }) { Text(stringResource(R.string.action_cancel)) }
            }
            is LinkState.Connected -> {
                Text(stringResource(R.string.home_connected_hint), style = MaterialTheme.typography.bodyMedium)
                OutlinedButton(onClick = { link.disconnect() }) { Text(stringResource(R.string.action_disconnect)) }
            }
            is LinkState.Failed -> {
                Text(stringResource(R.string.connect_failed_title), style = MaterialTheme.typography.titleMedium, color = HovisColors.Red)
                Text(
                    if (state.kind == LinkKind.USB) usbFailureText(state.reason) else stringResource(R.string.connect_failed_body),
                    style = MaterialTheme.typography.bodyMedium,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = { link.retry() }, modifier = Modifier.weight(1f)) { Text(stringResource(R.string.action_retry)) }
                    OutlinedButton(onClick = onConnect, modifier = Modifier.weight(1f)) { Text(stringResource(R.string.action_connect)) }
                }
                TextButton(onClick = { link.startDemo() }) { Text(stringResource(R.string.action_demo)) }
            }
            LinkState.Demo -> {
                Text(stringResource(R.string.home_demo_hint), style = MaterialTheme.typography.bodyMedium)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = onConnect, modifier = Modifier.weight(1f)) { Text(stringResource(R.string.action_connect)) }
                    OutlinedButton(onClick = { link.disconnect() }, modifier = Modifier.weight(1f)) { Text(stringResource(R.string.action_demo_stop)) }
                }
            }
        }
    }
}
