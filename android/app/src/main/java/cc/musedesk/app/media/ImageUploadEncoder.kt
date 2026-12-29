package cc.musedesk.app.media

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import cc.musedesk.app.ServerUrlValidator
import cc.musedesk.app.core.OutgoingImageAttachment
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream

/**
 * Safely decodes, downscales, and base64-encodes Photo Picker image URIs for `thread.send`.
 */
object ImageUploadEncoder {

    private const val MAX_IMAGES = 4
    private const val MAX_DIMENSION = 1600
    private const val MAX_BYTES_PER_IMAGE = 3 * 1024 * 1024 // 3 MiB raw before base64

    suspend fun encodeUris(context: Context, uris: List<Uri>): List<OutgoingImageAttachment> =
        withContext(Dispatchers.IO) {
            val resolver = context.applicationContext.contentResolver
            val out = mutableListOf<OutgoingImageAttachment>()
            for ((index, uri) in uris.take(MAX_IMAGES).withIndex()) {
                val encoded = runCatching {
                    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                    resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
                    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return@runCatching null

                    var sample = 1
                    while (bounds.outWidth / sample > MAX_DIMENSION || bounds.outHeight / sample > MAX_DIMENSION) {
                        sample *= 2
                    }
                    val opts = BitmapFactory.Options().apply { inSampleSize = sample }
                    val bmp = resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, opts) }
                        ?: return@runCatching null

                    val baos = ByteArrayOutputStream()
                    var quality = 82
                    bmp.compress(Bitmap.CompressFormat.JPEG, quality, baos)
                    while (baos.size() > MAX_BYTES_PER_IMAGE && quality > 45) {
                        baos.reset()
                        quality -= 15
                        bmp.compress(Bitmap.CompressFormat.JPEG, quality, baos)
                    }
                    bmp.recycle()
                    val bytes = baos.toByteArray()
                    if (bytes.isEmpty() || bytes.size > MAX_BYTES_PER_IMAGE) return@runCatching null

                    val rawName = queryDisplayName(context, uri) ?: "photo_${index + 1}.jpg"
                    val safeStem = ServerUrlValidator.sanitizeFilename(rawName, "photo_${index + 1}.jpg")
                        .substringBeforeLast('.')
                        .ifBlank { "photo_${index + 1}" }
                    OutgoingImageAttachment(
                        name = "$safeStem.jpg",
                        mimeType = "image/jpeg",
                        dataBase64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
                    )
                }.getOrNull()
                if (encoded != null) out.add(encoded)
            }
            out
        }

    private fun queryDisplayName(context: Context, uri: Uri): String? {
        return runCatching {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) c.getString(0) else null
            }
        }.getOrNull()
    }
}
