package cc.musedesk.app

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.webkit.ValueCallback
import android.widget.Toast
import androidx.activity.result.ActivityResult
import androidx.activity.result.ActivityResultLauncher

/**
 * Manages WebView `<input type="file">` document picking and guarantees every
 * pending `ValueCallback` is resolved even on cancel or error.
 */
class FileChooserHelper(
    private val context: Context,
    private val launcher: ActivityResultLauncher<Intent>
) {

    private var pendingCallback: ValueCallback<Array<Uri>>? = null

    fun launch(
        filePathCallback: ValueCallback<Array<Uri>>,
        mimeTypes: Array<String>,
        allowMultiple: Boolean
    ): Boolean {
        clearPending()
        pendingCallback = filePathCallback

        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, allowMultiple)
            when (mimeTypes.size) {
                0 -> type = "*/*"
                1 -> type = mimeTypes[0]
                else -> {
                    type = "*/*"
                    putExtra(Intent.EXTRA_MIME_TYPES, mimeTypes)
                }
            }
        }

        return try {
            launcher.launch(intent)
            true
        } catch (_: ActivityNotFoundException) {
            clearPending()
            Toast.makeText(context, R.string.file_chooser_unavailable, Toast.LENGTH_SHORT).show()
            false
        }
    }

    fun onActivityResult(result: ActivityResult) {
        val callback = pendingCallback
        pendingCallback = null
        if (callback == null) return

        val uris = if (result.resultCode == Activity.RESULT_OK) {
            extractSelectedUris(result.data)
        } else {
            null
        }
        callback.onReceiveValue(uris)
    }

    fun clearPending() {
        pendingCallback?.onReceiveValue(null)
        pendingCallback = null
    }

    private fun extractSelectedUris(data: Intent?): Array<Uri>? {
        if (data == null) return null
        val clipData = data.clipData
        if (clipData != null && clipData.itemCount > 0) {
            val list = ArrayList<Uri>(clipData.itemCount)
            for (i in 0 until clipData.itemCount) {
                clipData.getItemAt(i)?.uri?.let { list.add(it) }
            }
            return if (list.isNotEmpty()) list.toTypedArray() else null
        }
        val single = data.data ?: return null
        return arrayOf(single)
    }
}
