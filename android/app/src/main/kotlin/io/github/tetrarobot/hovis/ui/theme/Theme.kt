package io.github.tetrarobot.hovis.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

object HovisColors {
    val Blue = Color(0xFF1E5AA8)
    val BlueLight = Color(0xFFDCE8F8)
    val Orange = Color(0xFFFF8A00)
    val Green = Color(0xFF2E9E4F)
    val ButtonBlue = Color(0xFF2F6FE0)
    val Red = Color(0xFFE0403A)
    val Black = Color(0xFF2B2B2B)
    val Yellow = Color(0xFFF2B705)
    val Purple = Color(0xFF7A4CC2)
    val Cream = Color(0xFFF7F4EC)
    val PadBase = Color(0xFFE9E3D4)
    val PadKey = Color(0xFFFFFFFF)
    val Grey = Color(0xFF8A8A8A)
}

private val scheme = lightColorScheme(
    primary = HovisColors.Blue,
    onPrimary = Color.White,
    primaryContainer = HovisColors.BlueLight,
    onPrimaryContainer = Color(0xFF0B2A52),
    secondary = HovisColors.Orange,
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFFFE3C2),
    onSecondaryContainer = Color(0xFF4A2800),
    tertiary = HovisColors.Green,
    onTertiary = Color.White,
    background = HovisColors.Cream,
    surface = HovisColors.Cream,
    surfaceContainer = Color(0xFFFFFFFF),
    surfaceContainerLow = Color(0xFFFFFCF5),
    surfaceContainerHigh = Color(0xFFF0EBDF),
    error = Color(0xFFC62828),
)

private val base = Typography()
private val typography = Typography(
    headlineMedium = base.headlineMedium.copy(fontWeight = FontWeight.Bold),
    headlineSmall = base.headlineSmall.copy(fontWeight = FontWeight.Bold),
    titleLarge = base.titleLarge.copy(fontWeight = FontWeight.Bold),
    titleMedium = base.titleMedium.copy(fontWeight = FontWeight.Bold, fontSize = 18.sp),
    bodyLarge = base.bodyLarge.copy(fontSize = 17.sp, lineHeight = 26.sp),
    bodyMedium = base.bodyMedium.copy(fontSize = 15.sp, lineHeight = 22.sp),
    labelLarge = base.labelLarge.copy(fontSize = 16.sp, fontWeight = FontWeight.Bold),
)

val MonoStyle = TextStyle(fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace, fontSize = 13.sp)

@Composable
fun HovisTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = scheme, typography = typography, content = content)
}
