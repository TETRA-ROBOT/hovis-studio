package io.github.tetrarobot.hovis.ui.components

import android.content.Context
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.tetrarobot.hovis.R
import io.github.tetrarobot.hovis.data.Prefs
import io.github.tetrarobot.hovis.link.LinkKind
import io.github.tetrarobot.hovis.link.LinkState
import io.github.tetrarobot.hovis.link.UsbFailure
import io.github.tetrarobot.hovis.link.LogEntry
import io.github.tetrarobot.hovis.link.RobotLink
import io.github.tetrarobot.hovis.protocol.toHex
import io.github.tetrarobot.hovis.ui.theme.HovisColors
import io.github.tetrarobot.hovis.ui.theme.MonoStyle

// ---- connection status ------------------------------------------------------------------

@Composable
fun statusText(state: LinkState): String = when (state) {
    LinkState.Idle -> stringResource(R.string.status_idle)
    is LinkState.Connecting ->
        if (state.reconnect) stringResource(R.string.status_reconnecting, state.attempt, state.max)
        else stringResource(R.string.status_connecting, state.attempt, state.max)
    is LinkState.Connected -> stringResource(R.string.status_connected, if (state.kind == LinkKind.USB) "USB · ${state.name}" else state.name)
    is LinkState.Failed -> stringResource(R.string.status_failed)
    LinkState.Demo -> stringResource(R.string.status_demo)
}

fun statusColor(state: LinkState): Color = when (state) {
    LinkState.Idle -> HovisColors.Grey
    is LinkState.Connecting -> HovisColors.Orange
    is LinkState.Connected -> HovisColors.Green
    is LinkState.Failed -> HovisColors.Red
    LinkState.Demo -> HovisColors.Purple
}

