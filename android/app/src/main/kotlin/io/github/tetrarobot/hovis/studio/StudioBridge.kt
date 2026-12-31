package io.github.tetrarobot.hovis.studio

import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

/** Goes back to the page with a [code] it has words for. */
class StudioError(val code: String, message: String) : Exception(message)

/**
 * `window.HovisNative` of the Studio page; src/android/native.js describes both directions.
 * WebView calls these methods on a thread of its own, never on the main thread.
 */
class StudioBridge(
    private val webView: WebView,
    private val files: StudioFiles,
    private val version: String,
    /** Answers `call(...)`: starts the work and later calls [answer] or [refuse] once. */
    private val onCall: (token: Int, method: String, args: JSONObject) -> Unit,
    /** How many streams are open now. */
    private val onStreams: (Int) -> Unit,
) {
    private val streams = ConcurrentHashMap<Int, ByteStream>()
    private val ids = AtomicInteger()
    @Volatile private var gone = false

    // ---- called by the page ----------------------------------------------------------------

    @JavascriptInterface
    fun info(): String = JSONObject().put("version", version).put("folders", files.folders()).toString()

    @JavascriptInterface
    fun fsRead(name: String): String = files.read(name)

    @JavascriptInterface
    fun fsWrite(name: String, base64: String): String = files.write(name, base64)

    @JavascriptInterface
    fun fsStat(name: String): String = files.stat(name)

    @JavascriptInterface
    fun fsList(name: String): String = files.list(name)

    @JavascriptInterface
    fun fsMkdir(name: String): String = files.mkdir(name)

    @JavascriptInterface
    fun fsRename(from: String, to: String): String = files.rename(from, to)

    @JavascriptInterface
    fun fsRemove(name: String): String = files.remove(name)

    @JavascriptInterface
    fun fsRealpath(name: String): String = files.realpath(name)

    @JavascriptInterface
    fun call(token: Int, method: String, json: String) = onCall(token, method, JSONObject(json))

    @JavascriptInterface
    fun streamStart(id: Int) {
        val stream = streams[id] ?: return
        stream.begin(
            data = { event("stream", JSONObject().put("id", id).put("data", Base64.encodeToString(it, Base64.NO_WRAP))) },
            closed = { reason ->
                forget(id)
                event("stream", JSONObject().put("id", id).put("closed", reason))
            },
        )
    }

    @JavascriptInterface
    fun streamWrite(id: Int, base64: String, token: Int) {
        val stream = streams[id] ?: return refuse(token, StudioError("closed", "closed"))
        stream.write(Base64.decode(base64, Base64.DEFAULT)) { error ->
            if (error == null) answer(token, null) else refuse(token, error)
        }
    }

    @JavascriptInterface
    fun streamClose(id: Int) {
        streams[id]?.close()
        forget(id)
    }

    // ---- called by the app -----------------------------------------------------------------

    /** Takes over an open [stream]; the page starts it with streamStart. */
    fun admit(stream: ByteStream): JSONObject {
        val id = ids.incrementAndGet()
        streams[id] = stream
        onStreams(streams.size)
        if (gone) streamClose(id)
        return JSONObject().put("id", id)
    }

    private fun forget(id: Int) {
        streams.remove(id)
        onStreams(streams.size)
    }

    /** Whether the page has this adapter open. */
    fun uses(deviceName: String): Boolean = streams.values.any { it is SerialStream && it.deviceName == deviceName }

    /** The adapter with this device name was pulled out. */
    fun unplugged(deviceName: String) =
        streams.values.filterIsInstance<SerialStream>().filter { it.deviceName == deviceName }.forEach { it.unplugged() }

    /** [value]: null, Boolean, String, JSONObject or JSONArray. */
    fun answer(token: Int, value: Any?) = run("reply($token, true, ${literal(value)})")

    fun refuse(token: Int, error: Exception) {
        val code = (error as? StudioError)?.code ?: "error"
        run("reply($token, false, ${JSONObject().put("code", code).put("message", error.message ?: error.javaClass.simpleName)})")
    }

    fun event(name: String, payload: JSONObject = JSONObject()) = run("event(${JSONObject.quote(name)}, $payload)")

    private fun literal(value: Any?): String = when (value) {
        null -> "null"
        is String -> JSONObject.quote(value)
        else -> value.toString()
    }

    /** In the order of the calls: all of them go through the queue of the main thread. */
    private fun run(call: String) {
        if (gone) return
        webView.post { if (!gone) webView.evaluateJavascript("window.HovisNativeHost && window.HovisNativeHost.$call", null) }
    }

    /** Lets go of every port and connection; the page hears nothing more. */
    fun close() {
        gone = true
        streams.values.forEach { it.close() }
        streams.clear()
    }
}
