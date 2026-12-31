package io.github.tetrarobot.hovis.link

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothSocket
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.UsbManager
import androidx.core.content.ContextCompat
import com.hoho.android.usbserial.driver.UsbSerialPort
import com.hoho.android.usbserial.util.SerialInputOutputManager
import io.github.tetrarobot.hovis.data.Prefs
import io.github.tetrarobot.hovis.lite.DrcPort
import io.github.tetrarobot.hovis.lite.OdomSettings
import io.github.tetrarobot.hovis.lite.VirtualDrc
import io.github.tetrarobot.hovis.link.UsbSerial.usbDevice
import io.github.tetrarobot.hovis.protocol.Control
import io.github.tetrarobot.hovis.protocol.Drc
import io.github.tetrarobot.hovis.protocol.Herkulex
import io.github.tetrarobot.hovis.protocol.HovisBluetooth
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.IOException
import java.util.UUID
import java.util.concurrent.atomic.AtomicLong

/** How the phone reaches the robot's controller. */
enum class LinkKind { BLUETOOTH, USB }

/** Connection state shown by the status chip. */
sealed interface LinkState {
    data object Idle : LinkState
    data class Connecting(val name: String, val attempt: Int, val max: Int, val reconnect: Boolean, val kind: LinkKind = LinkKind.BLUETOOTH) : LinkState
    data class Connected(val name: String, val address: String, val kind: LinkKind = LinkKind.BLUETOOTH) : LinkState
    data class Failed(val name: String, val address: String, val kind: LinkKind = LinkKind.BLUETOOTH, val reason: UsbFailure? = null) : LinkState
    data object Demo : LinkState
}

enum class UsbFailure { PERMISSION_DENIED, OPEN_FAILED, NO_PORT, UNPLUGGED, IO_ERROR, NOT_FOUND, IN_USE }

/** One line in the 패킷 보기 drawer. */
class LogEntry(
    val id: Long,
    val timeMs: Long,
    val direction: Direction,
    val bytes: ByteArray,
    val label: String,
    val status: Status,
) {
    enum class Direction { TX, RX }
    enum class Status { SENT, DEMO, NOT_CONNECTED, FAILED, RECEIVED }
}

/**
 * Link to the robot's DRC controller: Bluetooth classic SPP (DRI-0010 module) or a USB-serial
 * cable (USB-RS232 adapter on USB OTG). In demo mode a virtual HOVIS Lite answers instead.
 *
 * One-way packets from the control screens go through a queue drained by one writer; request /
 * reply transactions ([request], used by the HOVIS Lite screens) share the same [busLock], so a
 * reply is never matched to the wrong request. When a Bluetooth link drops while the user still
 * wants it, it reconnects by itself; an unplugged cable just ends the link.
 */
@SuppressLint("MissingPermission") // every caller checks / catches SecurityException
class RobotLink(context: Context, private val prefs: Prefs) : DrcPort {
    private val appContext = context.applicationContext
    private val usb = appContext.getSystemService(Context.USB_SERVICE) as UsbManager
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val sppUuid: UUID = UUID.fromString(HovisBluetooth.SPP_UUID)

    private val _state = MutableStateFlow<LinkState>(LinkState.Idle)
    val state: StateFlow<LinkState> = _state.asStateFlow()

    private val _log = MutableStateFlow<List<LogEntry>>(emptyList())
    /** Newest first. */
    val log: StateFlow<List<LogEntry>> = _log.asStateFlow()

