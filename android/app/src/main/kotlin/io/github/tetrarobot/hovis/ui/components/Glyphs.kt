package io.github.tetrarobot.hovis.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** Hand-drawn pictograms, so the app needs no icon library or bitmap assets. */
enum class Glyph { UP, DOWN, LEFT, RIGHT, TURN_LEFT, TURN_RIGHT, STOP, PLAY, BACK, NONE }

@Composable
fun GlyphIcon(glyph: Glyph, color: Color, modifier: Modifier = Modifier, size: Dp = 32.dp) {
    if (glyph == Glyph.NONE) return
    Canvas(modifier.size(size)) {
        when (glyph) {
            Glyph.UP -> arrow(0f, color)
            Glyph.RIGHT -> arrow(90f, color)
            Glyph.DOWN -> arrow(180f, color)
            Glyph.LEFT -> arrow(270f, color)
            Glyph.TURN_LEFT -> turn(color, mirror = true)
            Glyph.TURN_RIGHT -> turn(color, mirror = false)
            Glyph.STOP -> {
                val s = this.size.minDimension * 0.62f
                drawRoundRect(
                    color, topLeft = Offset((this.size.width - s) / 2, (this.size.height - s) / 2), size = Size(s, s),
                    cornerRadius = androidx.compose.ui.geometry.CornerRadius(s * 0.18f),
                )
            }
            Glyph.PLAY -> {
                val w = this.size.width; val h = this.size.height
                val p = Path().apply {
                    moveTo(w * 0.28f, h * 0.18f); lineTo(w * 0.82f, h * 0.5f); lineTo(w * 0.28f, h * 0.82f); close()
                }
                drawPath(p, color)
            }
            Glyph.BACK -> {
                val w = this.size.width; val h = this.size.height
                val p = Path().apply { moveTo(w * 0.62f, h * 0.2f); lineTo(w * 0.32f, h * 0.5f); lineTo(w * 0.62f, h * 0.8f) }
                drawPath(p, color, style = Stroke(width = w * 0.12f, cap = StrokeCap.Round))
            }
            Glyph.NONE -> Unit
        }
    }
}

/** Fat arrow pointing up, rotated by [degrees]. */
private fun DrawScope.arrow(degrees: Float, color: Color) = rotate(degrees) {
    val w = size.width; val h = size.height
    val p = Path().apply {
        moveTo(w * 0.5f, h * 0.1f)
        lineTo(w * 0.88f, h * 0.5f)
        lineTo(w * 0.63f, h * 0.5f)
        lineTo(w * 0.63f, h * 0.9f)
        lineTo(w * 0.37f, h * 0.9f)
        lineTo(w * 0.37f, h * 0.5f)
        lineTo(w * 0.12f, h * 0.5f)
        close()
    }
    drawPath(p, color)
}

/** Curved "turn" arrow (clockwise unless mirrored). */
private fun DrawScope.turn(color: Color, mirror: Boolean) {
    val w = size.width; val h = size.height
    val sx = if (mirror) -1f else 1f
    fun x(v: Float) = if (mirror) w - v else v
    val stroke = w * 0.14f
    drawArc(
        color, startAngle = if (mirror) 0f else 180f, sweepAngle = if (mirror) -180f else 180f,
        useCenter = false,
        topLeft = Offset(w * 0.18f, h * 0.25f), size = Size(w * 0.64f, h * 0.64f),
        style = Stroke(width = stroke, cap = StrokeCap.Round),
    )
    // arrow head at the end of the arc (right side for clockwise)
    val tipX = x(w * 0.82f)
    val head = Path().apply {
        moveTo(tipX + sx * w * 0.16f, h * 0.52f)
        lineTo(tipX - sx * w * 0.16f, h * 0.52f)
        lineTo(tipX, h * 0.78f)
        close()
    }
    drawPath(head, color)
}
