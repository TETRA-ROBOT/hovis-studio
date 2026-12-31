package io.github.tetrarobot.hovis.ui.screens

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import io.github.tetrarobot.hovis.ui.components.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.MaterialTheme
import io.github.tetrarobot.hovis.ui.components.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import io.github.tetrarobot.hovis.R
import io.github.tetrarobot.hovis.data.CustomButton
import io.github.tetrarobot.hovis.data.Prefs
import io.github.tetrarobot.hovis.link.RobotLink
import io.github.tetrarobot.hovis.protocol.Drc
import io.github.tetrarobot.hovis.ui.components.Glyph
import io.github.tetrarobot.hovis.ui.components.GlyphIcon
import io.github.tetrarobot.hovis.ui.components.LastPacketBar
import io.github.tetrarobot.hovis.ui.components.SectionCard
import io.github.tetrarobot.hovis.ui.components.rememberHaptics
import io.github.tetrarobot.hovis.ui.theme.HovisColors

/** Play a motion by number, run / stop the robot's task, and user-made shortcut buttons. */
@OptIn(ExperimentalLayoutApi::class, ExperimentalFoundationApi::class)
@Composable
fun MotionScreen(link: RobotLink, prefs: Prefs) {
    val haptics = rememberHaptics(prefs)
    val flag by prefs.motionFlag.collectAsState()
    val buttons by prefs.buttons.collectAsState()
    var motionText by rememberSaveable { mutableStateOf("1") }
    val motion = motionText.toIntOrNull()?.takeIf { it in Drc.MOTION_MIN..Drc.MOTION_MAX }
    /** -1 = new button, otherwise index being edited; null = no dialog. */
    var editing by remember { mutableStateOf<Int?>(null) }
    val minusDesc = stringResource(R.string.motion_minus)
    val plusDesc = stringResource(R.string.motion_plus)

    Column(Modifier.fillMaxSize()) {
        Column(
            Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 10.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            SectionCard(stringResource(R.string.motion_section)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilledTonalButton(
                        onClick = { motionText = ((motion ?: 1) - 1).coerceIn(Drc.MOTION_MIN, Drc.MOTION_MAX).toString() },
                        modifier = Modifier.size(56.dp).semantics { contentDescription = minusDesc },
                        shape = MaterialTheme.shapes.medium,
                        contentPadding = androidx.compose.foundation.layout.PaddingValues(0.dp),
                    ) { Text("−", style = MaterialTheme.typography.headlineSmall) }
                    OutlinedTextField(
                        value = motionText,
                        onValueChange = { v -> motionText = v.filter { it.isDigit() }.take(3) },
                        label = { Text(stringResource(R.string.motion_number)) },
                        isError = motion == null,
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        textStyle = MaterialTheme.typography.headlineSmall.copy(textAlign = TextAlign.Center),
                        modifier = Modifier.weight(1f),
                    )
                    FilledTonalButton(
                        onClick = { motionText = ((motion ?: -1) + 1).coerceIn(Drc.MOTION_MIN, Drc.MOTION_MAX).toString() },
                        modifier = Modifier.size(56.dp).semantics { contentDescription = plusDesc },
                        shape = MaterialTheme.shapes.medium,
                        contentPadding = androidx.compose.foundation.layout.PaddingValues(0.dp),
                    ) { Text("+", style = MaterialTheme.typography.headlineSmall) }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Button(
                        onClick = { motion?.let { haptics.buzz(60); link.playMotion(it) } },
                        enabled = motion != null,
                        modifier = Modifier.weight(1f).height(52.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = HovisColors.Green),
                    ) {
                        GlyphIcon(Glyph.PLAY, Color.White, size = 22.dp)
                        Spacer(Modifier.width(6.dp))
                        Text(stringResource(R.string.motion_play))
                    }
                    Button(
                        onClick = { haptics.buzz(60); link.playMotion(Drc.STOP) },
                        modifier = Modifier.weight(1f).height(52.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = HovisColors.Red),
                    ) {
                        GlyphIcon(Glyph.STOP, Color.White, size = 22.dp)
                        Spacer(Modifier.width(6.dp))
                        Text(stringResource(R.string.motion_stop))
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(stringResource(R.string.motion_flag), style = MaterialTheme.typography.bodyLarge)
                        Text(
                            stringResource(R.string.motion_flag_help),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Switch(checked = flag == 1, onCheckedChange = { prefs.setMotionFlag(if (it) 1 else 0) })
                }
            }

            SectionCard(stringResource(R.string.task_section)) {
                Text(
                    stringResource(R.string.task_help),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedButton(
                        onClick = { haptics.buzz(60); link.playTask(Drc.TASK_RUN) },
                        modifier = Modifier.weight(1f).height(52.dp),
                    ) { Text(stringResource(R.string.task_run)) }
                    OutlinedButton(
                        onClick = { haptics.buzz(60); link.playTask(Drc.STOP) },
                        modifier = Modifier.weight(1f).height(52.dp),
                    ) { Text(stringResource(R.string.task_stop)) }
                }
            }

            SectionCard(stringResource(R.string.custom_section)) {
                Text(
                    stringResource(R.string.custom_hint),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    buttons.forEachIndexed { i, b ->
                        CustomButtonView(
                            b,
                            onClick = {
                                haptics.buzz(60)
                                when (b.kind) {
                                    CustomButton.Kind.MOTION -> link.playMotion(b.value)
                                    CustomButton.Kind.REMOCON -> link.sendRemocon(b.value)
                                }
                            },
                            onLongClick = { editing = i },
                        )
                    }
                    OutlinedButton(onClick = { editing = -1 }, modifier = Modifier.height(64.dp)) {
                        Text("+ " + stringResource(R.string.custom_add))
                    }
                }
            }
        }
        LastPacketBar(link, modifier = Modifier.padding(horizontal = 10.dp, vertical = 10.dp))
    }

    editing?.let { index ->
        val original = buttons.getOrNull(index)
        EditButtonDialog(
            original = original,
            onDismiss = { editing = null },
            onSave = { b ->
                prefs.setButtons(if (original == null) buttons + b else buttons.toMutableList().also { it[index] = b })
                editing = null
            },
            onDelete = if (original == null) null else {
                { prefs.setButtons(buttons.filterIndexed { i, _ -> i != index }); editing = null }
            },
        )
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun CustomButtonView(b: CustomButton, onClick: () -> Unit, onLongClick: () -> Unit) {
    val color = if (b.kind == CustomButton.Kind.MOTION) HovisColors.Green else HovisColors.Orange
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = color,
        contentColor = Color.White,
        shadowElevation = 2.dp,
        modifier = Modifier
            .widthIn(min = 96.dp)
            .height(64.dp)
            .combinedClickable(role = Role.Button, onClick = onClick, onLongClick = onLongClick),
    ) {
        Column(
            Modifier.padding(horizontal = 14.dp, vertical = 6.dp),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            val valueText =
                if (b.kind == CustomButton.Kind.MOTION) stringResource(R.string.custom_motion_value, b.value)
                else stringResource(R.string.custom_remocon_value, "%02X".format(b.value))
            Text(b.label.ifBlank { valueText }, style = MaterialTheme.typography.labelLarge, maxLines = 1)
            // The default buttons are named after their value; do not say it twice.
            if (b.label.isNotBlank() && b.label != valueText) {
                Text(valueText, style = MaterialTheme.typography.labelSmall, color = Color.White.copy(alpha = 0.85f))
            }
        }
    }
}

@Composable
private fun EditButtonDialog(
    original: CustomButton?,
    onDismiss: () -> Unit,
    onSave: (CustomButton) -> Unit,
    onDelete: (() -> Unit)?,
) {
    var label by remember { mutableStateOf(original?.label ?: "") }
    var kind by remember { mutableStateOf(original?.kind ?: CustomButton.Kind.MOTION) }
    var valueText by remember {
        mutableStateOf(
            when {
                original == null -> ""
                original.kind == CustomButton.Kind.MOTION -> original.value.toString()
                else -> "%02X".format(original.value)
            },
        )
    }
    var tried by remember { mutableIntStateOf(0) }
    val value: Int? = when (kind) {
        CustomButton.Kind.MOTION -> valueText.trim().toIntOrNull()?.takeIf { it in Drc.MOTION_MIN..Drc.MOTION_MAX }
        CustomButton.Kind.REMOCON -> valueText.trim().removePrefix("0x").removePrefix("0X")
            .takeIf { it.length in 1..2 }?.toIntOrNull(16)
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(if (original == null) R.string.custom_new_title else R.string.custom_edit_title)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = label,
                    onValueChange = { label = it.take(12) },
                    label = { Text(stringResource(R.string.custom_label)) },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                CustomButton.Kind.entries.forEach { k ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        RadioButton(selected = kind == k, onClick = { kind = k; valueText = "" })
                        Text(
                            stringResource(if (k == CustomButton.Kind.MOTION) R.string.custom_kind_motion else R.string.custom_kind_remocon),
                            style = MaterialTheme.typography.bodyLarge,
                        )
                    }
                }
                OutlinedTextField(
                    value = valueText,
                    onValueChange = { valueText = it.take(4) },
                    label = {
                        Text(stringResource(if (kind == CustomButton.Kind.MOTION) R.string.custom_value_motion else R.string.custom_value_remocon))
                    },
                    isError = tried > 0 && value == null,
                    supportingText = if (tried > 0 && value == null) {
                        { Text(stringResource(R.string.custom_invalid)) }
                    } else null,
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(
                        keyboardType = if (kind == CustomButton.Kind.MOTION) KeyboardType.Number else KeyboardType.Ascii,
                    ),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        },
        confirmButton = {
            TextButton(onClick = {
                tried++
                val v = value ?: return@TextButton
                val name = label.trim().ifEmpty {
                    if (kind == CustomButton.Kind.MOTION) "M$v" else "%02X".format(v)
                }
                onSave(CustomButton(name, kind, v))
            }) { Text(stringResource(R.string.action_save)) }
        },
        dismissButton = {
            Row {
                if (onDelete != null) {
                    TextButton(onClick = onDelete) { Text(stringResource(R.string.action_delete), color = HovisColors.Red) }
                }
                TextButton(onClick = onDismiss) { Text(stringResource(R.string.action_cancel)) }
            }
        },
    )
}
