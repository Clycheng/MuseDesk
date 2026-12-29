package cc.musedesk.app

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.webkit.ScriptHandler
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.google.android.material.button.MaterialButton
import org.json.JSONObject

class MainActivity : AppCompatActivity(), MuseDeskJsBridge.Host {

    private lateinit var appConfig: AppConfig
    private lateinit var webView: WebView
    private lateinit var uiController: WindowUiController

    private lateinit var speechBridge: MuseDeskSpeechBridge
    private lateinit var fileSaver: MuseDeskFileSaver
    private lateinit var notificationHelper: MuseDeskNotificationHelper
    private lateinit var jsBridge: MuseDeskJsBridge
    private lateinit var fileChooserHelper: FileChooserHelper
    private val bridgeTokenGuard = BridgeTokenGuard()
    private var bridgeTokenScriptHandler: ScriptHandler? = null

    @Volatile
    private var activeServerUrl: String = AppConfig.DEFAULT_SERVER_URL

    @Volatile
    private var currentAuthorizedOrigin: Boolean = false

    @Volatile
    private var inForeground: Boolean = false

    private var hasCompletedInitialLoad: Boolean = false
    private var pendingThreadId: String? = null
    private var lastBackPressedAtMs: Long = 0L
    private var pendingWebAudioRequest: PermissionRequest? = null

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        fileChooserHelper.onActivityResult(result)
    }

    private val recordAudioPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        val webRequest = pendingWebAudioRequest
        pendingWebAudioRequest = null
        if (webRequest != null) {
            if (granted) {
                webRequest.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
            } else {
                webRequest.deny()
            }
        }
        speechBridge.onAudioPermissionResult(granted)
    }

    private val notificationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { _ -> Unit }

    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)

        appConfig = AppConfig(this)
        activeServerUrl = appConfig.getServerUrl()
        pendingThreadId = extractThreadId(intent)
        fileChooserHelper = FileChooserHelper(this, fileChooserLauncher)

        setContentView(R.layout.activity_main)
        bindViewsAndUi()
        initBridgesAndWebView()
        registerBackNavigation()
        requestNotificationPermissionIfNeeded()

        loadConfiguredServer()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val threadId = extractThreadId(intent) ?: return
        pendingThreadId = threadId
        if (hasCompletedInitialLoad) {
            dispatchPendingThreadOpen()
        }
    }

    override fun onResume() {
        super.onResume()
        inForeground = true
        webView.onResume()
        webView.resumeTimers()
        if (hasCompletedInitialLoad && isAuthorizedOriginOnMainThread()) {
            webView.evaluateJavascript(
                "window.__musedeskHandleAndroidResume && window.__musedeskHandleAndroidResume()",
                null
            )
            dispatchPendingThreadOpen()
        }
    }

    override fun onPause() {
        inForeground = false
        if (!speechBridge.isAwaitingAudioPermission()) {
            speechBridge.cancelSpeech()
        }
        CookieManager.getInstance().flush()
        webView.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        fileChooserHelper.clearPending()
        pendingWebAudioRequest?.deny()
        pendingWebAudioRequest = null

        speechBridge.release()
        bridgeTokenScriptHandler?.remove()
        bridgeTokenScriptHandler = null
        webView.removeJavascriptInterface(WebViewConfigurator.JS_BRIDGE_NAME)
        webView.stopLoading()
        webView.destroy()
        super.onDestroy()
    }

    override fun isValidBridgeToken(token: String?): Boolean = bridgeTokenGuard.isValid(token)

    override fun isAuthorizedOriginFast(): Boolean = currentAuthorizedOrigin

    override fun isAuthorizedOriginOnMainThread(): Boolean {
        if (isDestroyed || isFinishing) return false
        val allowed = ServerUrlValidator.isSameOrigin(activeServerUrl, webView.url)
        currentAuthorizedOrigin = allowed
        return allowed
    }

    override fun isInForeground(): Boolean = inForeground

    override fun performHaptic(kind: String) = uiController.performHaptic(kind)

    override fun applyTheme(isDark: Boolean) = uiController.applyTheme(isDark)

    override fun openServerSettings() {
        ServerSettingsDialog.show(this, activeServerUrl) { updatedUrl ->
            appConfig.setServerUrl(updatedUrl)
            activeServerUrl = updatedUrl
            WebViewConfigurator.updateMixedContentPolicy(webView, updatedUrl)
            installOriginBridgeToken(rotate = true)
            loadConfiguredServer()
        }
    }

    private fun bindViewsAndUi() {
        webView = findViewById(R.id.webView)
        uiController = WindowUiController(
            activity = this,
            rootContainer = findViewById(R.id.rootContainer),
            topProgressBar = findViewById(R.id.topProgressBar),
            errorOverlay = findViewById(R.id.errorOverlay),
            errorTitle = findViewById(R.id.errorTitle),
            errorMessage = findViewById(R.id.errorMessage),
            errorUrlText = findViewById(R.id.errorUrlText)
        )
        uiController.setupEdgeToEdgeAndInsets()
        uiController.applyTheme(isDark = true)

        findViewById<MaterialButton>(R.id.btnReload).setOnClickListener {
            uiController.hideError()
            loadConfiguredServer()
        }
        findViewById<MaterialButton>(R.id.btnServerSettings).setOnClickListener {
            openServerSettings()
        }
    }

    private fun initBridgesAndWebView() {
        notificationHelper = MuseDeskNotificationHelper(this)
        fileSaver = MuseDeskFileSaver(this) { activeServerUrl }
        speechBridge = MuseDeskSpeechBridge(
            context = this,
            webViewProvider = { webView },
            isAuthorizedOriginProvider = { isAuthorizedOriginOnMainThread() },
            requestAudioPermission = {
                recordAudioPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
            }
        )
        jsBridge = MuseDeskJsBridge(
            host = this,
            speechBridge = speechBridge,
            fileSaver = fileSaver,
            notificationHelper = notificationHelper
        )

        val webViewClient = MuseDeskWebViewClient(
            serverUrlProvider = { activeServerUrl },
            callbacks = object : MuseDeskWebViewClient.Callbacks {
                override fun onCurrentUrlChanged(url: String?) {
                    currentAuthorizedOrigin = ServerUrlValidator.isSameOrigin(activeServerUrl, url)
                }

                override fun onMainFramePageStarted(url: String?) {
                    uiController.hideError()
                }

                override fun onMainFramePageFinished(url: String?) {
                    hasCompletedInitialLoad = true
                    uiController.hideProgress()
                    dispatchPendingThreadOpen()
                }

                override fun onMainFrameError(
                    isSslError: Boolean,
                    failingUrl: String?,
                    description: String?
                ) {
                    uiController.showError(isSslError, failingUrl ?: activeServerUrl)
                }

                override fun onOpenExternalUrl(url: String) {
                    ExternalLinkLauncher.open(this@MainActivity, url)
                }
            }
        )

        val webChromeClient = MuseDeskWebChromeClient(
            serverUrlProvider = { activeServerUrl },
            callbacks = object : MuseDeskWebChromeClient.Callbacks {
                override fun onProgressChanged(progress: Int) = uiController.updateProgress(progress)

                override fun onRequestFileChooser(
                    filePathCallback: ValueCallback<Array<Uri>>,
                    mimeTypes: Array<String>,
                    allowMultiple: Boolean
                ): Boolean = fileChooserHelper.launch(filePathCallback, mimeTypes, allowMultiple)

                override fun onRequestAudioCapturePermission(request: PermissionRequest) {
                    handleWebAudioPermissionRequest(request)
                }

                override fun onNavigateSameOrigin(url: String) {
                    webView.loadUrl(url)
                }

                override fun onOpenExternalUrl(url: String) {
                    ExternalLinkLauncher.open(this@MainActivity, url)
                }
            }
        )

        WebViewConfigurator.configure(
            webView = webView,
            serverUrl = activeServerUrl,
            jsBridge = jsBridge,
            fileSaver = fileSaver,
            webViewClient = webViewClient,
            webChromeClient = webChromeClient
        )
        installOriginBridgeToken(rotate = false)
    }

    private fun installOriginBridgeToken(rotate: Boolean) {
        bridgeTokenScriptHandler?.remove()
        bridgeTokenScriptHandler = null
        val bridgeToken = if (rotate) bridgeTokenGuard.rotate() else bridgeTokenGuard.currentToken()
        val allowedOrigin = ServerUrlValidator.extractOrigin(activeServerUrl) ?: return
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            val script = "window.__musedeskBridgeToken = ${JSONObject.quote(bridgeToken)};"
            bridgeTokenScriptHandler = WebViewCompat.addDocumentStartJavaScript(
                webView,
                script,
                setOf(allowedOrigin)
            )
        }
    }

    private fun loadConfiguredServer() {
        uiController.hideError()
        currentAuthorizedOrigin = false
        webView.loadUrl(activeServerUrl)
    }

    private fun registerBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (uiController.isErrorVisible() || !isAuthorizedOriginOnMainThread()) {
                    handleDoubleBackExit()
                    return
                }
                webView.evaluateJavascript(
                    "window.__musedeskHandleAndroidBack ? window.__musedeskHandleAndroidBack() : 'exit'"
                ) { result ->
                    when {
                        result == "\"handled\"" -> Unit
                        webView.canGoBack() -> webView.goBack()
                        else -> handleDoubleBackExit()
                    }
                }
            }
        })
    }

    private fun handleDoubleBackExit() {
        val now = SystemClock.elapsedRealtime()
        if (now - lastBackPressedAtMs <= DOUBLE_BACK_EXIT_WINDOW_MS) {
            finish()
        } else {
            lastBackPressedAtMs = now
            Toast.makeText(this, R.string.exit_back_prompt, Toast.LENGTH_SHORT).show()
        }
    }

    private fun handleWebAudioPermissionRequest(request: PermissionRequest) {
        val granted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
        if (granted) {
            request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
            return
        }
        pendingWebAudioRequest?.deny()
        pendingWebAudioRequest = request
        recordAudioPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        val granted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED
        if (!granted) {
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    private fun dispatchPendingThreadOpen() {
        val threadId = pendingThreadId ?: return
        if (!isAuthorizedOriginOnMainThread()) return
        pendingThreadId = null
        val js = "window.__musedeskOpenThread && window.__musedeskOpenThread(" +
            JSONObject.quote(threadId) + ")"
        webView.evaluateJavascript(js, null)
    }

    private fun extractThreadId(intent: Intent?): String? {
        return intent?.getStringExtra(AppConfig.EXTRA_THREAD_ID)?.trim()?.takeIf { it.isNotEmpty() }
    }

    companion object {
        private const val DOUBLE_BACK_EXIT_WINDOW_MS = 2000L
    }
}