    private val _notConnected = MutableSharedFlow<Unit>(extraBufferCapacity = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    /** Emits when the user pressed a button with no robot and no demo mode. */
    val notConnected: SharedFlow<Unit> = _notConnected.asSharedFlow()

    private class Outgoing(val bytes: ByteArray, val label: String)

    /** An open connection. */
    private sealed interface Wire {
        val kind: LinkKind
        fun write(bytes: ByteArray)
        fun close()
    }

    private class BtWire(val socket: BluetoothSocket) : Wire {
        override val kind = LinkKind.BLUETOOTH
        override fun write(bytes: ByteArray) {
            socket.outputStream.write(bytes)
            socket.outputStream.flush()
        }
        override fun close() { runCatching { socket.close() } }
    }

    private class UsbWire(val port: UsbSerialPort, val io: SerialInputOutputManager, val deviceName: String) : Wire {
        override val kind = LinkKind.USB
        override fun write(bytes: ByteArray) = port.write(bytes, USB_WRITE_TIMEOUT_MS)
        override fun close() {
            runCatching { io.stop() }
            runCatching { port.close() }
        }
    }

    private sealed interface Target {
        val name: String
        data class Bt(val address: String, override val name: String) : Target
        data class Usb(val key: String, override val name: String, val baud: Int) : Target
    }

    private class Waiter(val id: Int, val cmd: Int, val reply: CompletableDeferred<Herkulex.Frame>, val log: Boolean)

    private val queue = Channel<Outgoing>(capacity = 32, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    private val logIds = AtomicLong()
    private val busLock = Mutex()
    private val parser = Herkulex.Parser()
    @Volatile private var waiter: Waiter? = null

    private val lock = Any()
    private var wire: Wire? = null
    private var connectJob: Job? = null
    private var readerJob: Job? = null
    private var target: Target? = null
    /** Bumped on every connect / disconnect so stale I/O errors are ignored. */
    private var generation = 0

    /** The virtual HOVIS Lite of demo mode. */
    private var sim: VirtualDrc? = null
    private var simTime = 0L

    val adapter: BluetoothAdapter?
        get() = (appContext.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter

    init {
        scope.launch(Dispatchers.IO) { writerLoop() }
        // An unplugged cable ends the USB link at once.
        ContextCompat.registerReceiver(appContext, object : BroadcastReceiver() {
            override fun onReceive(c: Context, intent: Intent) {
                val dev = intent.usbDevice() ?: return
                val (w, gen) = synchronized(lock) { wire to generation }
                if (w is UsbWire && w.deviceName == dev.deviceName) onLinkLost(gen, UsbFailure.UNPLUGGED)
            }
        }, IntentFilter(UsbManager.ACTION_USB_DEVICE_DETACHED), ContextCompat.RECEIVER_EXPORTED) // system broadcast
    }

    // ---- public API ---------------------------------------------------------------------

    /** Connects over Bluetooth. */
    fun connect(address: String, name: String) {
        val gen = restart(Target.Bt(address, name))
        connectJob = scope.launch(Dispatchers.IO) { connectLoop(gen, address, name, reconnect = false) }
        prefs.setLastDevice(address, name)
    }

    /** USB-serial adapters plugged in right now. */
    fun usbAdapters(): List<UsbAdapter> = runCatching { UsbSerial.adapters(usb) }.getOrDefault(emptyList())

    /** Connects over a USB-serial adapter (USB-RS232 cable to the DRC's serial port). */
    fun connectUsb(adapter: UsbAdapter, baud: Int) {
        val gen = restart(Target.Usb(adapter.key, adapter.label, baud))
        prefs.setUsbBaud(baud)
        connectJob = scope.launch(Dispatchers.IO) { openUsb(gen, adapter, baud) }
    }

    /** Tries the failed / last device again. */
    fun retry() {
        when (val t = synchronized(lock) { target }) {
            is Target.Usb -> {
                val a = usbAdapters().let { list -> list.firstOrNull { it.key == t.key } ?: list.firstOrNull() }
                if (a != null) connectUsb(a, t.baud) else _state.value = LinkState.Failed(t.name, "USB", LinkKind.USB, UsbFailure.NOT_FOUND)
            }
            is Target.Bt -> connect(t.address, t.name)
            null -> prefs.lastAddress?.let { connect(it, prefs.lastName ?: it) }
        }
    }

    fun disconnect() {
        synchronized(lock) {
            generation++
            connectJob?.cancel()
            connectJob = null
            closeWireLocked()
            target = null
            sim = null
        }
        _state.value = LinkState.Idle
    }

    fun startDemo() {
        disconnect()
        synchronized(lock) {
            val m = prefs.lite.value.model
            val speed = OdomSettings.defaultsFor(m)
            sim = VirtualDrc(
                psd = { prefs.lite.value.psd }, speedForward = speed.forward, speedBackward = speed.backward, speedTurn = speed.turn,
                noise = 0.05, model = m,
            )
            simTime = System.currentTimeMillis()
        }
        _state.value = LinkState.Demo
    }

    fun sendRemocon(control: Control) = sendRemocon(control.code)

    fun sendRemocon(code: Int) {
        send(Drc.remocon(code, prefs.channel.value), "REMOCON %02X".format(code))
    }

    fun playMotion(motion: Int) {
        val flag = prefs.motionFlag.value
        val label = if (motion == Drc.STOP) "PLAY_MOTION STOP" else "PLAY_MOTION $motion"
        send(Drc.playMotion(motion, flag), "$label (flag $flag)")
    }

    fun playTask(task: Int) {
        send(Drc.playTask(task), if (task == Drc.STOP) "PLAY_TASK STOP" else "PLAY_TASK $task")
    }

    /** Queues a one-way packet (control screens). */
    fun send(bytes: ByteArray, label: String) {
        when (_state.value) {
            is LinkState.Demo -> demo(bytes, label, log = true)
            is LinkState.Connected -> queue.trySend(Outgoing(bytes, label))
            else -> {
                addLog(LogEntry.Direction.TX, bytes, label, LogEntry.Status.NOT_CONNECTED)
                _notConnected.tryEmit(Unit)
            }
        }
    }

    fun clearLog() {
        _log.value = emptyList()
    }

    // ---- DrcPort (HOVIS Lite control) ----------------------------------------------------

    private val kind: LinkKind? get() = (_state.value as? LinkState.Connected)?.kind

    override val pollPeriodMs: Long get() = if (kind == LinkKind.BLUETOOTH) 150 else 60

    override suspend fun send(packet: ByteArray, label: String, log: Boolean): Boolean = when (_state.value) {
        is LinkState.Demo -> { demo(packet, label, log); true }
        is LinkState.Connected -> busLock.withLock {
            val ok = writeNow(packet, label, log)
            delay(spacing())
            ok
        }
        else -> false
    }

    override suspend fun request(packet: ByteArray, cmd: Int, label: String, log: Boolean): Herkulex.Frame? =
        request(packet, Drc.ID, cmd, label, log)

    suspend fun request(packet: ByteArray, id: Int, cmd: Int, label: String, log: Boolean): Herkulex.Frame? {
        when (val s = _state.value) {
            is LinkState.Demo -> {
                val reply = demo(packet, label, log).firstOrNull() ?: return null
                return Herkulex.Parser().feed(reply).firstOrNull { it.isReplyTo(id, cmd) }
                    ?.also { if (log) addLog(LogEntry.Direction.RX, it.raw, "$label ←", LogEntry.Status.DEMO) }
            }
            is LinkState.Connected -> return busLock.withLock {
                val w = Waiter(id, cmd, CompletableDeferred(), log)
                waiter = w
                try {
                    if (!writeNow(packet, label, log)) return@withLock null
                    val timeout = if (s.kind == LinkKind.BLUETOOTH) BT_TIMEOUT_MS else USB_TIMEOUT_MS
                    val reply = withTimeoutOrNull(timeout) { w.reply.await() }
                    if (log && reply == null) addLog(LogEntry.Direction.RX, ByteArray(0), "$label: no reply", LogEntry.Status.FAILED)
                    reply
                } finally {
                    waiter = null
                }
            }
            else -> return null
        }
    }

    private fun spacing(): Long = if (kind == LinkKind.BLUETOOTH) HovisBluetooth.SEND_SPACING_MS else USB_SPACING_MS

    /** Demo mode: the virtual robot gets the packet (and answers reads). */
    private fun demo(bytes: ByteArray, label: String, log: Boolean): List<ByteArray> {
        if (log) addLog(LogEntry.Direction.TX, bytes, label, LogEntry.Status.DEMO)
        return synchronized(lock) {
            val s = sim ?: return emptyList()
            val now = System.currentTimeMillis()
            s.step((now - simTime).coerceIn(0, 1000).toDouble())
            simTime = now
            s.ram[8] = Drc.channelByte(prefs.channel.value).toByte() // the virtual robot listens on the app's channel
            s.receive(bytes)
        }
    }

    // ---- internals ----------------------------------------------------------------------

    private fun restart(t: Target): Int = synchronized(lock) {
        generation++
        closeWireLocked()
        connectJob?.cancel()
        sim = null
        target = t
        generation
    }

    private suspend fun connectLoop(gen: Int, address: String, name: String, reconnect: Boolean) {
        val max = HovisBluetooth.CONNECT_ATTEMPTS
        for (attempt in 1..max) {
            if (!isCurrent(gen)) return
            _state.value = LinkState.Connecting(name, attempt, max, reconnect)
            val s = tryOpen(address, attempt)
            if (s != null) {
                synchronized(lock) {
                    if (gen != generation) {
                        runCatching { s.close() }
                        return
                    }
                    wire = BtWire(s)
                    parser.clear()
                    readerJob = scope.launch(Dispatchers.IO) { readerLoop(gen, s) }
                }
                _state.value = LinkState.Connected(name, address)
                return
            }
            if (attempt < max) delay(RETRY_DELAY_MS)
        }
        if (isCurrent(gen)) _state.value = LinkState.Failed(name, address)
    }

    private fun tryOpen(address: String, attempt: Int): BluetoothSocket? {
        val bt = adapter ?: return null
        var s: BluetoothSocket? = null
        return try {
            runCatching { bt.cancelDiscovery() }
            val device: BluetoothDevice = bt.getRemoteDevice(address)
            // The old apps used an insecure RFCOMM socket. A secure one makes Android show the
            // pairing (PIN 0000) dialog for a module that is not paired yet, so alternate them.
            val bonded = device.bondState == BluetoothDevice.BOND_BONDED
            val secure = if (bonded) attempt % 2 == 0 else attempt % 2 == 1
            s = if (secure) device.createRfcommSocketToServiceRecord(sppUuid)
            else device.createInsecureRfcommSocketToServiceRecord(sppUuid)
            s.connect()
            s
        } catch (e: IOException) {
            runCatching { s?.close() }
            null
        } catch (e: SecurityException) {
            runCatching { s?.close() }
            null
        } catch (e: IllegalArgumentException) {
            null
        }
    }

    /** The Studio's page has this adapter open. A cable has one user, and it is not taken away while somebody works with it. */
    var inUse: (deviceName: String) -> Boolean = { false }

    /** Whether this link has the adapter, or is about to. */
    fun uses(deviceName: String): Boolean = synchronized(lock) { (target as? Target.Usb)?.key == deviceName } &&
        (_state.value is LinkState.Connected || _state.value is LinkState.Connecting)

    private suspend fun openUsb(gen: Int, adapter: UsbAdapter, baud: Int) {
        val ids = "USB ${adapter.ids} · $baud"
        fun fail(r: UsbFailure) {
            if (isCurrent(gen)) _state.value = LinkState.Failed(adapter.label, ids, LinkKind.USB, r)
        }
        if (inUse(adapter.device.deviceName)) return fail(UsbFailure.IN_USE)
        _state.value = LinkState.Connecting(adapter.label, 1, 1, reconnect = false, kind = LinkKind.USB)
        if (!usb.hasPermission(adapter.device) && !UsbSerial.requestPermission(appContext, usb, adapter.device)) return fail(UsbFailure.PERMISSION_DENIED)
        val connection = usb.openDevice(adapter.device) ?: return fail(UsbFailure.OPEN_FAILED)
        val p = adapter.driver.ports.firstOrNull() ?: run { connection.close(); return fail(UsbFailure.NO_PORT) }
        try {
            p.open(connection)
            p.setParameters(baud, 8, UsbSerialPort.STOPBITS_1, UsbSerialPort.PARITY_NONE)
            runCatching { p.dtr = true; p.rts = true }
        } catch (e: Exception) {
            runCatching { p.close() }
            return fail(UsbFailure.OPEN_FAILED)
        }
        val io = SerialInputOutputManager(p, object : SerialInputOutputManager.Listener {
            override fun onNewData(data: ByteArray) = onBytes(data)
            override fun onRunError(e: Exception) = onLinkLost(gen, UsbFailure.IO_ERROR)
        })
        synchronized(lock) {
            if (gen != generation) {
                runCatching { p.close() }
                return
            }
            parser.clear()
            wire = UsbWire(p, io, adapter.key)
        }
        io.start()
        _state.value = LinkState.Connected(adapter.label, ids, LinkKind.USB)
    }

    private fun readerLoop(gen: Int, s: BluetoothSocket) {
        val buf = ByteArray(256)
        try {
            val input = s.inputStream
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                if (n > 0) onBytes(buf.copyOf(n))
            }
        } catch (_: IOException) {
        }
        onLinkLost(gen, null)
    }

    /** Bytes from the robot: hand a reply to the request waiting for it, log the rest. */
    private fun onBytes(bytes: ByteArray) {
        val frames = synchronized(parser) { parser.feed(bytes) }
        for (f in frames) {
            val w = waiter
            if (w != null && f.isReplyTo(w.id, w.cmd) && w.reply.complete(f)) {
                if (w.log) addLog(LogEntry.Direction.RX, f.raw, rxLabel(f), LogEntry.Status.RECEIVED)
            } else {
                addLog(LogEntry.Direction.RX, f.raw, rxLabel(f), LogEntry.Status.RECEIVED)
            }
        }
    }

    private fun rxLabel(f: Herkulex.Frame): String =
        (if (f.id == Drc.ID) "DRC" else "ID ${f.id}") + " %02X ACK".format(f.cmd and Herkulex.ACK_FLAG.inv())

    private suspend fun writerLoop() {
        for (out in queue) {
            busLock.withLock {
                writeNow(out.bytes, out.label, log = true)
                delay(spacing())
            }
        }
    }

    /** Writes now (the caller holds [busLock]). */
    private suspend fun writeNow(bytes: ByteArray, label: String, log: Boolean): Boolean {
        val (w, gen) = synchronized(lock) { wire to generation }
        if (w == null) {
            if (log) addLog(LogEntry.Direction.TX, bytes, label, LogEntry.Status.NOT_CONNECTED)
            return false
        }
        return try {
            withContext(Dispatchers.IO) { w.write(bytes) }
            if (log) addLog(LogEntry.Direction.TX, bytes, label, LogEntry.Status.SENT)
            true
        } catch (e: IOException) {
            addLog(LogEntry.Direction.TX, bytes, label, LogEntry.Status.FAILED)
            onLinkLost(gen, UsbFailure.IO_ERROR)
            false
        }
    }

    /** The link died: Bluetooth reconnects if the user did not ask to disconnect; USB reports why. */
    private fun onLinkLost(gen: Int, usbReason: UsbFailure?) {
        synchronized(lock) {
            if (gen != generation) return
            generation++
            val newGen = generation
            closeWireLocked()
            when (val t = target) {
                null -> _state.value = LinkState.Idle
                is Target.Usb -> _state.value = LinkState.Failed(t.name, "USB", LinkKind.USB, usbReason ?: UsbFailure.IO_ERROR)
                is Target.Bt -> {
                    _state.value = LinkState.Connecting(t.name, 1, HovisBluetooth.CONNECT_ATTEMPTS, reconnect = true)
                    connectJob?.cancel()
                    connectJob = scope.launch(Dispatchers.IO) {
                        delay(RETRY_DELAY_MS)
                        connectLoop(newGen, t.address, t.name, reconnect = true)
                    }
                }
            }
        }
    }

    private fun isCurrent(gen: Int) = synchronized(lock) { gen == generation }

    private fun closeWireLocked() {
        readerJob?.cancel()
        readerJob = null
        wire?.close()
        wire = null
        waiter?.reply?.cancel()
        // Drop packets queued for the old connection.
        @OptIn(ExperimentalCoroutinesApi::class)
        while (!queue.isEmpty) if (queue.tryReceive().isFailure) break
    }

    private fun addLog(dir: LogEntry.Direction, bytes: ByteArray, label: String, status: LogEntry.Status) {
        val e = LogEntry(logIds.incrementAndGet(), System.currentTimeMillis(), dir, bytes, label, status)
        _log.update { (listOf(e) + it).take(MAX_LOG) }
    }

    companion object {
        private const val RETRY_DELAY_MS = 1500L
        private const val MAX_LOG = 200
        private const val USB_WRITE_TIMEOUT_MS = 200
        private const val USB_SPACING_MS = 2L
        private const val USB_TIMEOUT_MS = 150L
        private const val BT_TIMEOUT_MS = 400L
    }
}
