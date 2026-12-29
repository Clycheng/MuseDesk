package cc.musedesk.app

import android.graphics.Bitmap
import android.net.http.SslError
import android.webkit.SslErrorHandler
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient

/**
 * Enforces same-origin navigation inside WebView, routes external links to Chrome Custom Tabs,
 * blocks unsafe schemes/SSL errors, and reports main-frame network failures cleanly.
 */
class MuseDeskWebViewClient(
    private val serverUrlProvider: () -> String,
    private val callbacks: Callbacks
) : WebViewClient() {

    interface Callbacks {
        fun onCurrentUrlChanged(url: String?)
        fun onMainFramePageStarted(url: String?)
        fun onMainFramePageFinished(url: String?)
        fun onMainFrameError(isSslError: Boolean, failingUrl: String?, description: String?)
        fun onOpenExternalUrl(url: String)
    }

    override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
        val targetUrl = request?.url?.toString()?.trim().orEmpty()
        if (targetUrl.isEmpty()) return true

        if (ServerUrlValidator.isSameOrigin(serverUrlProvider(), targetUrl)) {
            return false
        }

        // Block cross-origin navigations triggered from subframes (e.g. sandboxed srcDoc iframes)
        if (request?.isForMainFrame == false) {
            return true
        }

        if (ServerUrlValidator.isCustomTabSafeUrl(targetUrl)) {
            callbacks.onOpenExternalUrl(targetUrl)
            return true
        }

        val lower = targetUrl.lowercase()
        if (lower.startsWith("mailto:") || lower.startsWith("tel:")) {
            callbacks.onOpenExternalUrl(targetUrl)
            return true
        }

        // Block javascript:, file:, content:, data:, blob:, intent:, etc.
        return true
    }

    override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
        super.onPageStarted(view, url, favicon)
        callbacks.onCurrentUrlChanged(url)
        callbacks.onMainFramePageStarted(url)
    }

    override fun onPageCommitVisible(view: WebView?, url: String?) {
        super.onPageCommitVisible(view, url)
        callbacks.onCurrentUrlChanged(url)
    }

    override fun onPageFinished(view: WebView?, url: String?) {
        super.onPageFinished(view, url)
        callbacks.onCurrentUrlChanged(url)
        callbacks.onMainFramePageFinished(url)
    }

    override fun doUpdateVisitedHistory(view: WebView?, url: String?, isReload: Boolean) {
        super.doUpdateVisitedHistory(view, url, isReload)
        callbacks.onCurrentUrlChanged(url)
    }

    override fun onReceivedError(
        view: WebView?,
        request: WebResourceRequest?,
        error: WebResourceError?
    ) {
        super.onReceivedError(view, request, error)
        if (request?.isForMainFrame != true) return
        val desc = error?.description?.toString()
        if (desc == "net::ERR_ABORTED") return
        callbacks.onMainFrameError(
            isSslError = false,
            failingUrl = request.url?.toString(),
            description = desc
        )
    }

    override fun onReceivedSslError(
        view: WebView?,
        handler: SslErrorHandler?,
        error: SslError?
    ) {
        // Strictly refuse invalid TLS certificates
        handler?.cancel()
        val failingUrl = error?.url
        if (failingUrl == null || ServerUrlValidator.isSameOrigin(serverUrlProvider(), failingUrl)) {
            callbacks.onMainFrameError(
                isSslError = true,
                failingUrl = failingUrl,
                description = null
            )
        }
    }
}
