package com.zaki.taksometr.presentation.chat

import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.lifecycle.Lifecycle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

@Composable
fun ChatMessageContent(message: ChatMessage, chatId: String, viewModel: CourierChatViewModel,
    player: ChatVoicePlayer, playing: String?) {
    if (message.sendStatus.isNotEmpty() && message.type in listOf("PHOTO", "VIDEO", "VOICE")) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (message.type == "PHOTO") coil.compose.AsyncImage(message.localUri, "Отправляемое фото", Modifier.size(200.dp))
            else Text(if (message.type == "VIDEO") "🎬 Видео" else "🎤 Голосовое · ${voiceTime(message.durationMs)}")
            if (!message.sendStatus.startsWith("Ошибка") && message.sendStatus != "Отправлено") LinearProgressIndicator(Modifier.width(200.dp))
        }
        return
    }
    when (message.type) {
        "VIDEO" -> ChatVideoMessage(message, chatId, viewModel, player)
        "ORDER", "LOCATION" -> ChatDeliveryCard(message)
        "PHOTO" -> {
            var attempt by remember(message.id) { mutableStateOf(0) }
            var expanded by remember(message.id) { mutableStateOf(false) }
            val loaded by produceState<Pair<ImageBitmap?, Boolean>>(null to true, chatId, message.attachmentId, attempt) {
                value = null to true
                val bitmap = try {
                    val bytes = viewModel.loadAttachment(chatId, message.attachmentId)
                    withContext(Dispatchers.IO) { ChatMedia.decodePhoto(bytes)?.asImageBitmap() }
                } catch (e: Exception) { if (e is CancellationException) throw e; null }
                value = bitmap to false
            }
            val image = loaded.first
            if (image != null) Image(image, "Фото от ${message.senderName}",
                Modifier.width(250.dp).heightIn(min = 120.dp, max = 280.dp).clickable { expanded = true }, contentScale = ContentScale.Fit)
            else if (loaded.second) Box(Modifier.size(160.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
            else TextButton(onClick = { attempt++ }) { Text("Повторить загрузку фото") }
            if (expanded && image != null) Dialog(onDismissRequest = { expanded = false }) {
                Surface { Column {
                    Image(image, "Фото", Modifier.fillMaxWidth().heightIn(max = 600.dp), contentScale = ContentScale.Fit)
                    TextButton(onClick = { expanded = false }) { Text("Закрыть") }
                } }
            }
        }
        "VOICE" -> {
            val context = LocalContext.current
            val owner = LocalLifecycleOwner.current
            val scope = rememberCoroutineScope()
            var loading by remember(message.id) { mutableStateOf(false) }
            val key = "$chatId:${message.id}"
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(enabled = !loading, onClick = {
                    if (playing == key) player.release()
                    else scope.launch {
                        player.release()
                        val generation = player.generation
                        loading = true
                        try {
                            val bytes = viewModel.loadAttachment(chatId, message.attachmentId)
                            val local = File.createTempFile("chat-playback-", ".m4a", context.cacheDir)
                            var handedOff = false
                            try {
                                withContext(Dispatchers.IO) { local.writeBytes(bytes) }
                                if (generation == player.generation && owner.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
                                    player.toggle(key, local, deleteAfter = true)
                                    handedOff = true
                                }
                            } finally { if (!handedOff) local.delete() }
                        } catch (e: Exception) {
                            if (e is CancellationException) throw e
                            viewModel.reportError("Не удалось загрузить голосовое сообщение")
                        } finally { loading = false }
                    }
                }) {
                    if (loading) CircularProgressIndicator(Modifier.size(20.dp))
                    else Icon(if (playing == key) Icons.Default.Stop else Icons.Default.PlayArrow,
                        if (playing == key) "Остановить" else "Прослушать голосовое сообщение")
                }
                Column { Text("Голосовое сообщение", style = MaterialTheme.typography.bodyMedium); Text(voiceTime(message.durationMs), style = MaterialTheme.typography.labelSmall) }
            }
        }
        "STICKER" -> {
            if ((zaKiStickers + zaKiAdminStickers).any { it.id == message.stickerId }) ZaKiStickerView(message.stickerId)
            else Text(message.text)
        }
        else -> Text(message.text, color = Color(0xFF182D29))
    }
}
