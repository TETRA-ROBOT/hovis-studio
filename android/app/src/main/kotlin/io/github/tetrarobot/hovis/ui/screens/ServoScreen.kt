package io.github.tetrarobot.hovis.ui.screens

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.UsbManager
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import io.github.tetrarobot.hovis.ui.components.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import io.github.tetrarobot.hovis.ui.components.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import io.github.tetrarobot.hovis.R
import io.github.tetrarobot.hovis.link.BusState
import io.github.tetrarobot.hovis.link.LogEntry
import io.github.tetrarobot.hovis.link.ServoBus
import io.github.tetrarobot.hovis.link.ServoStatus
import io.github.tetrarobot.hovis.link.UsbAdapter
import io.github.tetrarobot.hovis.protocol.Herkulex
import io.github.tetrarobot.hovis.protocol.toHex
import io.github.tetrarobot.hovis.ui.components.SectionCard
import io.github.tetrarobot.hovis.ui.components.packetStatusColor
import io.github.tetrarobot.hovis.ui.theme.HovisColors
import io.github.tetrarobot.hovis.ui.theme.MonoStyle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.roundToInt

/** A servo that answered (or was added by hand). */
private data class FoundServo(val id: Int, val model: Herkulex.Model?, val answered: Boolean)

/** Direct HerkuleX servo test over a USB-serial adapter: open the port, scan IDs, poke one servo. */
@Composable
fun ServoScreen(bus: ServoBus) {
    val state by bus.state.collectAsState()
    val scope = rememberCoroutineScope()
    val found = remember { mutableStateListOf<FoundServo>() }
    var selectedId by rememberSaveable { mutableStateOf<Int?>(null) }
    val open = state is BusState.Open

    Column(
        Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 10.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        HowToCard()
        UsbCard(bus, state)
        ScanCard(
            bus = bus,
            enabled = open,
            found = found,
            selectedId = selectedId,
            onSelect = { selectedId = it },
            scope = scope,
        )
        val servo = found.firstOrNull { it.id == selectedId }
        if (servo != null) {
            key(servo.id) { ServoTestCard(bus, servo, open, scope) }
        }
        LogCard(bus)
    }
}

// ---- how to -------------------------------------------------------------------------------

/** Steps and tips; open on first visit, the user can fold it away. */
@Composable
private fun HowToCard() {
    var expanded by rememberSaveable { mutableStateOf(true) }
    SectionCard(title = null) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                stringResource(R.string.servo_help_title),
                style = MaterialTheme.typography.titleMedium,
                modifier = Modifier.weight(1f),
            )
            TextButton(onClick = { expanded = !expanded }) {
                Text(stringResource(if (expanded) R.string.servo_help_hide else R.string.servo_help_show))
            }
        }
        if (expanded) {
            SERVO_HELP_STEPS.forEachIndexed { i, res -> Step(i + 1, stringResource(res)) }
            Text(stringResource(R.string.servo_help_trouble_title), style = MaterialTheme.typography.titleSmall)
            SERVO_HELP_TIPS.forEach {
                Text("• " + stringResource(it), style = MaterialTheme.typography.bodyMedium)
            }
        }
    }
}

