package io.github.tetrarobot.hovis.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import io.github.tetrarobot.hovis.R
import io.github.tetrarobot.hovis.link.LogEntry
import io.github.tetrarobot.hovis.link.RobotLink
import io.github.tetrarobot.hovis.protocol.toHex
import io.github.tetrarobot.hovis.ui.components.packetStatusColor
import io.github.tetrarobot.hovis.ui.components.packetStatusText
import io.github.tetrarobot.hovis.ui.theme.MonoStyle
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** 패킷 보기: every packet sent (or, in demo mode, that would have been sent), newest first. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PacketSheet(link: RobotLink, onDismiss: () -> Unit) {
    val log by link.log.collectAsState()
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val fmt = remember { SimpleDateFormat("HH:mm:ss.SSS", Locale.ROOT) }

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet) {
        Column(Modifier.fillMaxWidth().fillMaxHeight(0.85f).padding(horizontal = 16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(stringResource(R.string.packets_title), style = MaterialTheme.typography.titleLarge)
                    Text(
                        stringResource(R.string.packets_format_hint),
                        style = MonoStyle,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                TextButton(onClick = link::clearLog, enabled = log.isNotEmpty()) { Text(stringResource(R.string.packets_clear)) }
                TextButton(onClick = onDismiss) { Text(stringResource(R.string.action_close)) }
            }
            HorizontalDivider(Modifier.padding(vertical = 8.dp))
            if (log.isEmpty()) {
                Text(stringResource(R.string.packets_empty), style = MaterialTheme.typography.bodyLarge, modifier = Modifier.padding(vertical = 24.dp))
            } else {
                LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(log, key = { it.id }) { e -> EntryRow(e, fmt.format(Date(e.timeMs))) }
                }
            }
        }
    }
}

@Composable
private fun EntryRow(e: LogEntry, time: String) {
    Column(Modifier.fillMaxWidth()) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(time, style = MonoStyle, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(if (e.direction == LogEntry.Direction.TX) "TX" else "RX", style = MonoStyle)
            Text(
                packetStatusText(e.status),
                style = MaterialTheme.typography.labelSmall,
                color = Color.White,
                modifier = Modifier.clip(CircleShape).background(packetStatusColor(e.status)).padding(horizontal = 8.dp, vertical = 2.dp),
            )
            Text(e.label, style = MaterialTheme.typography.labelLarge)
        }
        Text(e.bytes.toHex(), style = MonoStyle.copy(fontSize = MonoStyle.fontSize * 1.15f))
    }
}
