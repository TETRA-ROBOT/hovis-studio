package io.github.tetrarobot.hovis.ui.screens

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import androidx.lifecycle.compose.LifecycleResumeEffect
import io.github.tetrarobot.hovis.R
import io.github.tetrarobot.hovis.data.Prefs
import io.github.tetrarobot.hovis.link.LinkKind
import io.github.tetrarobot.hovis.link.LinkState
import io.github.tetrarobot.hovis.link.UsbAdapter
import io.github.tetrarobot.hovis.link.RobotLink
import io.github.tetrarobot.hovis.protocol.HovisBluetooth
import io.github.tetrarobot.hovis.ui.components.SectionCard
import io.github.tetrarobot.hovis.ui.components.usbFailureText
import io.github.tetrarobot.hovis.ui.theme.HovisColors

/** A Bluetooth device row. */
private data class Found(val address: String, val name: String?, val robot: Boolean)

/** Runtime permissions needed to list, find and connect. */
private object BtPermissions {
    /** Android 12+: nearby devices. Android 11 and older: location, only for discovery. */
    val request: Array<String> =
        if (Build.VERSION.SDK_INT >= 31) arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
        else arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)

    fun granted(ctx: Context, p: String) = ContextCompat.checkSelfPermission(ctx, p) == PackageManager.PERMISSION_GRANTED

    /** Can list paired devices and open a socket. */
    fun canConnect(ctx: Context) = Build.VERSION.SDK_INT < 31 || granted(ctx, Manifest.permission.BLUETOOTH_CONNECT)

    /** Can run discovery. */
    fun canScan(ctx: Context) =
        if (Build.VERSION.SDK_INT >= 31) granted(ctx, Manifest.permission.BLUETOOTH_SCAN)
        else granted(ctx, Manifest.permission.ACCESS_FINE_LOCATION)
}

