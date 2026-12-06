package com.example.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

@Immutable
data class TeleVaultExtendedColors(
    val cardBorder: Color,
    val subtleSurface: Color,
    val skyBadgeBg: Color,
    val skyBadgeBorder: Color,
    val skyAccentText: Color,
    val selectedSurfaceBg: Color,
    val selectedBorder: Color,
    val selectedOverlayBg: Color,
    val emeraldBg: Color,
    val emeraldBorder: Color,
    val emeraldText: Color,
    val amberBg: Color,
    val amberBorder: Color,
    val amberText: Color,
    val roseBg: Color,
    val roseBorder: Color,
    val roseText: Color,
    val mutedText: Color
)

private val LightExtendedColors = TeleVaultExtendedColors(
    cardBorder = Slate200,
    subtleSurface = Slate100,
    skyBadgeBg = Sky50,
    skyBadgeBorder = Sky200,
    skyAccentText = Sky700,
    selectedSurfaceBg = Color(0xFF0369A1).copy(alpha = 0.18f),
    selectedBorder = Sky800,
    selectedOverlayBg = Color(0xFF0369A1).copy(alpha = 0.36f),
    emeraldBg = Emerald50,
    emeraldBorder = Emerald200,
    emeraldText = Emerald900,
    amberBg = Amber50,
    amberBorder = Amber200,
    amberText = Amber900,
    roseBg = Rose50,
    roseBorder = Rose200,
    roseText = Rose800,
    mutedText = Slate500
)

private val DarkExtendedColors = TeleVaultExtendedColors(
    cardBorder = DarkBorder,
    subtleSurface = Color(0xFF192338),
    skyBadgeBg = Color(0xFF0C2A44),
    skyBadgeBorder = Color(0xFF164E7A),
    skyAccentText = Color(0xFF38BDF8),
    selectedSurfaceBg = Color(0xFF0284C7).copy(alpha = 0.30f),
    selectedBorder = Sky500,
    selectedOverlayBg = Color(0xFF0369A1).copy(alpha = 0.45f),
    emeraldBg = Color(0xFF062E22),
    emeraldBorder = Color(0xFF065F46),
    emeraldText = Color(0xFF6EE7B7),
    amberBg = Color(0xFF2D1E06),
    amberBorder = Color(0xFF78350F),
    amberText = Color(0xFFFCD34D),
    roseBg = Color(0xFF340D18),
    roseBorder = Color(0xFF881337),
    roseText = Color(0xFFFDA4AF),
    mutedText = Slate400
)

val LocalTeleVaultColors = staticCompositionLocalOf { LightExtendedColors }

private val LightColorScheme = lightColorScheme(
    primary = Sky600,
    onPrimary = PureWhite,
    primaryContainer = Sky50,
    onPrimaryContainer = Sky700,
    secondary = Slate700,
    onSecondary = PureWhite,
    secondaryContainer = Slate100,
    onSecondaryContainer = Slate900,
    tertiary = Emerald600,
    onTertiary = PureWhite,
    background = Slate50,
    onBackground = Slate900,
    surface = PureWhite,
    onSurface = Slate900,
    surfaceVariant = Slate100,
    onSurfaceVariant = Slate600,
    outline = Slate200,
    outlineVariant = Slate100,
    error = Rose600,
    onError = PureWhite,
    errorContainer = Rose50,
    onErrorContainer = Rose800
)

private val DarkColorScheme = darkColorScheme(
    primary = Sky500,
    onPrimary = PureWhite,
    primaryContainer = Color(0xFF0C2A44),
    onPrimaryContainer = Color(0xFFBAE6FD),
    secondary = Slate300,
    onSecondary = Slate900,
    secondaryContainer = Color(0xFF192338),
    onSecondaryContainer = Slate100,
    tertiary = Emerald600,
    onTertiary = PureWhite,
    background = DarkSurface,
    onBackground = Slate50,
    surface = DarkCard,
    onSurface = Slate50,
    surfaceVariant = Color(0xFF192338),
    onSurfaceVariant = Slate300,
    outline = DarkBorder,
    outlineVariant = Color(0xFF1D2940),
    error = Rose600,
    onError = PureWhite,
    errorContainer = Color(0xFF340D18),
    onErrorContainer = Color(0xFFFECDD3)
)

private val TeleVaultShapes = Shapes(
    small = RoundedCornerShape(8.dp),
    medium = RoundedCornerShape(12.dp),
    large = RoundedCornerShape(16.dp),
    extraLarge = RoundedCornerShape(24.dp)
)

@Composable
fun TeleVaultTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit
) {
    val colorScheme = if (darkTheme) DarkColorScheme else LightColorScheme
    val extendedColors = if (darkTheme) DarkExtendedColors else LightExtendedColors

    CompositionLocalProvider(LocalTeleVaultColors provides extendedColors) {
        MaterialTheme(
            colorScheme = colorScheme,
            typography = TeleVaultTypography,
            shapes = TeleVaultShapes,
            content = content
        )
    }
}
