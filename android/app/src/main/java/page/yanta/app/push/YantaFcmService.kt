package page.yanta.app.push

import android.Manifest
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import page.yanta.app.MainActivity
import page.yanta.app.R
import page.yanta.app.data.NativeStore
import page.yanta.app.notifications.NotificationChannels

/**
 * Tells about invitations, shares and answers while the app is closed.
 *
 * The push passes through Google, so it only names the kind of news:
 * { kind: "inbox", type: "event" | "share" | "reply" | "ask" }. Who it is
 * from and what it says is fetched and decrypted by the web layer, which a
 * tap opens at the invitations.
 */
class YantaFcmService : FirebaseMessagingService() {

    override fun onMessageReceived(message: RemoteMessage) {
        if (message.data["kind"] != "inbox") return

        MainActivity.visible?.let {
            it.dispatchInboxPush()
            return
        }

        if (
            Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED
        ) {
            return
        }

        val type = message.data["type"].orEmpty()
        val text = NativeStore.pushText(this, type) ?: "There is news in YANTA"

        val open = PendingIntent.getActivity(
            this,
            NOTIFICATION_ID,
            Intent(this, MainActivity::class.java).apply {
                action = Intent.ACTION_VIEW
                data = Uri.parse("yanta://open?action=inbox")
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        NotificationChannels.ensure(this)
        getSystemService(NotificationManager::class.java).notify(
            TAG + type,
            NOTIFICATION_ID,
            NotificationCompat.Builder(this, NotificationChannels.INVITATIONS)
                .setSmallIcon(R.drawable.ic_stat_yanta)
                .setContentTitle("YANTA")
                .setContentText(text)
                .setCategory(NotificationCompat.CATEGORY_SOCIAL)
                .setAutoCancel(true)
                .setContentIntent(open)
                .build()
        )
    }

    companion object {
        private const val TAG = "inbox:"
        private const val NOTIFICATION_ID = 7101
        private val TYPES = listOf("event", "share", "reply", "ask")

        /** The app is open and shows these itself. */
        fun clear(context: Context) {
            val manager = context.getSystemService(NotificationManager::class.java)
            for (type in TYPES) manager.cancel(TAG + type, NOTIFICATION_ID)
        }
    }
}
