package cc.musedesk.app.media

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.SpeechRecognizer
import androidx.core.content.ContextCompat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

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
    private var awaitingAudioPermission: Boolean = false
    private var cancelledByUser: Boolean = false
    private var released: Boolean = false

    private val ttsSpeaker: NativeTtsSpeaker = NativeTtsSpeaker(
        appContext = appContext,
        runOnMain = ::runOnMain,
        onSpeakingChanged = { speaking, label ->
            if (!released && (_state.value.speaking != speaking || _state.value.speakingLabel != label)) {
                _state.value = _state.value.copy(speaking = speaking, speakingLabel = label)
            }
        }
    )

    init {
        ttsSpeaker.init()
    }

    fun startListening() {
        runOnMain {
            if (released) return@runOnMain
            ttsSpeaker.stop()
            cancelledByUser = false
            _state.value = _state.value.copy(errorHint = "")
            if (!hasAudioPermission()) {
                awaitingAudioPermission = true
                requestAudioPermission()
                return@runOnMain
            }
            if (!SpeechRecognizer.isRecognitionAvailable(appContext)) {
                _state.value = _state.value.copy(listening = false, errorHint = "当前设备未启用系统语音识别，请使用输入法语音或键盘输入")
                return@runOnMain
            }
            beginRecognizer()
        }
    }

    fun onAudioPermissionResult(granted: Boolean) {
        runOnMain {
            if (!awaitingAudioPermission || released) return@runOnMain
            awaitingAudioPermission = false
            if (granted) startListening()
            else _state.value = _state.value.copy(listening = false, errorHint = "未授予麦克风权限，可在系统设置中开启或直接使用键盘输入")
        }
    }

    fun stopAndCommit() {
        runOnMain {
            awaitingAudioPermission = false
            if (released) return@runOnMain
            if (recognizer != null && _state.value.listening) {
                runCatching { recognizer?.stopListening() }
            } else {
                val commit = resolveVoiceCommitTranscript(null, _state.value.partialText, cancelledByUser)
                _state.value = _state.value.copy(listening = false, partialText = "", rmsDb = 0f)
                if (commit != null) onFinalTranscript(commit)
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
        runOnMain { if (!released) ttsSpeaker.speak(clean, label) }
    }

    fun stopSpeaking() {
        runOnMain { ttsSpeaker.stop() }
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
            runCatching { recognizer?.destroy() }
            recognizer = null
            ttsSpeaker.release()
            _state.value = VoiceUiState()
        }
    }

    private fun hasAudioPermission(): Boolean =
        ContextCompat.checkSelfPermission(appContext, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    private fun beginRecognizer() {
        runCatching { recognizer?.destroy() }
        val sr = runCatching { SpeechRecognizer.createSpeechRecognizer(appContext) }.getOrNull()
        if (sr == null) {
            _state.value = _state.value.copy(listening = false, errorHint = "无法初始化系统语音识别，请改用键盘输入")
            return
        }
        recognizer = sr
        sr.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {
                _state.value = _state.value.copy(listening = true, partialText = "", errorHint = "")
            }
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {
                _state.value = _state.value.copy(rmsDb = normalizeVoiceRmsDb(rmsdB))
            }
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onError(error: Int) {
                val commit = resolveVoiceCommitTranscript(null, _state.value.partialText, cancelledByUser)
                _state.value = _state.value.copy(listening = false, partialText = "", rmsDb = 0f)
                if (cancelledByUser) return
                if (commit != null) { onFinalTranscript(commit); return }
                _state.value = _state.value.copy(errorHint = mapSpeechErrorToHint(error))
            }
            override fun onResults(results: Bundle?) {
                val primary = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
                val commit = resolveVoiceCommitTranscript(primary, _state.value.partialText, cancelledByUser)
                _state.value = _state.value.copy(listening = false, partialText = "", rmsDb = 0f)
                if (commit != null) onFinalTranscript(commit)
            }
            override fun onPartialResults(partialResults: Bundle?) {
                if (cancelledByUser) return
                val text = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()
                if (text.isNotEmpty()) _state.value = _state.value.copy(partialText = text)
            }
            override fun onEvent(eventType: Int, params: Bundle?) {}
        })
        _state.value = _state.value.copy(listening = true, partialText = "", rmsDb = 0.1f)
        runCatching { sr.startListening(buildVoiceRecognizerIntent()) }.onFailure {
            _state.value = _state.value.copy(listening = false, errorHint = "启动语音识别失败，请改用键盘输入")
        }
    }

    private fun runOnMain(block: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) block() else mainHandler.post(block)
    }
}
