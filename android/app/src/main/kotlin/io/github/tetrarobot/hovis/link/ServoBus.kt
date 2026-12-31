package io.github.tetrarobot.hovis.link

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.os.Build
import androidx.core.content.ContextCompat
import com.hoho.android.usbserial.driver.UsbSerialPort
import com.hoho.android.usbserial.util.SerialInputOutputManager
import io.github.tetrarobot.hovis.link.UsbSerial.usbDevice
import io.github.tetrarobot.hovis.protocol.Herkulex
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.IOException
import java.util.concurrent.atomic.AtomicLong

sealed interface BusState {
    data object Closed : BusState
    data class Opening(val label: String) : BusState
    data class Open(val label: String, val baud: Int) : BusState
    data class Failed(val reason: Reason, val detail: String? = null) : BusState

    enum class Reason { PERMISSION_DENIED, OPEN_FAILED, NO_PORT, UNPLUGGED, IO_ERROR, IN_USE }
}

/** Snapshot of one servo's live RAM status (addresses 48..65). */
data class ServoStatus(
    val statusError: Int,
    val statusDetail: Int,
    val torque: Int,
    val led: Int,
    val voltageRaw: Int,
    val temperature: Int,
    val calPosition: Int,
    val absPosition: Int,
    val pwm: Int,
)

/**
 * Wired link to a HerkuleX servo bus through a USB-serial adapter (USB OTG).
 *
 * Every transaction (send, or send + wait for the ACK) holds [busLock], so a reply is never
 * matched to the wrong request. Received bytes are cut into frames by [Herkulex.Parser].
 */
class ServoBus(context: Context) {
    private val appContext = context.applicationContext
    private val usb = appContext.getSystemService(Context.USB_SERVICE) as UsbManager
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private val _state = MutableStateFlow<BusState>(BusState.Closed)
    val state: StateFlow<BusState> = _state.asStateFlow()

    private val _log = MutableStateFlow<List<LogEntry>>(emptyList())
    /** Newest first. */
    val log: StateFlow<List<LogEntry>> = _log.asStateFlow()
    private val logIds = AtomicLong()

    private val busLock = Mutex()
    private val frames = Channel<Herkulex.Frame>(Channel.UNLIMITED)
    private val parser = Herkulex.Parser()

    private var port: UsbSerialPort? = null
    private var io: SerialInputOutputManager? = null
    private var openDevice: UsbDevice? = null

    init {
        val filter = IntentFilter(UsbManager.ACTION_USB_DEVICE_DETACHED)
        ContextCompat.registerReceiver(appContext, object : BroadcastReceiver() {
            override fun onReceive(c: Context, intent: Intent) {
                val dev = intent.usbDevice() ?: return
                if (dev.deviceName == openDevice?.deviceName) closePort(BusState.Failed(BusState.Reason.UNPLUGGED))
            }
        }, filter, ContextCompat.RECEIVER_EXPORTED) // system broadcast
    }

    /** USB-serial adapters plugged in right now. */
    fun adapters(): List<UsbAdapter> = UsbSerial.adapters(usb)

    // ---- open / close --------------------------------------------------------------------

    /** The Studio's page has this adapter open, see RobotLink.inUse. */
    var inUse: (deviceName: String) -> Boolean = { false }

    fun uses(deviceName: String): Boolean = openDevice?.deviceName == deviceName

    fun open(adapter: UsbAdapter, baud: Int) {
        closePort(BusState.Closed)
        if (inUse(adapter.device.deviceName)) {
            _state.value = BusState.Failed(BusState.Reason.IN_USE)
            return
        }
        _state.value = BusState.Opening(adapter.label)
        scope.launch {
            if (!usb.hasPermission(adapter.device) && !UsbSerial.requestPermission(appContext, usb, adapter.device)) {
                _state.value = BusState.Failed(BusState.Reason.PERMISSION_DENIED)
                return@launch
            }
            val connection = usb.openDevice(adapter.device)
            if (connection == null) {
                _state.value = BusState.Failed(BusState.Reason.OPEN_FAILED)
                return@launch
            }
            val p = adapter.driver.ports.firstOrNull()
            if (p == null) {
                connection.close()
                _state.value = BusState.Failed(BusState.Reason.NO_PORT)
                return@launch
            }
            try {
                p.open(connection)
                p.setParameters(baud, 8, UsbSerialPort.STOPBITS_1, UsbSerialPort.PARITY_NONE)
                runCatching { p.dtr = true; p.rts = true }
            } catch (e: Exception) {
                runCatching { p.close() }
                _state.value = BusState.Failed(BusState.Reason.OPEN_FAILED, e.message)
                return@launch
            }
            parser.clear()
            drainFrames()
            val manager = SerialInputOutputManager(p, object : SerialInputOutputManager.Listener {
                override fun onNewData(data: ByteArray) {
                    for (f in parser.feed(data)) {
                        frames.trySend(f)
                    }
                }

                override fun onRunError(e: Exception) {
                    if (port === p) closePort(BusState.Failed(BusState.Reason.IO_ERROR, e.message))
                }
            })
            synchronized(this@ServoBus) {
                port = p
                io = manager
                openDevice = adapter.device
            }
            manager.start()
            _state.value = BusState.Open(adapter.label, baud)
        }
    }

    fun close() = closePort(BusState.Closed)

    private fun closePort(next: BusState) {
        val (p, m) = synchronized(this) {
            val pair = port to io
            port = null
            io = null
            openDevice = null
            pair
        }
        runCatching { m?.stop() }
        runCatching { p?.close() }
        _state.value = next
    }