@Composable
fun StatusChip(state: LinkState, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val color = statusColor(state)
    Surface(
        onClick = onClick,
        shape = CircleShape,
        color = color.copy(alpha = 0.14f),
        contentColor = color,
        modifier = modifier,
    ) {
        Row(Modifier.padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            if (state is LinkState.Connecting) {
                CircularProgressIndicator(Modifier.size(14.dp), color = color, strokeWidth = 2.dp)
            } else {
                Spacer(Modifier.size(10.dp).clip(CircleShape).background(color))
            }
            Spacer(Modifier.width(8.dp))
            Text(
                statusText(state),
                style = MaterialTheme.typography.labelLarge,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
fun usbFailureText(r: UsbFailure?): String = stringResource(
    when (r) {
        UsbFailure.PERMISSION_DENIED -> R.string.usb_err_permission
        UsbFailure.OPEN_FAILED -> R.string.usb_err_open
        UsbFailure.NO_PORT -> R.string.usb_err_no_port
        UsbFailure.UNPLUGGED -> R.string.usb_err_unplugged
        UsbFailure.NOT_FOUND -> R.string.usb_err_not_found
        UsbFailure.IN_USE -> R.string.usb_err_in_use
        UsbFailure.IO_ERROR, null -> R.string.usb_err_io
    },
)

// ---- top bar ----------------------------------------------------------------------------

/** The remote's own row under the Studio's tabs, in their colours: back, the screen's name, the robot, the packets. */
@Composable
fun ScreenTopBar(
    title: String,
    link: RobotLink,
    prefs: Prefs,
    onBack: () -> Unit,
    onStatus: () -> Unit,
    onPackets: () -> Unit,
) {
    val state by link.state.collectAsState()
    val channel by prefs.channel.collectAsState()
    Column(Modifier.fillMaxWidth().background(HovisColors.RobotTint)) {
        Row(Modifier.fillMaxWidth().height(46.dp).padding(horizontal = 2.dp), verticalAlignment = Alignment.CenterVertically) {
            val back = stringResource(R.string.action_back)
            IconButton(onClick = onBack, modifier = Modifier.semantics { contentDescription = back }) {
                GlyphIcon(Glyph.BACK, HovisColors.Robot, size = 24.dp)
            }
            Text(
                title,
                style = MaterialTheme.typography.titleMedium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            if (channel != 0) {
                Text(
                    stringResource(R.string.channel_chip, channel),
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.padding(horizontal = 8.dp),
                )
            }
            StatusChip(state, onClick = onStatus, modifier = Modifier.widthIn(max = 190.dp))
            val packets = stringResource(R.string.action_packets)
            IconButton(onClick = onPackets, modifier = Modifier.semantics { contentDescription = packets }) { Text("📜", fontSize = 18.sp) }
        }
        HorizontalDivider(color = HovisColors.RobotLine)
    }
}

// ---- last packet strip ------------------------------------------------------------------

@Composable
fun packetStatusText(status: LogEntry.Status): String = when (status) {
    LogEntry.Status.SENT -> stringResource(R.string.packet_status_sent)
    LogEntry.Status.DEMO -> stringResource(R.string.packet_status_demo)
    LogEntry.Status.NOT_CONNECTED -> stringResource(R.string.packet_status_not_connected)
    LogEntry.Status.FAILED -> stringResource(R.string.packet_status_failed)
    LogEntry.Status.RECEIVED -> stringResource(R.string.packet_status_received)
}

fun packetStatusColor(status: LogEntry.Status): Color = when (status) {
    LogEntry.Status.SENT -> HovisColors.Green
    LogEntry.Status.DEMO -> HovisColors.Purple
    LogEntry.Status.NOT_CONNECTED -> HovisColors.Grey
    LogEntry.Status.FAILED -> HovisColors.Red
    LogEntry.Status.RECEIVED -> HovisColors.Blue
}

/** One line under the controls: the last packet that went out (or would have, in demo mode). */
@Composable
fun LastPacketBar(link: RobotLink, onClick: () -> Unit = {}, modifier: Modifier = Modifier) {
    val log by link.log.collectAsState()
    val last = log.firstOrNull { it.direction == LogEntry.Direction.TX }
    BoxWithConstraints(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(HovisColors.Card)
            .border(1.dp, HovisColors.Line, RoundedCornerShape(10.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 6.dp),
    ) {
        // Narrow (portrait) screens put the hex on its own line so it is never cut off.
        val narrow = maxWidth < 560.dp
        if (narrow && last != null) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    StatusBadge(last.status)
                    Text(last.label, style = MaterialTheme.typography.labelLarge, maxLines = 1)
                }
                Text(last.bytes.toHex(), style = MonoStyle, maxLines = 1)
            }
            return@BoxWithConstraints
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        if (last == null) {
            Text(
                stringResource(R.string.last_packet_none),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
            )
        } else {
            StatusBadge(last.status)
            Text(last.label, style = MaterialTheme.typography.labelLarge, maxLines = 1)
            Text(
                last.bytes.toHex(),
                style = MonoStyle,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
        }
        }
    }
}

@Composable
private fun StatusBadge(status: LogEntry.Status) {
    Text(
        packetStatusText(status),
        style = MaterialTheme.typography.labelMedium,
        color = Color.White,
        modifier = Modifier.clip(CircleShape).background(packetStatusColor(status)).padding(horizontal = 8.dp, vertical = 2.dp),
    )
}

// ---- cards ------------------------------------------------------------------------------

@Composable
fun SectionCard(
    title: String?,
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.large,
        color = HovisColors.Card,
        border = BorderStroke(1.dp, HovisColors.Line),
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (title != null) Text(title, style = MaterialTheme.typography.titleMedium)
            content()
        }
    }
}

// ---- vibration --------------------------------------------------------------------------

/** Short buzz on button press, like the old apps (remote 100 ms, Fighter 50 ms). */
class Haptics(context: Context, private val prefs: Prefs) {
    private val vibrator: Vibrator? =
        if (Build.VERSION.SDK_INT >= 31) {
            (context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }

    fun buzz(ms: Long) {
        if (!prefs.vibrate.value) return
        val v = vibrator ?: return
        if (!v.hasVibrator()) return
        runCatching {
            if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE))
            else @Suppress("DEPRECATION") v.vibrate(ms)
        }
    }
}

@Composable
fun rememberHaptics(prefs: Prefs): Haptics {
    val context = LocalContext.current
    return remember(prefs) { Haptics(context.applicationContext, prefs) }
}