// ---- USB ------------------------------------------------------------------------------------

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun UsbCard(bus: ServoBus, state: BusState) {
    val context = LocalContext.current
    var adapters by remember { mutableStateOf(bus.adapters()) }
    var chosen by rememberSaveable { mutableStateOf<String?>(null) }
    var baud by rememberSaveable { mutableIntStateOf(Herkulex.DEFAULT_BAUD) }

    // Refresh the list when an adapter is plugged in or pulled out.
    DisposableEffect(bus) {
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(c: Context, intent: Intent) {
                adapters = bus.adapters()
            }
        }
        val filter = IntentFilter().apply {
            addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED)
            addAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
        }
        ContextCompat.registerReceiver(context, receiver, filter, ContextCompat.RECEIVER_EXPORTED)
        onDispose { runCatching { context.unregisterReceiver(receiver) } }
    }
    val current: UsbAdapter? = adapters.firstOrNull { it.key == chosen } ?: adapters.firstOrNull()

    SectionCard(stringResource(R.string.servo_usb_section)) {
        Text(busStateText(state), style = MaterialTheme.typography.bodyLarge, color = busStateColor(state))

        if (adapters.isEmpty()) {
            Text(
                stringResource(R.string.servo_usb_none),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        } else {
            adapters.forEach { a ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(MaterialTheme.shapes.medium)
                        .clickable { chosen = a.key },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    RadioButton(selected = a.key == current?.key, onClick = { chosen = a.key })
                    Column {
                        Text(a.label, style = MaterialTheme.typography.bodyLarge)
                        Text(a.ids, style = MonoStyle, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }

        Text(stringResource(R.string.servo_baud), style = MaterialTheme.typography.labelLarge)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Herkulex.BAUD_RATES.forEach { b ->
                FilterChip(selected = b == baud, onClick = { baud = b }, label = { Text(b.toString()) })
            }
        }

        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            if (state is BusState.Open || state is BusState.Opening) {
                OutlinedButton(onClick = { bus.close() }, modifier = Modifier.weight(1f)) {
                    Text(stringResource(R.string.servo_close))
                }
            } else {
                Button(
                    onClick = { current?.let { bus.open(it, baud) } },
                    enabled = current != null,
                    modifier = Modifier.weight(1f),
                ) { Text(stringResource(R.string.servo_open)) }
            }
            OutlinedButton(onClick = { adapters = bus.adapters() }, modifier = Modifier.weight(1f)) {
                Text(stringResource(R.string.servo_usb_refresh))
            }
        }
    }
}

@Composable
private fun busStateText(state: BusState): String = when (state) {
    BusState.Closed -> stringResource(R.string.servo_state_closed)
    is BusState.Opening -> stringResource(R.string.servo_state_opening, state.label)
    is BusState.Open -> stringResource(R.string.servo_state_open, state.label, state.baud)
    is BusState.Failed -> when (state.reason) {
        BusState.Reason.PERMISSION_DENIED -> stringResource(R.string.servo_err_permission)
        BusState.Reason.OPEN_FAILED -> stringResource(R.string.servo_err_open)
        BusState.Reason.NO_PORT -> stringResource(R.string.servo_err_no_port)
        BusState.Reason.UNPLUGGED -> stringResource(R.string.servo_err_unplugged)
        BusState.Reason.IO_ERROR -> stringResource(R.string.servo_err_io)
        BusState.Reason.IN_USE -> stringResource(R.string.usb_err_in_use)
    } + (state.detail?.let { " ($it)" } ?: "")
}

private fun busStateColor(state: BusState): Color = when (state) {
    BusState.Closed -> HovisColors.Grey
    is BusState.Opening -> HovisColors.Orange
    is BusState.Open -> HovisColors.Green
    is BusState.Failed -> HovisColors.Red
}

// ---- scan -----------------------------------------------------------------------------------

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ScanCard(
    bus: ServoBus,
    enabled: Boolean,
    found: MutableList<FoundServo>,
    selectedId: Int?,
    onSelect: (Int) -> Unit,
    scope: CoroutineScope,
) {
    var fromText by rememberSaveable { mutableStateOf("0") }
    var toText by rememberSaveable { mutableStateOf(Herkulex.MAX_ID.toString()) }
    var addText by rememberSaveable { mutableStateOf("") }
    var scanJob by remember { mutableStateOf<Job?>(null) }
    var checking by remember { mutableIntStateOf(-1) }
    var progress by remember { mutableFloatStateOf(0f) }
    var finished by remember { mutableStateOf(false) }
    val from = fromText.toIntOrNull()?.takeIf { it in 0..Herkulex.MAX_ID }
    val to = toText.toIntOrNull()?.takeIf { it in 0..Herkulex.MAX_ID && from != null && it >= from }
    val scanning = scanJob?.isActive == true

    // A closed bus ends the scan.
    LaunchedEffect(enabled) { if (!enabled) scanJob?.cancel() }

    suspend fun addServo(id: Int, answered: Boolean) {
        val model = if (answered) bus.detectModel(id) else null
        found.removeAll { it.id == id }
        found.add(FoundServo(id, model, answered))
        found.sortBy { it.id }
    }

    SectionCard(stringResource(R.string.servo_scan_section)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            NumberField(fromText, { fromText = it }, R.string.servo_scan_from, from == null, Modifier.weight(1f))
            NumberField(toText, { toText = it }, R.string.servo_scan_to, to == null, Modifier.weight(1f))
        }
        if (scanning) {
            OutlinedButton(onClick = { scanJob?.cancel() }, modifier = Modifier.fillMaxWidth()) {
                Text(stringResource(R.string.servo_scan_stop))
            }
            LinearProgressIndicator(progress = { progress }, modifier = Modifier.fillMaxWidth())
            Text(stringResource(R.string.servo_scan_progress, checking, found.count { it.answered }), style = MaterialTheme.typography.bodyMedium)
        } else {
            Button(
                onClick = {
                    val a = from ?: return@Button
                    val b = to ?: return@Button
                    found.clear()
                    finished = false
                    scanJob = scope.launch {
                        val total = b - a + 1
                        for (id in a..b) {
                            if (!isActive) break
                            checking = id
                            progress = (id - a + 1f) / total
                            if (bus.ping(id)) {
                                addServo(id, answered = true)
                                if (found.size == 1) onSelect(id) // pick the first one found
                            }
                        }
                        finished = true
                    }
                },
                enabled = enabled && from != null && to != null,
                modifier = Modifier.fillMaxWidth(),
            ) { Text(stringResource(R.string.servo_scan)) }
            if (finished) {
                val n = found.count { it.answered }
                Text(
                    if (n == 0) stringResource(R.string.servo_scan_none) else stringResource(R.string.servo_scan_done, n),
                    style = MaterialTheme.typography.bodyMedium,
                    color = if (n == 0) HovisColors.Red else MaterialTheme.colorScheme.onSurface,
                )
            }
        }

        if (found.isNotEmpty()) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                found.forEach { s ->
                    FilterChip(
                        selected = s.id == selectedId,
                        onClick = { onSelect(s.id) },
                        label = {
                            val model = s.model?.name ?: stringResource(if (s.answered) R.string.servo_model_unknown else R.string.servo_no_reply)
                            Text("ID ${s.id} · $model")
                        },
                    )
                }
            }
        }

        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            val addId = addText.toIntOrNull()?.takeIf { it in 0..Herkulex.MAX_ID }
            NumberField(addText, { addText = it }, R.string.servo_add_id, addText.isNotEmpty() && addId == null, Modifier.weight(1f))
            FilledTonalButton(
                onClick = {
                    val id = addId ?: return@FilledTonalButton
                    scope.launch {
                        addServo(id, answered = bus.ping(id, log = true))
                        onSelect(id)
                    }
                },
                enabled = enabled && !scanning && addId != null,
            ) { Text(stringResource(R.string.servo_add)) }
        }
    }
}

