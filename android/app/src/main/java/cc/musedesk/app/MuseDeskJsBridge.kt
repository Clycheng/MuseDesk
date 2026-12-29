package cc.musedesk.app

import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface

/**
 * Origin-guarded JavaScript bridge exposed as `window.MuseDeskAndroid`.
 * Every action verifies the active WebView page matches the validated MuseDesk server origin.
 */
class MuseDeskJsBridge(
    private val host: Host,
    private val speechBridge: MuseDeskSpeechBridge,
    private val fileSaver: MuseDeskFileSaver,
    private val notificationHelper: MuseDeskNotificationHelper
) {

    interface Host {
        fun isAuthorizedOriginFast(): Boolean
        fun isAuthorizedOriginOnMainThread(): Boolean
        fun isInForeground(): Boolean
        fun performHaptic(kind: String)
        fun applyTheme(isDark: Boolean)
        fun openServerSettings()
    }

    private val mainHandler = Handler(Looper.getMainLooper())

    @JavascriptInterface
    fun getAppVersion(): String {
        if (!host.isAuthorizedOriginFast()) return ""
        return BuildConfig.VERSION_NAME
    }

    @JavascriptInterface
    fun isSpeechSupported(): Boolean {
        if (!host.isAuthorizedOriginFast()) return false
        return speechBridge.isSpeechSupported()
    }

    @JavascriptInterface
    fun startSpeech(lang: String?): Boolean {
        if (!host.isAuthorizedOriginFast()) return false
        return speechBridge.startSpeech(lang.orEmpty())
    }

    @JavascriptInterface
    fun stopSpeech() {
        if (!host.isAuthorizedOriginFast()) return
        speechBridge.stopSpeech()
    }

    @JavascriptInterface
    fun cancelSpeech() {
        if (!host.isAuthorizedOriginFast()) return
        speechBridge.cancelSpeech()
    }

    @JavascriptInterface
    fun isTtsSupported(): Boolean {
        if (!host.isAuthorizedOriginFast()) return false
        return speechBridge.isTtsSupported()
    }

    @JavascriptInterface
    fun speakText(text: String?, lang: String?): Boolean {
        if (!host.isAuthorizedOriginFast()) return false
        return speechBridge.speakText(text.orEmpty(), lang.orEmpty())
    }

    @JavascriptInterface
    fun stopSpeak() {
        if (!host.isAuthorizedOriginFast()) return
        speechBridge.stopSpeak()
    }

    @JavascriptInterface
    fun haptic(kind: String?) {
        if (!host.isAuthorizedOriginFast()) return
        val safeKind = kind.orEmpty()
        mainHandler.post {
            if (host.isAuthorizedOriginOnMainThread()) {
                host.performHaptic(safeKind)
            }
        }
    }

    @JavascriptInterface
    fun setTheme(isDark: Boolean) {
        if (!host.isAuthorizedOriginFast()) return
        mainHandler.post {
            if (host.isAuthorizedOriginOnMainThread()) {
                host.applyTheme(isDark)
            }
        }
    }

    @JavascriptInterface
    fun notify(title: String?, body: String?, threadId: String?) {
        if (!host.isAuthorizedOriginFast()) return
        if (host.isInForeground()) return
        notificationHelper.showBackgroundNotification(
            title = title.orEmpty(),
            body = body.orEmpty(),
            threadId = threadId.orEmpty()
        )
    }

    @JavascriptInterface
    fun saveBase64File(filename: String?, mimeType: String?, base64Data: String?): Boolean {
        if (!host.isAuthorizedOriginFast()) return false
        return fileSaver.saveBase64File(
            filename = filename.orEmpty(),
            mimeType = mimeType.orEmpty(),
            base64Data = base64Data.orEmpty()
        )
    }

    @JavascriptInterface
    fun openServerSettings() {
        if (!host.isAuthorizedOriginFast()) return
        mainHandler.post {
            if (host.isAuthorizedOriginOnMainThread()) {
                host.openServerSettings()
            }
        }
    }
}
