package io.github.tetrarobot.hovis.studio

import com.hoho.android.usbserial.driver.FtdiSerialDriver
import com.hoho.android.usbserial.driver.UsbSerialPort
import com.hoho.android.usbserial.util.SerialInputOutputManager
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/** Bytes in both directions for the Studio page: a USB-serial port or a TCP connection to a robot's computer. */
abstract class ByteStream {
    private val writer: ExecutorService = Executors.newSingleThreadExecutor()
    private val ended = AtomicBoolean(false)

    /** Set by [begin]; what arrives before that waits in the port or socket. */
    @Volatile protected var onData: (ByteArray) -> Unit = {}
    @Volatile private var onClosed: (String) -> Unit = {}

    /** Starts reading. [closed] is called at most once, and never after [close]. */
    fun begin(data: (ByteArray) -> Unit, closed: (String) -> Unit) {
        onData = data
        onClosed = closed
        startReading()
    }

    /** Writes in the order of the calls; [done] gets null, or what went wrong. */
    fun write(bytes: ByteArray, done: (Exception?) -> Unit) {
        try {
            writer.execute {
                val error = try {
                    put(bytes)
                    null
                } catch (e: Exception) {
                    e
                }
                done(error)
            }
        } catch (e: java.util.concurrent.RejectedExecutionException) {
            done(IOException("closed", e))
        }
    }

    /** The other side went away. */
    protected fun lost(reason: String) {
        if (!ended.compareAndSet(false, true)) return
        release()
        onClosed(reason)
    }

    /** The page is done with it. What was written before still goes out. */
    fun close() {
        if (!ended.compareAndSet(false, true)) return
        writer.execute { runCatching { shut() } }
        writer.shutdown()
    }

    private fun release() {
        writer.shutdown()
        runCatching { shut() }
    }

    protected abstract fun startReading()
    protected abstract fun put(bytes: ByteArray)
    protected abstract fun shut()
}

/** An open port of a USB-serial adapter. [deviceName] tells which adapter was pulled out. */
class SerialStream(private val port: UsbSerialPort, private val baud: Int, val deviceName: String) : ByteStream() {
    private val io = SerialInputOutputManager(port, object : SerialInputOutputManager.Listener {
        override fun onNewData(data: ByteArray) = onData(data)
        override fun onRunError(e: Exception) = lost("io_error")
    })

    init {
        // FTDI adapters hold short answers back for 16 ms; a servo is asked for its state many times a second.
        (port as? FtdiSerialDriver.FtdiSerialPort)?.let { runCatching { it.setLatencyTimer(1) } }
    }

    fun unplugged() = lost("unplugged")

    override fun startReading() = io.start()

    override fun put(bytes: ByteArray) {
        port.write(bytes, WRITE_TIMEOUT_MS)
        // The adapter still has the bytes. Whoever waits for them (or closes the port next) needs them on the wire.
        Thread.sleep((bytes.size * 10_000L + baud - 1) / baud)
    }

    override fun shut() {
        runCatching { io.stop() }
        port.close()
    }

    private companion object {
        const val WRITE_TIMEOUT_MS = 2000
    }
}

/** A connection to rosbridge on a robot's computer. The page speaks WebSocket over it itself. */
class TcpStream(private val socket: Socket) : ByteStream() {
    override fun startReading() {
        thread(name = "studio-tcp", isDaemon = true) {
            val buffer = ByteArray(64 * 1024)
            try {
                val input = socket.getInputStream()
                while (true) {
                    val n = input.read(buffer)
                    if (n < 0) break
                    onData(buffer.copyOf(n))
                }
            } catch (_: IOException) {
                // told below
            }
            lost("closed")
        }
    }

    override fun put(bytes: ByteArray) {
        socket.getOutputStream().run {
            write(bytes)
            flush()
        }
    }

    override fun shut() = socket.close()

    companion object {
        private const val CONNECT_TIMEOUT_MS = 5000

        fun connect(host: String, port: Int): TcpStream {
            val socket = Socket()
            try {
                socket.connect(InetSocketAddress(host, port), CONNECT_TIMEOUT_MS)
                socket.tcpNoDelay = true
            } catch (e: Exception) {
                runCatching { socket.close() }
                throw e
            }
            return TcpStream(socket)
        }
    }
}