@Composable
private fun NumberField(value: String, onChange: (String) -> Unit, label: Int, isError: Boolean, modifier: Modifier) {
    OutlinedTextField(
        value = value,
        onValueChange = { v -> onChange(v.filter { it.isDigit() }.take(3)) },
        label = { Text(stringResource(label)) },
        isError = isError,
        singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        modifier = modifier,
    )
}

// ---- one servo ------------------------------------------------------------------------------

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ServoTestCard(bus: ServoBus, servo: FoundServo, enabled: Boolean, scope: CoroutineScope) {
    val id = servo.id
    val model = servo.model ?: Herkulex.DEFAULT_MODEL
    var status by remember { mutableStateOf<ServoStatus?>(null) }
    var noReply by remember { mutableStateOf(false) }
    var autoRead by rememberSaveable { mutableStateOf(false) }
    var angle by rememberSaveable { mutableFloatStateOf(0f) }
    var playtime by rememberSaveable { mutableFloatStateOf(1000f) }
    var speed by rememberSaveable { mutableFloatStateOf(300f) }
    var color by rememberSaveable { mutableStateOf(Herkulex.Color.GREEN) }

    fun send(packet: ByteArray, label: String) {
        scope.launch { bus.send(packet, label) }
    }
    suspend fun refresh(log: Boolean) {
        val s = bus.readStatus(id, log)
        noReply = s == null
        if (s != null) status = s
    }

    LaunchedEffect(autoRead, enabled) {
        while (autoRead && enabled) {
            refresh(log = false)
            delay(AUTO_READ_MS)
        }
    }

    SectionCard(stringResource(R.string.servo_test_section, id, servo.model?.name ?: stringResource(R.string.servo_model_unknown))) {
        // Status
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilledTonalButton(onClick = { scope.launch { refresh(log = true) } }, enabled = enabled) {
                Text(stringResource(R.string.servo_read))
            }
            Text(stringResource(R.string.servo_auto_read), modifier = Modifier.weight(1f), textAlign = TextAlign.End)
            Switch(checked = autoRead, onCheckedChange = { autoRead = it }, enabled = enabled)
        }
        if (noReply) Text(stringResource(R.string.servo_no_reply), color = HovisColors.Red)
        status?.let { StatusTable(it, model) }

        // Torque + LED
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            val pad = PaddingValues(horizontal = 6.dp, vertical = 8.dp)
            Button(
                onClick = { send(Herkulex.torque(id, Herkulex.TORQUE_ON), "TORQUE ON → $id") },
                enabled = enabled, contentPadding = pad, modifier = Modifier.weight(1f),
                colors = ButtonDefaults.buttonColors(containerColor = HovisColors.Green),
            ) { Text(stringResource(R.string.servo_torque_on), maxLines = 1) }
            Button(
                onClick = { send(Herkulex.torque(id, Herkulex.TORQUE_BRAKE), "TORQUE BRAKE → $id") },
                enabled = enabled, contentPadding = pad, modifier = Modifier.weight(1f),
                colors = ButtonDefaults.buttonColors(containerColor = HovisColors.Orange),
            ) { Text(stringResource(R.string.servo_torque_brake), maxLines = 1) }
            OutlinedButton(
                onClick = { send(Herkulex.torque(id, Herkulex.TORQUE_FREE), "TORQUE FREE → $id") },
                enabled = enabled, contentPadding = pad, modifier = Modifier.weight(1f),
            ) { Text(stringResource(R.string.servo_torque_free), maxLines = 1) }
        }
        Text(stringResource(R.string.servo_led), style = MaterialTheme.typography.labelLarge)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Herkulex.Color.entries.forEach { c ->
                ColorDot(c, selected = c == color, enabled = enabled) {
                    color = c
                    send(Herkulex.led(id, c), "LED ${c.name} → $id")
                }
            }
        }

        // Position
        Text(stringResource(R.string.servo_move_section), style = MaterialTheme.typography.titleSmall)
        Text(stringResource(R.string.servo_target_angle, "%.1f".format(angle)), style = MaterialTheme.typography.bodyMedium)
        Slider(
            value = angle,
            onValueChange = { angle = (it * 2).roundToInt() / 2f },
            valueRange = -Herkulex.SAFE_ANGLE.toFloat()..Herkulex.SAFE_ANGLE.toFloat(),
            enabled = enabled,
        )
        Text(stringResource(R.string.servo_playtime, playtime.roundToInt()), style = MaterialTheme.typography.bodyMedium)
        Slider(
            value = playtime,
            onValueChange = { playtime = (it / 50).roundToInt() * 50f },
            valueRange = 0f..Herkulex.MAX_PLAYTIME_MS.toFloat(),
            enabled = enabled,
        )
        fun move(toAngle: Double) {
            val pos = model.angleToPosition(toAngle)
            scope.launch {
                bus.send(Herkulex.torque(id, Herkulex.TORQUE_ON), "TORQUE ON → $id")
                bus.send(Herkulex.moveTo(id, pos, playtime.roundToInt(), color), "MOVE ${"%.1f".format(toAngle)}° ($pos) → $id")
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            listOf(-90.0, 0.0, 90.0).forEach { a ->
                OutlinedButton(onClick = { angle = a.toFloat(); move(a) }, enabled = enabled, modifier = Modifier.weight(1f)) {
                    Text(if (a == 0.0) stringResource(R.string.servo_center) else "%+d°".format(a.toInt()), maxLines = 1)
                }
            }
            Button(onClick = { move(angle.toDouble()) }, enabled = enabled, modifier = Modifier.weight(1f)) {
                Text(stringResource(R.string.servo_move), maxLines = 1)
            }
        }

        // Wheel
        Text(stringResource(R.string.servo_wheel_section), style = MaterialTheme.typography.titleSmall)
        Text(stringResource(R.string.servo_speed, speed.roundToInt()), style = MaterialTheme.typography.bodyMedium)
        Slider(
            value = speed,
            onValueChange = { speed = (it / 10).roundToInt() * 10f },
            valueRange = -1023f..1023f,
            enabled = enabled,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Button(
                onClick = {
                    scope.launch {
                        bus.send(Herkulex.torque(id, Herkulex.TORQUE_ON), "TORQUE ON → $id")
                        bus.send(Herkulex.spin(id, speed.roundToInt(), color), "SPIN ${speed.roundToInt()} → $id")
                    }
                },
                enabled = enabled, modifier = Modifier.weight(1f),
            ) { Text(stringResource(R.string.servo_spin)) }
            Button(
                onClick = { send(Herkulex.spin(id, 0, color), "SPIN 0 → $id") },
                enabled = enabled, modifier = Modifier.weight(1f),
                colors = ButtonDefaults.buttonColors(containerColor = HovisColors.Red),
            ) { Text(stringResource(R.string.servo_spin_stop)) }
        }
        Text(
            stringResource(R.string.servo_hint),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )

        // Maintenance
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            OutlinedButton(onClick = { send(Herkulex.clearError(id), "CLEAR ERROR → $id") }, enabled = enabled, modifier = Modifier.weight(1f)) {
                Text(stringResource(R.string.servo_clear_error))
            }
            OutlinedButton(onClick = { send(Herkulex.reboot(id), "REBOOT → $id") }, enabled = enabled, modifier = Modifier.weight(1f)) {
                Text(stringResource(R.string.servo_reboot))
            }
        }
    }
}

