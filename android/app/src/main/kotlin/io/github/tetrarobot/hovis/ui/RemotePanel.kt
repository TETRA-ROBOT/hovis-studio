package io.github.tetrarobot.hovis.ui

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.pm.ActivityInfo
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import io.github.tetrarobot.hovis.R
import io.github.tetrarobot.hovis.data.Prefs
import io.github.tetrarobot.hovis.link.RobotLink
import io.github.tetrarobot.hovis.link.ServoBus
import io.github.tetrarobot.hovis.ui.components.ScreenTopBar
import io.github.tetrarobot.hovis.ui.components.UpdateDialog
import io.github.tetrarobot.hovis.ui.lite.LiteDashScreen
import io.github.tetrarobot.hovis.ui.lite.LiteGraspScreen
import io.github.tetrarobot.hovis.ui.lite.LiteJointsScreen
import io.github.tetrarobot.hovis.ui.lite.LiteMapScreen
import io.github.tetrarobot.hovis.ui.lite.LiteSettingsScreen
import io.github.tetrarobot.hovis.ui.screens.ConnectScreen
import io.github.tetrarobot.hovis.ui.screens.FighterScreen
import io.github.tetrarobot.hovis.ui.screens.HelpScreen
import io.github.tetrarobot.hovis.ui.screens.MotionScreen
import io.github.tetrarobot.hovis.ui.screens.PacketSheet
import io.github.tetrarobot.hovis.ui.screens.RemoteHome
import io.github.tetrarobot.hovis.ui.screens.RemoteScreen
import io.github.tetrarobot.hovis.ui.screens.ServoScreen
import io.github.tetrarobot.hovis.ui.screens.SettingsScreen
import io.github.tetrarobot.hovis.ui.theme.HovisTheme
import io.github.tetrarobot.hovis.update.Updater

enum class Screen(val titleRes: Int, val landscape: Boolean = false, val lite: Boolean = false) {
    HOME(R.string.remote_home_title),
    CONNECT(R.string.connect_title),
    REMOTE(R.string.remote_title, landscape = true),
    FIGHTER(R.string.fighter_title, landscape = true),
    MOTION(R.string.motion_title),
    SERVO(R.string.servo_title),
    SETTINGS(R.string.settings_title),
    HELP(R.string.help_title),
    LITE(R.string.lite_title, lite = true),
    LITE_MAP(R.string.lite_map_screen, lite = true),
    LITE_JOINTS(R.string.lite_joints_screen, lite = true),
    LITE_GRASP(R.string.lite_grasp_screen, lite = true),
    LITE_SETTINGS(R.string.lite_settings_screen, lite = true),
}

/** What the Studio's page and the remote's screens know of each other. Only touched on the main thread. */
class RemoteUi {
    /** Its tab is the open one. What is not shown is not kept either: no robot is read or driven by a screen nobody sees. */
    var shown by mutableStateOf(false)
    /** A window of the page lies over the tab for a moment. */
    var covered by mutableStateOf(false)
    /** There is no Studio page, because the phone's WebView is too old for it: the remote has the whole window. */
    var alone by mutableStateOf(false)
    /** The open screen wants the whole window, held sideways. */
    var whole by mutableStateOf(false)

    /** The screens from the remote's first one to the open one. */
    var stack by mutableStateOf(listOf(Screen.HOME))
    val screen get() = stack.last()

    fun open(s: Screen) {
        if (s == screen) return
        stack = if (s == Screen.HOME) listOf(Screen.HOME) else stack.filter { it != s } + s
    }

    fun back() {
        if (stack.size > 1) stack = stack.dropLast(1)
    }
}

/**
 * 🕹️ the remote control. The Studio's page keeps its header and tabs and leaves the place under them empty;
 * StudioActivity puts this panel there. With the pads for a phone in both hands it covers everything.
 */
