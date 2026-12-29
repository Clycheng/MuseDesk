package cc.musedesk.app.data

import android.content.Context
import cc.musedesk.app.ServerUrlValidator
import cc.musedesk.app.core.ThemeMode
import org.json.JSONArray
import org.json.JSONObject

/**
 * Local private storage for server endpoint, auth token, user preferences,
 * pinned threads, read watermarks, and fast cold-start JSON cache (< 200ms first frame).
 */
class AppPreferences(context: Context) {

    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun getServerUrl(): String {
        val saved = prefs.getString(KEY_SERVER_URL, null)
        return ServerUrlValidator.toApiBaseUrl(saved) ?: ServerUrlValidator.DEFAULT_SERVER_URL
    }

    fun setServerUrl(url: String) {
        val clean = ServerUrlValidator.toApiBaseUrl(url) ?: ServerUrlValidator.DEFAULT_SERVER_URL
        prefs.edit().putString(KEY_SERVER_URL, clean).apply()
    }

    fun getAuthToken(): String = prefs.getString(KEY_AUTH_TOKEN, "").orEmpty()

    fun setAuthToken(token: String) {
        prefs.edit().putString(KEY_AUTH_TOKEN, token.trim()).apply()
    }

    fun clearSession() {
        prefs.edit()
            .remove(KEY_AUTH_TOKEN)
            .remove(KEY_CACHED_USER)
            .remove(KEY_CACHED_HOSTS)
            .remove(KEY_CACHED_HOST_STATE)
            .remove(KEY_ACTIVE_HOST_ID)
            .apply()
    }

    fun getActiveHostId(): String = prefs.getString(KEY_ACTIVE_HOST_ID, "").orEmpty()

    fun setActiveHostId(hostId: String) {
        prefs.edit().putString(KEY_ACTIVE_HOST_ID, hostId.trim()).apply()
    }

    fun getSelectedWorkspaceId(): String = prefs.getString(KEY_SELECTED_WS, "all").orEmpty().ifBlank { "all" }

    fun setSelectedWorkspaceId(wsId: String) {
        prefs.edit().putString(KEY_SELECTED_WS, wsId.trim().ifEmpty { "all" }).apply()
    }

    fun isAutoTtsEnabled(): Boolean = prefs.getBoolean(KEY_AUTO_TTS, false)

    fun setAutoTtsEnabled(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_AUTO_TTS, enabled).apply()
    }

    fun getThemeMode(): ThemeMode = ThemeMode.fromWire(prefs.getString(KEY_THEME_MODE, null))

    fun setThemeMode(mode: ThemeMode) {
        prefs.edit().putString(KEY_THEME_MODE, mode.wireValue).apply()
    }

    fun getPinnedThreadIds(): Set<String> =
        prefs.getStringSet(KEY_PINNED_THREADS, emptySet()).orEmpty().toSet()

    fun setPinnedThreadIds(ids: Set<String>) {
        prefs.edit().putStringSet(KEY_PINNED_THREADS, ids).apply()
    }

    fun getReadWatermarks(): Map<String, Long> {
        val raw = prefs.getString(KEY_READ_WATERMARKS, null) ?: return emptyMap()
        return runCatching {
            val obj = JSONObject(raw)
            val map = mutableMapOf<String, Long>()
            val keys = obj.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                map[k] = obj.optLong(k, 0L)
            }
            map
        }.getOrDefault(emptyMap())
    }

    fun setReadWatermarks(map: Map<String, Long>) {
        val obj = JSONObject()
        for ((k, v) in map) obj.put(k, v)
        prefs.edit().putString(KEY_READ_WATERMARKS, obj.toString()).apply()
    }

    fun getCachedUserJson(): JSONObject? =
        prefs.getString(KEY_CACHED_USER, null)?.let { runCatching { JSONObject(it) }.getOrNull() }

    fun saveCachedUserJson(obj: JSONObject?) {
        prefs.edit().putString(KEY_CACHED_USER, obj?.toString()).apply()
    }

    fun getCachedHostsJson(): JSONObject? =
        prefs.getString(KEY_CACHED_HOSTS, null)?.let { runCatching { JSONObject(it) }.getOrNull() }

    fun saveCachedHostsJson(obj: JSONObject?) {
        prefs.edit().putString(KEY_CACHED_HOSTS, obj?.toString()).apply()
    }

    fun getCachedHostStateJson(hostId: String): JSONObject? {
        if (hostId.isBlank()) return null
        val savedHost = prefs.getString(KEY_CACHED_HOST_STATE_ID, "").orEmpty()
        if (savedHost != hostId) return null
        return prefs.getString(KEY_CACHED_HOST_STATE, null)?.let { runCatching { JSONObject(it) }.getOrNull() }
    }

    fun saveCachedHostStateJson(hostId: String, body: JSONObject) {
        if (hostId.isBlank()) return
        // Keep cache compact (< 256 KB) for instant cold start
        val compact = JSONObject().apply {
            put("agents", body.optJSONArray("agents") ?: JSONArray())
            put("threads", body.optJSONArray("threads") ?: JSONArray())
            put("workspaces", body.optJSONArray("workspaces") ?: JSONArray())
            put("pendingDrafts", body.optJSONArray("pendingDrafts") ?: JSONArray())
            put("accessRole", body.optString("accessRole", "owner"))
            body.optJSONObject("sharedScope")?.let { put("sharedScope", it) }
            put("historyPaged", true)
        }
        val text = compact.toString()
        if (text.length <= 262_144) {
            prefs.edit()
                .putString(KEY_CACHED_HOST_STATE_ID, hostId)
                .putString(KEY_CACHED_HOST_STATE, text)
                .apply()
        }
    }

    companion object {
        private const val PREFS_NAME = "musedesk_native_prefs"
        private const val KEY_SERVER_URL = "server_url"
        private const val KEY_AUTH_TOKEN = "auth_token"
        private const val KEY_ACTIVE_HOST_ID = "active_host_id"
        private const val KEY_SELECTED_WS = "selected_workspace_id"
        private const val KEY_AUTO_TTS = "auto_tts"
        private const val KEY_THEME_MODE = "theme_mode"
        private const val KEY_PINNED_THREADS = "pinned_threads"
        private const val KEY_READ_WATERMARKS = "read_watermarks"
        private const val KEY_CACHED_USER = "cached_user_json"
        private const val KEY_CACHED_HOSTS = "cached_hosts_json"
        private const val KEY_CACHED_HOST_STATE_ID = "cached_host_state_id"
        private const val KEY_CACHED_HOST_STATE = "cached_host_state_json"
    }
}
