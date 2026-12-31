package io.github.tetrarobot.hovis.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.tetrarobot.hovis.protocol.Control
import io.github.tetrarobot.hovis.ui.theme.HovisColors

/** What one key on a pad shows and sends. */
class KeySpec(
    val control: Control,
    val label: String,
    val glyph: Glyph = Glyph.NONE,
    val color: Color = HovisColors.PadKey,
    val text: String? = null,
)

fun Control.codeHex(): String = "%02X".format(code)

/**
 * One control button: glyph (or text) plus the small hex code it sends.
 * Keys that repeat while held get a yellow ring.
 */
@Composable
fun ControlKey(
    spec: KeySpec,
    onSend: (Control) -> Unit,
    onPress: () -> Unit,
    modifier: Modifier = Modifier,
    shape: Shape = RoundedCornerShape(16.dp),
    glyphSize: Dp = 30.dp,
    showCode: Boolean = true,
    textSize: TextUnit = 18.sp,
) {
    val content = if (spec.color.luminance() > 0.5f) HovisColors.Black else Color.White
    val ring = if (spec.control.repeats) Modifier.border(3.dp, HovisColors.Yellow, shape) else Modifier
    HoldButton(
        onFire = { onSend(spec.control) },
        onDown = onPress,
        color = spec.color,
        shape = shape,
        description = "${spec.label} (0x${spec.control.codeHex()})",
        repeatMs = spec.control.repeatMs,
        modifier = modifier.then(ring),
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
            if (spec.text != null) {
                Text(
                    spec.text,
                    color = content,
                    fontWeight = FontWeight.Bold,
                    fontSize = textSize,
                    textAlign = TextAlign.Center,
                    maxLines = 1,
                )
            } else {
                GlyphIcon(spec.glyph, content, size = glyphSize)
            }
            if (showCode) {
                Text(
                    spec.control.codeHex(),
                    color = content.copy(alpha = 0.6f),
                    fontSize = 11.sp,
                    lineHeight = 12.sp,
                    fontWeight = FontWeight.Bold,
                )
            }
        }
    }
}

/**
 * A round pad with up / down / left / right keys and an optional centre key, always square.
 * Missing directions leave an empty cell.
 */
@Composable
fun DPad(
    up: KeySpec?,
    down: KeySpec?,
    left: KeySpec?,
    right: KeySpec?,
    center: KeySpec?,
    onSend: (Control) -> Unit,
    onPress: () -> Unit,
    modifier: Modifier = Modifier,
    baseColor: Color = HovisColors.PadBase,
    title: String? = null,
) {
    Box(
        modifier
            .aspectRatio(1f, matchHeightConstraintsFirst = true)
            .background(baseColor, CircleShape)
            .padding(10.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Cell(null, onSend, onPress, title, Alignment.TopStart)
                Cell(up, onSend, onPress)
                Cell(null, onSend, onPress)
            }
            Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Cell(left, onSend, onPress)
                Cell(center, onSend, onPress, round = true)
                Cell(right, onSend, onPress)
            }
            Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Cell(null, onSend, onPress)
                Cell(down, onSend, onPress)
                Cell(null, onSend, onPress)
            }
        }
    }
}

@Composable
private fun androidx.compose.foundation.layout.RowScope.Cell(
    spec: KeySpec?,
    onSend: (Control) -> Unit,
    onPress: () -> Unit,
    caption: String? = null,
    captionAlign: Alignment = Alignment.Center,
    round: Boolean = false,
) {
    Box(Modifier.weight(1f).fillMaxSize(), contentAlignment = captionAlign) {
        when {
            spec != null -> ControlKey(
                spec, onSend, onPress,
                modifier = Modifier.fillMaxSize(),
                shape = if (round) CircleShape else RoundedCornerShape(16.dp),
            )
            caption != null -> Text(
                caption,
                style = MaterialTheme.typography.labelLarge,
                color = HovisColors.Black.copy(alpha = 0.7f),
                modifier = Modifier.padding(start = 6.dp, top = 6.dp),
            )
            else -> Spacer(Modifier.size(1.dp))
        }
    }
}
