package cc.musedesk.app

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.webkit.WebView
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicLong

/**
 * Manages Android native SpeechRecognizer (ASR) and delegates TextToSpeech (TTS)
 * while streaming JSON events back into the authorized MuseDesk WebView page.
 */
class MuseDeskSpeechBridge(
    context: Context,
    private val webViewProvider: () -> WebView?,
    private val isAuthorizedOriginProvider: () -> Boolean,
    private val requestAudioPermission: () -> Unit
) {

    private val appContext = context.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())
    private val speechSessionSeq = AtomicLong(0L)

    private var speechRecognizer: SpeechRecognizer? = null
    private var isListening = false
    private var endDispatched = false
    private var pendingSpeechLang: String? = null

    @Volatile
    private var awaitingAudioPermission = false

    @Volatile
    private var released = false

    private val ttsController = MuseDeskTtsController(
        context = appContext,
        mainHandler = mainHandler,
        emitEvent = { json -> emitTtsEvent(json) }
    )

    fun isAwaitingAudioPermission(): Boolean = awaitingAudioPermission

    fun isSpeechSupported(): Boolean {
        return !released && SpeechRecognizer.isRecognitionAvailable(appContext)
    }

    fun startSpeech(lang: String): Boolean {
        if (released) return false
        if (!isSpeechSupported()) {
            emitSpeechEvent(JSONObject().put("type", "error").put("code", "audio-capture"))
            emitSpeechEvent(JSONObject().put("type", "end"))
            return false
        }

        val effectiveLang = lang.trim().ifEmpty { DEFAULT_LANG }
        val seq = speechSessionSeq.incrementAndGet()
        val hasAudioPermission = ContextCompat.checkSelfPermission(
            appContext,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED

        if (!hasAudioPermission) {
            awaitingAudioPermission = true
            mainHandler.post {
                if (released || speechSessionSeq.get() != seq) {
                    awaitingAudioPermission = false
                    return@post
                }
                pendingSpeechLang = effectiveLang
                endDispatched = false
                awaitingAudioPermission = true
                requestAudioPermission()
            }
            return true
        }

        mainHandler.post {
            if (!released && speechSessionSeq.get() == seq) {
                startRecognizerOnMainThread(effectiveLang)
            }
        }
        return true
    }

    fun onAudioPermissionResult(granted: Boolean) {
        awaitingAudioPermission = false
        val lang = pendingSpeechLang ?: return
        pendingSpeechLang = null
        if (released) return
        if (granted) {
            startRecognizerOnMainThread(lang)
        } else {
            emitSpeechEvent(JSONObject().put("type", "error").put("code", "not-allowed"))
            dispatchEndOnce()
        }
    }

    fun stopSpeech() {
        speechSessionSeq.incrementAndGet()
        awaitingAudioPermission = false
        mainHandler.post {
            val hadPendingPermission = pendingSpeechLang != null
            pendingSpeechLang = null
            awaitingAudioPermission = false
            val current = speechRecognizer
            if (current != null) {
                runCatching { current.stopListening() }
            } else if (hadPendingPermission && !endDispatched) {
                endDispatched = true
                emitSpeechEvent(JSONObject().put("type", "end"))
            }
        }
    }

    fun cancelSpeech() {
        speechSessionSeq.incrementAndGet()
        awaitingAudioPermission = false
        mainHandler.post {
            val wasActive = isListening || pendingSpeechLang != null
            pendingSpeechLang = null
            awaitingAudioPermission = false
            destroyRecognizerOnMainThread()
            if (wasActive && !endDispatched) {
                endDispatched = true
                emitSpeechEvent(JSONObject().put("type", "end"))
            }
        }
    }

    fun isTtsSupported(): Boolean = !released && ttsController.isSupported()

    fun speakText(text: String, lang: String): Boolean {
        if (released) return false
        return ttsController.speakText(text, lang)
    }

    fun stopSpeak() {
        ttsController.stopSpeak()
    }

    fun release() {
        released = true
        speechSessionSeq.incrementAndGet()
        awaitingAudioPermission = false
        val cleanup = {
            pendingSpeechLang = null
            destroyRecognizerOnMainThread()
            ttsController.releaseOnMainThread()
            mainHandler.removeCallbacksAndMessages(null)
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            cleanup()
        } else {
            mainHandler.post(cleanup)
        }
    }

    private fun startRecognizerOnMainThread(lang: String) {
        destroyRecognizerOnMainThread()

        val recognizer = try {
            SpeechRecognizer.createSpeechRecognizer(appContext)
        } catch (_: Exception) {
            emitSpeechEvent(JSONObject().put("type", "error").put("code", "audio-capture"))
            emitSpeechEvent(JSONObject().put("type", "end"))
            return
        }

        speechRecognizer = recognizer
        isListening = true
        endDispatched = false

        recognizer.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) = Unit
            override fun onBeginningOfSpeech() = Unit
            override fun onRmsChanged(rmsdB: Float) = Unit
            override fun onBufferReceived(buffer: ByteArray?) = Unit
            override fun onEndOfSpeech() = Unit
            override fun onEvent(eventType: Int, params: Bundle?) = Unit

            override fun onPartialResults(partialResults: Bundle?) {
                val text = extractTopTranscript(partialResults) ?: return
                emitSpeechEvent(JSONObject().put("type", "partial").put("text", text))
            }

            override fun onResults(results: Bundle?) {
                isListening = false
                val text = extractTopTranscript(results)
                if (!text.isNullOrEmpty()) {
                    emitSpeechEvent(JSONObject().put("type", "final").put("text", text))
                }
                dispatchEndOnce()
            }

            override fun onError(error: Int) {
                isListening = false
                val code = mapSpeechErrorCode(error)
                emitSpeechEvent(JSONObject().put("type", "error").put("code", code))
                dispatchEndOnce()
            }
        })

        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, lang)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
        }

        try {
            recognizer.startListening(intent)
        } catch (_: Exception) {
            isListening = false
            emitSpeechEvent(JSONObject().put("type", "error").put("code", "audio-capture"))
            dispatchEndOnce()
        }
    }

    private fun destroyRecognizerOnMainThread() {
        isListening = false
        val current = speechRecognizer
        speechRecognizer = null
        if (current != null) {
            runCatching { current.cancel() }
            runCatching { current.destroy() }
        }
    }

    private fun dispatchEndOnce() {
        if (!endDispatched) {
            endDispatched = true
            emitSpeechEvent(JSONObject().put("type", "end"))
        }
    }

    private fun extractTopTranscript(bundle: Bundle?): String? {
        val matches = bundle?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
        return matches?.firstOrNull()?.trim()?.takeIf { it.isNotEmpty() }
    }

    private fun mapSpeechErrorCode(error: Int): String = when (error) {
        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "not-allowed"
        SpeechRecognizer.ERROR_NO_MATCH,
        SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "no-speech"
        SpeechRecognizer.ERROR_AUDIO,
        SpeechRecognizer.ERROR_RECOGNIZER_BUSY,
        SpeechRecognizer.ERROR_CLIENT -> "audio-capture"
        SpeechRecognizer.ERROR_NETWORK,
        SpeechRecognizer.ERROR_NETWORK_TIMEOUT,
        SpeechRecognizer.ERROR_SERVER,
        SpeechRecognizer.ERROR_SERVER_DISCONNECTED -> "network"
        else -> "aborted"
    }

    private fun emitSpeechEvent(json: JSONObject) {
        if (released) return
        val payload = json.toString()
        mainHandler.post {
            if (released || !isAuthorizedOriginProvider()) return@post
            val webView = webViewProvider() ?: return@post
            val js = "window.__musedeskNativeSpeechEvent && window.__musedeskNativeSpeechEvent(" +
                JSONObject.quote(payload) + ")"
            webView.evaluateJavascript(js, null)
        }
    }

    private fun emitTtsEvent(json: JSONObject) {
        if (released) return
        val payload = json.toString()
        mainHandler.post {
            if (released || !isAuthorizedOriginProvider()) return@post
            val webView = webViewProvider() ?: return@post
            val js = "window.__musedeskNativeTtsEvent && window.__musedeskNativeTtsEvent(" +
                JSONObject.quote(payload) + ")"
            webView.evaluateJavascript(js, null)
        }
    }

    companion object {
        private const val DEFAULT_LANG = "zh-CN"
    }
}
