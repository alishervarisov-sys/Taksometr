package com.zaki.taksometr.presentation.schedule

import com.zaki.taksometr.util.ct
import com.zaki.taksometr.util.CourierStrings
import com.zaki.taksometr.util.LocalLanguage

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.repeatOnLifecycle
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.MetadataChanges
import com.google.firebase.firestore.ListenerRegistration
import com.zaki.taksometr.domain.model.*
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.collect
import java.time.Instant
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import javax.inject.Inject

data class ScheduleLoad(val schedule: CourierWeekSchedule? = null, val loading: Boolean = true, val cached: Boolean = false, val error: String? = null)

@HiltViewModel
class CourierScheduleViewModel @Inject constructor(private val firestore: FirebaseFirestore) : ViewModel() {
    fun observeWeek(weekStart: LocalDate, courierId: String) = callbackFlow {
        val auth = FirebaseAuth.getInstance()
        var registration: ListenerRegistration? = null
        var generation = 0
        val authListener = FirebaseAuth.AuthStateListener { session ->
            val request = ++generation
            registration?.remove()
            registration = null
            trySend(ScheduleLoad())
            if (courierId.isBlank() || session.currentUser?.uid != courierId) {
                trySend(ScheduleLoad(loading = false, error = "Войдите в приложение заново, чтобы открыть график"))
            } else {
                registration = firestore.collection("courierSchedules").document(weekStart.toString())
                    .addSnapshotListener(MetadataChanges.INCLUDE) { document, error ->
                        if (request != generation || auth.currentUser?.uid != courierId) return@addSnapshotListener
                        if (error != null) {
                            trySend(ScheduleLoad(loading = false, error = "Не удалось загрузить график. Проверьте подключение и доступ к учётной записи"))
                        } else if (document != null) {
                            try {
                                trySend(ScheduleLoad(parseCourierSchedule(weekStart, document.data), loading = false, cached = document.metadata.isFromCache))
                            } catch (_: Exception) {
                                trySend(ScheduleLoad(loading = false, error = "Не удалось прочитать график. Обновите приложение или обратитесь к администратору"))
                            }
                        }
                    }
            }
        }
        auth.addAuthStateListener(authListener)
        awaitClose { generation++; auth.removeAuthStateListener(authListener); registration?.remove() }
    }
}

@Composable
private fun scheduleState(weekStart: LocalDate, courierId: String, retry: Int = 0, viewModel: CourierScheduleViewModel = hiltViewModel()): ScheduleLoad {
    val owner = LocalLifecycleOwner.current
    val value by produceState(ScheduleLoad(), weekStart, courierId, retry, owner) {
        value = ScheduleLoad()
        owner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            viewModel.observeWeek(weekStart, courierId).collect { value = it }
        }
    }
    return value
}

@Composable
private fun scheduleClock(): Long {
    val owner = LocalLifecycleOwner.current
    val now by produceState(System.currentTimeMillis(), owner) {
        owner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (true) { value = System.currentTimeMillis(); delay(1000) }
        }
    }
    return now
}

