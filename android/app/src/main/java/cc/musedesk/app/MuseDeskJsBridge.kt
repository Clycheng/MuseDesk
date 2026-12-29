package cc.musedesk.app

import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface

/**
 * Origin- and token-guarded JavaScript bridge exposed as `window.MuseDeskAndroid`.
 * Every action requires both a valid per-session document-start token and an authorized server origin.
 */
class MuseDeskJsBridge(
    private val host: Host,
    private val speechBridge: MuseDeskSpeechBridge,
    private val fileSaver: MuseDeskFileSaver,
    private val notificationHelper: MuseDeskNotificationHelper
) {

    interface Host {
        fun isValidBridgeToken(token: String?): Boolean
        fun isAuthorizedOriginFast(): Boolean
        fun isAuthorizedOriginOnMainThread(): Boolean
        fun isInForeground(): Boolean
        fun performHaptic(kind: String)
        fun applyTheme(isDark: Boolean)
        fun openServerSettings()
    }

    private val mainHandler = Handler(Looper.getMainLooper())

    private fun isAuthorizedFast(token: String?): Boolean {
        return host.isValidBridgeToken(token) && host.isAuthorizedOriginFast()
    }

    @JavascriptInterface
    fun getAppVersion(token: String?): String {
        if (!isAuthorizedFast(token)) return ""
        return BuildConfig.VERSION_NAME
    }

    @JavascriptInterface
    fun isSpeechSupported(token: String?): Boolean {
        if (!isAuthorizedFast(token)) return false
        return speechBridge.isSpeechSupported()
    }

    @JavascriptInterface
    fun startSpeech(token: String?, lang: String?): Boolean {
        if (!isAuthorizedFast(token)) return false
        return speechBridge.startSpeech(lang.orEmpty())
    }

    @JavascriptInterface
    fun stopSpeech(token: String?) {
        if (!isAuthorizedFast(token)) return
        speechBridge.stopSpeech()
    }

    @JavascriptInterface
    fun cancelSpeech(token: String?) {
        if (!isAuthorizedFast(token)) return
        speechBridge.cancelSpeech()
    }

    @JavascriptInterface
    fun isTtsSupported(token: String?): Boolean {
        if (!isAuthorizedFast(token)) return false
        return speechBridge.isTtsSupported()
    }

    @JavascriptInterface
    fun speakText(token: String?, text: String?, lang: String?): Boolean {
        if (!isAuthorizedFast(token)) return false
        return speechBridge.speakText(text.orEmpty(), lang.orEmpty())
    }

    @JavascriptInterface
    fun stopSpeak(token: String?) {
        if (!isAuthorizedFast(token)) return
        speechBridge.stopSpeak()
    }

    @JavascriptInterface
    fun haptic(token: String?, kind: String?) {
        if (!isAuthorizedFast(token)) return
        val safeKind = kind.orEmpty()
        mainHandler.post {
            if (host.isValidBridgeToken(token) && host.isAuthorizedOriginOnMainThread()) {
                host.performHaptic(safeKind)
            }
        }
    }

    @JavascriptInterface
    fun setTheme(token: String?, isDark: Boolean) {
        if (!isAuthorizedFast(token)) return
        mainHandler.post {
            if (host.isValidBridgeToken(token) && host.isAuthorizedOriginOnMainThread()) {
                host.applyTheme(isDark)
            }
        }
    }

    @JavascriptInterface
    fun notify(token: String?, title: String?, body: String?, threadId: String?) {
        if (!isAuthorizedFast(token)) return
        if (host.isInForeground()) return
        notificationHelper.showBackgroundNotification(
            title = title.orEmpty(),
            body = body.orEmpty(),
            threadId = threadId.orEmpty()
        )
    }

    @JavascriptInterface
    fun saveBase64File(
        token: String?,
        filename: String?,
        mimeType: String?,
        base64Data: String?
    ): Boolean {
        if (!isAuthorizedFast(token)) return false
        return fileSaver.saveBase64File(
            filename = filename.orEmpty(),
            mimeType = mimeType.orEmpty(),
            base64Data = base64Data.orEmpty()
        )
    }

    @JavascriptInterface
    fun openServerSettings(token: String?) {
        if (!isAuthorizedFast(token)) return
        mainHandler.post {
            if (host.isValidBridgeToken(token) && host.isAuthorizedOriginOnMainThread()) {
                host.openServerSettings()
            }
        }
    }
}
