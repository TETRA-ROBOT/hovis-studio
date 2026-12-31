package io.github.tetrarobot.hovis.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ButtonColors
import androidx.compose.material3.ButtonDefaults
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import io.github.tetrarobot.hovis.ui.theme.HovisColors

// The buttons of the Studio (renderer/css/studio.css): .btn and .btn.ghost.

private val shape = RoundedCornerShape(10.dp)
private val padding = PaddingValues(horizontal = 16.dp, vertical = 8.dp)

@Composable
fun Button(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    colors: ButtonColors = ButtonDefaults.buttonColors(),
    contentPadding: PaddingValues = padding,
    content: @Composable RowScope.() -> Unit,
) = androidx.compose.material3.Button(onClick, modifier, enabled, shape = shape, colors = colors, contentPadding = contentPadding, content = content)

@Composable
fun OutlinedButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    contentPadding: PaddingValues = padding,
    content: @Composable RowScope.() -> Unit,
) = androidx.compose.material3.OutlinedButton(
    onClick, modifier, enabled,
    shape = shape,
    colors = ButtonDefaults.outlinedButtonColors(containerColor = HovisColors.Card, contentColor = HovisColors.Black),
    border = BorderStroke(1.dp, HovisColors.Line),
    contentPadding = contentPadding,
    content = content,
)