@Composable
fun ScheduledShiftBanner(courierId: String, onOpenProfile: () -> Unit) {
    if (courierId.isBlank()) return
    val now = scheduleClock()
    val monday = scheduleMonday(now)
    val current = scheduleState(monday, courierId)
    // Sunday's overnight shift can continue into Monday of the next week.
    val previous = scheduleState(monday.minusWeeks(1), courierId)
    val shift = activeScheduledShift(listOfNotNull(current.schedule, previous.schedule), courierId, now) ?: return
    val format = remember { DateTimeFormatter.ofPattern("HH:mm").withZone(scheduleZone) }
    val today = Instant.ofEpochMilli(now).atZone(scheduleZone).toLocalDate()
    val endDate = Instant.ofEpochMilli(shift.endMillis).atZone(scheduleZone).toLocalDate()
    Card(modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer)) {
        Column(Modifier.fillMaxWidth().padding(16.dp)) {
            Text(ct("Вы на смене до %s%s", format.format(Instant.ofEpochMilli(shift.endMillis)), if (endDate > today) ct(" завтра") else ""), fontWeight = FontWeight.Bold)
            Text(ct("По графику администратора · время Душанбе"), style = MaterialTheme.typography.bodySmall)
            if (current.cached || previous.cached) Text(ct("Сохранённый график · ожидаем подтверждение сервера"), style = MaterialTheme.typography.bodySmall)
            TextButton(onClick = onOpenProfile) { Text(ct("Общий график — в профиле")) }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CourierScheduleDialog(courierId: String, onDismiss: () -> Unit) {
    val now = scheduleClock()
    var selectedMonday by rememberSaveable { mutableStateOf(scheduleMonday(now).toString()) }
    val week = LocalDate.parse(selectedMonday)
    var retry by remember { mutableStateOf(0) }
    val state = scheduleState(week, courierId, retry)
    val names = listOf(ct("Пн"), ct("Вт"), ct("Ср"), ct("Чт"), ct("Пт"), ct("Сб"), ct("Вс"))
    val dateFormat = remember { DateTimeFormatter.ofPattern("dd.MM") }
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(Modifier.fillMaxSize().systemBarsPadding()) {
            Scaffold(topBar = {
                TopAppBar(title = { Text(ct("График смен")) }, navigationIcon = { IconButton(onClick = onDismiss) { Icon(Icons.Default.Close, contentDescription = ct("Закрыть график")) } })
            }) { padding ->
                Column(Modifier.fillMaxSize().padding(padding).padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                        TextButton(onClick = { selectedMonday = week.minusWeeks(1).toString() }) { Text(ct("← Неделя")) }
                        Text("${week.format(dateFormat)}–${week.plusDays(6).format(dateFormat)}\n${week.year}", fontWeight = FontWeight.SemiBold)
                        TextButton(onClick = { selectedMonday = week.plusWeeks(1).toString() }) { Text(ct("Неделя →")) }
                    }
                    Row {
                        TextButton(onClick = { selectedMonday = scheduleMonday(now).toString() }) { Text(ct("Текущая")) }
                        TextButton(onClick = { selectedMonday = scheduleMonday(now).plusWeeks(1).toString() }) { Text(ct("Следующая")) }
                        TextButton(onClick = { retry++ }) { Text(ct("Обновить")) }
                    }
                    Text(ct("Время Душанбе · ваша строка выделена цветом и пометкой «Вы». Таблицу можно прокручивать вправо."), style = MaterialTheme.typography.bodySmall)
                    Text(ct("(+1) — окончание смены на следующий день"), style = MaterialTheme.typography.bodySmall)
                    if (state.loading) LinearProgressIndicator(Modifier.fillMaxWidth())
                    state.error?.let { Text(ct(it), color = MaterialTheme.colorScheme.error) }
                    if (state.cached) Text(ct("Сохранённые данные. Для свежего графика требуется подключение."), color = MaterialTheme.colorScheme.secondary, style = MaterialTheme.typography.bodySmall)
                    if (!state.loading && state.error == null && state.schedule == null) Text(ct("Администратор ещё не опубликовал график на эту неделю"))
                    state.schedule?.let { schedule ->
                        if (schedule.rows.none { it.courierId == courierId }) Text(ct("Вам пока не назначены смены на эту неделю"))
                        if (schedule.rows.isEmpty()) Text(ct("На эту неделю смены не назначены"))
                        Column(Modifier.weight(1f).horizontalScroll(rememberScrollState())) {
                            Row(Modifier.background(MaterialTheme.colorScheme.surfaceVariant)) {
                                Text(ct("Курьер"), Modifier.width(170.dp).padding(10.dp), fontWeight = FontWeight.Bold)
                                names.forEachIndexed { index, name -> Text("$name\n${week.plusDays(index.toLong()).format(dateFormat)}", Modifier.width(106.dp).padding(10.dp), fontWeight = FontWeight.Bold) }
                            }
                            LazyColumn(Modifier.width((170 + 7 * 106).dp).weight(1f)) {
                                items(schedule.rows, key = { it.courierId }) { row ->
                                    val mine = row.courierId == courierId
                                    Row(Modifier.fillMaxWidth().background(if (mine) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surface), verticalAlignment = Alignment.CenterVertically) {
                                        Column(Modifier.width(170.dp).padding(10.dp)) {
                                            Text(row.name + if (mine) ct(" · Вы") else "", fontWeight = if (mine) FontWeight.Bold else FontWeight.Medium, color = if (mine) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurface)
                                            if (row.city.isNotBlank()) Text(row.city, style = MaterialTheme.typography.bodySmall)
                                        }
                                        row.days.forEach { cell -> Text(cell?.label() ?: ct("Выходной"), Modifier.width(106.dp).padding(8.dp), style = MaterialTheme.typography.bodySmall, fontWeight = if (mine) FontWeight.Bold else FontWeight.Normal) }
                                    }
                                    Divider()
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
