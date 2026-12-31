package io.github.tetrarobot.hovis.link

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.os.Build
import androidx.core.content.ContextCompat
import com.hoho.android.usbserial.driver.UsbSerialDriver
import com.hoho.android.usbserial.driver.UsbSerialProber
import kotlinx.coroutines.CompletableDeferred

/** One USB-serial adapter the phone can see (FTDI, CP210x, CH340, PL2303, CDC…). */
class UsbAdapter(val driver: UsbSerialDriver) {
    val device: UsbDevice get() = driver.device
    val key: String get() = device.deviceName
    val label: String
        get() = device.productName?.takeIf { it.isNotBlank() }
            ?: driver.javaClass.simpleName.removeSuffix("SerialDriver")
    val ids: String get() = "%04X:%04X".format(device.vendorId, device.productId)
}

/** USB-serial helpers shared by the robot link (DRC over a USB-RS232 cable) and the servo test. */
object UsbSerial {
    /** USB-serial adapters plugged in right now. */
    fun adapters(usb: UsbManager): List<UsbAdapter> =
        UsbSerialProber.getDefaultProber().findAllDrivers(usb).map { UsbAdapter(it) }

    /** Asks the user for access to [device]; true when granted. */
    suspend fun requestPermission(context: Context, usb: UsbManager, device: UsbDevice): Boolean {
        val appContext = context.applicationContext
        val result = CompletableDeferred<Boolean>()
        val action = "${appContext.packageName}.USB_PERMISSION"
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(c: Context, intent: Intent) {
                result.complete(intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false))
            }
        }
        ContextCompat.registerReceiver(appContext, receiver, IntentFilter(action), ContextCompat.RECEIVER_NOT_EXPORTED)
        return try {
            // UsbManager fills in the extras, so the PendingIntent must be mutable (and explicit).
            val flags = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
            val intent = Intent(action).setPackage(appContext.packageName)
            usb.requestPermission(device, PendingIntent.getBroadcast(appContext, 0, intent, flags))
            result.await()
        } finally {
            runCatching { appContext.unregisterReceiver(receiver) }
        }
    }

    @Suppress("DEPRECATION")
    fun Intent.usbDevice(): UsbDevice? =
        if (Build.VERSION.SDK_INT >= 33) getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
        else getParcelableExtra(UsbManager.EXTRA_DEVICE)
}
