package com.zaki.taksometr.presentation.chat

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.platform.LocalContext
import androidx.core.app.NotificationManagerCompat
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.provider.Settings
import com.zaki.taksometr.ZaKiApp
import com.zaki.taksometr.presentation.theme.*
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// Calm list surfaces, one accent, familiar bubbles; no decorative imagery in messaging.
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CourierChatScreen(onBack: () -> Unit, onSessionExpired: () -> Unit, initialChatId: String? = null, viewModel: CourierChatViewModel = hiltViewModel()) {
    val state by viewModel.state.collectAsState()
    val context = LocalContext.current
    fun chatNotificationsEnabled(): Boolean = NotificationManagerCompat.from(context).areNotificationsEnabled() &&
        (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).getNotificationChannel(ZaKiApp.CHAT_CHANNEL_ID)?.importance != NotificationManager.IMPORTANCE_NONE
    var notificationsEnabled by remember { mutableStateOf(chatNotificationsEnabled()) }
    var playing by remember { mutableStateOf<String?>(null) }
    val player = remember { ChatVoicePlayer(context.applicationContext, { playing = it }, viewModel::reportError) }
    var showPeers by remember { mutableStateOf(false) }
    var search by rememberSaveable { mutableStateOf("") }
    var peerSearch by rememberSaveable { mutableStateOf("") }
    var draft by rememberSaveable(state.active) { mutableStateOf("") }
    val room = state.rooms.find { it.id == state.active }
    LaunchedEffect(state.needsSession) { if (state.needsSession) onSessionExpired() }
    var openedInitial by rememberSaveable(initialChatId) { mutableStateOf(false) }
    LaunchedEffect(initialChatId, state.rooms) {
        if (!openedInitial && initialChatId != null && state.rooms.any { it.id == initialChatId }) {
            openedInitial = true; viewModel.open(initialChatId)
        }
    }
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_PAUSE) player.release()
            if (event == Lifecycle.Event.ON_RESUME) notificationsEnabled = chatNotificationsEnabled()
            viewModel.setVisible(event == Lifecycle.Event.ON_RESUME || (event != Lifecycle.Event.ON_PAUSE && owner.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)))
        }
        owner.lifecycle.addObserver(observer)
        viewModel.setVisible(owner.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))
        onDispose { owner.lifecycle.removeObserver(observer); viewModel.setVisible(false); player.release() }
    }
    LaunchedEffect(state.active) { player.release() }
    BackHandler(state.active != null) { viewModel.close() }
    Scaffold(containerColor = CourierCanvas, topBar = {
        TopAppBar(title = {
            Column {
                Text(room?.title ?: "Чаты", maxLines = 1, overflow = TextOverflow.Ellipsis, fontWeight = FontWeight.Bold)
                if (room != null) Text(if (room.city) "Общий чат вашего города" else "Личная переписка", style = MaterialTheme.typography.labelSmall)
            }
        }, navigationIcon = { IconButton(onClick = { if (state.active != null) viewModel.close() else onBack() }) { Icon(Icons.Default.ArrowBack, "Назад") } },
            actions = {
                if (!state.loading && !state.needsSession) IconButton(onClick = {
                    peerSearch = ""; showPeers = true; viewModel.refreshPeers()
                }) { Icon(Icons.Default.PersonAdd, "Написать курьеру или админу") }
                if (room != null) IconButton(onClick = viewModel::mute) { Icon(if (room.muted) Icons.Default.NotificationsOff else Icons.Default.Notifications,
                    if (room.muted) "Включить уведомления" else "Отключить уведомления") }
                else if (!state.needsSession) {
                    IconButton(onClick = { viewModel.refresh(force = true) }) { Icon(Icons.Default.Refresh, "Обновить") }
                }
            }, colors = TopAppBarDefaults.topAppBarColors(containerColor = CourierSky, titleContentColor = CourierInk))
    }, floatingActionButton = {
        if (!state.loading && !state.needsSession && state.active == null) ExtendedFloatingActionButton(
            onClick = { peerSearch = ""; showPeers = true; viewModel.refreshPeers() },
            icon = { Icon(Icons.Default.Edit, null) }, text = { Text("Написать курьеру или админу") })
    }) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).imePadding()) {
            if (!notificationsEnabled && !state.needsSession && !state.loading) Surface(color = CourierSky) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("Уведомления чата отключены", Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
                    TextButton(onClick = {
                        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                        val channelDisabled = manager.getNotificationChannel(ZaKiApp.CHAT_CHANNEL_ID)?.importance == NotificationManager.IMPORTANCE_NONE
                        context.startActivity(Intent(if (channelDisabled) Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS else Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                            .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName).putExtra(Settings.EXTRA_CHANNEL_ID, ZaKiApp.CHAT_CHANNEL_ID))
                    }) { Text("Включить") }
                }
            }
            state.error?.let { message ->
                Text(message, color = MaterialTheme.colorScheme.error, modifier = Modifier.fillMaxWidth().padding(16.dp))
            }
            when {
                state.loading -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                state.needsSession -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                state.active == null -> {
                    OutlinedTextField(search, { search = it }, placeholder = { Text("Поиск переписки") }, singleLine = true,
                        leadingIcon = { Icon(Icons.Default.Search, null) }, modifier = Modifier.fillMaxWidth().padding(16.dp), shape = RoundedCornerShape(24.dp))
                    LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(bottom = 88.dp)) {
                        items(state.rooms.filter { it.title.contains(search, true) }, key = { it.id }) { item ->
                            Row(Modifier.fillMaxWidth().clickable { viewModel.open(item.id) }.padding(horizontal = 20.dp, vertical = 14.dp),
                                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                                Box(Modifier.size(48.dp).background(if (item.city) CourierBlueDark else CourierSky, CircleShape), contentAlignment = Alignment.Center) {
                                    if (item.city) Icon(Icons.Default.Groups, null, tint = Color.White)
                                    else Text(item.title.take(1).uppercase(), color = CourierBlueDark, fontWeight = FontWeight.Bold)
                                }
                                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Text(item.title, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    Text(item.lastText.ifBlank { if (item.city) "Общайтесь с курьерами своего города" else "Начните переписку" },
                                        maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall, color = CourierMuted)
                                }
                                Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    if (item.updatedAt > 0) Text(chatTime(item.updatedAt), style = MaterialTheme.typography.labelSmall, color = CourierMuted)
                                    if (item.unread > 0) Badge { Text(if (item.unread > 99) "99+" else item.unread.toString()) }
                                    else if (item.city) Icon(Icons.Default.PushPin, "Закреплён", Modifier.size(14.dp), tint = CourierMuted)
                                    if (item.muted) Icon(Icons.Default.NotificationsOff, "Без уведомлений", Modifier.size(14.dp), tint = CourierMuted)
                                }
                            }
                            Divider(Modifier.padding(start = 82.dp), color = CourierSky)
                        }
                        if (state.rooms.isEmpty()) item {
                            Text("Чаты пока не загрузились. Нажмите «Обновить».", Modifier.padding(24.dp), color = CourierMuted)
                        }
                    }
                }
                else -> {
                    if (room?.pinned?.isNotBlank() == true) Surface(color = CourierSky) {
                        Text("📌 ${room.pinned}", Modifier.fillMaxWidth().padding(12.dp), maxLines = 3, overflow = TextOverflow.Ellipsis)
                    }
                    val list = rememberLazyListState()
                    val displayed = state.messages + state.outgoing.filter { it.chatId == state.active && state.messages.none { m -> m.id == it.message.id } }.map { it.message }
                    LaunchedEffect(displayed.lastOrNull()?.id) { if (displayed.isNotEmpty()) list.animateScrollToItem(0) }
                    LazyColumn(Modifier.weight(1f).fillMaxWidth(), state = list, reverseLayout = true,
                        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        items(displayed.reversed(), key = { it.id }) { message ->
                            val own = message.senderId == state.uid
                            Column(Modifier.fillMaxWidth(), horizontalAlignment = if (own) Alignment.End else Alignment.Start) {
                                Surface(color = if (own) Color(0xFFD9F4E3) else MaterialTheme.colorScheme.surface,
                                    shape = RoundedCornerShape(16.dp), modifier = Modifier.widthIn(max = 310.dp)) {
                                    Column(Modifier.padding(horizontal = 12.dp, vertical = 9.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                        if (!own && room?.city == true) Text(message.senderName + if (message.senderAdmin) " · Админ" else "", color = CourierBlueDark,
                                            style = MaterialTheme.typography.labelMedium, modifier = Modifier.clickable {
                                                viewModel.openPeer(ChatPeer(message.senderId, message.senderName, message.senderAdmin))
                                            })
                                        if (message.poll != null) {
                                            Text(message.poll.question, fontWeight = FontWeight.SemiBold)
                                            message.poll.options.forEachIndexed { index, option ->
                                                OutlinedButton(onClick = { viewModel.vote(message.id, index) }, enabled = !message.poll.closed && room?.blocked != true,
                                                    modifier = Modifier.fillMaxWidth()) {
                                                    Text("$option · ${message.poll.counts.getOrElse(index) { 0 }}")
                                                }
                                            }
                                            Text(if (message.poll.closed) "Опрос закрыт" else "Нажмите вариант, чтобы проголосовать. Голос можно изменить.", style = MaterialTheme.typography.labelSmall)
                                        } else ChatMessageContent(message, state.active!!, viewModel, player, playing)
                                        Row(Modifier.align(Alignment.End), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                            Text(chatTime(message.at), style = MaterialTheme.typography.labelSmall, color = CourierMuted)
                                            if (message.sendStatus.isNotEmpty()) Text(message.sendStatus,
                                                Modifier.clickable(enabled = message.sendStatus.startsWith("Ошибка") && !state.sending) { viewModel.retrySend(message.id) },
                                                style = MaterialTheme.typography.labelSmall, color = CourierMuted)
                                            if (own && message.sendStatus.isEmpty()) Icon(if (room?.city == false && state.peerRead >= message.sequence) Icons.Default.DoneAll else Icons.Default.Done,
                                                if (room?.city == false && state.peerRead >= message.sequence) "Прочитано" else "Отправлено",
                                                Modifier.size(16.dp), tint = if (state.peerRead >= message.sequence) CourierBlueDark else CourierMuted)
                                        }
                                    }
                                }
                            }
                        }
                        if (state.hasOlder) item { TextButton(onClick = viewModel::older, enabled = !state.loadingOlder) { Text("Загрузить предыдущие") } }
                        if (displayed.isEmpty()) item { Text("Здесь начнётся ваша переписка", Modifier.padding(24.dp), color = CourierMuted) }
                    }
                    if (room?.blocked == true) Text("Администратор ограничил отправку сообщений в эту группу", Modifier.padding(16.dp), color = CourierMuted)
                    else if (room?.history == true) TextButton(onClick = { viewModel.open(state.cityChatId) }, modifier = Modifier.fillMaxWidth()) {
                        Text("Это история переписки · Перейти в общий чат")
                    } else ChatComposer(state.active!!, draft, { draft = it }, state.sending, viewModel, player)
                }
            }
        }
    }
    if (showPeers) AlertDialog(onDismissRequest = { showPeers = false }, title = { Text("Курьеры и администраторы") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedTextField(peerSearch, { peerSearch = it }, placeholder = { Text("Найти курьера") }, singleLine = true,
                    leadingIcon = { Icon(Icons.Default.Search, null) }, modifier = Modifier.fillMaxWidth())
                if (state.peersLoading) LinearProgressIndicator(Modifier.fillMaxWidth())
                state.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                val visiblePeers = state.peers.filter { it.name.contains(peerSearch.trim(), true) }
                LazyColumn(Modifier.heightIn(max = 360.dp)) {
                    if (visiblePeers.isEmpty() && !state.peersLoading) item {
                        Text(if (peerSearch.isBlank()) "Других курьеров в вашем городе пока нет" else "Курьеры не найдены")
                    }
                    items(visiblePeers, key = { it.id }) { peer ->
                        Row(Modifier.fillMaxWidth().clickable { showPeers = false; viewModel.openPeer(peer) }.padding(vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Box(Modifier.size(40.dp).background(CourierSky, CircleShape), contentAlignment = Alignment.Center) {
                                Text(peer.name.take(1).uppercase(), color = CourierBlueDark, fontWeight = FontWeight.Bold)
                            }
                            Text(peer.name + if (peer.admin) " · Админ" else "")
                        }
                    }
                }
            }
        }, confirmButton = { TextButton(onClick = { showPeers = false }) { Text("Закрыть") } })
}

private fun chatTime(at: Long): String = SimpleDateFormat("dd.MM HH:mm", Locale("ru")).format(Date(at))