@SuppressLint("MissingPermission") // every Bluetooth call is behind a permission check or runCatching
@Composable
fun ConnectScreen(link: RobotLink, prefs: Prefs, onDone: () -> Unit) {
    val context = LocalContext.current
    val state by link.state.collectAsState()
    val adapter = remember { link.adapter }

    var canConnect by remember { mutableStateOf(BtPermissions.canConnect(context)) }
    var canScan by remember { mutableStateOf(BtPermissions.canScan(context)) }
    var asked by remember { mutableStateOf(false) }
    var btOn by remember { mutableStateOf(adapter?.isEnabled == true) }
    var scanning by remember { mutableStateOf(false) }
    val found = remember { mutableStateListOf<Found>() }
    var paired by remember { mutableStateOf(emptyList<Found>()) }
    /** Set when the user picked a device here, so that reaching "connected" returns to the previous screen. */
    var picked by remember { mutableStateOf(false) }

    fun refresh() {
        canConnect = BtPermissions.canConnect(context)
        canScan = BtPermissions.canScan(context)
        btOn = adapter?.isEnabled == true
        paired = if (adapter != null && canConnect && btOn) {
            runCatching {
                adapter.bondedDevices.orEmpty()
                    .map { Found(it.address, safeName(it), HovisBluetooth.isLikelyRobot(it.address, safeName(it))) }
                    .sortedWith(compareByDescending<Found> { it.robot }.thenBy { it.name ?: "~" })
            }.getOrDefault(emptyList())
        } else emptyList()
    }

    val permLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        asked = true
        refresh()
    }
    val enableLauncher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { refresh() }

    // Permissions may be changed in system settings while we are away.
    LifecycleResumeEffect(Unit) {
        refresh()
        onPauseOrDispose { }
    }

    // Bluetooth on/off and discovery results.
    DisposableEffect(adapter) {
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(c: Context, intent: Intent) {
                when (intent.action) {
                    BluetoothAdapter.ACTION_STATE_CHANGED -> {
                        refresh()
                        if (!btOn) scanning = false
                    }
                    BluetoothAdapter.ACTION_DISCOVERY_STARTED -> scanning = true
                    BluetoothAdapter.ACTION_DISCOVERY_FINISHED -> scanning = false
                    BluetoothDevice.ACTION_FOUND -> {
                        val d = IntentCompat.getParcelableExtra(intent, BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java)
                            ?: return
                        val type = runCatching { d.type }.getOrDefault(BluetoothDevice.DEVICE_TYPE_UNKNOWN)
                        if (type == BluetoothDevice.DEVICE_TYPE_LE) return // SPP needs classic Bluetooth
                        val name = intent.getStringExtra(BluetoothDevice.EXTRA_NAME) ?: safeName(d)
                        val f = Found(d.address, name, HovisBluetooth.isLikelyRobot(d.address, name))
                        val i = found.indexOfFirst { it.address == f.address }
                        if (i >= 0) { if (f.name != null) found[i] = f } else found.add(f)
                    }
                }
            }
        }
        val filter = IntentFilter().apply {
            addAction(BluetoothAdapter.ACTION_STATE_CHANGED)
            addAction(BluetoothAdapter.ACTION_DISCOVERY_STARTED)
            addAction(BluetoothAdapter.ACTION_DISCOVERY_FINISHED)
            addAction(BluetoothDevice.ACTION_FOUND)
        }
        // System broadcasts: they must be receivable from outside the app.
        ContextCompat.registerReceiver(context, receiver, filter, ContextCompat.RECEIVER_EXPORTED)
        onDispose {
            runCatching { context.unregisterReceiver(receiver) }
            if (canScan) runCatching { adapter?.cancelDiscovery() }
        }
    }

    LaunchedEffect(state) {
        if (picked && state is LinkState.Connected) onDone()
    }

    fun startScan() {
        if (adapter == null) return
        if (!canScan) { permLauncher.launch(BtPermissions.request); return }
        found.clear()
        scanning = runCatching { adapter.cancelDiscovery(); adapter.startDiscovery() }.getOrDefault(false)
    }

    fun stopScan() {
        runCatching { adapter?.cancelDiscovery() }
        scanning = false
    }

    fun pick(f: Found) {
        stopScan()
        picked = true
        link.connect(f.address, f.name ?: f.address)
    }

    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // Current connection / progress / failure
        item {
            when (val s = state) {
                is LinkState.Connecting -> SectionCard(null) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 3.dp)
                        Spacer(Modifier.width(12.dp))
                        Text(stringResource(R.string.connect_connecting_to, s.name, s.attempt, s.max), style = MaterialTheme.typography.bodyLarge)
                    }
                    OutlinedButton(onClick = { link.disconnect(); picked = false }) { Text(stringResource(R.string.action_cancel)) }
                }
                is LinkState.Connected -> SectionCard(null) {
                    Text(stringResource(R.string.status_connected, s.name), style = MaterialTheme.typography.titleMedium, color = HovisColors.Green)
                    Text(s.address, style = MaterialTheme.typography.bodyMedium)
                    OutlinedButton(onClick = { link.disconnect() }) { Text(stringResource(R.string.action_disconnect)) }
                }
                is LinkState.Failed -> if (s.kind == LinkKind.USB) SectionCard(stringResource(R.string.connect_failed_title)) {
                    Text(usbFailureText(s.reason), style = MaterialTheme.typography.bodyLarge)
                    listOf(R.string.usb_tip1, R.string.usb_tip2, R.string.usb_tip3)
                        .forEach { Text("• " + stringResource(it), style = MaterialTheme.typography.bodyMedium) }
                    Button(onClick = { picked = true; link.retry() }) { Text(stringResource(R.string.action_retry)) }
                } else SectionCard(stringResource(R.string.connect_failed_title)) {
                    Text(stringResource(R.string.connect_failed_body), style = MaterialTheme.typography.bodyLarge)
                    listOf(R.string.connect_failed_tip1, R.string.connect_failed_tip2, R.string.connect_failed_tip3, R.string.connect_failed_tip4)
                        .forEach { Text("• " + stringResource(it), style = MaterialTheme.typography.bodyMedium) }
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Button(onClick = { picked = true; link.retry() }) { Text(stringResource(R.string.action_retry)) }
                        OutlinedButton(onClick = { link.startDemo(); onDone() }) { Text(stringResource(R.string.action_demo)) }
                    }
                }
                else -> Text(stringResource(R.string.connect_tip), style = MaterialTheme.typography.bodyMedium)
            }
        }

        // Wired: a USB-RS232 adapter on USB OTG, to the controller's serial port
        item { UsbSection(link, prefs, onPick = { picked = true }) }
        item { Header(stringResource(R.string.connect_bt_title), Modifier.padding(top = 4.dp)) }

        // Blockers: no Bluetooth, no permission, Bluetooth off
        when {
            adapter == null -> item {
                SectionCard(null) {
                    Text(stringResource(R.string.connect_no_bt), style = MaterialTheme.typography.bodyLarge)
                    Button(onClick = { link.startDemo(); onDone() }) { Text(stringResource(R.string.action_demo)) }
                }
            }
            !canConnect -> item {
                SectionCard(null) {
                    Text(stringResource(R.string.connect_need_permission), style = MaterialTheme.typography.bodyLarge)
                    if (asked) Text(stringResource(R.string.connect_permission_denied), style = MaterialTheme.typography.bodyMedium, color = HovisColors.Red)
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Button(onClick = { permLauncher.launch(BtPermissions.request) }) { Text(stringResource(R.string.connect_grant)) }
                        if (asked) OutlinedButton(onClick = { openAppSettings(context) }) { Text(stringResource(R.string.connect_open_app_settings)) }
                    }
                }
            }
            !btOn -> item {
                SectionCard(null) {
                    Text(stringResource(R.string.connect_bt_off), style = MaterialTheme.typography.bodyLarge)
                    Button(onClick = {
                        runCatching { enableLauncher.launch(Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE)) }
                    }) { Text(stringResource(R.string.connect_bt_on)) }
                }
            }
            else -> {
                item { Header(stringResource(R.string.connect_paired)) }
                if (paired.isEmpty()) {
                    item { Text(stringResource(R.string.connect_none_paired), style = MaterialTheme.typography.bodyMedium) }
                }
                items(paired, key = { "p" + it.address }) { DeviceRow(it, onClick = { pick(it) }) }

                item {
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) {
                        Header(stringResource(R.string.connect_found), Modifier.weight(1f))
                        if (scanning) {
                            CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                            TextButton(onClick = ::stopScan) { Text(stringResource(R.string.connect_stop_scan)) }
                        } else {
                            Button(onClick = ::startScan) { Text(stringResource(R.string.connect_scan)) }
                        }
                    }
                }
                val pairedAddresses = paired.map { it.address }.toSet()
                val newOnes = found.filter { it.address !in pairedAddresses }
                    .sortedWith(compareByDescending<Found> { it.robot }.thenBy { it.name ?: "~" })
                if (newOnes.isEmpty()) {
                    item {
                        Text(
                            stringResource(if (scanning) R.string.connect_scanning else R.string.connect_none_found),
                            style = MaterialTheme.typography.bodyMedium,
                        )
                    }
                }
                items(newOnes, key = { "f" + it.address }) { DeviceRow(it, onClick = { pick(it) }) }
                if (Build.VERSION.SDK_INT < 31) {
                    item { Text(stringResource(R.string.connect_location_hint), style = MaterialTheme.typography.bodySmall) }
                }
                item {
                    TextButton(onClick = { runCatching { context.startActivity(Intent(Settings.ACTION_BLUETOOTH_SETTINGS)) } }) {
                        Text(stringResource(R.string.connect_open_bt_settings))
                    }
                }
            }
        }
    }
}

