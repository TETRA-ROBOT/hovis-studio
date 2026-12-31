package io.github.tetrarobot.hovis.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * A button that fires on touch-down (not on release, like the old joystick apps) and, if
 * [repeatMs] > 0, fires again every [repeatMs] while the finger stays on it.
 * Several HoldButtons can be held at the same time (multi-touch).
 */
@Composable
fun HoldButton(
    onFire: () -> Unit,
    color: Color,
    shape: Shape,
    description: String,
    modifier: Modifier = Modifier,
    repeatMs: Long = 0L,
    onDown: () -> Unit = {},
    onUp: () -> Unit = {},
    content: @Composable BoxScope.() -> Unit,
) {
    var pressed by remember { mutableStateOf(false) }
    val fire by rememberUpdatedState(onFire)
    val down by rememberUpdatedState(onDown)
    val up by rememberUpdatedState(onUp)
    val scope = rememberCoroutineScope()
    val bg = if (pressed) Color.Black.copy(alpha = 0.08f).compositeOver(color) else color
    val edge = if (color.luminance() > 0.9f) Color(0xFFCBD4E8) else Color.Black.copy(alpha = 0.28f).compositeOver(color)
    Box(
        modifier
            .padding(bottom = 4.dp)
            .drawBehind {
                translate(top = 4.dp.toPx()) { drawOutline(shape.createOutline(size, layoutDirection, this), edge) }
            }
            .offset(y = if (pressed) 3.dp else 0.dp)
            .clip(shape)
            .background(bg)
            .border(1.dp, edge, shape)
            .semantics {
                role = Role.Button
                contentDescription = description
                onClick { fire(); true }
            }
            .pointerInput(repeatMs) {
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false)
                    pressed = true
                    down()
                    fire()
                    var job: Job? = null
                    if (repeatMs > 0) {
                        job = scope.launch {
                            while (isActive) {
                                delay(repeatMs)
                                fire()
                            }
                        }
                    }
                    try {
                        waitForUpOrCancellation()
                    } finally {
                        job?.cancel()
                        pressed = false
                        up()
                    }
                }
            },
        contentAlignment = Alignment.Center,
        content = content,
    )
}
