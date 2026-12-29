package cc.musedesk.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.browser.customtabs.CustomTabsIntent

/**
 * Launches external URLs in Chrome Custom Tabs with a safe ACTION_VIEW fallback.
 */
object ExternalLinkLauncher {

    fun open(context: Context, url: String) {
        val uri = Uri.parse(url)
        if (ServerUrlValidator.isCustomTabSafeUrl(url)) {
            val openedCustomTab = runCatching {
                CustomTabsIntent.Builder()
                    .setShowTitle(true)
                    .build()
                    .launchUrl(context, uri)
            }.isSuccess
            if (openedCustomTab) return
        }

        val fallbackIntent = Intent(Intent.ACTION_VIEW, uri).apply {
            addCategory(Intent.CATEGORY_BROWSABLE)
        }
        runCatching {
            context.startActivity(fallbackIntent)
        }.onFailure {
            Toast.makeText(context, R.string.external_link_error, Toast.LENGTH_SHORT).show()
        }
    }
}
