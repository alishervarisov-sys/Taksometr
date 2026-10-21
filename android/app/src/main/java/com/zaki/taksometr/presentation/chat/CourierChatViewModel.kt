package com.zaki.taksometr.presentation.chat

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import android.content.Context
import android.net.Uri
import android.util.Base64
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.FirebaseFirestoreException
import com.google.firebase.firestore.ListenerRegistration
import com.google.firebase.firestore.Query
import com.google.firebase.functions.FirebaseFunctions
import com.zaki.taksometr.domain.repository.AuthRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import java.util.UUID
import javax.inject.Inject
import java.io.File

data class ChatRoom(val id: String, val title: String, val city: Boolean, val lastText: String, val updatedAt: Long,
    val sequence: Long, val peerId: String = "", val unread: Long = 0, val muted: Boolean = false, val history: Boolean = false, val blocked: Boolean = false, val pinned: String = "")
data class ChatPeer(val id: String, val name: String, val admin: Boolean = false)
data class ChatMessage(val id: String, val senderId: String, val senderName: String, val text: String, val at: Long, val sequence: Long,
    val type: String = "TEXT", val attachmentId: String = "", val durationMs: Long = 0, val stickerId: String = "", val senderAdmin: Boolean = false, val poll: ChatPoll? = null, val share: ChatDeliveryShare? = null, val localUri: String = "", val sendStatus: String = "")

data class ChatSharedPoint(val latitude: Double, val longitude: Double, val address: String, val timestamp: Long = 0)
data class ChatDeliveryShare(val deliveryId: String, val status: String, val courierName: String, val amount: Double?, val snapshotAt: Long,
    val pickup: ChatSharedPoint?, val destination: ChatSharedPoint?, val point: ChatSharedPoint?)
private fun chatSharedPoint(value: Any?): ChatSharedPoint? {
    val map = value as? Map<*, *> ?: return null
    val latitude = (map["latitude"] as? Number)?.toDouble() ?: return null
    val longitude = (map["longitude"] as? Number)?.toDouble() ?: return null
    if (!latitude.isFinite() || !longitude.isFinite() || latitude !in -90.0..90.0 || longitude !in -180.0..180.0) return null
    return ChatSharedPoint(latitude, longitude, map["address"] as? String ?: "", (map["timestamp"] as? Number)?.toLong() ?: 0)
}
private fun chatDeliveryShare(value: Any?): ChatDeliveryShare? {
    val map = value as? Map<*, *> ?: return null
    return ChatDeliveryShare(map["deliveryId"] as? String ?: "", map["status"] as? String ?: "", map["courierName"] as? String ?: "",
        (map["amount"] as? Number)?.toDouble(), (map["snapshotAt"] as? Number)?.toLong() ?: 0,
        chatSharedPoint(map["pickup"]), chatSharedPoint(map["destination"]), chatSharedPoint(map["point"]))
}

data class ChatPoll(val question: String, val options: List<String>, val counts: List<Long>, val closed: Boolean)
data class ChatOutgoing(val chatId: String, val message: ChatMessage)

data class ChatState(val uid: String = "", val rooms: List<ChatRoom> = emptyList(), val peers: List<ChatPeer> = emptyList(),
    val active: String? = null, val messages: List<ChatMessage> = emptyList(), val peerRead: Long = 0,
    val loading: Boolean = true, val sending: Boolean = false, val error: String? = null, val needsSession: Boolean = false,
    val outgoing: List<ChatOutgoing> = emptyList(),
    val peersLoading: Boolean = false,
    val cityChatId: String = "",
    val hasOlder: Boolean = false, val loadingOlder: Boolean = false)

