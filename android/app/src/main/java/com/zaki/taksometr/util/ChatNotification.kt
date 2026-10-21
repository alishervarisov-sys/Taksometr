package com.zaki.taksometr.util

import android.Manifest
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.zaki.taksometr.R
import com.zaki.taksometr.ZaKiApp
import com.zaki.taksometr.presentation.MainActivity

object ChatNotification {
    const val ACTION = "com.zaki.taksometr.OPEN_CHAT"
    fun clear(context: Context) {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.activeNotifications.filter { it.notification.channelId == ZaKiApp.CHAT_CHANNEL_ID || it.tag?.startsWith("chat:") == true }
            .forEach { manager.cancel(it.tag, it.id) }
    }
    fun show(context: Context, data: Map<String, String>) {
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val chatId = data["chatId"] ?: return
        val courierId = data["courierId"] ?: return
        val id = ("chat:$chatId").hashCode()
        val intent = Intent(context, MainActivity::class.java).apply {
            action = ACTION
            putExtra("chatId", chatId); putExtra("chatCourierId", courierId)
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pending = PendingIntent.getActivity(context, id, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val notification = NotificationCompat.Builder(context, ZaKiApp.CHAT_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification).setContentTitle(data["title"] ?: "Новое сообщение")
            .setContentText(data["body"]).setContentIntent(pending).setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH).build()
        (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).notify(id, notification)
    }
}