@Composable
private fun StatusTable(s: ServoStatus, model: Herkulex.Model) {
    val pos = s.calPosition and model.positionMask
    val none = stringResource(R.string.servo_none)
    val torque = when (s.torque) {
        Herkulex.TORQUE_ON -> stringResource(R.string.servo_torque_on)
        Herkulex.TORQUE_BRAKE -> stringResource(R.string.servo_torque_brake)
        Herkulex.TORQUE_FREE -> stringResource(R.string.servo_torque_free)
        else -> "0x%02X".format(s.torque)
    }
    val errors = Herkulex.errorNames(s.statusError)
    val rows = listOf(
        stringResource(R.string.servo_angle) to "%.1f°".format(model.positionToAngle(pos)),
        stringResource(R.string.servo_position) to "$pos (abs ${s.absPosition})",
        stringResource(R.string.servo_voltage) to "%.1f V".format(model.volts(s.voltageRaw)),
        stringResource(R.string.servo_temp) to s.temperature.toString(),
        stringResource(R.string.servo_torque_state) to torque,
        "PWM" to s.pwm.toString(),
        stringResource(R.string.servo_errors) to (errors.joinToString().ifEmpty { none }),
        stringResource(R.string.servo_detail) to (Herkulex.detailNames(s.statusDetail).joinToString().ifEmpty { none }),
    )
    Column(
        Modifier
            .fillMaxWidth()
            .clip(MaterialTheme.shapes.medium)
            .background(MaterialTheme.colorScheme.surfaceContainerHigh)
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        rows.forEach { (k, v) ->
            Row {
                Text(k, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(0.4f))
                Text(
                    v,
                    style = MaterialTheme.typography.bodyMedium,
                    color = if (k == rows[6].first && errors.isNotEmpty()) HovisColors.Red else MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.weight(0.6f),
                )
            }
        }
    }
}

