package com.zaki.taksometr.presentation.components

import android.content.Context
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.SupportAgent
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.google.firebase.functions.FirebaseFunctions
import com.zaki.taksometr.util.Constants
import com.zaki.taksometr.util.IntentUtils
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import java.util.UUID

/** Contact is available on active orders and in delivery history. Drafts survive retries/restarts. */
@Composable
fun DispatcherContactButton(deliveryId: String) {
    if (deliveryId.isBlank()) return
    val context = LocalContext.current
    val prefs = remember(context) { context.getSharedPreferences(Constants.PREFS_NAME, Context.MODE_PRIVATE) }
    val courierId = prefs.getString(Constants.PREF_USER_ID, "") ?: ""
    val key = "dispatcher_draft_${courierId}_$deliveryId"
    var open by remember(deliveryId) { mutableStateOf(false) }
    var message by remember(deliveryId) { mutableStateOf(prefs.getString(key, "") ?: "") }
    var busy by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var success by remember { mutableStateOf<String?>(null) }
    var requests by remember(deliveryId) { mutableStateOf<List<Map<*, *>>>(emptyList()) }
    val scope = rememberCoroutineScope()
    val functions = remember { FirebaseFunctions.getInstance() }
    suspend fun refresh() {
        loading = true
        try {
            val payload = functions.getHttpsCallable("getCourierDispatcherRequests")
                .call(mapOf("courierId" to courierId, "deliveryId" to deliveryId)).await().getData() as? Map<*, *>
            requests = (payload?.get("requests") as? List<*>)?.mapNotNull { it as? Map<*, *> } ?: emptyList()
        } catch (e: Exception) { error = e.localizedMessage ?: "Не удалось загрузить обращения" }
        finally { loading = false }
    }
    LaunchedEffect(open, deliveryId) { if (open) { error = null; refresh() } }
    IconButton(onClick = { open = true; success = null }) { Icon(Icons.Default.SupportAgent, contentDescription = "Связь с диспетчером") }
    if (open) AlertDialog(
        onDismissRequest = { if (!busy) open = false },
        title = { Text("Связь с диспетчером") },
        text = {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("Заказ $deliveryId", style = MaterialTheme.typography.bodySmall)
                OutlinedButton(onClick = { IntentUtils.dialPhone(context, "+992930309100") }, modifier = Modifier.fillMaxWidth()) { Text("Позвонить: 930309100") }
                OutlinedTextField(value = message, onValueChange = {
                    if (it.length <= 2000) {
                        message = it; success = null
                        prefs.edit().putString(key, it).remove("${key}_id").apply()
                    }
                }, label = { Text("Обращение по заказу") }, minLines = 3, enabled = !busy, modifier = Modifier.fillMaxWidth())
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                success?.let { Text(it, color = MaterialTheme.colorScheme.primary) }
                TextButton(onClick = { scope.launch { error = null; refresh() } }, enabled = !loading && !busy) { Text(if (loading) "Обновление…" else "Обновить ответы") }
                requests.forEach { row ->
                    Divider()
                    Text(if (row["status"] == "RESOLVED") "Решено" else "Ожидает диспетчера", style = MaterialTheme.typography.labelLarge)
                    Text(row["message"] as? String ?: "")
                    (row["reply"] as? String)?.takeIf { it.isNotBlank() }?.let { Text("Ответ: $it", color = MaterialTheme.colorScheme.primary) }
                }
            }
        },
        confirmButton = {
            TextButton(enabled = message.isNotBlank() && !busy, onClick = {
                val requestId = prefs.getString("${key}_id", null) ?: UUID.randomUUID().toString().also { prefs.edit().putString("${key}_id", it).apply() }
                busy = true; error = null; success = null
                scope.launch {
                    try {
                        functions.getHttpsCallable("createDispatcherRequest").call(mapOf("courierId" to courierId, "deliveryId" to deliveryId, "requestId" to requestId, "message" to message.trim())).await()
                        prefs.edit().remove(key).remove("${key}_id").apply()
                        message = ""; success = "Обращение отправлено диспетчеру"
                        refresh()
                    } catch (e: Exception) { error = e.localizedMessage ?: "Не удалось отправить. Проверьте интернет и повторите." }
                    finally { busy = false }
                }
            }) { Text(if (busy) "Отправка…" else "Отправить") }
        },
        dismissButton = { TextButton(enabled = !busy, onClick = { open = false }) { Text("Закрыть") } }
    )
}
