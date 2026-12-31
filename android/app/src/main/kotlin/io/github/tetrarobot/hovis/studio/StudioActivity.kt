package io.github.tetrarobot.hovis.studio

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.hardware.usb.UsbManager
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.lifecycleScope
import com.hoho.android.usbserial.driver.UsbSerialPort
import io.github.tetrarobot.hovis.HovisApplication
import io.github.tetrarobot.hovis.MainActivity
import io.github.tetrarobot.hovis.R
import io.github.tetrarobot.hovis.link.LinkKind
import io.github.tetrarobot.hovis.link.LinkState
import io.github.tetrarobot.hovis.link.UsbSerial
import io.github.tetrarobot.hovis.link.UsbSerial.usbDevice
import io.github.tetrarobot.hovis.update.Updater
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/**
 * The desktop app's screens and services in a WebView: playground, Studio, joint control, fleet. They are the
 * same files (scripts/android-bundle.js packs them into the assets); this activity gives them what Electron and
 * Node give on a computer: files, file windows, USB-serial ports and connections to robots on the Wi-Fi.
 */
class StudioActivity : ComponentActivity() {
    private lateinit var webView: WebView
    private lateinit var files: StudioFiles
    private lateinit var bridge: StudioBridge
    private val app get() = application as HovisApplication
    private val usb by lazy { getSystemService(Context.USB_SERVICE) as UsbManager }

    /** The one file window that can be open, and who waits for its answer. */
    private var waitingForFile: ((List<Uri>) -> Unit)? = null
    private val openOne = registerForActivityResult(ActivityResultContracts.OpenDocument()) { chosen(listOfNotNull(it)) }
    private val openMany = registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { chosen(it) }
    private val openTree = registerForActivityResult(ActivityResultContracts.OpenDocumentTree()) { chosen(listOfNotNull(it)) }
    private val create = registerForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { chosen(listOfNotNull(it)) }

