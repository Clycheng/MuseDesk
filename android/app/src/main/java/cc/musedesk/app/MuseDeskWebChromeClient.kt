package cc.musedesk.app

import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.webkit.MimeTypeMap
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient

/**
 * Handles WebView file/image chooser, same-origin microphone permission requests,
 * load progress updates, and target="_blank" popup links.
 */
class MuseDeskWebChromeClient(
    private val serverUrlProvider: () -> String,
    private val callbacks: Callbacks
) : WebChromeClient() {

    interface Callbacks {
        fun onProgressChanged(progress: Int)
        fun onRequestFileChooser(
            filePathCallback: ValueCallback<Array<Uri>>,
            mimeTypes: Array<String>,
            allowMultiple: Boolean
        ): Boolean

        fun onRequestAudioCapturePermission(request: PermissionRequest)
        fun onNavigateSameOrigin(url: String)
        fun onOpenExternalUrl(url: String)
    }

    private val mainHandler = Handler(Looper.getMainLooper())

    override fun onProgressChanged(view: WebView?, newProgress: Int) {
        super.onProgressChanged(view, newProgress)
        callbacks.onProgressChanged(newProgress)
    }

    override fun onShowFileChooser(
        webView: WebView?,
        filePathCallback: ValueCallback<Array<Uri>>?,
        fileChooserParams: FileChooserParams?
    ): Boolean {
        if (filePathCallback == null) return false
        val resolvedMimes = normalizeAcceptTypes(fileChooserParams?.acceptTypes)
        return callbacks.onRequestFileChooser(
            filePathCallback = filePathCallback,
            mimeTypes = resolvedMimes,
            allowMultiple = true
        )
    }

    override fun onPermissionRequest(request: PermissionRequest?) {
        if (request == null) return
        val originUrl = request.origin?.toString()
        if (!ServerUrlValidator.isSameOrigin(serverUrlProvider(), originUrl)) {
            request.deny()
            return
        }

        val wantsAudio = request.resources?.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE) == true
        if (!wantsAudio) {
            request.deny()
            return
        }

        callbacks.onRequestAudioCapturePermission(request)
    }

    override fun onCreateWindow(
        view: WebView?,
        isDialog: Boolean,
        isUserGesture: Boolean,
        resultMsg: Message?
    ): Boolean {
        if (!isUserGesture) return false
        val context = view?.context ?: return false
        val transport = resultMsg?.obj as? WebView.WebViewTransport ?: return false

        val popupWebView = WebView(context)
        var popupDestroyed = false
        val cleanupRunnable = Runnable {
            if (!popupDestroyed) {
                popupDestroyed = true
                popupWebView.stopLoading()
                popupWebView.destroy()
            }
        }
        popupWebView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                popup: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                mainHandler.removeCallbacks(cleanupRunnable)
                val targetUrl = request?.url?.toString()?.trim().orEmpty()
                if (targetUrl.isNotEmpty()) {
                    if (ServerUrlValidator.isSameOrigin(serverUrlProvider(), targetUrl)) {
                        callbacks.onNavigateSameOrigin(targetUrl)
                    } else if (ServerUrlValidator.isCustomTabSafeUrl(targetUrl)) {
                        callbacks.onOpenExternalUrl(targetUrl)
                    }
                }
                if (!popupDestroyed) {
                    popupDestroyed = true
                    (popup ?: popupWebView).destroy()
                }
                return true
            }
        }
        mainHandler.postDelayed(cleanupRunnable, POPUP_CLEANUP_TIMEOUT_MS)

        transport.webView = popupWebView
        resultMsg.sendToTarget()
        return true
    }

    private fun normalizeAcceptTypes(rawAcceptTypes: Array<String>?): Array<String> {
        if (rawAcceptTypes.isNullOrEmpty()) return emptyArray()
        val mimeMap = MimeTypeMap.getSingleton()
        val results = LinkedHashSet<String>()
        for (rawEntry in rawAcceptTypes) {
            for (token in rawEntry.split(',')) {
                val cleaned = token.trim()
                if (cleaned.isEmpty()) continue
                if (cleaned == "*/*") return emptyArray()
                when {
                    cleaned.contains('/') -> results.add(cleaned)
                    cleaned.startsWith(".") -> {
                        val ext = cleaned.substring(1).lowercase()
                        val mapped = mimeMap.getMimeTypeFromExtension(ext)
                        if (!mapped.isNullOrBlank()) {
                            results.add(mapped)
                        }
                    }
                }
            }
        }
        return results.toTypedArray()
    }

    companion object {
        private const val POPUP_CLEANUP_TIMEOUT_MS = 5_000L
    }
}
