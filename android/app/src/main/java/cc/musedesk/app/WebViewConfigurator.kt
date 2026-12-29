package cc.musedesk.app

import android.annotation.SuppressLint
import android.webkit.CookieManager
import android.webkit.WebSettings
import android.webkit.WebView

/**
 * Applies hardened Chromium WebView settings, cookie isolation, user-agent tagging,
 * and mixed-content policy for MuseDesk.
 */
object WebViewConfigurator {

    const val JS_BRIDGE_NAME = "MuseDeskAndroid"

    @SuppressLint("SetJavaScriptEnabled")
    fun configure(
        webView: WebView,
        serverUrl: String,
        jsBridge: MuseDeskJsBridge,
        fileSaver: MuseDeskFileSaver,
        webViewClient: MuseDeskWebViewClient,
        webChromeClient: MuseDeskWebChromeClient
    ) {
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            @Suppress("DEPRECATION")
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = true
            @Suppress("DEPRECATION")
            allowFileAccessFromFileURLs = false
            @Suppress("DEPRECATION")
            allowUniversalAccessFromFileURLs = false
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = false
            userAgentString = (userAgentString ?: "") + AppConfig.USER_AGENT_SUFFIX
        }
        updateMixedContentPolicy(webView, serverUrl)

        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, false)

        webView.addJavascriptInterface(jsBridge, JS_BRIDGE_NAME)
        webView.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            fileSaver.enqueueHttpDownload(url, userAgent, contentDisposition, mimeType)
        }
        webView.webViewClient = webViewClient
        webView.webChromeClient = webChromeClient
    }

    fun updateMixedContentPolicy(webView: WebView, serverUrl: String) {
        webView.settings.mixedContentMode = if (serverUrl.startsWith("https://", ignoreCase = true)) {
            WebSettings.MIXED_CONTENT_NEVER_ALLOW
        } else {
            WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        }
    }
}