@Composable
private fun Header(text: String, modifier: Modifier = Modifier) {
    Text(text, style = MaterialTheme.typography.titleMedium, modifier = modifier)
}

@Composable
private fun DeviceRow(f: Found, onClick: () -> Unit) {
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.surfaceContainer,
        shadowElevation = 1.dp,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(
                    f.name ?: stringResource(R.string.connect_unknown_name),
                    style = MaterialTheme.typography.titleMedium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(f.address, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            if (f.robot) {
                Surface(shape = CircleShape, color = HovisColors.Orange.copy(alpha = 0.15f), contentColor = HovisColors.Orange) {
                    Text(
                        stringResource(R.string.connect_robot_badge),
                        style = MaterialTheme.typography.labelMedium,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                    )
                }
            }
        }
    }
}

@SuppressLint("MissingPermission")
private fun safeName(d: BluetoothDevice): String? = runCatching { d.name }.getOrNull()?.takeIf { it.isNotBlank() }

private fun openAppSettings(context: Context) {
    runCatching {
        context.startActivity(
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.fromParts("package", context.packageName, null)),
        )
    }
}

/** USB-serial adapters (USB-RS232 cable to the DRC), a baud rate and a connect button. */
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
private fun UsbSection(link: RobotLink, prefs: Prefs, onPick: () -> Unit) {
    val context = LocalContext.current
    var adapters by remember { mutableStateOf(link.usbAdapters()) }
    var chosen by remember { mutableStateOf<String?>(null) }
    var baud by remember { mutableStateOf(prefs.usbBaud) }
    DisposableEffect(link) {
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(c: Context, intent: Intent) {
                adapters = link.usbAdapters()
            }
        }
        val filter = IntentFilter().apply {
            addAction(android.hardware.usb.UsbManager.ACTION_USB_DEVICE_ATTACHED)
            addAction(android.hardware.usb.UsbManager.ACTION_USB_DEVICE_DETACHED)
        }
        ContextCompat.registerReceiver(context, receiver, filter, ContextCompat.RECEIVER_EXPORTED) // system broadcast
        onDispose { runCatching { context.unregisterReceiver(receiver) } }
    }
    val current: UsbAdapter? = adapters.firstOrNull { it.key == chosen } ?: adapters.firstOrNull()
    SectionCard(stringResource(R.string.connect_usb_title)) {
        Text(stringResource(R.string.connect_usb_help), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (adapters.isEmpty()) {
            Text(stringResource(R.string.connect_usb_none), style = MaterialTheme.typography.bodyMedium)
        } else {
            adapters.forEach { a ->
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    androidx.compose.material3.RadioButton(selected = a.key == current?.key, onClick = { chosen = a.key })
                    Column {
                        Text(a.label, style = MaterialTheme.typography.bodyLarge)
                        Text(a.ids, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
            androidx.compose.foundation.layout.FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                listOf(9600, 57600, 115200).forEach { b ->
                    androidx.compose.material3.FilterChip(selected = b == baud, onClick = { baud = b }, label = { Text(b.toString()) })
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Button(
                onClick = { current?.let { onPick(); link.connectUsb(it, baud) } },
                enabled = current != null,
                modifier = Modifier.weight(1f),
            ) { Text(stringResource(R.string.connect_usb_connect)) }
            OutlinedButton(onClick = { adapters = link.usbAdapters() }) { Text(stringResource(R.string.connect_usb_refresh)) }
        }
    }
}