    private val detached = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            intent.usbDevice()?.let { bridge.unplugged(it.deviceName) }
        }
    }

    @SuppressLint("SetJavaScriptEnabled") // only pages from our own assets, see serve()
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        // A USB cable has one user. The remote's Bluetooth link does not get in the way and stays.
        app.servoBus.close()
        (app.link.state.value as? LinkState.Connected)?.let { if (it.kind == LinkKind.USB) app.link.disconnect() }

        webView = WebView(this).apply {
            setBackgroundColor(Color.WHITE)
            overScrollMode = View.OVER_SCROLL_NEVER
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.textZoom = 100 // the page has its own sizes; bigger letters would push buttons out of sight
            webViewClient = Client()
            webChromeClient = WebChromeClient() // without one, "delete all blocks?" is answered no and nobody sees the question
        }
        val frame = FrameLayout(this).apply {
            setBackgroundColor(Color.WHITE)
            addView(webView)
        }
        setContentView(frame)
        ViewCompat.setOnApplyWindowInsetsListener(frame) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }

        files = StudioFiles(this)
        bridge = StudioBridge(webView, files, app.updater.currentVersion, onCall = ::onCall, onStreams = ::onStreams)
        webView.addJavascriptInterface(bridge, "HovisNative")
        ContextCompat.registerReceiver(this, detached, IntentFilter(UsbManager.ACTION_USB_DEVICE_DETACHED), ContextCompat.RECEIVER_EXPORTED) // system broadcast
        onBackPressedDispatcher.addCallback(this) { bridge.event("back") }

        if (chromeVersion() < MIN_CHROME) tooOld() else webView.loadUrl(START + intent.getStringExtra(EXTRA_PLACE).orEmpty())
    }

    override fun onPause() {
        super.onPause()
        bridge.event("pause")
    }

    override fun onDestroy() {
        bridge.close()
        unregisterReceiver(detached)
        (webView.parent as? FrameLayout)?.removeView(webView)
        webView.destroy()
        super.onDestroy()
    }

    /** The page's styles need a WebView of the end of 2023 or newer. It is an app of its own, updated by the Play Store. */
    private fun chromeVersion(): Int =
        Regex("""Chrome/(\d+)""").find(webView.settings.userAgentString)?.groupValues?.get(1)?.toIntOrNull() ?: 0

    private fun tooOld() {
        AlertDialog.Builder(this)
            .setTitle(R.string.studio_old_webview_title)
            .setMessage(R.string.studio_old_webview_body)
            .setPositiveButton(android.R.string.ok) { _, _ -> finish() }
            .setOnCancelListener { finish() }
            .show()
    }

    // ---- the page --------------------------------------------------------------------------

    private inner class Client : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse = serve(request.url)

        /** The Studio never leaves its own page: links open in the browser. */
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (request.url.host == HOST) return false
            openOutside(request.url.toString())
            return true
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            Toast.makeText(this@StudioActivity, R.string.studio_crashed, Toast.LENGTH_LONG).show()
            finish()
            return true // or Android would end the whole app
        }
    }

    /** Everything comes from the assets; nothing is ever loaded from the network. */
    private fun serve(url: Uri): WebResourceResponse {
        val path = url.path.orEmpty().trimStart('/')
        if (url.host == HOST && !path.split('/').contains("..")) {
            try {
                val type = TYPES[path.substringAfterLast('.', "")] ?: "application/octet-stream"
                val text = type.startsWith("text/") || type == "application/json" || type == "image/svg+xml"
                return WebResourceResponse(type, if (text) "utf-8" else null, assets.open("studio/$path"))
            } catch (_: IOException) {
                // not there
            }
        }
        return WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), "".byteInputStream())
    }

    private fun openOutside(url: String): Boolean {
        val uri = Uri.parse(url)
        if (uri.scheme != "https" && uri.scheme != "http") return false
        return try {
            startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
            true
        } catch (_: ActivityNotFoundException) {
            false
        }
    }

    /** A robot at work must not lose its phone because the screen goes dark. */
    private fun onStreams(open: Int) = runOnUiThread {
        if (open > 0) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    // ---- what the page asks for ------------------------------------------------------------

    private fun onCall(token: Int, method: String, args: JSONObject) {
        lifecycleScope.launch {
            try {
                when (method) {
                    // These wait for the user, and answer when the window closes.
                    "openFiles" -> openFiles(token, args)
                    "saveFile" -> askFor({ create.launch(args.getString("name")) }) { uris ->
                        bridge.answer(token, uris.firstOrNull()?.let { files.admit(it, args.getString("name")) })
                    }
                    "pickFolder" -> askFor({ openTree.launch(null) }) { uris -> importFolder(token, uris.firstOrNull()) }
                    "ask" -> ask(token, args)
                    else -> bridge.answer(token, work(method, args))
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                bridge.refuse(token, e)
            }
        }
    }

    private suspend fun work(method: String, args: JSONObject): Any? = when (method) {
        "serialList" -> withContext(Dispatchers.IO) { serialList() }
        "serialOpen" -> bridge.admit(serialOpen(args.getString("key"), args.getInt("baud")))
        "tcpOpen" -> bridge.admit(
            withContext(Dispatchers.IO) {
                try {
                    TcpStream.connect(args.getString("host"), args.getInt("port"))
                } catch (e: Exception) {
                    throw StudioError("unreachable", e.message ?: "unreachable")
                }
            },
        )
        "openExternal" -> openOutside(args.getString("url"))
        "latestRelease" -> withContext(Dispatchers.IO) { latestRelease() }
        "openUpdates" -> {
            app.updater.check(manual = true)
            // To the front, not instead of this screen: motions that are not saved stay where they are.
            startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
            null
        }
        "finish" -> {
            finish()
            null
        }
        else -> throw StudioError("unknown_method", method)
    }

    private fun serialList() = JSONArray(
        UsbSerial.adapters(usb).flatMap { adapter ->
            adapter.driver.ports.map { port ->
                JSONObject()
                    .put("key", "${adapter.key}#${port.portNumber}")
                    .put("driver", adapter.driver.javaClass.simpleName.removeSuffix("SerialDriver"))
                    .put("vendorId", "%04x".format(adapter.device.vendorId))
                    .put("productId", "%04x".format(adapter.device.productId))
            }
        },
    )

    /** The words "File not found", "Permission denied" and "busy" are what core/servo/serial-bus.js looks for. */
    private suspend fun serialOpen(key: String, baud: Int): SerialStream {
        val adapter = UsbSerial.adapters(usb).find { key.substringBeforeLast('#') == it.key }
        val port = adapter?.driver?.ports?.find { it.portNumber.toString() == key.substringAfterLast('#') }
            ?: throw StudioError("not_found", "File not found: $key")
        if (!usb.hasPermission(adapter.device) && !UsbSerial.requestPermission(this, usb, adapter.device)) {
            throw StudioError("permission", "Permission denied")
        }
        return withContext(Dispatchers.IO) {
            val connection = usb.openDevice(adapter.device) ?: throw StudioError("busy", "Resource busy")
            try {
                port.open(connection)
                port.setParameters(baud, 8, UsbSerialPort.STOPBITS_1, UsbSerialPort.PARITY_NONE)
                runCatching {
                    port.dtr = true
                    port.rts = true
                }
            } catch (e: Exception) {
                runCatching { port.close() }
                runCatching { connection.close() }
                throw StudioError("open", e.message ?: "cannot open")
            }
            SerialStream(port, baud, adapter.device.deviceName)
        }
    }

    private fun latestRelease(): JSONObject {
        val connection = URL(Updater.LATEST_API).openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = 15_000
            connection.readTimeout = 30_000
            connection.setRequestProperty("Accept", "application/vnd.github+json")
            connection.setRequestProperty("User-Agent", "hovis-studio-android")
            val status = connection.responseCode
            val body = if (status == 200) connection.inputStream.bufferedReader().use { it.readText() } else ""
            return JSONObject().put("status", status).put("body", body)
        } catch (e: IOException) {
            throw StudioError("update_check", e.message ?: "no network")
        } finally {
            connection.disconnect()
        }
    }

    // ---- file windows ----------------------------------------------------------------------

    private fun askFor(open: () -> Unit, then: (List<Uri>) -> Unit) {
        waitingForFile?.invoke(emptyList()) // an older question that never got an answer
        waitingForFile = then
        try {
            open()
        } catch (e: ActivityNotFoundException) {
            waitingForFile = null
            throw StudioError("no_file_window", getString(R.string.studio_no_file_window))
        }
    }

    private fun chosen(uris: List<Uri>) {
        val then = waitingForFile
        waitingForFile = null
        then?.invoke(uris)
    }

    /** Dances that came with the app are in its own folder, where Android's file window does not look: they are offered in a list first. */
    private fun openFiles(token: Int, args: JSONObject) {
        val extensions = args.getJSONArray("extensions").let { a -> List(a.length()) { a.getString(it) } }
        val offered = files.offered(args.getString("folder"), extensions)
        val fromPhone = {
            askFor({ if (args.getBoolean("multi")) openMany.launch(arrayOf("*/*")) else openOne.launch(arrayOf("*/*")) }) { uris ->
                bridge.answer(token, JSONArray(uris.map { files.admit(it, "file") }))
            }
        }
        if (offered.isEmpty()) return fromPhone()
        AlertDialog.Builder(this)
            .setTitle(R.string.studio_open_title)
            .setItems(offered.map { it.nameWithoutExtension }.toTypedArray()) { _, i -> bridge.answer(token, JSONArray(listOf(offered[i].path))) }
            .setNeutralButton(R.string.studio_open_phone) { _, _ ->
                try {
                    fromPhone()
                } catch (e: StudioError) {
                    bridge.refuse(token, e)
                }
            }
            .setNegativeButton(android.R.string.cancel) { d, _ -> d.cancel() }
            .setOnCancelListener { bridge.answer(token, JSONArray()) }
            .show()
    }

    private fun importFolder(token: Int, tree: Uri?) {
        if (tree == null) return bridge.answer(token, null)
        val wait = AlertDialog.Builder(this).setMessage(R.string.studio_importing).setCancelable(false).show()
        lifecycleScope.launch {
            try {
                val folder: File? = withContext(Dispatchers.IO) { files.import(tree) }
                if (folder == null) Toast.makeText(this@StudioActivity, R.string.studio_import_nothing, Toast.LENGTH_LONG).show()
                bridge.answer(token, folder?.path)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                bridge.refuse(token, e)
            } finally {
                wait.dismiss()
            }
        }
    }

    private fun ask(token: Int, args: JSONObject) {
        AlertDialog.Builder(this)
            .setTitle(args.getString("message"))
            .setMessage(args.getString("detail"))
            .setPositiveButton(args.getString("stay")) { d, _ -> d.cancel() }
            .setNegativeButton(args.getString("leave")) { _, _ -> bridge.answer(token, true) }
            .setOnCancelListener { bridge.answer(token, false) }
            .show()
    }

    companion object {
        /** Where to begin, e.g. "#studio/motion". */
        const val EXTRA_PLACE = "place"
        private const val HOST = "studio.hovis.invalid"
        private const val START = "https://$HOST/src/renderer/index.html"
        /** CSS nesting, which every style sheet of the page uses. */
        private const val MIN_CHROME = 120

        /** A module script with a wrong type does not run. */
        private val TYPES = mapOf(
            "html" to "text/html", "css" to "text/css", "js" to "text/javascript", "json" to "application/json",
            "svg" to "image/svg+xml", "png" to "image/png", "jpg" to "image/jpeg", "gif" to "image/gif",
            "webp" to "image/webp", "cur" to "image/x-icon", "mp3" to "audio/mpeg", "wav" to "audio/wav", "ogg" to "audio/ogg",
            "woff2" to "font/woff2", "yaml" to "text/plain", "stl" to "model/stl",
        )

        fun open(context: Context, place: String = "") {
            context.startActivity(
                Intent(context, StudioActivity::class.java).putExtra(EXTRA_PLACE, place).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT),
            )
        }
    }
}
