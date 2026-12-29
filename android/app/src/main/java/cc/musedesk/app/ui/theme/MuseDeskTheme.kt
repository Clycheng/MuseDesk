package cc.musedesk.app.ui.theme

import androidx.compose.animation.core.spring
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import cc.musedesk.app.core.ThemeMode

@Immutable
data class MuseDeskColors(
    val isDark: Boolean,
    val bgCanvas: Color,
    val bgSurface: Color,
    val bgElevated: Color,
    val bgPinnedRow: Color,
    val bgSecondaryFill: Color,
    val separator: Color,
    val inkPrimary: Color,
    val inkSecondary: Color,
    val inkTertiary: Color,
    val accent: Color,
    val memberBubble: Color,
    val warn: Color,
    val danger: Color,
    val success: Color,
    val tabBarFrost: Color
)

val LightMuseDeskColors = MuseDeskColors(
    isDark = false,
    bgCanvas = Color(0xFFF2F2F7),
    bgSurface = Color(0xFFFFFFFF),
    bgElevated = Color(0xFFFFFFFF),
    bgPinnedRow = Color(0xFFF5F5F7),
    bgSecondaryFill = Color(0xFFE9E9EE),
    separator = Color(0x1F3C3C43), // rgba(60,60,67,0.12)
    inkPrimary = Color(0xFF1C1C1E),
    inkSecondary = Color(0xFF8E8E93),
    inkTertiary = Color(0xFFAEAEB2),
    accent = Color(0xFF007AFF),
    memberBubble = Color(0xFF10B981),
    warn = Color(0xFFFF9500),
    danger = Color(0xFFFF3B30),
    success = Color(0xFF34C759),
    tabBarFrost = Color(0xEBF9F9FB)
)

val DarkMuseDeskColors = MuseDeskColors(
    isDark = true,
    bgCanvas = Color(0xFF000000),
    bgSurface = Color(0xFF1C1C1E),
    bgElevated = Color(0xFF2C2C2E),
    bgPinnedRow = Color(0xFF141416),
    bgSecondaryFill = Color(0xFF2C2C2E),
    separator = Color(0x73545458), // rgba(84,84,88,0.45)
    inkPrimary = Color(0xFFFFFFFF),
    inkSecondary = Color(0xFF8E8E93),
    inkTertiary = Color(0xFF636366),
    accent = Color(0xFF0A84FF),
    memberBubble = Color(0xFF10B981),
    warn = Color(0xFFFF9F0A),
    danger = Color(0xFFFF453A),
    success = Color(0xFF30D158),
    tabBarFrost = Color(0xEB161618)
)

val LocalMuseDeskColors = staticCompositionLocalOf { LightMuseDeskColors }

object MuseDeskMotion {
    fun <T> appleSpring() = spring<T>(dampingRatio = 0.86f, stiffness = 380f)
}

@Composable
fun MuseDeskTheme(
    themeMode: ThemeMode,
    content: @Composable () -> Unit
) {
    val dark = when (themeMode) {
        ThemeMode.SYSTEM -> isSystemInDarkTheme()
        ThemeMode.LIGHT -> false
        ThemeMode.DARK -> true
    }
    val palette = if (dark) DarkMuseDeskColors else LightMuseDeskColors
    val m3Scheme = if (dark) {
        darkColorScheme(
            primary = palette.accent,
            onPrimary = Color.White,
            background = palette.bgCanvas,
            onBackground = palette.inkPrimary,
            surface = palette.bgSurface,
            onSurface = palette.inkPrimary,
            surfaceVariant = palette.bgElevated,
            onSurfaceVariant = palette.inkSecondary,
            error = palette.danger,
            outlineVariant = palette.separator
        )
    } else {
        lightColorScheme(
            primary = palette.accent,
            onPrimary = Color.White,
            background = palette.bgCanvas,
            onBackground = palette.inkPrimary,
            surface = palette.bgSurface,
            onSurface = palette.inkPrimary,
            surfaceVariant = palette.bgElevated,
            onSurfaceVariant = palette.inkSecondary,
            error = palette.danger,
            outlineVariant = palette.separator
        )
    }
    CompositionLocalProvider(LocalMuseDeskColors provides palette) {
        MaterialTheme(colorScheme = m3Scheme, content = content)
    }
}
