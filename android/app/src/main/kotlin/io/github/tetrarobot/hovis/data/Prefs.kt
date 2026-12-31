package io.github.tetrarobot.hovis.data

import android.content.Context
import io.github.tetrarobot.hovis.lite.LiteSettings
import io.github.tetrarobot.hovis.protocol.Drc
import io.github.tetrarobot.hovis.protocol.Herkulex
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject

/** A user-made button on the 모션·태스크 screen. */
data class CustomButton(val label: String, val kind: Kind, val value: Int) {
    enum class Kind { MOTION, REMOCON }
}

/** Small settings store on SharedPreferences (no extra dependency). */
class Prefs(context: Context) {
    private val sp = context.getSharedPreferences("hovis", Context.MODE_PRIVATE)

    private val _channel = MutableStateFlow(sp.getInt(KEY_CHANNEL, Drc.DEFAULT_CHANNEL).coerceIn(0, Drc.CHANNEL_COUNT - 1))
    val channel: StateFlow<Int> = _channel.asStateFlow()

    private val _vibrate = MutableStateFlow(sp.getBoolean(KEY_VIBRATE, true))
    val vibrate: StateFlow<Boolean> = _vibrate.asStateFlow()

    private val _motionFlag = MutableStateFlow(sp.getInt(KEY_MOTION_FLAG, 1).coerceIn(0, 1))
    val motionFlag: StateFlow<Int> = _motionFlag.asStateFlow()

    private val _buttons = MutableStateFlow(loadButtons())
    val buttons: StateFlow<List<CustomButton>> = _buttons.asStateFlow()

    private val _lite = MutableStateFlow(LiteJson.read(sp.getString(KEY_LITE, null)))
    /** HOVIS Lite control settings (drive mode, calibration, sensor, autonomy, taught arm poses). */
    val lite: StateFlow<LiteSettings> = _lite.asStateFlow()

    private val _autoUpdate = MutableStateFlow(sp.getBoolean(KEY_AUTO_UPDATE, true))
    /** Check GitHub for a newer release when the app starts. */
    val autoUpdate: StateFlow<Boolean> = _autoUpdate.asStateFlow()

    /** When the last update check finished (ms since the epoch). */
    val lastUpdateCheck: Long get() = sp.getLong(KEY_LAST_UPDATE_CHECK, 0)

    /** A release version the user chose to skip; the automatic check stays quiet about it. */
    val skippedVersion: String? get() = sp.getString(KEY_SKIPPED_VERSION, null)

    /** Baud rate of the last USB-serial connection (the DRC's default is 115200). */
    val usbBaud: Int get() = sp.getInt(KEY_USB_BAUD, Herkulex.DEFAULT_BAUD)

    val lastAddress: String? get() = sp.getString(KEY_LAST_ADDRESS, null)
    val lastName: String? get() = sp.getString(KEY_LAST_NAME, null)

    fun setChannel(value: Int) {
        val v = value.coerceIn(0, Drc.CHANNEL_COUNT - 1)
        _channel.value = v
        sp.edit().putInt(KEY_CHANNEL, v).apply()
    }

    fun setVibrate(value: Boolean) {
        _vibrate.value = value
        sp.edit().putBoolean(KEY_VIBRATE, value).apply()
    }

    fun setMotionFlag(value: Int) {
        val v = value.coerceIn(0, 1)
        _motionFlag.value = v
        sp.edit().putInt(KEY_MOTION_FLAG, v).apply()
    }

    fun setLite(value: LiteSettings) {
        _lite.value = value
        sp.edit().putString(KEY_LITE, LiteJson.write(value)).apply()
    }

    fun setAutoUpdate(value: Boolean) {
        _autoUpdate.value = value
        sp.edit().putBoolean(KEY_AUTO_UPDATE, value).apply()
    }

    fun setLastUpdateCheck(value: Long) {
        sp.edit().putLong(KEY_LAST_UPDATE_CHECK, value).apply()
    }

    fun setSkippedVersion(value: String) {
        sp.edit().putString(KEY_SKIPPED_VERSION, value).apply()
    }

    fun setUsbBaud(value: Int) {
        sp.edit().putInt(KEY_USB_BAUD, value).apply()
    }

    fun setLastDevice(address: String, name: String) {
        sp.edit().putString(KEY_LAST_ADDRESS, address).putString(KEY_LAST_NAME, name).apply()
    }

    fun setButtons(list: List<CustomButton>) {
        _buttons.value = list
        val arr = JSONArray()
        list.forEach { arr.put(JSONObject().put("label", it.label).put("kind", it.kind.name).put("value", it.value)) }
        sp.edit().putString(KEY_BUTTONS, arr.toString()).apply()
    }

    fun resetButtons() = setButtons(DEFAULT_BUTTONS)

    private fun loadButtons(): List<CustomButton> {
        val raw = sp.getString(KEY_BUTTONS, null) ?: return DEFAULT_BUTTONS
        return try {
            val arr = JSONArray(raw)
            (0 until arr.length()).mapNotNull { i ->
                val o = arr.getJSONObject(i)
                val kind = runCatching { CustomButton.Kind.valueOf(o.getString("kind")) }.getOrNull() ?: return@mapNotNull null
                CustomButton(o.optString("label"), kind, o.getInt("value").coerceIn(0, 255))
            }
        } catch (e: Exception) {
            DEFAULT_BUTTONS
        }
    }

    companion object {
        private const val KEY_CHANNEL = "channel"
        private const val KEY_VIBRATE = "vibrate"
        private const val KEY_MOTION_FLAG = "motion_flag"
        private const val KEY_BUTTONS = "custom_buttons"
        private const val KEY_LAST_ADDRESS = "last_address"
        private const val KEY_LAST_NAME = "last_name"
        private const val KEY_LITE = "lite_settings"
        private const val KEY_USB_BAUD = "usb_baud"
        private const val KEY_AUTO_UPDATE = "auto_update"
        private const val KEY_LAST_UPDATE_CHECK = "last_update_check"
        private const val KEY_SKIPPED_VERSION = "skipped_version"

        val DEFAULT_BUTTONS = listOf(
            CustomButton("모션 1", CustomButton.Kind.MOTION, 1),
            CustomButton("모션 2", CustomButton.Kind.MOTION, 2),
            CustomButton("모션 3", CustomButton.Kind.MOTION, 3),
            CustomButton("코드 01", CustomButton.Kind.REMOCON, 0x01),
        )
    }
}
