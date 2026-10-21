package com.zaki.taksometr.presentation.chat

import android.Manifest
import android.content.pm.PackageManager
import android.os.SystemClock
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.foundation.clickable
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import kotlinx.coroutines.delay

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatComposer(chatId: String, draft: String, changeDraft: (String) -> Unit, sending: Boolean,
    viewModel: CourierChatViewModel, player: ChatVoicePlayer) {
    val context = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val recorder = remember(chatId) { ChatRecorder(context.applicationContext) }
    var recording by remember(chatId) { mutableStateOf(false) }
    var elapsed by remember(chatId) { mutableStateOf(0L) }
    var stickers by remember(chatId) { mutableStateOf(false) }
    DisposableEffect(owner, recorder) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_PAUSE) {
                if (recording) { recorder.cancel(); recording = false; player.setRecording(false) }
                player.release()
            }
        }
        owner.lifecycle.addObserver(observer)
        onDispose { owner.lifecycle.removeObserver(observer); recorder.cancel(); player.setRecording(false); player.release() }
    }
    fun finishRecording() {
        try {
            val pending = recorder.finish()
            player.release()
            viewModel.sendVoice(pending.file, pending.durationMs)
        }
        catch (_: Exception) { viewModel.reportError("Не удалось сохранить запись. Запишите сообщение ещё раз") }
        recording = false
        player.setRecording(false)
    }
    fun beginRecording() {
        try { player.setRecording(true); recorder.start(); elapsed = 0; recording = true }
        catch (_: Exception) { player.setRecording(false); viewModel.reportError("Не удалось включить микрофон. Проверьте разрешение приложения") }
    }
    val microphone = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) viewModel.reportError("Микрофон разрешён. Удерживайте кнопку для записи") else viewModel.reportError("Для голосовых сообщений разрешите доступ к микрофону")
    }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        uri?.let { viewModel.sendMedia(context, it) }
    }
    val currentRecording by rememberUpdatedState(recording)
    val currentSending by rememberUpdatedState(sending)
    val currentBegin by rememberUpdatedState(::beginRecording)
    val currentFinish by rememberUpdatedState(::finishRecording)
    LaunchedEffect(recording) {
        while (recording) {
            elapsed = SystemClock.elapsedRealtime() - recorder.startedAt
            if (elapsed >= 60000) { finishRecording(); break }
            delay(200)
        }
    }
    Column(Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp), horizontalArrangement = Arrangement.Start) {
            IconButton(enabled = !sending && !recording, onClick = { stickers = true }) { Icon(Icons.Default.EmojiEmotions, "Смайлики ZaKi") }
            IconButton(enabled = !sending && !recording, onClick = { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)) }) { Icon(Icons.Default.Photo, "Отправить фото или видео") }
            Box(Modifier.size(48.dp).semantics {
                role = Role.Button
                onClick(label = if (recording) "Отправить запись" else "Начать запись") {
                    if (!sending) {
                        if (recording) finishRecording()
                        else if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) beginRecording()
                        else microphone.launch(Manifest.permission.RECORD_AUDIO)
                    }
                    true
                }
            }.pointerInput(chatId) {
                detectTapGestures(onPress = {
                    if (!currentSending && !currentRecording) {
                        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                            microphone.launch(Manifest.permission.RECORD_AUDIO)
                        } else {
                            currentBegin()
                            val released = tryAwaitRelease()
                            if (currentRecording) {
                                if (released) currentFinish()
                                else { recorder.cancel(); recording = false; player.setRecording(false) }
                            }
                        }
                    }
                })
            }, contentAlignment = Alignment.Center) {
                Icon(Icons.Default.Mic, "Удерживайте для записи, отпустите для отправки",
                    tint = if (recording) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)
            }
        }
        if (recording) Text("Запись · ${voiceTime(elapsed)} · Отпустите для отправки", Modifier.padding(horizontal = 16.dp), color = MaterialTheme.colorScheme.error)
        Row(Modifier.fillMaxWidth().padding(start = 10.dp, end = 10.dp, bottom = 10.dp), verticalAlignment = Alignment.Bottom,
            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(draft, { if (it.length <= 2000) changeDraft(it) }, enabled = !sending, placeholder = { Text("Сообщение") },
                modifier = Modifier.weight(1f), maxLines = 5, shape = RoundedCornerShape(24.dp))
            FilledIconButton(onClick = { viewModel.send(draft) { changeDraft("") } }, enabled = draft.isNotBlank() && !sending && !recording, modifier = Modifier.size(52.dp)) {
                if (sending) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp) else Icon(Icons.Default.Send, "Отправить")
            }
        }
    }
    if (stickers) AlertDialog(onDismissRequest = { stickers = false }, title = { Text("Смайлики ZaKi") }, text = {
        Column(Modifier.heightIn(max = 400.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            zaKiStickers.chunked(2).forEach { row ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                    row.forEach { item -> ZaKiStickerView(item.id, Modifier.weight(1f).clickable { stickers = false; viewModel.sendSticker(item.id) }) }
                }
            }
        }
    }, confirmButton = { TextButton(onClick = { stickers = false }) { Text("Закрыть") } })
}

fun voiceTime(ms: Long): String = "${ms / 60000}:${(ms / 1000 % 60).toString().padStart(2, '0')}"
