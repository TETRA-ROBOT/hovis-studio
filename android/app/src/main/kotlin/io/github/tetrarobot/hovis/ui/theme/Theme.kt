package io.github.tetrarobot.hovis.ui.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** The colours of the Studio's page (src/renderer/css/shell.css and studio.css); the remote is a tab of its 🦾 robot area. */
object HovisColors {
    /** The robot area: its tabs, its buttons. */
    val Robot = Color(0xFF0A776B)
    /** 6 % and 18 % of it in white: the row of tabs and the line under it. */
    val RobotTint = Color(0xFFF0F7F6)
    val RobotLine = Color(0xFFD3E7E4)
    val Card = Color(0xFFFFFFFF)
    val Line = Color(0xFFDDE3EE)
    val InkSoft = Color(0xFF626B86)

    val Blue = Color(0xFF2563DD)
    val BlueLight = Color(0xFFE5EDFF)
    val Orange = Color(0xFFB45F06)
    val Green = Color(0xFF15803D)
    val ButtonBlue = Color(0xFF2563DD)
    val Red = Color(0xFFDC2626)
    /** The ink of every text. */
    val Black = Color(0xFF232A42)
    val Yellow = Color(0xFFF2B705)
    val Purple = Color(0xFF6452E0)
    /** What lies behind the cards. */
    val Page = Color(0xFFF3F5FA)
    val PadBase = Color(0xFFE4E9F4)
    val PadKey = Color(0xFFFFFFFF)
    val Grey = Color(0xFF7D86A0)
}

private val scheme = lightColorScheme(
    primary = HovisColors.Robot,
    onPrimary = Color.White,
    primaryContainer = Color(0xFFD9EFEC),
    onPrimaryContainer = Color(0xFF043B35),
    secondary = HovisColors.Robot,
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFD9EFEC),
    onSecondaryContainer = Color(0xFF043B35),
    tertiary = HovisColors.Purple,
    onTertiary = Color.White,
    background = HovisColors.Page,
    onBackground = HovisColors.Black,
    surface = HovisColors.Page,
    onSurface = HovisColors.Black,
    surfaceVariant = Color(0xFFE9EDF5),
    onSurfaceVariant = HovisColors.InkSoft,
    outline = Color(0xFFB9C1D3),
    outlineVariant = HovisColors.Line,
    surfaceContainerLowest = HovisColors.Card,
    surfaceContainerLow = HovisColors.Card,
    surfaceContainer = HovisColors.Card,
    surfaceContainerHigh = HovisColors.Card,
    surfaceContainerHighest = Color(0xFFE9EDF5),
    error = HovisColors.Red,
)

private val shapes = Shapes(
    extraSmall = RoundedCornerShape(8.dp),
    small = RoundedCornerShape(10.dp),
    medium = RoundedCornerShape(12.dp),
    large = RoundedCornerShape(14.dp),
    extraLarge = RoundedCornerShape(20.dp),
)

private val base = Typography()
private val typography = Typography(
    headlineMedium = base.headlineMedium.copy(fontWeight = FontWeight.Bold),
    headlineSmall = base.headlineSmall.copy(fontWeight = FontWeight.Bold),
    titleLarge = base.titleLarge.copy(fontWeight = FontWeight.Bold, fontSize = 20.sp),
    titleMedium = base.titleMedium.copy(fontWeight = FontWeight.Bold, fontSize = 16.sp),
    bodyLarge = base.bodyLarge.copy(fontSize = 15.sp, lineHeight = 23.sp, letterSpacing = 0.sp),
    bodyMedium = base.bodyMedium.copy(fontSize = 13.5.sp, lineHeight = 20.sp, letterSpacing = 0.sp),
    bodySmall = base.bodySmall.copy(fontSize = 12.5.sp, lineHeight = 18.sp, letterSpacing = 0.sp),
    labelLarge = base.labelLarge.copy(fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.sp),
)

val MonoStyle = TextStyle(fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace, fontSize = 13.sp)

@Composable
fun HovisTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = scheme, shapes = shapes, typography = typography, content = content)
}
