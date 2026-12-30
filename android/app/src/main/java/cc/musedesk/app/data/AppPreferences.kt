package cc.musedesk.app.data

import android.content.Context
import cc.musedesk.app.ServerUrlValidator
import cc.musedesk.app.core.ThemeMode
import cc.musedesk.app.state.ReadSyncHelper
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

    fun getAuthToken(): String {
        // Purge any legacy plaintext token key immediately
        if (prefs.contains(KEY_LEGACY_AUTH_TOKEN)) {
            prefs.edit().remove(KEY_LEGACY_AUTH_TOKEN).apply()
        }
        val enc = prefs.getString(KEY_AUTH_TOKEN_ENC, null) ?: return ""
        val decrypted = TokenCipher.decrypt(enc)
        if (decrypted == null) {
            // Keystore invalidated or corrupted ciphertext: fail closed and require re-login
            clearSession()
            return ""
        }
        return decrypted
    }

    fun setAuthToken(token: String) {
        val clean = token.trim()
        if (clean.isEmpty()) {
            prefs.edit()
                .remove(KEY_AUTH_TOKEN_ENC)
                .remove(KEY_LEGACY_AUTH_TOKEN)
                .apply()
            return
        }
        val encrypted = TokenCipher.encrypt(clean)
        if (encrypted != null) {
            prefs.edit()
                .putString(KEY_AUTH_TOKEN_ENC, encrypted)
                .remove(KEY_LEGACY_AUTH_TOKEN)
                .apply()
        } else {
            // Fail closed: never persist plaintext token
            prefs.edit().remove(KEY_AUTH_TOKEN_ENC).remove(KEY_LEGACY_AUTH_TOKEN).apply()
        }
    }

    fun clearSession() {
        prefs.edit()
            .remove(KEY_AUTH_TOKEN_ENC)
            .remove(KEY_LEGACY_AUTH_TOKEN)
            .remove(KEY_CACHED_USER)
            .remove(KEY_CACHED_HOSTS)
            .remove(KEY_CACHED_HOST_STATE)
            .remove(KEY_CACHED_HOST_STATE_ID)
            .remove(KEY_ACTIVE_HOST_ID)
            .remove(KEY_READ_CURSORS_HOST_ID)
            .remove(KEY_READ_WATERMARKS)
            .remove(KEY_READ_TIMESTAMPS)
            .apply()
    }

    fun getActiveHostId(): String = prefs.getString(KEY_ACTIVE_HOST_ID, "").orEmpty()

    fun setActiveHostId(hostId: String) {
        prefs.edit().putString(KEY_ACTIVE_HOST_ID, hostId.trim()).apply()
    }

    fun clearHostCache(hostId: String) {
        val clean = hostId.trim(); if (clean.isEmpty()) return
        val editor = prefs.edit()
        if (prefs.getString(KEY_CACHED_HOST_STATE_ID, "") == clean) editor.remove(KEY_CACHED_HOST_STATE_ID).remove(KEY_CACHED_HOST_STATE)
        if (prefs.getString(KEY_READ_CURSORS_HOST_ID, "") == clean) editor.remove(KEY_READ_CURSORS_HOST_ID).remove(KEY_READ_WATERMARKS).remove(KEY_READ_TIMESTAMPS)
        if (prefs.getString(KEY_ACTIVE_HOST_ID, "") == clean) editor.remove(KEY_ACTIVE_HOST_ID).remove(KEY_SELECTED_WS)
        editor.apply()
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

    fun getReadCursors(hostId: String): Pair<Map<String, Long>, Map<String, Long>> {
        if (hostId.isBlank()) return emptyMap<String, Long>() to emptyMap()
        val savedHost = prefs.getString(KEY_READ_CURSORS_HOST_ID, "").orEmpty()
        if (savedHost != hostId) return emptyMap<String, Long>() to emptyMap()
        return ReadSyncHelper.normalizeLegacyWatermarks(
            parseLongMap(prefs.getString(KEY_READ_WATERMARKS, null)),
            parseLongMap(prefs.getString(KEY_READ_TIMESTAMPS, null))
        )
    }

    fun setReadCursors(hostId: String, watermarks: Map<String, Long>, timestamps: Map<String, Long>) {
        if (hostId.isBlank()) return
        prefs.edit()
            .putString(KEY_READ_CURSORS_HOST_ID, hostId)
            .putString(KEY_READ_WATERMARKS, serializeLongMap(watermarks))
            .putString(KEY_READ_TIMESTAMPS, serializeLongMap(timestamps))
            .apply()
    }

    private fun parseLongMap(raw: String?): Map<String, Long> {
        if (raw.isNullOrBlank()) return emptyMap()
        return runCatching {
            val obj = JSONObject(raw)
            val map = mutableMapOf<String, Long>()
            val keys = obj.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                val v = obj.optLong(k, 0L)
                if (v > 0L) map[k] = v
            }
            map
        }.getOrDefault(emptyMap())
    }

    private fun serializeLongMap(map: Map<String, Long>): String {
        val obj = JSONObject()
        for ((k, v) in map) if (v > 0L) obj.put(k, v)
        return obj.toString()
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
            put("accessMode", body.optString("accessMode", "shared_scope"))
            if (body.optBoolean("isIsolatedTenant", false)) put("isIsolatedTenant", true)
            body.optString("tenantId", "").trim().takeIf { it.isNotEmpty() }?.let { put("tenantId", it) }
            body.optJSONObject("sharedScope")?.let { put("sharedScope", it) }
            body.optJSONObject("readCursors")?.let { put("readCursors", it) }
            put("historyPaged", true)
        }
        val text = compact.toString()
        if (text.length <= MAX_CACHE_BYTES) {
            prefs.edit()
                .putString(KEY_CACHED_HOST_STATE_ID, hostId)
                .putString(KEY_CACHED_HOST_STATE, text)
                .apply()
            return
        }
        // Fallback: strip embedded thread messages to avoid retaining stale older cache
        val rawThreads = body.optJSONArray("threads")
        val slimThreads = JSONArray()
        if (rawThreads != null) {
            for (i in 0 until rawThreads.length()) {
                val orig = rawThreads.optJSONObject(i) ?: continue
                val copy = JSONObject(orig.toString())
                copy.put("messages", JSONArray())
                slimThreads.put(copy)
            }
        }
        compact.put("threads", slimThreads)
        val slimText = compact.toString()
        if (slimText.length <= MAX_CACHE_BYTES) {
            prefs.edit()
                .putString(KEY_CACHED_HOST_STATE_ID, hostId)
                .putString(KEY_CACHED_HOST_STATE, slimText)
                .apply()
        } else {
            prefs.edit()
                .remove(KEY_CACHED_HOST_STATE_ID)
                .remove(KEY_CACHED_HOST_STATE)
                .apply()
        }
    }

    companion object {
        private const val PREFS_NAME = "musedesk_native_prefs"
        private const val MAX_CACHE_BYTES = 262_144
        private const val KEY_SERVER_URL = "server_url"
        private const val KEY_LEGACY_AUTH_TOKEN = "auth_token"
        private const val KEY_AUTH_TOKEN_ENC = "auth_token_enc"
        private const val KEY_ACTIVE_HOST_ID = "active_host_id"
        private const val KEY_SELECTED_WS = "selected_workspace_id"
        private const val KEY_AUTO_TTS = "auto_tts"
        private const val KEY_THEME_MODE = "theme_mode"
        private const val KEY_PINNED_THREADS = "pinned_threads"
        private const val KEY_READ_CURSORS_HOST_ID = "read_cursors_host_id"
        private const val KEY_READ_WATERMARKS = "read_watermarks"
        private const val KEY_READ_TIMESTAMPS = "read_timestamps"
        private const val KEY_CACHED_USER = "cached_user_json"
        private const val KEY_CACHED_HOSTS = "cached_hosts_json"
        private const val KEY_CACHED_HOST_STATE_ID = "cached_host_state_id"
        private const val KEY_CACHED_HOST_STATE = "cached_host_state_json"
    }
}
