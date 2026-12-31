package io.github.tetrarobot.hovis.ui.components

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.AlertDialog
import io.github.tetrarobot.hovis.ui.components.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import io.github.tetrarobot.hovis.R
import io.github.tetrarobot.hovis.ui.theme.HovisColors
import io.github.tetrarobot.hovis.update.UpdateState
import io.github.tetrarobot.hovis.update.Updater

/** Shows the update flow: new version found → downloading → install, or why it could not. */
@Composable
fun UpdateDialog(updater: Updater) {
    val state by updater.state.collectAsState()
    val context = LocalContext.current
    val allowFirst = stringResource(R.string.update_allow_install)
    fun openPage(url: String) {
        try {
            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        } catch (e: ActivityNotFoundException) {
            Toast.makeText(context, url, Toast.LENGTH_LONG).show()
        }
    }

    when (val s = state) {
        UpdateState.Idle -> Unit

        UpdateState.Checking -> AlertDialog(
            onDismissRequest = updater::dismiss,
            title = { Text(stringResource(R.string.update_checking)) },
            text = {
                Row(horizontalArrangement = Arrangement.Center, modifier = Modifier.fillMaxWidth()) { CircularProgressIndicator() }
            },
            confirmButton = { TextButton(onClick = updater::dismiss) { Text(stringResource(R.string.update_cancel)) } },
        )

        is UpdateState.UpToDate -> AlertDialog(
            onDismissRequest = updater::dismiss,
            title = { Text(stringResource(R.string.update_up_to_date_title)) },
            text = { Text(stringResource(R.string.update_up_to_date, s.current)) },
            confirmButton = { TextButton(onClick = updater::dismiss) { Text(stringResource(R.string.update_ok)) } },
        )

        is UpdateState.Available -> AlertDialog(
            onDismissRequest = updater::dismiss,
            title = { Text(stringResource(R.string.update_available_title, s.release.version)) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(stringResource(R.string.update_available_body, s.current, s.release.version, mb(s.release.apkSize)))
                    TextButton(onClick = { openPage(s.release.pageUrl) }) { Text(stringResource(R.string.update_whats_new)) }
                }
            },
            confirmButton = { Button(onClick = { updater.download(s.release) }) { Text(stringResource(R.string.update_download)) } },
            dismissButton = {
                Row {
                    TextButton(onClick = { updater.skip(s.release) }) { Text(stringResource(R.string.update_skip)) }
                    TextButton(onClick = updater::dismiss) { Text(stringResource(R.string.update_later)) }
                }
            },
        )

        is UpdateState.Downloading -> AlertDialog(
            onDismissRequest = {},
            title = { Text(stringResource(R.string.update_downloading, s.release.version)) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    if (s.total > 0) {
                        LinearProgressIndicator(progress = { (s.done.toFloat() / s.total).coerceIn(0f, 1f) }, modifier = Modifier.fillMaxWidth())
                        Text("${mb(s.done)} / ${mb(s.total)}", style = MaterialTheme.typography.bodySmall)
                    } else {
                        LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                        Text(mb(s.done), style = MaterialTheme.typography.bodySmall)
                    }
                }
            },
            confirmButton = { TextButton(onClick = updater::dismiss) { Text(stringResource(R.string.update_cancel)) } },
        )

        is UpdateState.Ready -> AlertDialog(
            onDismissRequest = updater::dismiss,
            title = { Text(stringResource(R.string.update_ready_title, s.release.version)) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (s.sameKey == false) {
                        Text(stringResource(R.string.update_other_key), color = HovisColors.Red)
                    } else {
                        Text(stringResource(R.string.update_ready_body))
                    }
                }
            },
            confirmButton = {
                Button(onClick = {
                    if (!updater.install(s.file)) Toast.makeText(context, allowFirst, Toast.LENGTH_LONG).show()
                }) { Text(stringResource(R.string.update_install)) }
            },
            dismissButton = { TextButton(onClick = updater::dismiss) { Text(stringResource(R.string.update_later)) } },
        )

        is UpdateState.Failed -> AlertDialog(
            onDismissRequest = updater::dismiss,
            title = { Text(stringResource(R.string.update_failed_title)) },
            text = {
                Text(
                    stringResource(
                        when (s.reason) {
                            UpdateState.Reason.NETWORK -> R.string.update_failed_network
                            UpdateState.Reason.NO_APK -> R.string.update_failed_no_apk
                            UpdateState.Reason.BAD_APK -> R.string.update_failed_bad_apk
                        },
                    ),
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    updater.dismiss()
                    openPage(s.release?.pageUrl ?: Updater.RELEASES_PAGE)
                }) { Text(stringResource(R.string.update_open_page)) }
            },
            dismissButton = { TextButton(onClick = updater::dismiss) { Text(stringResource(R.string.update_close)) } },
        )
    }
}

private fun mb(bytes: Long): String = if (bytes < 0) "?" else "%.1f MB".format(bytes / 1_048_576.0)