    // ---- transactions --------------------------------------------------------------------

    /** Sends a packet that gets no reply. Returns false when the bus is closed or the write failed. */
    suspend fun send(packet: ByteArray, label: String, log: Boolean = true): Boolean =
        busLock.withLock { write(packet, label, log) }

    /**
     * Sends [packet] and waits for the ACK of [cmd] from servo [id].
     * Returns null on timeout (the servo is not there, or the baud rate is wrong).
     */
    suspend fun request(packet: ByteArray, id: Int, cmd: Int, label: String, timeoutMs: Long = 100, log: Boolean = true): Herkulex.Frame? =
        busLock.withLock {
            drainFrames() // drop stale replies
            if (!write(packet, label, log)) return@withLock null
            val reply = withTimeoutOrNull(timeoutMs) {
                var f = frames.receive()
                while (!f.isReplyTo(id, cmd)) {
                    // Someone else's frame (or our own echo on a half-duplex adapter): show it, keep waiting.
                    if (log) addLog(LogEntry.Direction.RX, f.raw, Herkulex.commandName(f.cmd), LogEntry.Status.RECEIVED)
                    f = frames.receive()
                }
                f
            }
            if (log) {
                if (reply != null) addLog(LogEntry.Direction.RX, reply.raw, "${Herkulex.commandName(reply.cmd)} ← ${reply.id}", LogEntry.Status.RECEIVED)
                else addLog(LogEntry.Direction.RX, ByteArray(0), "$label: no reply", LogEntry.Status.FAILED)
            }
            reply
        }

    /** Throws away frames nobody is waiting for. */
    private fun drainFrames() {
        while (frames.tryReceive().isSuccess) {
            // discard
        }
    }

    private suspend fun write(packet: ByteArray, label: String, log: Boolean): Boolean {
        val p = synchronized(this) { port }
        if (p == null) {
            if (log) addLog(LogEntry.Direction.TX, packet, label, LogEntry.Status.NOT_CONNECTED)
            return false
        }
        return try {
            withContext(Dispatchers.IO) { p.write(packet, WRITE_TIMEOUT_MS) }
            if (log) addLog(LogEntry.Direction.TX, packet, label, LogEntry.Status.SENT)
            true
        } catch (e: IOException) {
            if (log) addLog(LogEntry.Direction.TX, packet, label, LogEntry.Status.FAILED)
            false
        }
    }

    // ---- servo helpers -------------------------------------------------------------------

    suspend fun ping(id: Int, timeoutMs: Long = 50, log: Boolean = false): Boolean =
        request(Herkulex.stat(id), id, Herkulex.CMD_STAT, "STAT → $id", timeoutMs, log) != null

    suspend fun readRam(id: Int, addr: Int, length: Int, log: Boolean = true): ByteArray? =
        request(Herkulex.ramRead(id, addr, length), id, Herkulex.CMD_RAM_READ, "RAM_READ $addr+$length → $id", log = log)
            ?.registerBytes()?.takeIf { it.size == length }

    suspend fun readEep(id: Int, addr: Int, length: Int, log: Boolean = true): ByteArray? =
        request(Herkulex.eepRead(id, addr, length), id, Herkulex.CMD_EEP_READ, "EEP_READ $addr+$length → $id", log = log)
            ?.registerBytes()?.takeIf { it.size == length }

    /** Reads EEP 0..1; null if the servo did not answer or the model is unknown. */
    suspend fun detectModel(id: Int): Herkulex.Model? {
        val raw = readEep(id, Herkulex.EEP_MODEL, 2) ?: return null
        return Herkulex.modelFromEep(raw[0].u(), raw[1].u())
    }

    suspend fun readStatus(id: Int, log: Boolean = true): ServoStatus? {
        val r = readRam(id, Herkulex.RAM_STATUS_ERROR, STATUS_LENGTH, log) ?: return null
        fun at(addr: Int) = r[addr - Herkulex.RAM_STATUS_ERROR].u()
        fun word(addr: Int) = at(addr) or (at(addr + 1) shl 8)
        val pwm = word(Herkulex.RAM_PWM).let { if (it and 0x8000 != 0) it - 0x10000 else it }
        return ServoStatus(
            statusError = at(Herkulex.RAM_STATUS_ERROR),
            statusDetail = at(Herkulex.RAM_STATUS_DETAIL),
            torque = at(Herkulex.RAM_TORQUE),
            led = at(Herkulex.RAM_LED),
            voltageRaw = at(Herkulex.RAM_VOLTAGE),
            temperature = at(Herkulex.RAM_TEMPERATURE),
            calPosition = word(Herkulex.RAM_CAL_POSITION),
            absPosition = word(Herkulex.RAM_ABS_POSITION),
            pwm = pwm,
        )
    }

    fun clearLog() {
        _log.value = emptyList()
    }

    private fun addLog(dir: LogEntry.Direction, bytes: ByteArray, label: String, status: LogEntry.Status) {
        val e = LogEntry(logIds.incrementAndGet(), System.currentTimeMillis(), dir, bytes, label, status)
        _log.update { (listOf(e) + it).take(MAX_LOG) }
    }

    companion object {
        private const val WRITE_TIMEOUT_MS = 200
        private const val MAX_LOG = 300
        /** RAM 48 (Status Error) .. 65 (PWM high byte). */
        private const val STATUS_LENGTH = 18

        private fun Byte.u() = toInt() and 0xFF
    }
}
