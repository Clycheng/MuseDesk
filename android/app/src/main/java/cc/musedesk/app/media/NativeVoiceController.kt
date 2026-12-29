package cc.musedesk.app.media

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
import androidx.core.content.ContextCompat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.Locale
import java.util.UUID

data class VoiceUiState(
    val listening: Boolean = false,
    val partialText: String = "",
    val rmsDb: Float = 0f,
    val speaking: Boolean = false,
    val speakingLabel: String = "",
    val errorHint: String = ""
)

/**
 * Pure native Android SpeechRecognizer + TextToSpeech controller.
 * Keeps hold-to-talk resilient across permissions, lifecycle pauses, and OEM devices lacking ASR.
 */
class NativeVoiceController(
    context: Context,
    private val requestAudioPermission: () -> Unit,
    private val onFinalTranscript: (String) -> Unit
) {

    private val appContext = context.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())

    private val _state = MutableStateFlow(VoiceUiState())
    val state: StateFlow<VoiceUiState> = _state.asStateFlow()

    private var recognizer: SpeechRecognizer? = null
    private var tts: TextToSpeech? = null
    private var ttsReady: Boolean = false
    private var pendingSpeakText: String? = null
    private var pendingSpeakLabel: String = ""
    private var awaitingAudioPermission: Boolean = false
    private var cancelledByUser: Boolean = false
    private var released: Boolean = false

    init {
        initTts()
    }

    fun startListening() {
        runOnMain {
            if (released) return@runOnMain
            stopSpeakingInternal()
            cancelledByUser = false
            _state.value = _state.value.copy(errorHint = "")

            if (!hasAudioPermission()) {
                awaitingAudioPermission = true
                requestAudioPermission()
                return@runOnMain
            }

            if (!SpeechRecognizer.isRecognitionAvailable(appContext)) {
                _state.value = _state.value.copy(
                    listening = false,
                    errorHint = "当前设备未启用系统语音识别，请使用输入法语音或键盘输入"
                )
                return@runOnMain
            }
            beginRecognizer()
        }
    }

    fun onAudioPermissionResult(granted: Boolean) {
        runOnMain {
            if (!awaitingAudioPermission || released) return@runOnMain
            awaitingAudioPermission = false
            if (granted) {
                startListening()
            } else {
                _state.value = _state.value.copy(
                    listening = false,
                    errorHint = "未授予麦克风权限，可在系统设置中开启或直接使用键盘输入"
                )
            }
        }
    }

    fun stopAndCommit() {
        runOnMain {
            awaitingAudioPermission = false
            if (released) return@runOnMain
            if (recognizer != null && _state.value.listening) {
                runCatching { recognizer?.stopListening() }
            } else {
                val partial = _state.value.partialText.trim()
                _state.value = _state.value.copy(listening = false, partialText = "", rmsDb = 0f)
                if (partial.isNotEmpty() && !cancelledByUser) {
                    onFinalTranscript(partial)
                }
            }
        }
    }

    fun cancelListening() {
        runOnMain {
            awaitingAudioPermission = false
            cancelledByUser = true
            runCatching { recognizer?.cancel() }
            _state.value = _state.value.copy(listening = false, partialText = "", rmsDb = 0f)
        }
    }

    fun speakSummary(text: String, label: String = "AI 语音播报中") {
        val clean = text.trim()
        if (clean.isEmpty()) return
        runOnMain {
            if (released) return@runOnMain
            val engine = tts
            if (engine == null || !ttsReady) {
                pendingSpeakText = clean
                pendingSpeakLabel = label
                if (engine == null) initTts()
                return@runOnMain
            }
            speakNow(engine, clean, label)
        }
    }

    fun stopSpeaking() {
        runOnMain { stopSpeakingInternal() }
    }

    fun clearErrorHint() {
        runOnMain { _state.value = _state.value.copy(errorHint = "") }
    }

    fun onPause() {
        cancelListening()
    }

    fun release() {
        runOnMain {
            released = true
            awaitingAudioPermission = false
            pendingSpeakText = null
            runCatching { recognizer?.destroy() }
            recognizer = null
            runCatching {
                tts?.stop()
                tts?.shutdown()
            }
            tts = null
            ttsReady = false
            _state.value = VoiceUiState()
        }
    }

    private fun hasAudioPermission(): Boolean =
        ContextCompat.checkSelfPermission(appContext, Manifest.permission.RECORD_AUDIO) ==
            PackageManager.PERMISSION_GRANTED

    private fun beginRecognizer() {
        runCatching { recognizer?.destroy() }
        val sr = runCatching { SpeechRecognizer.createSpeechRecognizer(appContext) }.getOrNull()
        if (sr == null) {
            _state.value = _state.value.copy(
                listening = false,
                errorHint = "无法初始化系统语音识别，请改用键盘输入"
            )
            return
        }
        recognizer = sr
        sr.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {
                _state.value = _state.value.copy(listening = true, partialText = "", errorHint = "")
            }

            override fun onBeginningOfSpeech() {}

            override fun onRmsChanged(rmsdB: Float) {
                val normalized = ((rmsdB + 2f) / 12f).coerceIn(0f, 1f)
                _state.value = _state.value.copy(rmsDb = normalized)
            }

            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}

            override fun onError(error: Int) {
                val partial = _state.value.partialText.trim()
                _state.value = _state.value.copy(listening = false, partialText = "", rmsDb = 0f)
                if (cancelledByUser) return
                if (partial.isNotEmpty()) {
                    onFinalTranscript(partial)
                    return
                }
                val msg = when (error) {
                    SpeechRecognizer.ERROR_NO_MATCH,
                    SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "未识别到语音内容，请靠近麦克风重试"
                    SpeechRecognizer.ERROR_AUDIO -> "麦克风采集异常，请稍后重试"
                    SpeechRecognizer.ERROR_NETWORK,
                    SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "系统语音服务网络超时，可切换键盘输入"
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "缺少麦克风权限"
                    else -> "语音识别暂不可用，请改用键盘或输入法语音"
                }
                _state.value = _state.value.copy(errorHint = msg)
            }

            override fun onResults(results: Bundle?) {
                val list = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                val finalText = list?.firstOrNull()?.trim().orEmpty()
                    .ifEmpty { _state.value.partialText.trim() }
                _state.value = _state.value.copy(listening = false, partialText = "", rmsDb = 0f)
                if (!cancelledByUser && finalText.isNotEmpty()) {
                    onFinalTranscript(finalText)
                }
            }

            override fun onPartialResults(partialResults: Bundle?) {
                if (cancelledByUser) return
                val text = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    ?.firstOrNull()?.trim().orEmpty()
                if (text.isNotEmpty()) {
                    _state.value = _state.value.copy(partialText = text)
                }
            }

            override fun onEvent(eventType: Int, params: Bundle?) {}
        })

        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.CHINA.toLanguageTag())
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
        }
        _state.value = _state.value.copy(listening = true, partialText = "", rmsDb = 0.1f)
        runCatching { sr.startListening(intent) }.onFailure {
            _state.value = _state.value.copy(
                listening = false,
                errorHint = "启动语音识别失败，请改用键盘输入"
            )
        }
    }

    private fun initTts() {
        tts = TextToSpeech(appContext) { status ->
            runOnMain {
                if (released) return@runOnMain
                if (status == TextToSpeech.SUCCESS) {
                    val engine = tts ?: return@runOnMain
                    val langRes = engine.setLanguage(Locale.CHINA)
                    if (langRes == TextToSpeech.LANG_MISSING_DATA || langRes == TextToSpeech.LANG_NOT_SUPPORTED) {
                        engine.setLanguage(Locale.getDefault())
                    }
                    engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                        override fun onStart(utteranceId: String?) {}
                        override fun onDone(utteranceId: String?) {
                            runOnMain { _state.value = _state.value.copy(speaking = false, speakingLabel = "") }
                        }
                        @Deprecated("Deprecated in Java")
                        override fun onError(utteranceId: String?) {
                            runOnMain { _state.value = _state.value.copy(speaking = false, speakingLabel = "") }
                        }
                    })
                    ttsReady = true
                    val queued = pendingSpeakText
                    val queuedLabel = pendingSpeakLabel
                    pendingSpeakText = null
                    pendingSpeakLabel = ""
                    if (!queued.isNullOrBlank()) {
                        speakNow(engine, queued, queuedLabel)
                    }
                }
            }
        }
    }

    private fun speakNow(engine: TextToSpeech, text: String, label: String) {
        val id = "md_tts_${UUID.randomUUID()}"
        _state.value = _state.value.copy(speaking = true, speakingLabel = label)
        engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, id)
    }

    private fun stopSpeakingInternal() {
        pendingSpeakText = null
        pendingSpeakLabel = ""
        runCatching { tts?.stop() }
        if (_state.value.speaking) {
            _state.value = _state.value.copy(speaking = false, speakingLabel = "")
        }
    }

    private fun runOnMain(block: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            block()
        } else {
            mainHandler.post(block)
        }
    }
}
