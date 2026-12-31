package io.github.tetrarobot.hovis.ui

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.pm.ActivityInfo
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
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
import androidx.compose.runtime.saveable.rememberSaveable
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
import io.github.tetrarobot.hovis.update.Updater
import io.github.tetrarobot.hovis.ui.lite.LiteDashScreen
import io.github.tetrarobot.hovis.ui.lite.LiteGraspScreen
import io.github.tetrarobot.hovis.ui.lite.LiteJointsScreen
import io.github.tetrarobot.hovis.ui.lite.LiteMapScreen
import io.github.tetrarobot.hovis.ui.lite.LiteSettingsScreen
import io.github.tetrarobot.hovis.ui.screens.ConnectScreen
import io.github.tetrarobot.hovis.ui.screens.FighterScreen
import io.github.tetrarobot.hovis.ui.screens.HelpScreen
import io.github.tetrarobot.hovis.ui.screens.HomeScreen
import io.github.tetrarobot.hovis.ui.screens.MotionScreen
import io.github.tetrarobot.hovis.ui.screens.PacketSheet
import io.github.tetrarobot.hovis.ui.screens.RemoteScreen
import io.github.tetrarobot.hovis.ui.screens.ServoScreen
import io.github.tetrarobot.hovis.ui.screens.SettingsScreen

enum class Screen(val titleRes: Int, val landscape: Boolean = false, val lite: Boolean = false) {
    HOME(R.string.app_title),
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

/** Whole-app shell: a tiny back stack (no navigation library), the top bar, snackbars and the packet sheet. */
@Composable
fun HovisApp(link: RobotLink, prefs: Prefs, servoBus: ServoBus, updater: Updater) {
    var stackNames by rememberSaveable { mutableStateOf(listOf(Screen.HOME.name)) }
    val screen = Screen.valueOf(stackNames.last())
    var showPackets by rememberSaveable { mutableStateOf(false) }
    val snackbar = remember { SnackbarHostState() }

    fun go(s: Screen) {
        if (s == screen) return
        stackNames = if (s == Screen.HOME) listOf(Screen.HOME.name) else stackNames.filter { it != s.name } + s.name
    }
    fun back() {
        if (stackNames.size > 1) stackNames = stackNames.dropLast(1)
    }

    BackHandler(enabled = stackNames.size > 1) { back() }

    // Look for a newer release once per start (the updater itself waits 12 hours between checks).
    LaunchedEffect(updater) { updater.autoCheck() }

    // Control screens run in landscape like the old apps, full screen and with the display kept on.
    val context = LocalContext.current
    val view = LocalView.current
    DisposableEffect(screen) {
        val activity = context.findActivity()
        if (activity != null) {
            activity.requestedOrientation =
                if (screen.landscape) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            val controller = WindowCompat.getInsetsController(activity.window, view)
            if (screen.landscape) {
                controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                controller.hide(WindowInsetsCompat.Type.systemBars())
            } else {
                controller.show(WindowInsetsCompat.Type.systemBars())
            }
        }
        view.keepScreenOn = screen.landscape || screen.lite || screen == Screen.MOTION || screen == Screen.SERVO
        onDispose { view.keepScreenOn = false }
    }

    val notConnectedMsg = stringResource(R.string.not_connected_snack)
    val connectLabel = stringResource(R.string.action_connect)
    LaunchedEffect(link) {
        link.notConnected.collect {
            snackbar.currentSnackbarData?.dismiss()
            val r = snackbar.showSnackbar(notConnectedMsg, actionLabel = connectLabel, withDismissAction = true)
            if (r == SnackbarResult.ActionPerformed) go(Screen.CONNECT)
        }
    }

    Box(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.safeDrawing),
    ) {
        Column(Modifier.fillMaxSize()) {
            if (screen != Screen.HOME) {
                ScreenTopBar(
                    title = stringResource(screen.titleRes),
                    link = link,
                    prefs = prefs,
                    compact = screen.landscape,
                    onBack = ::back,
                    onStatus = { go(Screen.CONNECT) },
                    onPackets = { showPackets = true },
                )
            }
            Box(Modifier.fillMaxWidth().weight(1f)) {
                when (screen) {
                    Screen.HOME -> HomeScreen(
                        link = link,
                        prefs = prefs,
                        onOpen = ::go,
                        onPackets = { showPackets = true },
                    )
                    Screen.CONNECT -> ConnectScreen(link = link, prefs = prefs, onDone = ::back)
                    Screen.REMOTE -> RemoteScreen(link = link, prefs = prefs)
                    Screen.FIGHTER -> FighterScreen(link = link, prefs = prefs)
                    Screen.MOTION -> MotionScreen(link = link, prefs = prefs)
                    Screen.SERVO -> ServoScreen(bus = servoBus)
                    Screen.SETTINGS -> SettingsScreen(prefs = prefs, updater = updater)
                    Screen.HELP -> HelpScreen()
                    Screen.LITE -> LiteDashScreen(link = link, prefs = prefs, onConnect = { go(Screen.CONNECT) })
                    Screen.LITE_MAP -> LiteMapScreen(link = link, onConnect = { go(Screen.CONNECT) })
                    Screen.LITE_JOINTS -> LiteJointsScreen(link = link, onConnect = { go(Screen.CONNECT) })
                    Screen.LITE_GRASP -> LiteGraspScreen(link = link, onConnect = { go(Screen.CONNECT) })
                    Screen.LITE_SETTINGS -> LiteSettingsScreen()
                }
            }
        }
        SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter))
    }

    if (showPackets) {
        PacketSheet(link = link, onDismiss = { showPackets = false })
    }
    UpdateDialog(updater)
}

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}
