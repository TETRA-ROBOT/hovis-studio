package io.github.tetrarobot.hovis

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import io.github.tetrarobot.hovis.ui.HovisApp
import io.github.tetrarobot.hovis.ui.theme.HovisTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val app = application as HovisApplication
        setContent {
            HovisTheme {
                HovisApp(app.link, app.prefs, app.servoBus, app.updater)
            }
        }
    }
}