@HiltViewModel
class CourierChatViewModel @Inject constructor(private val db: FirebaseFirestore, private val functions: FirebaseFunctions,
    private val auth: AuthRepository) : ViewModel() {
    private val mutable = MutableStateFlow(ChatState())
    val state = mutable.asStateFlow()
    private val listeners = mutableListOf<ListenerRegistration>()
    private val receipts = mutableMapOf<String, Pair<Long, Boolean>>()
    private val receiptListeners = mutableMapOf<String, ListenerRegistration>()
    private var messageListener: ListenerRegistration? = null
    private var peerListener: ListenerRegistration? = null
    private var pageSize = 60L
    private var acknowledged = 0L
    private var visible = false
    private val voiceFiles = mutableSetOf<File>()
    private val retries = mutableMapOf<String, () -> Unit>()
    private var refreshJob: Job? = null
    private var sendJob: Job? = null
    private val attachmentCache = linkedMapOf<String, ByteArray>()
    init { refresh() }

    private suspend fun call(name: String, data: Map<String, Any> = emptyMap()): Map<*, *> =
        functions.getHttpsCallable(name).call(data).await().getData() as? Map<*, *> ?: emptyMap<Any, Any>()

    private suspend fun bootstrap(includePeers: Boolean = false): Map<*, *> =
        call("courierChatBootstrap", mapOf("includePeers" to includePeers))

    fun refresh(force: Boolean = false) {
        if (!force && (refreshJob?.isActive == true || (listeners.isNotEmpty() && state.value.uid == auth.getSavedUserId()))) return
        refreshJob?.cancel()
        refreshJob = viewModelScope.launch {
            clearListeners()
            sendJob?.cancel()
            retries.clear()
            voiceFiles.forEach { it.delete() }; voiceFiles.clear()
            receipts.clear()
            attachmentCache.clear()
            mutable.value = ChatState(uid = auth.getSavedUserId().orEmpty())
            try {
                val uid = auth.getSavedUserId() ?: error("Войдите в приложение")
                if (FirebaseAuth.getInstance().currentUser?.uid != uid) {
                    mutable.update { it.copy(loading = false, needsSession = true) }; return@launch
                }
                val data = bootstrap()
                val peers = parsePeers(data)
                val cityId = data["cityChatId"] as String
                mutable.update { it.copy(peers = peers, loading = false, cityChatId = cityId) }
                val historyIds = (data["historyChatIds"] as? List<*>)?.filterIsInstance<String>().orEmpty()
                (listOf(cityId) + historyIds).forEach { roomId ->
                    listeners += db.collection("courierChats").document(roomId).addSnapshotListener { doc, err ->
                        if (err != null) fail(err) else if (doc != null && doc.exists()) mergeRooms(listOf(room(doc)), true)
                    }
                }
                // Both filters are required by the access rules and the city/members index.
                val city = data["city"] as String
                listeners += db.collection("users").document(uid).addSnapshotListener { doc, err ->
                    if (err != null) fail(err)
                    else if (doc != null && !doc.metadata.isFromCache &&
                        (!doc.exists() || doc.getString("city") != city || doc.getBoolean("isBlocked") == true || doc.getString("role") != "COURIER")) refresh(force = true)
                }
                listeners += db.collection("courierChats").whereEqualTo("cityKey", data["cityKey"] as String)
                    .whereArrayContains("members", uid).addSnapshotListener { docs, err ->
                        if (err != null) fail(err) else mergeRooms(docs?.documents.orEmpty().map(::room), false)
                    }
            } catch (e: Exception) { if (e is CancellationException) throw e; fail(e) }
        }
    }

    private fun parsePeers(data: Map<*, *>): List<ChatPeer> =
        ((data["admins"] as? List<*>).orEmpty() + (data["peers"] as? List<*>).orEmpty()).mapNotNull { item ->
            val peer = item as? Map<*, *> ?: return@mapNotNull null
            val id = peer["id"] as? String ?: return@mapNotNull null
            ChatPeer(id, peer["name"] as? String ?: "Курьер", peer["admin"] == true)
        }.distinctBy { it.id }.sortedWith(compareByDescending<ChatPeer> { it.admin }.thenBy(String.CASE_INSENSITIVE_ORDER) { it.name })

    fun refreshPeers() {
        if (state.value.peersLoading) return
        mutable.update { it.copy(peersLoading = true, error = null) }
        viewModelScope.launch {
            try {
                val peers = parsePeers(bootstrap(includePeers = true))
                mutable.update { it.copy(peers = peers) }
            }
            catch (e: Exception) { if (e is CancellationException) throw e; fail(e) }
            finally { mutable.update { it.copy(peersLoading = false) } }
        }
    }

    private fun room(doc: DocumentSnapshot): ChatRoom {
        val uid = state.value.uid
        val peer = (doc.get("members") as? List<*>)?.filterIsInstance<String>()?.firstOrNull { it != uid }.orEmpty()
        val city = doc.getString("kind") == "CITY"
        val history = city && doc.id != state.value.cityChatId
        val names = doc.get("names") as? Map<*, *>
        return ChatRoom(doc.id, if (city) (if (history) "История · " else "") + doc.getString("title").orEmpty() else names?.get(peer) as? String ?: "Курьер",
            city, doc.getString("lastText").orEmpty(), doc.getLong("updatedAt") ?: 0, doc.getLong("sequence") ?: 0, peer, history = history, blocked = (doc.get("blockedIds") as? List<*>)?.contains(uid) == true,
            pinned = (doc.get("pinned") as? Map<*, *>)?.get("text") as? String ?: "")
    }
    private fun mergeRooms(rooms: List<ChatRoom>, city: Boolean) {
        val combined = (state.value.rooms.filter { if (city) it.id !in rooms.map { r -> r.id } else it.city } + rooms).map { room ->
            val receipt = receipts[room.id]
            room.copy(unread = (room.sequence - (receipt?.first ?: 0)).coerceAtLeast(0), muted = receipt?.second == true)
        }.sortedWith(compareBy<ChatRoom> { if (it.history) 2 else if (it.city) 0 else 1 }.thenByDescending { it.updatedAt })
        mutable.update { it.copy(rooms = combined) }
        rooms.forEach { room -> if (!receiptListeners.containsKey(room.id)) {
            receiptListeners[room.id] = db.collection("courierChats").document(room.id).collection("receipts")
                .document(state.value.uid).addSnapshotListener { doc, err ->
                    if (err != null) fail(err) else {
                        receipts[room.id] = (doc?.getLong("sequence") ?: 0) to (doc?.getBoolean("muted") == true)
                        mutable.update { current ->
                            current.copy(rooms = current.rooms.map { item ->
                                if (item.id == room.id) {
                                    item.copy(unread = (item.sequence - receipts.getValue(item.id).first).coerceAtLeast(0), muted = receipts.getValue(item.id).second)
                                } else item
                            })
                        }
                    }
                }
        } }
    }
    fun openPeer(peer: ChatPeer) { viewModelScope.launch {
        try {
            val id = call("courierChatOpen", mapOf("peerId" to peer.id))["chatId"] as String
            if (state.value.rooms.none { it.id == id }) mergeRooms(state.value.rooms.filter { !it.city } + ChatRoom(id, peer.name, false, "", 0, 0, peer.id), false)
            open(id)
        } catch (e: Exception) { if (e is CancellationException) throw e; fail(e) }
    } }
    fun open(id: String) {
        messageListener?.remove(); peerListener?.remove()
        pageSize = 60; acknowledged = 0
        mutable.update { it.copy(active = id, messages = emptyList(), peerRead = 0, error = null) }
        listenMessages(id)
        val room = state.value.rooms.find { it.id == id }
        if (room?.city == false) peerListener = db.collection("courierChats").document(id).collection("receipts")
            .document(room.peerId).addSnapshotListener { doc, err ->
                if (err != null) fail(err) else mutable.update { it.copy(peerRead = doc?.getLong("sequence") ?: 0) }
            }
    }
    private fun listenMessages(id: String) {
        messageListener?.remove()
        messageListener = db.collection("courierChats").document(id).collection("messages")
            .orderBy("sequence", Query.Direction.DESCENDING).limit(pageSize).addSnapshotListener { docs, err ->
                if (state.value.active != id) return@addSnapshotListener
                if (err != null) { fail(err); return@addSnapshotListener }
                val messages = docs?.documents.orEmpty().map { doc -> ChatMessage(doc.id, doc.getString("senderId").orEmpty(),
                    doc.getString("senderName").orEmpty(), doc.getString("text").orEmpty(), doc.getLong("createdAt") ?: 0, doc.getLong("sequence") ?: 0,
                    doc.getString("type") ?: "TEXT", doc.getString("attachmentId").orEmpty(), doc.getLong("durationMs") ?: 0, doc.getString("stickerId").orEmpty(), doc.getBoolean("senderAdmin") == true,
                    (doc.get("poll") as? Map<*, *>)?.let { poll -> ChatPoll(poll["question"] as? String ?: "",
                        (poll["options"] as? List<*>)?.filterIsInstance<String>().orEmpty(),
                        (poll["counts"] as? List<*>)?.map { (it as? Number)?.toLong() ?: 0 }.orEmpty(), poll["closed"] == true) }, chatDeliveryShare(doc.get("share"))) }.reversed()
                messages.forEach { retries.remove(it.id) }
                mutable.update { it.copy(messages = messages, outgoing = it.outgoing.filterNot { pending -> pending.chatId == id && messages.any { m -> m.id == pending.message.id } }, hasOlder = messages.size.toLong() == pageSize, loadingOlder = false) }
                val seq = messages.lastOrNull()?.sequence ?: 0
                if (visible && seq > acknowledged) viewModelScope.launch {
                    acknowledged = seq
                    try { call("courierChatRead", mapOf("chatId" to id, "sequence" to seq)) }
                    catch (e: Exception) { if (e is CancellationException) throw e; acknowledged = 0; fail(e) }
                }
            }
    }
    fun older() {
        val id = state.value.active ?: return
        pageSize += 60
        mutable.update { it.copy(loadingOlder = true) }
        listenMessages(id)
    }
    fun close() {
        messageListener?.remove(); peerListener?.remove()
        mutable.update { it.copy(active = null, messages = emptyList(), error = null) }
    }
    fun setVisible(value: Boolean) {
        visible = value
        if (value) state.value.active?.let { listenMessages(it) }
    }
    fun send(text: String, done: () -> Unit) {
        if (text.isBlank() || text.length > 2000) return
        sendPayload(ChatMessage("", "", "", text, 0, 0), { mapOf("text" to text) }, done)
    }
    fun sendSticker(id: String) = sendPayload(ChatMessage("", "", "", "", 0, 0, type = "STICKER", stickerId = id),
        { mapOf("type" to "STICKER", "stickerId" to id) }, {})
    fun sendMedia(context: Context, uri: Uri) {
        if (context.contentResolver.getType(uri)?.startsWith("video/") == true) {
            val app = context.applicationContext
            sendPayload(ChatMessage("", "", "", "Видео", 0, 0, type = "VIDEO", localUri = uri.toString()), {
                val video = ChatVideoCompressor.compress(app, uri)
                mapOf("type" to "VIDEO", "base64" to Base64.encodeToString(video.first, Base64.NO_WRAP),
                    "durationMs" to video.second, "mime" to "video/mp4")
            }, {})
        } else sendPhoto(context, uri) {}
    }
    fun sendPhoto(context: Context, uri: Uri, done: () -> Unit) {
        val appContext = context.applicationContext
        sendPayload(ChatMessage("", "", "", "Фото", 0, 0, type = "PHOTO", localUri = uri.toString()), { withContext(Dispatchers.IO) {
            mapOf("type" to "PHOTO", "base64" to Base64.encodeToString(ChatMedia.compressPhoto(appContext, uri), Base64.NO_WRAP))
        } }, done)
    }
    fun sendVoice(file: File, durationMs: Long) {
        voiceFiles += file
        sendPayload(
        ChatMessage("", "", "", "Голосовое сообщение", 0, 0, type = "VOICE", durationMs = durationMs), { withContext(Dispatchers.IO) {
        require(file.length() <= 300 * 1024) { "Голосовое сообщение слишком большое" }
        mapOf("type" to "VOICE", "base64" to Base64.encodeToString(file.readBytes(), Base64.NO_WRAP), "durationMs" to durationMs).also { file.delete() }
    } }, {})
    }

    fun retrySend(messageId: String) { retries[messageId]?.invoke() }

    private fun sendPayload(preview: ChatMessage, create: suspend () -> Map<String, Any>, done: () -> Unit) {
        val roomId = state.value.active ?: return
        if (state.value.sending || state.value.rooms.find { it.id == roomId }?.let { it.history || it.blocked } == true) return
        val uid = state.value.uid
        val requestId = UUID.randomUUID().toString()
        val messageId = "${uid}_$requestId"
        val local = preview.copy(id = messageId, senderId = uid, at = System.currentTimeMillis(), sendStatus = "Подготовка…")
        mutable.update { it.copy(outgoing = it.outgoing + ChatOutgoing(roomId, local)) }
        var prepared: Map<String, Any>? = null
        fun status(value: String) { mutable.update { current -> current.copy(outgoing = current.outgoing.map {
            if (it.message.id == messageId) it.copy(message = it.message.copy(sendStatus = value)) else it
        }) } }
        fun submit() {
            if (state.value.sending || state.value.uid != uid) return
            mutable.update { it.copy(sending = true, error = null) }
            status(if (prepared == null && preview.type in listOf("PHOTO", "VIDEO")) "Сжимается…" else "Отправляется…")
            sendJob = viewModelScope.launch {
                try {
                    val payload = prepared ?: create().also { prepared = it }
                    voiceFiles.removeAll { !it.exists() }
                    status("Отправляется…")
                    call("courierChatSend", payload + mapOf("chatId" to roomId, "messageId" to requestId))
                    retries.remove(messageId)
                    status("Отправлено")
                } catch (e: Exception) {
                    if (e is CancellationException) throw e
                    status("Ошибка · Повторить")
                    if (state.value.uid == uid) fail(e)
                } finally { if (state.value.uid == uid) mutable.update { it.copy(sending = false) } }
            }
        }
        retries[messageId] = ::submit
        submit()
        done()
    }
    suspend fun loadAttachment(chatId: String, attachmentId: String): ByteArray {
        require(FirebaseAuth.getInstance().currentUser?.uid == state.value.uid)
        val key = "${state.value.uid}:$chatId:$attachmentId"
        attachmentCache[key]?.let { return it }
        val doc = db.collection("courierChats").document(chatId).collection("attachments").document(attachmentId).get().await()
        val base64 = doc.getString("base64") ?: error("Вложение недоступно")
        require(base64.length <= 900000)
        val bytes = withContext(Dispatchers.IO) { Base64.decode(base64, Base64.DEFAULT) }
        require(bytes.size <= 650 * 1024)
        if (attachmentCache.size >= 12) attachmentCache.remove(attachmentCache.keys.first())
        attachmentCache[key] = bytes
        return bytes
    }
    fun vote(messageId: String, option: Int) {
        val chatId = state.value.active ?: return
        viewModelScope.launch {
            try { call("courierChatVote", mapOf("chatId" to chatId, "messageId" to messageId, "option" to option)) }
            catch (e: Exception) { if (e is CancellationException) throw e; fail(e) }
        }
    }
    fun reportError(message: String) { mutable.update { it.copy(error = message) } }
    fun mute() {
        val room = state.value.rooms.find { it.id == state.value.active } ?: return
        viewModelScope.launch { try { call("courierChatMute", mapOf("chatId" to room.id, "muted" to !room.muted)) }
        catch (e: Exception) { if (e is CancellationException) throw e; fail(e) } }
    }
    private fun fail(e: Exception) {
        if (e is FirebaseFirestoreException && e.code == FirebaseFirestoreException.Code.PERMISSION_DENIED) {
            clearListeners()
            attachmentCache.clear()
            mutable.update { it.copy(rooms = emptyList(), peers = emptyList(), active = null, messages = emptyList()) }
        }
        mutable.update { it.copy(loading = false, loadingOlder = false, error = e.localizedMessage ?: "Не удалось загрузить чат") }
    }
    private fun clearListeners() {
        listeners.forEach { it.remove() }; listeners.clear()
        receiptListeners.values.forEach { it.remove() }; receiptListeners.clear()
        messageListener?.remove(); peerListener?.remove()
    }
    override fun onCleared() { sendJob?.cancel(); clearListeners(); voiceFiles.forEach { it.delete() }; super.onCleared() }
}
