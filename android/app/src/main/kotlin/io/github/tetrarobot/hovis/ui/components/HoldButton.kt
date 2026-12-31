package io.github.tetrarobot.hovis.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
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
import androidx.compose.ui.draw.scale
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.compositeOver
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
    val bg = if (pressed) Color.Black.copy(alpha = 0.22f).compositeOver(color) else color
    Box(
        modifier
            .scale(if (pressed) 0.94f else 1f)
            .shadow(if (pressed) 1.dp else 5.dp, shape)
            .clip(shape)
            .background(bg)
            .border(2.dp, Color.Black.copy(alpha = 0.08f), shape)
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
