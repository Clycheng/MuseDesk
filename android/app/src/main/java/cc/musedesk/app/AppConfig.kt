package cc.musedesk.app

import android.content.Context
import android.content.SharedPreferences

/**
 * Persists user-configured MuseDesk server URL and shared app constants.
 */
class AppConfig(context: Context) {

    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun getServerUrl(): String {
        val stored = prefs.getString(KEY_SERVER_URL, null)
        if (stored.isNullOrBlank()) return DEFAULT_SERVER_URL
        return when (val result = ServerUrlValidator.validateAndNormalize(stored)) {
            is ServerUrlValidator.ValidationResult.Valid -> result.normalizedUrl
            is ServerUrlValidator.ValidationResult.Invalid -> DEFAULT_SERVER_URL
        }
    }

    fun setServerUrl(url: String): ServerUrlValidator.ValidationResult {
        val result = ServerUrlValidator.validateAndNormalize(url)
        if (result is ServerUrlValidator.ValidationResult.Valid) {
            prefs.edit().putString(KEY_SERVER_URL, result.normalizedUrl).apply()
        }
        return result
    }

    fun resetServerUrl(): String {
        prefs.edit().remove(KEY_SERVER_URL).apply()
        return DEFAULT_SERVER_URL
    }

    companion object {
        const val PREFS_NAME = "musedesk_prefs"
        const val KEY_SERVER_URL = "server_url"
        const val DEFAULT_SERVER_URL = ServerUrlValidator.DEFAULT_SERVER_URL
        const val USER_AGENT_SUFFIX = " MuseDeskAndroid/${BuildConfig.VERSION_NAME}"
        const val EXTRA_THREAD_ID = "extra_thread_id"
    }
}
