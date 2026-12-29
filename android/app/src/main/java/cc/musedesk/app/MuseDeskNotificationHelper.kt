package cc.musedesk.app

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import java.util.concurrent.atomic.AtomicInteger

/**
 * Posts sanitized local Android notifications when MuseDesk is in the background.
 */
class MuseDeskNotificationHelper(private val context: Context) {

    private val appContext = context.applicationContext
    private val nextNotificationId = AtomicInteger(1001)

    init {
        ensureChannel()
    }

    fun showBackgroundNotification(title: String, body: String, threadId: String) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                appContext,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return
        }

        val safeTitle = sanitizeText(title, MAX_TITLE_LENGTH).ifEmpty {
            appContext.getString(R.string.app_name)
        }
        val safeBody = sanitizeText(body, MAX_BODY_LENGTH)
        val safeThreadId = sanitizeText(threadId, MAX_THREAD_ID_LENGTH)

        val tapIntent = Intent(appContext, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            if (safeThreadId.isNotEmpty()) {
                putExtra(ServerUrlValidator.EXTRA_THREAD_ID, safeThreadId)
            }
        }

        val notifId = if (safeThreadId.isNotEmpty()) {
            safeThreadId.hashCode() and 0x7FFFFFFF
        } else {
            nextNotificationId.getAndIncrement()
        }

        val pendingIntent = PendingIntent.getActivity(
            appContext,
            notifId,
            tapIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(appContext, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(safeTitle)
            .setContentText(safeBody)
            .setStyle(NotificationCompat.BigTextStyle().bigText(safeBody))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build()

        runCatching {
            NotificationManagerCompat.from(appContext).notify(notifId, notification)
        }
    }

    private fun ensureChannel() {
        val manager = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            ?: return
        val channel = NotificationChannel(
            CHANNEL_ID,
            appContext.getString(R.string.notification_channel_name),
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = appContext.getString(R.string.notification_channel_desc)
        }
        manager.createNotificationChannel(channel)
    }

    private fun sanitizeText(raw: String, maxLen: Int): String {
        val cleaned = raw
            .replace(CONTROL_CHARS, " ")
            .trim()
        return if (cleaned.length <= maxLen) cleaned else cleaned.substring(0, maxLen)
    }

    companion object {
        private const val CHANNEL_ID = "musedesk_messages"
        private const val MAX_TITLE_LENGTH = 80
        private const val MAX_BODY_LENGTH = 240
        private const val MAX_THREAD_ID_LENGTH = 128
        private val CONTROL_CHARS = Regex("[\\u0000-\\u001F\\u007F]")
    }
}
