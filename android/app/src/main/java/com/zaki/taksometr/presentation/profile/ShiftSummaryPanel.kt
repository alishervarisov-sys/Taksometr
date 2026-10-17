package com.zaki.taksometr.presentation.profile

import android.content.SharedPreferences
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.google.firebase.functions.FirebaseFunctions
import com.zaki.taksometr.util.Constants
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import javax.inject.Inject

data class ShiftSummaryState(val day: String = "", val summary: Map<*, *>? = null, val loading: Boolean = false, val error: String? = null)

@HiltViewModel
class ShiftSummaryViewModel @Inject constructor(private val functions: FirebaseFunctions, private val prefs: SharedPreferences) : ViewModel() {
    private val _state = MutableStateFlow(ShiftSummaryState())
    val state = _state.asStateFlow()
    private var job: Job? = null
    fun refresh(day: String) {
        job?.cancel()
        job = viewModelScope.launch {
            _state.value = ShiftSummaryState(day = day, summary = _state.value.summary.takeIf { _state.value.day == day }, loading = true)
            try {
                val result = functions.getHttpsCallable("getCourierDaySummary").call(mapOf("courierId" to prefs.getString(Constants.PREF_USER_ID, ""), "day" to day)).await()
                _state.value = ShiftSummaryState(day = day, summary = result.getData() as? Map<*, *>)
            } catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (e: Exception) { _state.value = _state.value.copy(loading = false, error = e.localizedMessage ?: "Не удалось загрузить итог дня") }
        }
    }
}

@Composable
fun ShiftSummaryPanel(day: String, onDayChange: (String) -> Unit, viewModel: ShiftSummaryViewModel = hiltViewModel()) {
    val format = remember { SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = TimeZone.getTimeZone("Asia/Dushanbe") } }
    val state by viewModel.state.collectAsState()
    LaunchedEffect(day) { while (true) { viewModel.refresh(day); delay(60000) } }
    fun moveDay(delta: Int) { onDayChange(format.format(Date((format.parse(day)?.time ?: System.currentTimeMillis()) + delta * 86400000L))) }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("Итог за день", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(onClick = { moveDay(-1) }) { Text("← День") }
            Text(day, fontWeight = FontWeight.SemiBold)
            TextButton(onClick = { moveDay(1) }, enabled = day < format.format(Date())) { Text("День →") }
        }
        Text("Время Душанбе · доставки по времени завершения", style = MaterialTheme.typography.bodySmall)
        if (state.loading) LinearProgressIndicator(Modifier.fillMaxWidth())
        state.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        if (state.error == null && state.day == day) state.summary?.let { summary ->
            val duration = (summary["shiftMillis"] as? Number)?.toLong() ?: 0L
            val trackingSince = (summary["shiftTrackingSince"] as? Number)?.toLong()
            val trackedDay = trackingSince != null && day >= format.format(Date(trackingSince))
            SummaryValue("Время на смене", if (trackedDay) "${duration / 3600000} ч ${(duration / 60000) % 60} мин" else "Не учитывалось")
            SummaryValue("Завершено доставок", (summary["deliveryCount"] as? Number)?.toInt()?.toString() ?: "0")
            fun money(key: String) = String.format(Locale.getDefault(), "%.2f сомони", (summary[key] as? Number)?.toDouble() ?: 0.0)
            SummaryValue("Начислено за доставки", money("gross"))
            SummaryValue("Комиссия", money("commission"))
            Divider()
            SummaryValue("После комиссии", money("net"))
            if (day == format.format(Date()) && summary["isOnShift"] == true) Text("Смена продолжается", color = MaterialTheme.colorScheme.primary)
            Text("Сумма после комиссии не включает пополнения, переводы и стоимость товаров. Показаны синхронизированные доставки.", style = MaterialTheme.typography.bodySmall)
            val trackingFormat = SimpleDateFormat("dd.MM.yyyy HH:mm", Locale.getDefault()).apply { timeZone = TimeZone.getTimeZone("Asia/Dushanbe") }
            Text(if (trackingSince == null) "Учёт времени начнётся при выходе на смену в обновлённом приложении." else "Учёт времени ведётся с ${trackingFormat.format(Date(trackingSince))}. Старые часы смен не восстановлены.", style = MaterialTheme.typography.bodySmall)
        }
        TextButton(onClick = { viewModel.refresh(day) }, enabled = !state.loading) { Text("Обновить итог") }
        Divider()
    }
}

@Composable
private fun SummaryValue(label: String, value: String) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) { Text(label, modifier = Modifier.weight(1f)); Text(value, fontWeight = FontWeight.Bold) }
}
