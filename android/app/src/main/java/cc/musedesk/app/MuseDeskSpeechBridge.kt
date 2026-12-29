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
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.webkit.WebView
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.util.Locale
import java.util.UUID

/**
 * Manages Android native SpeechRecognizer (ASR) and TextToSpeech (TTS)
 * and streams JSON events back into the authorized MuseDesk WebView page.
 */
class MuseDeskSpeechBridge(
    context: Context,
    private val webViewProvider: () -> WebView?,
    private val isAuthorizedOriginProvider: () -> Boolean,
    private val requestAudioPermission: () -> Unit
) {

    private val appContext = context.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())

    private var speechRecognizer: SpeechRecognizer? = null
    private var isListening = false
    private var endDispatched = false
    private var pendingSpeechLang: String? = null

    private var textToSpeech: TextToSpeech? = null

    @Volatile
    private var ttsReady = false

    init {
        initTextToSpeech()
    }

    fun isSpeechSupported(): Boolean {
        return SpeechRecognizer.isRecognitionAvailable(appContext)
    }

    fun startSpeech(lang: String): Boolean {
        if (!isSpeechSupported()) {
            emitSpeechEvent(JSONObject().put("type", "error").put("code", "audio-capture"))
            emitSpeechEvent(JSONObject().put("type", "end"))
            return false
        }

        val effectiveLang = lang.trim().ifEmpty { DEFAULT_LANG }
        val hasAudioPermission = ContextCompat.checkSelfPermission(
            appContext,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED

        if (!hasAudioPermission) {
            mainHandler.post {
                pendingSpeechLang = effectiveLang
                requestAudioPermission()
            }
            return true
        }

        mainHandler.post {
            startRecognizerOnMainThread(effectiveLang)
        }
        return true
    }

    fun onAudioPermissionResult(granted: Boolean) {
        val lang = pendingSpeechLang ?: return
        pendingSpeechLang = null
        if (granted) {
            startRecognizerOnMainThread(lang)
        } else {
            emitSpeechEvent(JSONObject().put("type", "error").put("code", "not-allowed"))
            emitSpeechEvent(JSONObject().put("type", "end"))
        }
    }

    fun stopSpeech() {
        mainHandler.post {
            runCatching { speechRecognizer?.stopListening() }
        }
    }

    fun cancelSpeech() {
        mainHandler.post {
            val wasListening = isListening
            destroyRecognizerOnMainThread()
            if (wasListening && !endDispatched) {
                endDispatched = true
                emitSpeechEvent(JSONObject().put("type", "end"))
            }
        }
    }

    fun isTtsSupported(): Boolean = ttsReady

    fun speakText(text: String, lang: String): Boolean {
        if (!ttsReady) return false
        val sanitized = sanitizeSpeakText(text)
        if (sanitized.isEmpty()) return false

        val effectiveLang = lang.trim().ifEmpty { DEFAULT_LANG }
        mainHandler.post {
            val engine = textToSpeech ?: return@post
            val locale = Locale.forLanguageTag(effectiveLang)
            runCatching { engine.language = locale }
            val utteranceId = "md-tts-${UUID.randomUUID()}"
            val result = engine.speak(sanitized, TextToSpeech.QUEUE_FLUSH, null, utteranceId)
            if (result != TextToSpeech.SUCCESS) {
                emitTtsEvent(JSONObject().put("type", "error"))
            }
        }
        return true
    }

    fun stopSpeak() {
        mainHandler.post {
            runCatching { textToSpeech?.stop() }
        }
    }

    fun release() {
        mainHandler.post {
            pendingSpeechLang = null
            destroyRecognizerOnMainThread()
            ttsReady = false
            runCatching {
                textToSpeech?.stop()
                textToSpeech?.shutdown()
            }
            textToSpeech = null
        }
    }

    private fun initTextToSpeech() {
        runCatching {
            textToSpeech = TextToSpeech(appContext) { status ->
                if (status == TextToSpeech.SUCCESS) {
                    ttsReady = true
                    textToSpeech?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                        override fun onStart(utteranceId: String?) {
                            emitTtsEvent(JSONObject().put("type", "start"))
                        }

                        override fun onDone(utteranceId: String?) {
                            emitTtsEvent(JSONObject().put("type", "end"))
                        }

                        @Deprecated("Deprecated in Android API")
                        override fun onError(utteranceId: String?) {
                            emitTtsEvent(JSONObject().put("type", "error"))
                        }

                        override fun onError(utteranceId: String?, errorCode: Int) {
                            emitTtsEvent(JSONObject().put("type", "error"))
                        }

                        override fun onStop(utteranceId: String?, interrupted: Boolean) {
                            emitTtsEvent(JSONObject().put("type", "end"))
                        }
                    })
                } else {
                    ttsReady = false
                }
            }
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

    private fun sanitizeSpeakText(raw: String): String {
        val cleaned = raw.replace(CONTROL_CHARS, " ").trim()
        return if (cleaned.length <= MAX_TTS_LENGTH) cleaned else cleaned.substring(0, MAX_TTS_LENGTH)
    }

    private fun emitSpeechEvent(json: JSONObject) {
        val payload = json.toString()
        mainHandler.post {
            if (!isAuthorizedOriginProvider()) return@post
            val webView = webViewProvider() ?: return@post
            val js = "window.__musedeskNativeSpeechEvent && window.__musedeskNativeSpeechEvent(" +
                JSONObject.quote(payload) + ")"
            webView.evaluateJavascript(js, null)
        }
    }

    private fun emitTtsEvent(json: JSONObject) {
        val payload = json.toString()
        mainHandler.post {
            if (!isAuthorizedOriginProvider()) return@post
            val webView = webViewProvider() ?: return@post
            val js = "window.__musedeskNativeTtsEvent && window.__musedeskNativeTtsEvent(" +
                JSONObject.quote(payload) + ")"
            webView.evaluateJavascript(js, null)
        }
    }

    companion object {
        private const val DEFAULT_LANG = "zh-CN"
        private const val MAX_TTS_LENGTH = 500
        private val CONTROL_CHARS = Regex("[\\u0000-\\u001F\\u007F]")
    }
}