private fun ledColor(c: Herkulex.Color): Color = when (c) {
    Herkulex.Color.OFF -> Color(0xFF3A3A3A)
    Herkulex.Color.GREEN -> Color(0xFF2EC25B)
    Herkulex.Color.BLUE -> Color(0xFF2F6FE0)
    Herkulex.Color.CYAN -> Color(0xFF2CC5D8)
    Herkulex.Color.RED -> Color(0xFFE0403A)
    Herkulex.Color.YELLOW -> Color(0xFFF2C500)
    Herkulex.Color.PINK -> Color(0xFFD957C8)
    Herkulex.Color.WHITE -> Color(0xFFF4F4F4)
}

@Composable
private fun ColorDot(c: Herkulex.Color, selected: Boolean, enabled: Boolean, onClick: () -> Unit) {
    Box(
        Modifier
            .size(40.dp)
            .clip(CircleShape)
            .background(ledColor(c))
            .border(if (selected) 3.dp else 1.dp, if (selected) MaterialTheme.colorScheme.primary else HovisColors.Grey, CircleShape)
            .clickable(enabled = enabled, onClick = onClick)
            .semantics { contentDescription = c.name },
    )
}

// ---- log ------------------------------------------------------------------------------------

@Composable
private fun LogCard(bus: ServoBus) {
    val log by bus.log.collectAsState()
    val fmt = remember { SimpleDateFormat("HH:mm:ss.SSS", Locale.US) }
    SectionCard(stringResource(R.string.servo_log_section)) {
        if (log.isEmpty()) {
            Text(stringResource(R.string.servo_log_empty), color = MaterialTheme.colorScheme.onSurfaceVariant)
        } else {
            TextButton(onClick = { bus.clearLog() }) { Text(stringResource(R.string.servo_log_clear)) }
            log.take(LOG_SHOWN).forEach { e ->
                Column(Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(fmt.format(Date(e.timeMs)), style = MonoStyle, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        Text(
                            if (e.direction == LogEntry.Direction.TX) "TX" else "RX",
                            style = MonoStyle,
                            color = packetStatusColor(e.status),
                        )
                        Text(e.label, style = MaterialTheme.typography.labelLarge)
                    }
                    if (e.bytes.isNotEmpty()) Text(e.bytes.toHex(), style = MonoStyle)
                }
            }
        }
    }
}

private const val AUTO_READ_MS = 300L
private const val LOG_SHOWN = 60
