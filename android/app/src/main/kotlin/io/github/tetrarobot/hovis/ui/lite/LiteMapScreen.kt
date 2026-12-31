package io.github.tetrarobot.hovis.ui.lite

import android.graphics.Bitmap
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import io.github.tetrarobot.hovis.ui.components.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import io.github.tetrarobot.hovis.ui.components.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import io.github.tetrarobot.hovis.R
import io.github.tetrarobot.hovis.lite.LiteState
import io.github.tetrarobot.hovis.lite.MapView
import io.github.tetrarobot.hovis.lite.NavMode
import io.github.tetrarobot.hovis.lite.Spot
import io.github.tetrarobot.hovis.link.LinkState
import io.github.tetrarobot.hovis.link.RobotLink
import io.github.tetrarobot.hovis.ui.components.SectionCard
import io.github.tetrarobot.hovis.ui.theme.HovisColors
import kotlin.math.cos
import kotlin.math.sin

/** Map, dead-reckoned pose and autonomy: explore, look around, go to a tapped point or a saved spot, come home. */
@Composable
fun LiteMapScreen(link: RobotLink, onConnect: () -> Unit) {
    val lite = rememberLiteUi()
    WatchLite(lite)
    val linkState by link.state.collectAsState()
    val s by lite.state.collectAsState()
    var target by remember { mutableStateOf<Pair<Double, Double>?>(null) }
    var zoom by rememberSaveable { mutableFloatStateOf(2f) }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val wide = maxWidth > maxHeight && maxWidth >= 600.dp
        val connected = linkState is LinkState.Connected || linkState == LinkState.Demo
        val map = @Composable { m: Modifier ->
            MapCanvas(s, zoom, target, onTap = { target = it }, modifier = m)
        }
        if (wide) {
            Row(Modifier.fillMaxSize().padding(12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1.2f).fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    LiteHeader(lite)
                    map(Modifier.fillMaxWidth().weight(1f))
                }
                Column(Modifier.weight(1f).fillMaxSize().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (connected) Controls(lite, s, target, { target = it }, zoom, { zoom = it }) else NotConnectedHint(onConnect)
                }
            }
        } else {
            Column(
                Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 10.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                LiteHeader(lite)
                map(Modifier.fillMaxWidth().aspectRatio(1f))
                if (connected) Controls(lite, s, target, { target = it }, zoom, { zoom = it }) else NotConnectedHint(onConnect)
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Controls(
    lite: LiteUi,
    s: LiteState,
    target: Pair<Double, Double>?,
    setTarget: (Pair<Double, Double>?) -> Unit,
    zoom: Float,
    setZoom: (Float) -> Unit,
) {
    val settings by lite.settings.collectAsState()
    val busy = s.nav.status.mode != NavMode.IDLE
    var confirmClear by remember { mutableStateOf(false) }
    var spotName by rememberSaveable { mutableStateOf("") }

    SectionCard(stringResource(R.string.lite_auto_title)) {
        Text(navText(s.nav.status), style = MaterialTheme.typography.bodyLarge, color = if (busy) HovisColors.Orange else MaterialTheme.colorScheme.onSurface)
        Text(
            stringResource(R.string.lite_pose, s.nav.pose.x, s.nav.pose.y, s.nav.pose.theta),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (target != null) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { val t = target; lite.run { goTo(t.first, t.second) }; setTarget(null) }, modifier = Modifier.weight(1f)) {
                    Text(stringResource(R.string.lite_go_here, target.first, target.second))
                }
                OutlinedButton(onClick = { setTarget(null) }) { Text(stringResource(R.string.action_cancel)) }
            }
        } else {
            Text(stringResource(R.string.lite_tap_map), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (s.sensors != null && !s.hasRangeSensor) {
            Text(stringResource(R.string.lite_map_no_sensor), style = MaterialTheme.typography.bodyMedium, color = HovisColors.Orange)
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = { lite.run { explore() } }) { Text(stringResource(R.string.lite_explore, settings.nav.exploreMinutes.toInt())) }
            Button(onClick = { lite.run { scan() } }) { Text(stringResource(R.string.lite_scan)) }
            Button(onClick = { lite.run { goHome() } }) { Text(stringResource(R.string.lite_go_home)) }
            Button(
                onClick = { lite.run { stopNav() } },
                colors = ButtonDefaults.buttonColors(containerColor = HovisColors.Red),
            ) { Text(stringResource(R.string.lite_stop)) }
        }
        Text(stringResource(R.string.lite_auto_warning), style = MaterialTheme.typography.bodySmall, color = HovisColors.Orange)
    }

    SectionCard(stringResource(R.string.lite_drive_title)) {
        DrivePad(lite, Modifier.fillMaxWidth(), key = 60.dp)
    }

    SectionCard(stringResource(R.string.lite_map_title)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.lite_mapping), style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
            Switch(checked = s.nav.mapping, onCheckedChange = { on -> lite.run { setMapping(on) } })
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            listOf(1f, 2f, 4f).forEach { z ->
                FilterChip(selected = zoom == z, onClick = { setZoom(z) }, label = { Text("×${z.toInt()}") })
            }
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = { lite.saveMap() }) { Text(stringResource(R.string.lite_map_save)) }
            OutlinedButton(onClick = { lite.run { resetPose() } }) { Text(stringResource(R.string.lite_reset_pose)) }
            OutlinedButton(onClick = { confirmClear = true }) { Text(stringResource(R.string.lite_map_clear)) }
        }
    }

    SectionCard(stringResource(R.string.lite_spots_title)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(spotName, { spotName = it }, label = { Text(stringResource(R.string.lite_spot_name)) }, singleLine = true, modifier = Modifier.weight(1f))
            Button(onClick = {
                val name = spotName.trim().ifEmpty { "P${settings.spots.size + 1}" }
                lite.run { addSpot(name) }
                spotName = ""
            }) { Text(stringResource(R.string.lite_spot_here)) }
        }
        settings.spots.forEach { sp: Spot ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("${sp.name}  (%.0f, %.0f)".format(sp.x, sp.y), style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
                TextButton(onClick = { lite.run { goTo(sp.x, sp.y, sp.name) } }) { Text(stringResource(R.string.lite_spot_go)) }
                TextButton(onClick = { lite.run { removeSpot(sp.name) } }) { Text(stringResource(R.string.action_delete)) }
            }
        }
    }

    if (confirmClear) {
        AlertDialog(
            onDismissRequest = { confirmClear = false },
            text = { Text(stringResource(R.string.lite_map_clear_confirm)) },
            confirmButton = { TextButton(onClick = { lite.run { clearMap() }; confirmClear = false }) { Text(stringResource(R.string.lite_map_clear)) } },
            dismissButton = { TextButton(onClick = { confirmClear = false }) { Text(stringResource(R.string.action_cancel)) } },
        )
    }
}

