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
    /** Hyulim Green, darker so that white letters on it are easy to read (--hy-fill in shell.css). */
    val Robot = Color(0xFF008470)
    /** 6 % and 18 % of it in white: the row of tabs and the line under it. */
    val RobotTint = Color(0xFFF0F7F6)
    val RobotLine = Color(0xFFD1E7E3)
    val Card = Color(0xFFFFFFFF)
    val Line = Color(0xFFDBE5E3)
    val InkSoft = Color(0xFF606F6C)

    val Blue = Color(0xFF2563DD)
    val RobotSoft = Color(0xFFE3F5F1)
    val Orange = Color(0xFFB45F06)
    val Green = Color(0xFF15803D)
    val ButtonBlue = Color(0xFF2563DD)
    val Red = Color(0xFFDC2626)
    /** The ink of every text. */
    val Black = Color(0xFF222D2B)
    val Yellow = Color(0xFFF8B62D)
    val Purple = Color(0xFF6452E0)
    /** Demo mode: a dark shade of Hyulim Yellow. */
    val Demo = Color(0xFF7A5200)
    val Gray = Color(0xFF6A6F6E)
    /** What lies behind the cards. */
    val Page = Color(0xFFF1F6F5)
    val PadBase = Color(0xFFE1EBE9)
    val PadKey = Color(0xFFFFFFFF)
    val Grey = Color(0xFF788A87)
}

private val scheme = lightColorScheme(
    primary = HovisColors.Robot,
    onPrimary = Color.White,
    primaryContainer = Color(0xFFDDF2ED),
    onPrimaryContainer = Color(0xFF003D34),
    secondary = HovisColors.Robot,
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFDDF2ED),
    onSecondaryContainer = Color(0xFF003D34),
    tertiary = HovisColors.Demo,
    onTertiary = Color.White,
    background = HovisColors.Page,
    onBackground = HovisColors.Black,
    surface = HovisColors.Page,
    onSurface = HovisColors.Black,
    surfaceVariant = Color(0xFFE8EEED),
    onSurfaceVariant = HovisColors.InkSoft,
    outline = Color(0xFFB6C4C1),
    outlineVariant = HovisColors.Line,
    surfaceContainerLowest = HovisColors.Card,
    surfaceContainerLow = HovisColors.Card,
    surfaceContainer = HovisColors.Card,
    surfaceContainerHigh = HovisColors.Card,
    surfaceContainerHighest = Color(0xFFE8EEED),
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
