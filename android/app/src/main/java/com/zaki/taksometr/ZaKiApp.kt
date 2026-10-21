package com.zaki.taksometr

import android.app.Application
import android.media.AudioAttributes
import android.net.Uri
import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import com.zaki.taksometr.R
import dagger.hilt.android.HiltAndroidApp

@HiltAndroidApp
class ZaKiApp : Application() {

    override fun onCreate() {
        super.onCreate()
        createNotificationChannels()
        com.zaki.taksometr.service.TrackingController.install(this)
        // Flush any deliveries that were completed offline in a previous session
        // once the network is available again.
        com.zaki.taksometr.service.CompletionSyncWorker.schedule(this)
        // Replay the offline operation queue (offline-created deliveries,
        // cancellations, stage changes, buffered location) when online, plus a
        // periodic safety net every 15 minutes.
        com.zaki.taksometr.service.OperationSyncWorker.schedule(this)
        com.zaki.taksometr.service.OperationSyncWorker.schedulePeriodic(this)
    }

    private fun createNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val trackingChannel = NotificationChannel(
                TRACKING_CHANNEL_ID,
                "Отслеживание доставки",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Уведомления во время активной доставки"
            }

            val notificationChannel = NotificationChannel(
                NOTIFICATION_CHANNEL_ID,
                "Уведомления",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Общие уведомления приложения"
            }

            // A separate channel is necessary because Android keeps a channel's
            // sound settings after it has been created. This lets new-order
            // alerts use the bundled melody without changing other alerts.
            val newOrderSound = Uri.parse("android.resource://$packageName/${R.raw.notice8}")
            val newOrderChannel = NotificationChannel(
                NEW_ORDER_CHANNEL_ID,
                "Новые заказы",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Звуковое уведомление о новом заказе"
                setSound(
                    newOrderSound,
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                        .build()
                )
            }

            // Low-key persistent notification shown while the courier is on shift
            // and the continuous location tracker is running.
            val shiftChannel = NotificationChannel(
                SHIFT_CHANNEL_ID,
                "Трекинг на смене",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Фоновое отслеживание местоположения во время смены"
                setShowBadge(false)
            }

            val manager = getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(NotificationChannel(CHAT_CHANNEL_ID, "Чаты курьеров", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Сообщения общего чата города и личных переписок"
            })
            manager.createNotificationChannel(trackingChannel)
            manager.createNotificationChannel(notificationChannel)
            manager.createNotificationChannel(newOrderChannel)
            manager.createNotificationChannel(shiftChannel)
        }
    }

    companion object {
        const val TRACKING_CHANNEL_ID = "zaki_tracking"
        const val NOTIFICATION_CHANNEL_ID = "zaki_notifications"
        const val NEW_ORDER_CHANNEL_ID = "zaki_new_orders"
        const val SHIFT_CHANNEL_ID = "zaki_shift"
        const val CHAT_CHANNEL_ID = "zaki_chat"
    }
}
