package cc.musedesk.app

import android.content.Context
import android.os.Handler
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import org.json.JSONObject
import java.util.Locale
import java.util.UUID

/**
 * Manages Android native TextToSpeech initialization, cold-start utterance queuing,
 * and main-thread lifecycle cleanup for MuseDesk voice summary playback.
 */
internal class MuseDeskTtsController(
    context: Context,
    private val mainHandler: Handler,
    private val emitEvent: (JSONObject) -> Unit
) {

    private data class PendingSpeak(val text: String, val lang: String)

    private val appContext = context.applicationContext

    @Volatile
    private var textToSpeech: TextToSpeech? = null

    @Volatile
    private var ttsReady = false

    @Volatile
    private var ttsInitFailed = false

    @Volatile
    private var released = false

    private var pendingSpeak: PendingSpeak? = null

    init {
        initTextToSpeech()
    }

    fun isSupported(): Boolean = !released && !ttsInitFailed && textToSpeech != null

    fun speakText(text: String, lang: String): Boolean {
        if (!isSupported()) return false
        val sanitized = sanitizeSpeakText(text)
        if (sanitized.isEmpty()) return false

        val effectiveLang = lang.trim().ifEmpty { DEFAULT_LANG }
        mainHandler.post {
            if (released || ttsInitFailed) {
                emitEvent(JSONObject().put("type", "error"))
                return@post
            }
            if (!ttsReady) {
                // Keep only the latest pending summary while TTS engine finishes async binding
                pendingSpeak = PendingSpeak(sanitized, effectiveLang)
                return@post
            }
            speakOnMainThread(sanitized, effectiveLang)
        }
        return true
    }

    fun stopSpeak() {
        mainHandler.post {
            pendingSpeak = null
            runCatching { textToSpeech?.stop() }
        }
    }

    fun releaseOnMainThread() {
        released = true
        pendingSpeak = null
        ttsReady = false
        ttsInitFailed = true
        val engine = textToSpeech
        textToSpeech = null
        runCatching {
            engine?.stop()
            engine?.shutdown()
        }
    }

    private fun initTextToSpeech() {
        val initResult = runCatching {
            textToSpeech = TextToSpeech(appContext) { status ->
                mainHandler.post {
                    if (released) return@post
                    val engine = textToSpeech
                    if (status == TextToSpeech.SUCCESS && engine != null) {
                        ttsReady = true
                        ttsInitFailed = false
                        engine.setOnUtteranceProgressListener(createProgressListener())
                        val queued = pendingSpeak
                        pendingSpeak = null
                        if (queued != null) {
                            speakOnMainThread(queued.text, queued.lang)
                        }
                    } else {
                        ttsReady = false
                        ttsInitFailed = true
                        val hadQueued = pendingSpeak != null
                        pendingSpeak = null
                        if (hadQueued) {
                            emitEvent(JSONObject().put("type", "error"))
                        }
                    }
                }
            }
        }
        if (initResult.isFailure) {
            ttsReady = false
            ttsInitFailed = true
        }
    }

    private fun speakOnMainThread(sanitized: String, effectiveLang: String) {
        val engine = textToSpeech
        if (released || engine == null) {
            emitEvent(JSONObject().put("type", "error"))
            return
        }
        val locale = Locale.forLanguageTag(effectiveLang)
        runCatching { engine.language = locale }
        val utteranceId = "md-tts-${UUID.randomUUID()}"
        val result = engine.speak(sanitized, TextToSpeech.QUEUE_FLUSH, null, utteranceId)
        if (result != TextToSpeech.SUCCESS) {
            emitEvent(JSONObject().put("type", "error"))
        }
    }

    private fun createProgressListener(): UtteranceProgressListener =
        object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {
                emitEvent(JSONObject().put("type", "start"))
            }

            override fun onDone(utteranceId: String?) {
                emitEvent(JSONObject().put("type", "end"))
            }

            @Deprecated("Deprecated in Android API")
            override fun onError(utteranceId: String?) {
                emitEvent(JSONObject().put("type", "error"))
            }

            override fun onError(utteranceId: String?, errorCode: Int) {
                emitEvent(JSONObject().put("type", "error"))
            }

            override fun onStop(utteranceId: String?, interrupted: Boolean) {
                emitEvent(JSONObject().put("type", "end"))
            }
        }

    private fun sanitizeSpeakText(raw: String): String {
        val cleaned = raw.replace(CONTROL_CHARS, " ").trim()
        return if (cleaned.length <= MAX_TTS_LENGTH) cleaned else cleaned.substring(0, MAX_TTS_LENGTH)
    }

    companion object {
        private const val DEFAULT_LANG = "zh-CN"
        private const val MAX_TTS_LENGTH = 500
        private val CONTROL_CHARS = Regex("[\\u0000-\\u001F\\u007F]")
    }
}