/** The occupancy grid as a bitmap: unknown grey, free white, occupied dark. Row 0 is the top (+y). */
private fun MapView.toBitmap(): Bitmap {
    val px = IntArray(n * n)
    for (i in 0 until n) for (j in 0 until n) {
        val c = when (states[i * n + j].toInt()) {
            1 -> 0xFFFFFFFF.toInt()
            2 -> 0xFF2B2B2B.toInt()
            else -> 0xFFE4E0D6.toInt()
        }
        px[(n - 1 - j) * n + i] = c
    }
    return Bitmap.createBitmap(px, n, n, Bitmap.Config.ARGB_8888)
}

@Composable
private fun MapCanvas(
    s: LiteState,
    zoom: Float,
    target: Pair<Double, Double>?,
    onTap: (Pair<Double, Double>) -> Unit,
    modifier: Modifier,
) {
    val m = s.map
    val image = remember(m?.version, m) { m?.toBitmap()?.asImageBitmap() }
    val settings = rememberLiteUi().settings.collectAsState().value
    // view: centred on the robot, `zoom` × the whole 6 m map
    val pose = s.nav.pose
    Canvas(
        modifier
            .clip(RoundedCornerShape(16.dp))
            .background(Color(0xFFE4E0D6))
            .pointerInput(zoom, pose, m?.n) {
                detectTapGestures { p ->
                    val mm = m ?: return@detectTapGestures
                    val cmPerPx = mm.n * mm.cell / zoom / minOf(size.width, size.height)
                    val x = pose.x + (p.x - size.width / 2) * cmPerPx
                    val y = pose.y - (p.y - size.height / 2) * cmPerPx
                    onTap(x to y)
                }
            },
    ) {
        if (m == null) return@Canvas
        val cmPerPx = (m.n * m.cell / zoom / minOf(size.width, size.height)).toDouble()
        fun toPx(x: Double, y: Double) = Offset(
            (size.width / 2 + (x - pose.x) / cmPerPx).toFloat(),
            (size.height / 2 - (y - pose.y) / cmPerPx).toFloat(),
        )
        // map bitmap: its top-left corner is world (-origin*cell, (n-origin)*cell)
        if (image != null) {
            val tl = toPx(-m.origin * m.cell.toDouble(), (m.n - m.origin) * m.cell.toDouble())
            val side = (m.n * m.cell / cmPerPx).toFloat()
            drawImage(
                image,
                srcOffset = IntOffset.Zero,
                srcSize = IntSize(m.n, m.n),
                dstOffset = IntOffset(tl.x.toInt(), tl.y.toInt()),
                dstSize = IntSize(side.toInt(), side.toInt()),
                filterQuality = FilterQuality.None,
            )
        }
        // 50 cm grid lines around the robot
        val step = 50.0
        val grid = Color.Black.copy(alpha = 0.06f)
        var gx = Math.floor((pose.x - 600) / step) * step
        while (gx < pose.x + 600) { val a = toPx(gx, 0.0); drawLine(grid, Offset(a.x, 0f), Offset(a.x, size.height)); gx += step }
        var gy = Math.floor((pose.y - 600) / step) * step
        while (gy < pose.y + 600) { val a = toPx(0.0, gy); drawLine(grid, Offset(0f, a.y), Offset(size.width, a.y)); gy += step }
        // start point
        val o = toPx(0.0, 0.0)
        drawCircle(HovisColors.Green, 7.dp.toPx(), o, style = Stroke(3f))
        // trail and planned path
        polyline(s.nav.trail.map { toPx(it.first, it.second) }, HovisColors.Blue.copy(alpha = 0.5f), 3f)
        if (s.nav.path.isNotEmpty()) polyline(listOf(toPx(pose.x, pose.y)) + s.nav.path.map { toPx(it.first, it.second) }, HovisColors.Orange, 5f)
        s.nav.goal?.let { drawCircle(HovisColors.Orange, 8.dp.toPx(), toPx(it.first, it.second)) }
        target?.let { drawCircle(HovisColors.Purple, 8.dp.toPx(), toPx(it.first, it.second), style = Stroke(4f)) }
        settings.spots.forEach { drawCircle(HovisColors.Purple, 5.dp.toPx(), toPx(it.x, it.y)) }
        // sensor beam
        val (sx, sy, sh) = s.nav.sensor
        val reach = s.range ?: settings.psd.maxRange
        val r = Math.toRadians(sh)
        drawLine(
            if (s.range != null) HovisColors.Red else HovisColors.Green.copy(alpha = 0.6f),
            toPx(sx, sy), toPx(sx + cos(r) * reach, sy + sin(r) * reach), strokeWidth = 4f,
        )
        // robot: a triangle pointing along its heading
        robot(toPx(pose.x, pose.y), Math.toRadians(pose.theta), (12 / cmPerPx).toFloat().coerceAtLeast(10.dp.toPx()))
    }
}

private fun DrawScope.polyline(points: List<Offset>, color: Color, width: Float) {
    if (points.size < 2) return
    val p = Path()
    p.moveTo(points[0].x, points[0].y)
    for (k in 1 until points.size) p.lineTo(points[k].x, points[k].y)
    drawPath(p, color, style = Stroke(width))
}

private fun DrawScope.robot(at: Offset, heading: Double, r: Float) {
    fun pt(a: Double, d: Float) = Offset(at.x + (cos(a) * d).toFloat(), at.y - (sin(a) * d).toFloat())
    val p = Path().apply {
        val nose = pt(heading, r * 1.4f)
        moveTo(nose.x, nose.y)
        pt(heading + 2.5, r).let { lineTo(it.x, it.y) }
        pt(heading - 2.5, r).let { lineTo(it.x, it.y) }
        close()
    }
    drawPath(p, HovisColors.ButtonBlue)
    drawCircle(Color.White, r * 0.3f, at)
}
