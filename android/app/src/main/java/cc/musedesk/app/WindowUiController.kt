package cc.musedesk.app

import android.app.Activity
import android.graphics.Color
import android.os.Build
import android.view.HapticFeedbackConstants
import android.view.View
import android.widget.FrameLayout
import android.widget.TextView
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.google.android.material.progressindicator.LinearProgressIndicator

/**
 * Manages edge-to-edge system/IME window insets, status/navigation bar theme styling,
 * haptic feedback, top load progress bar, and the main-frame offline/error overlay.
 */
class WindowUiController(
    private val activity: Activity,
    private val rootContainer: FrameLayout,
    private val topProgressBar: LinearProgressIndicator,
    private val errorOverlay: FrameLayout,
    private val errorTitle: TextView,
    private val errorMessage: TextView,
    private val errorUrlText: TextView
) {

    @Suppress("DEPRECATION")
    fun setupEdgeToEdgeAndInsets() {
        val window = activity.window
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
        }

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, windowInsets ->
            val insets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime()
            )
            view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
            WindowInsetsCompat.CONSUMED
        }
    }

    fun applyTheme(isDark: Boolean) {
        val bgColor = ContextCompat.getColor(
            activity,
            if (isDark) R.color.brand_dark_bg else R.color.brand_light_bg
        )
        rootContainer.setBackgroundColor(bgColor)
        activity.window.decorView.setBackgroundColor(bgColor)

        val controller = WindowInsetsControllerCompat(activity.window, activity.window.decorView)
        controller.isAppearanceLightStatusBars = !isDark
        controller.isAppearanceLightNavigationBars = !isDark
    }

    fun performHaptic(kind: String) {
        val constant = when (kind) {
            "confirm" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                HapticFeedbackConstants.CONFIRM
            } else {
                HapticFeedbackConstants.KEYBOARD_TAP
            }
            "tick" -> HapticFeedbackConstants.CLOCK_TICK
            "heavy" -> HapticFeedbackConstants.LONG_PRESS
            else -> HapticFeedbackConstants.VIRTUAL_KEY
        }
        rootContainer.performHapticFeedback(constant)
    }

    fun updateProgress(progress: Int) {
        if (progress in 1..99) {
            topProgressBar.visibility = View.VISIBLE
            topProgressBar.setProgressCompat(progress, true)
        } else {
            topProgressBar.visibility = View.GONE
        }
    }

    fun hideProgress() {
        topProgressBar.visibility = View.GONE
    }

    fun isErrorVisible(): Boolean = errorOverlay.visibility == View.VISIBLE

    fun showError(isSslError: Boolean, displayUrl: String) {
        hideProgress()
        errorTitle.setText(R.string.error_title)
        errorMessage.setText(if (isSslError) R.string.error_ssl_subtitle else R.string.error_subtitle)
        errorUrlText.text = displayUrl
        errorOverlay.visibility = View.VISIBLE
    }

    fun hideError() {
        errorOverlay.visibility = View.GONE
    }
}
