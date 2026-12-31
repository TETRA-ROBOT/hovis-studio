package io.github.tetrarobot.hovis.update

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import io.github.tetrarobot.hovis.data.Prefs
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/** One GitHub release that carries an APK. */
data class Release(
    val version: String,
    val pageUrl: String,
    val apkName: String,
    val apkUrl: String,
    val apkSize: Long,
)

sealed interface UpdateState {
    /** Nothing to show. */
    data object Idle : UpdateState
    data object Checking : UpdateState
    /** Only after a check the user asked for. */
    data class UpToDate(val current: String) : UpdateState
    data class Available(val release: Release, val current: String) : UpdateState
    data class Downloading(val release: Release, val done: Long, val total: Long) : UpdateState
    /**
     * The APK is on the phone. [sameKey] is false when it is signed with a different key than this app,
     * so Android will refuse to install it over this one; null when that could not be read.
     */
    data class Ready(val release: Release, val file: File, val sameKey: Boolean?) : UpdateState
    data class Failed(val reason: Reason, val release: Release?) : UpdateState

    enum class Reason { NETWORK, NO_APK, BAD_APK }
}

/**
 * Looks for a newer release on GitHub, downloads its APK into the cache and hands it to the
 * Android package installer. The user confirms every install in the system dialog.
 */
class Updater(private val context: Context, private val prefs: Prefs, private val scope: CoroutineScope) {
    private val _state = MutableStateFlow<UpdateState>(UpdateState.Idle)
    val state: StateFlow<UpdateState> = _state.asStateFlow()

    private var job: Job? = null
    private val dir get() = File(context.cacheDir, "updates")

    val currentVersion: String by lazy { ownInfo()?.versionName ?: "?" }

    /** The automatic check on start: at most every [AUTO_INTERVAL_MS], silent unless there is something new. */
    fun autoCheck() {
        if (!prefs.autoUpdate.value) return
        if (System.currentTimeMillis() - prefs.lastUpdateCheck < AUTO_INTERVAL_MS) return
        check(manual = false)
    }

    /** [install]: the user wants the new version already, so its download begins at once. */
    fun check(manual: Boolean, install: Boolean = false) {
        if (job?.isActive == true) return
        if (manual) _state.value = UpdateState.Checking
        job = scope.launch(Dispatchers.IO) {
            val release = try {
                fetchLatest()
            } catch (e: IOException) {
                _state.value = if (manual) UpdateState.Failed(UpdateState.Reason.NETWORK, null) else UpdateState.Idle
                return@launch
            } catch (e: org.json.JSONException) {
                _state.value = if (manual) UpdateState.Failed(UpdateState.Reason.NETWORK, null) else UpdateState.Idle
                return@launch
            }
            prefs.setLastUpdateCheck(System.currentTimeMillis())
            _state.value = when {
                release == null -> if (manual) UpdateState.Failed(UpdateState.Reason.NO_APK, null) else UpdateState.Idle
                !AppVersion.isNewer(release.version, currentVersion) ->
                    if (manual) UpdateState.UpToDate(currentVersion) else UpdateState.Idle
                !manual && prefs.skippedVersion == release.version -> UpdateState.Idle
                else -> UpdateState.Available(release, currentVersion)
            }
            if (install && release != null && _state.value is UpdateState.Available) fetch(release)
        }
    }

    fun download(release: Release) {
        if (job?.isActive == true) return
        job = scope.launch(Dispatchers.IO) { fetch(release) }
    }

    private suspend fun fetch(release: Release) = withContext(Dispatchers.IO) {
        _state.value = UpdateState.Downloading(release, 0, release.apkSize)
        val file = File(dir, release.apkName)
        try {
            dir.mkdirs()
            dir.listFiles()?.forEach { if (it != file) it.delete() }
            val part = File(dir, release.apkName + ".part")
            open(release.apkUrl).useStream { conn ->
                val total = conn.contentLengthLong.takeIf { it > 0 } ?: release.apkSize
                conn.inputStream.use { input ->
                    part.outputStream().use { out ->
                        val buf = ByteArray(64 * 1024)
                        var done = 0L
                        var shown = 0L
                        while (true) {
                            ensureActive()
                            val n = input.read(buf)
                            if (n < 0) break
                            out.write(buf, 0, n)
                            done += n
                            if (done - shown >= 128 * 1024) {
                                shown = done
                                _state.value = UpdateState.Downloading(release, done, total)
                            }
                        }
                    }
                }
            }
            if (!part.renameTo(file)) throw IOException("rename")
        } catch (e: IOException) {
            _state.value = UpdateState.Failed(UpdateState.Reason.NETWORK, release)
            return@withContext
        }
        val info = archiveInfo(file)
        if (info == null || info.packageName != context.packageName || versionCode(info) <= versionCode(ownInfo())) {
            file.delete()
            _state.value = UpdateState.Failed(UpdateState.Reason.BAD_APK, release)
            return@withContext
        }
        val mine = signers(ownInfo())
        val theirs = signers(info)
        val sameKey = if (mine.isEmpty() || theirs.isEmpty()) null else mine == theirs
        _state.value = UpdateState.Ready(release, file, sameKey)
    }

