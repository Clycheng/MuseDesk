package cc.musedesk.app.media

import android.content.Context
import android.content.Intent
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.Locale
import java.util.UUID

internal fun buildVoiceRecognizerIntent(): Intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
    putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.CHINA.toLanguageTag())
    putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
    putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
}

internal fun normalizeVoiceRmsDb(rmsDb: Float): Float = ((rmsDb + 2f) / 12f).coerceIn(0f, 1f)

internal fun mapSpeechErrorToHint(error: Int): String = when (error) {
    SpeechRecognizer.ERROR_NO_MATCH,
    SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "未识别到语音内容，请靠近麦克风重试"
    SpeechRecognizer.ERROR_AUDIO -> "麦克风采集异常，请稍后重试"
    SpeechRecognizer.ERROR_NETWORK,
    SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "系统语音服务网络超时，可切换键盘输入"
    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "缺少麦克风权限"
    else -> "语音识别暂不可用，请改用键盘或输入法语音"
}

internal fun resolveVoiceCommitTranscript(
    primary: String?,
    partialFallback: String,
    cancelledByUser: Boolean
): String? {
    if (cancelledByUser) return null
    val merged = primary?.trim().orEmpty().ifEmpty { partialFallback.trim() }
    return merged.ifEmpty { null }
}

/**
 * Encapsulates Android TextToSpeech initialization, pending-text queue, utterance callbacks,
 * and post-release guards on the main thread.
 */
internal class NativeTtsSpeaker(
    private val appContext: Context,
    private val runOnMain: (() -> Unit) -> Unit,
    private val onSpeakingChanged: (speaking: Boolean, label: String) -> Unit
) {
    private var tts: TextToSpeech? = null
    private var ttsReady: Boolean = false
    private var pendingSpeakText: String? = null
    private var pendingSpeakLabel: String = ""
    private var released: Boolean = false

    fun init() {
        if (released) return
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
                            runOnMain { if (!released) onSpeakingChanged(false, "") }
                        }
                        @Deprecated("Deprecated in Java")
                        override fun onError(utteranceId: String?) {
                            runOnMain { if (!released) onSpeakingChanged(false, "") }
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

    fun speak(cleanText: String, label: String) {
        if (released) return
        val engine = tts
        if (engine == null || !ttsReady) {
            pendingSpeakText = cleanText
            pendingSpeakLabel = label
            if (engine == null) init()
            return
        }
        speakNow(engine, cleanText, label)
    }

    fun stop() {
        pendingSpeakText = null
        pendingSpeakLabel = ""
        runCatching { tts?.stop() }
        onSpeakingChanged(false, "")
    }

    fun release() {
        released = true
        pendingSpeakText = null
        pendingSpeakLabel = ""
        runCatching {
            tts?.stop()
            tts?.shutdown()
        }
        tts = null
        ttsReady = false
    }

    private fun speakNow(engine: TextToSpeech, text: String, label: String) {
        val id = "md_tts_${UUID.randomUUID()}"
        onSpeakingChanged(true, label)
        engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, id)
    }
}
