package com.tgdownloader.pro.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val CharcoalBg = Color(0xFF0B0D10)
val CharcoalSurface = Color(0xFF13171E)
val CharcoalSurfaceVariant = Color(0xFF1B212B)
val NeonGreen = Color(0xFF00F59B)
val NeonGreenInk = Color(0xFF041B11)
val ElectricBlue = Color(0xFF38BDF8)
val DangerRed = Color(0xFFF87171)

private val DarkColors = darkColorScheme(
    primary = NeonGreen,
    onPrimary = NeonGreenInk,
    secondary = ElectricBlue,
    onSecondary = Color(0xFF051923),
    background = CharcoalBg,
    onBackground = Color(0xFFF1F5F9),
    surface = CharcoalSurface,
    onSurface = Color(0xFFF1F5F9),
    surfaceVariant = CharcoalSurfaceVariant,
    onSurfaceVariant = Color(0xFF94A3B8),
    outline = Color(0x26FFFFFF),
    error = DangerRed
)

private val LightColors = lightColorScheme(
    primary = Color(0xFF059669),
    onPrimary = Color.White,
    secondary = Color(0xFF0284C7),
    onSecondary = Color.White,
    background = Color(0xFFF3F5F8),
    onBackground = Color(0xFF0F172A),
    surface = Color.White,
    onSurface = Color(0xFF0F172A),
    surfaceVariant = Color(0xFFE2E8F0),
    onSurfaceVariant = Color(0xFF475569),
    outline = Color(0x1F0F172A),
    error = Color(0xFFDC2626)
)

@Composable
fun TGDownloaderTheme(
    darkTheme: Boolean = true,
    content: @Composable () -> Unit
) {
    MaterialTheme(
        colorScheme = if (darkTheme) DarkColors else LightColors,
        content = content
    )
}