    /**
     * Opens the system installer for a downloaded APK. Returns false when Android first needs
     * the user to let this app install apps; the settings page for that is opened instead.
     */
    fun install(file: File): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
            context.startActivity(
                Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
            return false
        }
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.updates", file)
        context.startActivity(
            Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, APK_MIME)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        return true
    }

    fun skip(release: Release) {
        prefs.setSkippedVersion(release.version)
        dismiss()
    }

    fun dismiss() {
        job?.cancel()
        job = null
        _state.value = UpdateState.Idle
    }

    private fun fetchLatest(): Release? = open(LATEST_API).useStream { conn ->
        val json = JSONObject(conn.inputStream.bufferedReader().readText())
        val tag = json.getString("tag_name")
        val assets = json.optJSONArray("assets") ?: return@useStream null
        val apk = (0 until assets.length()).map { assets.getJSONObject(it) }
            .firstOrNull { it.optString("name").endsWith(".apk") } ?: return@useStream null
        Release(
            version = tag.removePrefix("v").removePrefix("V"),
            pageUrl = json.optString("html_url", RELEASES_PAGE),
            apkName = apk.getString("name").replace(Regex("[^A-Za-z0-9._-]"), "_"),
            apkUrl = apk.getString("browser_download_url"),
            apkSize = apk.optLong("size", -1),
        )
    }

    private fun open(url: String): HttpURLConnection {
        val conn = URL(url).openConnection() as HttpURLConnection
        conn.connectTimeout = 15_000
        conn.readTimeout = 30_000
        conn.instanceFollowRedirects = true
        conn.setRequestProperty("Accept", if (url == LATEST_API) "application/vnd.github+json" else "application/octet-stream")
        conn.setRequestProperty("User-Agent", "hovis-studio-android/$currentVersion")
        val code = conn.responseCode
        if (code !in 200..299) {
            conn.disconnect()
            throw IOException("HTTP $code")
        }
        return conn
    }

    private inline fun <T> HttpURLConnection.useStream(block: (HttpURLConnection) -> T): T =
        try { block(this) } finally { disconnect() }

    private fun ownInfo(): PackageInfo? = runCatching {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            context.packageManager.getPackageInfo(context.packageName, PackageManager.PackageInfoFlags.of(signFlag().toLong()))
        } else {
            @Suppress("DEPRECATION")
            context.packageManager.getPackageInfo(context.packageName, signFlag())
        }
    }.getOrNull()

    private fun archiveInfo(file: File): PackageInfo? = runCatching {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            context.packageManager.getPackageArchiveInfo(file.path, PackageManager.PackageInfoFlags.of(signFlag().toLong()))
        } else {
            @Suppress("DEPRECATION")
            context.packageManager.getPackageArchiveInfo(file.path, signFlag())
        }
    }.getOrNull()

    @Suppress("DEPRECATION")
    private fun signFlag() =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES

    /** SHA-256 of each signing certificate. */
    @SuppressLint("PackageManagerGetSignatures")
    private fun signers(info: PackageInfo?): Set<String> {
        info ?: return emptySet()
        val sigs = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            info.signingInfo?.let { if (it.hasMultipleSigners()) it.apkContentsSigners else it.signingCertificateHistory }
        } else {
            @Suppress("DEPRECATION")
            info.signatures
        } ?: return emptySet()
        val sha = MessageDigest.getInstance("SHA-256")
        return sigs.map { s -> sha.digest(s.toByteArray()).joinToString("") { "%02x".format(it) } }.toSet()
    }

    private fun versionCode(info: PackageInfo?): Long = when {
        info == null -> 0
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.P -> info.longVersionCode
        else -> @Suppress("DEPRECATION") info.versionCode.toLong()
    }

    companion object {
        const val RELEASES_PAGE = "https://github.com/TETRA-ROBOT/hovis-studio/releases/latest"
        const val LATEST_API = "https://api.github.com/repos/TETRA-ROBOT/hovis-studio/releases/latest"
        private const val APK_MIME = "application/vnd.android.package-archive"
        /** GitHub allows 60 unauthenticated API calls an hour per address; one check every 12 hours is plenty. */
        private const val AUTO_INTERVAL_MS = 12L * 60 * 60 * 1000
    }
}
