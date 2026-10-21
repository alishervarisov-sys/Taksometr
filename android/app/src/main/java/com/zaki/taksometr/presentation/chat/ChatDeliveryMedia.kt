package com.zaki.taksometr.presentation.chat

import android.content.Intent
import android.net.Uri
import android.widget.MediaController
import android.widget.VideoView
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun ChatDeliveryCard(message: ChatMessage) {
    val share = message.share
    if (share == null) {
        Text(message.text)
        return
    }
    val context = LocalContext.current
    val status = when (share.status) {
        "PENDING" -> "Ожидает курьера"
        "IN_PROGRESS" -> "В доставке"
        "COMPLETED" -> "Завершён"
        "CANCELLED" -> "Отменён"
        else -> share.status
    }
    Text("Заказ №${share.deliveryId}", style = MaterialTheme.typography.titleSmall)
    Text(status + (share.amount?.let { " · $it сомони" } ?: ""))
    Text("${share.pickup?.address?.ifBlank { "Забор" } ?: "Адрес забора не указан"} → ${share.destination?.address?.ifBlank { "Доставка" } ?: "Адрес доставки не указан"}")
    if (share.courierName.isNotBlank()) {
        Text("Курьер: ${share.courierName}", style = MaterialTheme.typography.bodySmall)
    }
    val points = if (share.point != null) listOf("Открыть местоположение" to share.point) else listOfNotNull(
        share.pickup?.let { "Точка забора" to it }, share.destination?.let { "Точка доставки" to it })
    points.forEach { (label, point) ->
        TextButton(onClick = {
            val uri = Uri.parse("https://www.google.com/maps/search/?api=1&query=${point.latitude},${point.longitude}")
            runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, uri)) }
        }) { Text(label) }
    }
    val at = share.point?.timestamp?.takeIf { it > 0 } ?: share.snapshotAt
    if (at > 0) {
        Text("Снимок на ${SimpleDateFormat("dd.MM HH:mm", Locale.forLanguageTag("ru")).format(Date(at))}", style = MaterialTheme.typography.labelSmall)
    }
}

@Composable
fun ChatVideoMessage(message: ChatMessage, chatId: String, viewModel: CourierChatViewModel, voice: ChatVoicePlayer) {
    val context = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val scope = rememberCoroutineScope()
    var file by remember(message.id) { mutableStateOf<File?>(null) }
    var loading by remember(message.id) { mutableStateOf(false) }
    var video by remember(message.id) { mutableStateOf<VideoView?>(null) }
    DisposableEffect(owner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_PAUSE) {
                video?.pause()
            }
        }
        owner.lifecycle.addObserver(observer)
        onDispose {
            owner.lifecycle.removeObserver(observer)
            video?.stopPlayback()
            file?.delete()
        }
    }
    Button(enabled = !loading, onClick = {
        voice.release()
        scope.launch {
            loading = true
            var pending: File? = null
            try {
                val bytes = viewModel.loadAttachment(chatId, message.attachmentId)
                val webm = bytes.size >= 4 && bytes[0] == 0x1a.toByte() && bytes[1] == 0x45.toByte()
                val local = File.createTempFile("chat-video-", if (webm) ".webm" else ".mp4", context.cacheDir)
                pending = local
                withContext(Dispatchers.IO) { local.writeBytes(bytes) }
                if (owner.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
                    file = local
                    pending = null
                }
            } catch (failure: Exception) {
                if (failure is CancellationException) throw failure
                viewModel.reportError("Не удалось загрузить видео")
            } finally {
                pending?.delete()
                loading = false
            }
        }
    }) { Text(if (loading) "Загрузка видео…" else "Смотреть видео · ${voiceTime(message.durationMs)}") }
    val current = file
    if (current != null) {
        val close = { video?.stopPlayback(); video = null; current.delete(); file = null }
        Dialog(onDismissRequest = close) {
            Surface {
                Column {
                    AndroidView(factory = { viewContext ->
                        VideoView(viewContext).apply {
                            video = this
                            setMediaController(MediaController(viewContext).also { it.setAnchorView(this) })
                            setVideoPath(current.absolutePath)
                            setOnPreparedListener { start() }
                            setOnErrorListener { _, _, _ -> viewModel.reportError("Этот формат видео не поддерживается устройством"); true }
                        }
                    }, modifier = Modifier.fillMaxWidth().height(320.dp))
                    TextButton(onClick = close) { Text("Закрыть") }
                }
            }
        }
    }
}
