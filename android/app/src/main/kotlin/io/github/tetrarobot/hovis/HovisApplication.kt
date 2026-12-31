package io.github.tetrarobot.hovis

import android.app.Application
import io.github.tetrarobot.hovis.data.Prefs
import io.github.tetrarobot.hovis.lite.LiteController
import io.github.tetrarobot.hovis.lite.Pose
import io.github.tetrarobot.hovis.link.LinkState
import io.github.tetrarobot.hovis.link.RobotLink
import io.github.tetrarobot.hovis.link.ServoBus
import io.github.tetrarobot.hovis.update.Updater
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File

/** Holds the app-wide singletons so the robot link survives screen changes. */
class HovisApplication : Application() {
    lateinit var prefs: Prefs
        private set
    lateinit var link: RobotLink
        private set
    /** Wired USB-serial link for the HerkuleX servo test screen. */
    lateinit var servoBus: ServoBus
        private set
    /** HOVIS Lite control (status, driving, joints, map and autonomy, grasp). */
    lateinit var lite: LiteController
        private set
    /** Checks GitHub for a newer release and installs it when the user agrees. */
    lateinit var updater: Updater
        private set
    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    /** The Lite controller's thread: every call into [lite] goes through it. */
    val liteScope = CoroutineScope(SupervisorJob() + Dispatchers.Default.limitedParallelism(1))

    private val mapFile get() = File(filesDir, "lite_map.bin")

    override fun onCreate() {
        super.onCreate()
        prefs = Prefs(this)
        link = RobotLink(this, prefs)
        servoBus = ServoBus(this)
        updater = Updater(this, prefs, appScope)
        lite = LiteController(liteScope, System::currentTimeMillis, prefs.lite.value, appChannel = { prefs.channel.value }, save = prefs::setLite)
        liteScope.launch { loadMap() }
        // The Lite controller follows the link: a new connection (or demo) starts it, anything else stops it.
        liteScope.launch {
            link.state.map { s ->
                when (s) {
                    is LinkState.Connected -> "${s.kind}:${s.address}"
                    LinkState.Demo -> "demo"
                    else -> null
                }
            }.distinctUntilChanged().collect { key ->
                lite.detach()
                if (key != null) lite.attach(link, isVirtual = key == "demo")
            }
        }
    }

    /** Saves the map and the pose; runs on [liteScope]. */
    fun saveMap() = liteScope.launch {
        val (cells, pose) = lite.exportMap()
        runCatching {
            DataOutputStream(mapFile.outputStream().buffered()).use { out ->
                out.writeInt(cells.size)
                out.writeDouble(pose.x)
                out.writeDouble(pose.y)
                out.writeDouble(pose.theta)
                cells.forEach { out.writeFloat(it) }
            }
            lite.mapSaved()
        }
    }

    private fun loadMap() {
        val f = mapFile
        if (!f.exists()) return
        runCatching {
            DataInputStream(f.inputStream().buffered()).use { inp ->
                val n = inp.readInt()
                val pose = Pose(inp.readDouble(), inp.readDouble(), inp.readDouble())
                val cells = FloatArray(n) { inp.readFloat() }
                lite.importMap(cells, pose)
            }
        }
    }
}