@Composable
fun RemotePanel(ui: RemoteUi, link: RobotLink, prefs: Prefs, servoBus: ServoBus, updater: Updater) {
    HovisTheme {
        if (ui.shown || ui.alone) RemoteScreens(ui, link, prefs, servoBus, updater)
        UpdateDialog(updater)
    }
}

@Composable
private fun RemoteScreens(ui: RemoteUi, link: RobotLink, prefs: Prefs, servoBus: ServoBus, updater: Updater) {
    val screen = ui.screen
    var showPackets by remember { mutableStateOf(false) }
    val snackbar = remember { SnackbarHostState() }
    val homeScroll = rememberScrollState() // back from a screen, the list is where it was

    BackHandler(enabled = ui.stack.size > 1 && !ui.covered) { ui.back() }

    // The pads run sideways like the old apps, full screen and with the display kept on.
    val context = LocalContext.current
    val view = LocalView.current
    DisposableEffect(screen) {
        val activity = context.findActivity()
        val bars = activity?.let { WindowCompat.getInsetsController(it.window, view) }
        if (screen.landscape) {
            ui.whole = true
            activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            bars?.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            bars?.hide(WindowInsetsCompat.Type.systemBars())
        }
        view.keepScreenOn = screen.landscape || screen.lite || screen == Screen.MOTION || screen == Screen.SERVO
        onDispose {
            view.keepScreenOn = false
            if (screen.landscape) {
                ui.whole = false
                activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                bars?.show(WindowInsetsCompat.Type.systemBars())
            }
        }
    }

    val notConnectedMsg = stringResource(R.string.not_connected_snack)
    val connectLabel = stringResource(R.string.action_connect)
    LaunchedEffect(link) {
        link.notConnected.collect {
            snackbar.currentSnackbarData?.dismiss()
            val r = snackbar.showSnackbar(notConnectedMsg, actionLabel = connectLabel, withDismissAction = true)
            if (r == SnackbarResult.ActionPerformed) ui.open(Screen.CONNECT)
        }
    }

    Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        Column(Modifier.fillMaxSize()) {
            if (screen != Screen.HOME) {
                ScreenTopBar(
                    title = stringResource(screen.titleRes),
                    link = link,
                    prefs = prefs,
                    onBack = ui::back,
                    onStatus = { ui.open(Screen.CONNECT) },
                    onPackets = { showPackets = true },
                )
            }
            Box(Modifier.fillMaxWidth().weight(1f)) {
                val connect = { ui.open(Screen.CONNECT) }
                when (screen) {
                    Screen.HOME -> RemoteHome(link, prefs, homeScroll, alone = ui.alone, onOpen = ui::open, onPackets = { showPackets = true })
                    Screen.CONNECT -> ConnectScreen(link = link, prefs = prefs, onDone = ui::back)
                    Screen.REMOTE -> RemoteScreen(link = link, prefs = prefs)
                    Screen.FIGHTER -> FighterScreen(link = link, prefs = prefs)
                    Screen.MOTION -> MotionScreen(link = link, prefs = prefs)
                    Screen.SERVO -> ServoScreen(bus = servoBus)
                    Screen.SETTINGS -> SettingsScreen(prefs = prefs, updater = updater, withUpdates = ui.alone)
                    Screen.HELP -> HelpScreen()
                    Screen.LITE -> LiteDashScreen(link = link, prefs = prefs, onConnect = connect)
                    Screen.LITE_MAP -> LiteMapScreen(link = link, onConnect = connect)
                    Screen.LITE_JOINTS -> LiteJointsScreen(link = link, onConnect = connect)
                    Screen.LITE_GRASP -> LiteGraspScreen(link = link, onConnect = connect)
                    Screen.LITE_SETTINGS -> LiteSettingsScreen()
                }
            }
        }
        SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter))
    }

    if (showPackets) {
        PacketSheet(link = link, onDismiss = { showPackets = false })
    }
}

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}
