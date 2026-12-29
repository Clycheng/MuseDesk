package cc.musedesk.app

import android.app.DownloadManager
import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Base64
import android.webkit.CookieManager
import android.webkit.URLUtil
import android.widget.Toast
import java.io.File
import java.io.FileOutputStream

/**
 * Handles saving Base64-encoded exports and enqueueing HTTP(S) downloads into Android Downloads.
 */
class MuseDeskFileSaver(
    private val context: Context,
    private val serverUrlProvider: () -> String
) {

    private val appContext = context.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())

    fun saveBase64File(filename: String, mimeType: String, base64Data: String): Boolean {
        val safeName = ServerUrlValidator.sanitizeFilename(filename, "musedesk-file")
        val cleanMime = mimeType.trim().ifEmpty { "application/octet-stream" }
        val payload = stripDataUriPrefix(base64Data).trim()
        if (payload.isEmpty()) {
            showToast(appContext.getString(R.string.file_save_failed))
            return false
        }

        // Fast upper-bound check before allocating decoded byte array
        if (payload.length > MAX_BASE64_CHAR_LENGTH) {
            showToast(appContext.getString(R.string.file_too_large))
            return false
        }

        val bytes = try {
            Base64.decode(payload, Base64.DEFAULT)
        } catch (_: IllegalArgumentException) {
            showToast(appContext.getString(R.string.file_save_failed))
            return false
        }

        if (bytes.size > MAX_DECODED_BYTES) {
            showToast(appContext.getString(R.string.file_too_large))
            return false
        }

        val saved = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                saveViaMediaStore(safeName, cleanMime, bytes)
            } else {
                saveLegacyDownloads(safeName, bytes)
            }
        } catch (_: Exception) {
            false
        }

        if (saved) {
            showToast(appContext.getString(R.string.file_saved_downloads, safeName))
        } else {
            showToast(appContext.getString(R.string.file_save_failed))
        }
        return saved
    }

    fun enqueueHttpDownload(
        url: String,
        userAgent: String,
        contentDisposition: String?,
        mimeType: String?
    ) {
        if (!ServerUrlValidator.isAllowedDownloadUrl(url)) {
            showToast(appContext.getString(R.string.download_failed))
            return
        }

        val guessed = URLUtil.guessFileName(url, contentDisposition, mimeType)
        val safeName = ServerUrlValidator.sanitizeFilename(guessed, "musedesk-download")

        try {
            val request = DownloadManager.Request(Uri.parse(url)).apply {
                if (!mimeType.isNullOrBlank()) {
                    setMimeType(mimeType)
                }
                if (userAgent.isNotBlank()) {
                    addRequestHeader("User-Agent", userAgent)
                }
                // Attach session cookies ONLY for same-origin downloads
                if (ServerUrlValidator.isSameOrigin(serverUrlProvider(), url)) {
                    val cookies = CookieManager.getInstance().getCookie(url)
                    if (!cookies.isNullOrBlank()) {
                        addRequestHeader("Cookie", cookies)
                    }
                }
                setTitle(safeName)
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, safeName)
            }

            val manager = appContext.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            manager.enqueue(request)
            showToast(appContext.getString(R.string.download_started, safeName))
        } catch (_: Exception) {
            showToast(appContext.getString(R.string.download_failed))
        }
    }

    private fun saveViaMediaStore(filename: String, mimeType: String, bytes: ByteArray): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
        val resolver = appContext.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, filename)
            put(MediaStore.Downloads.MIME_TYPE, mimeType)
            put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: return false
        return try {
            val stream = resolver.openOutputStream(uri)
            if (stream == null) {
                resolver.delete(uri, null, null)
                return false
            }
            stream.use { out ->
                out.write(bytes)
                out.flush()
            }
            val done = ContentValues().apply {
                put(MediaStore.Downloads.IS_PENDING, 0)
            }
            resolver.update(uri, done, null, null)
            true
        } catch (e: Exception) {
            resolver.delete(uri, null, null)
            false
        }
    }

    @Suppress("DEPRECATION")
    private fun saveLegacyDownloads(filename: String, bytes: ByteArray): Boolean {
        val publicDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
        val targetDir = if (publicDir != null && (publicDir.exists() || publicDir.mkdirs()) && publicDir.canWrite()) {
            publicDir
        } else {
            appContext.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: return false
        }
        if (!targetDir.exists()) {
            targetDir.mkdirs()
        }
        val targetFile = uniqueTargetFile(targetDir, filename)
        FileOutputStream(targetFile).use { stream ->
            stream.write(bytes)
            stream.flush()
        }
        return true
    }

    private fun uniqueTargetFile(dir: File, filename: String): File {
        var candidate = File(dir, filename)
        if (!candidate.exists()) return candidate
        val dot = filename.lastIndexOf('.')
        val stem = if (dot > 0) filename.substring(0, dot) else filename
        val ext = if (dot > 0) filename.substring(dot) else ""
        for (i in 1..999) {
            candidate = File(dir, "$stem ($i)$ext")
            if (!candidate.exists()) return candidate
        }
        return File(dir, "${stem}_${System.currentTimeMillis()}$ext")
    }

    private fun stripDataUriPrefix(raw: String): String {
        val commaIndex = raw.indexOf(',')
        return if (raw.startsWith("data:", ignoreCase = true) && commaIndex in 5..128) {
            raw.substring(commaIndex + 1)
        } else {
            raw
        }
    }

    private fun showToast(message: String) {
        mainHandler.post {
            Toast.makeText(appContext, message, Toast.LENGTH_SHORT).show()
        }
    }

    companion object {
        const val MAX_DECODED_BYTES = 25 * 1024 * 1024 // 25 MiB
        private const val MAX_BASE64_CHAR_LENGTH = 35_000_000
    }
}
