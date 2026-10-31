package com.zaki.taksometr.presentation.profile

import com.zaki.taksometr.util.ct
import com.zaki.taksometr.util.CourierStrings
import com.zaki.taksometr.util.LocalLanguage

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
            catch (e: Exception) { _state.value = _state.value.copy(loading = false, error = "Не удалось загрузить итог дня") }
        }
    }
}

@Composable
fun ShiftSummaryPanel(day: String, onDayChange: (String) -> Unit, viewModel: ShiftSummaryViewModel = hiltViewModel()) {
    val language = LocalLanguage.current
    val format = remember { SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = TimeZone.getTimeZone("Asia/Dushanbe") } }
    val state by viewModel.state.collectAsState()
    LaunchedEffect(day) { while (true) { viewModel.refresh(day); delay(60000) } }
    fun moveDay(delta: Int) { onDayChange(format.format(Date((format.parse(day)?.time ?: System.currentTimeMillis()) + delta * 86400000L))) }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(ct("Итог за день"), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(onClick = { moveDay(-1) }) { Text(ct("← День")) }
            Text(day, fontWeight = FontWeight.SemiBold)
            TextButton(onClick = { moveDay(1) }, enabled = day < format.format(Date())) { Text(ct("День →")) }
        }
        Text(ct("Время Душанбе · доставки по времени завершения"), style = MaterialTheme.typography.bodySmall)
        if (state.loading) LinearProgressIndicator(Modifier.fillMaxWidth())
        state.error?.let { Text(ct(it), color = MaterialTheme.colorScheme.error) }
        if (state.error == null && state.day == day) state.summary?.let { summary ->
            val duration = (summary["shiftMillis"] as? Number)?.toLong() ?: 0L
            val trackingSince = (summary["shiftTrackingSince"] as? Number)?.toLong()
            val trackedDay = trackingSince != null && day >= format.format(Date(trackingSince))
            SummaryValue(ct("Время на смене"), if (trackedDay) ct("%s ч %s мин", duration / 3600000, (duration / 60000) % 60) else ct("Не учитывалось"))
            SummaryValue(ct("Завершено доставок"), (summary["deliveryCount"] as? Number)?.toInt()?.toString() ?: "0")
            fun money(key: String) = CourierStrings.money((summary[key] as? Number)?.toDouble() ?: 0.0, language)
            SummaryValue(ct("Начислено за доставки"), money("gross"))
            SummaryValue(ct("Комиссия"), money("commission"))
            Divider()
            SummaryValue(ct("После комиссии"), money("net"))
            if (day == format.format(Date()) && summary["isOnShift"] == true) Text(ct("Смена продолжается"), color = MaterialTheme.colorScheme.primary)
            Text(ct("Сумма после комиссии не включает пополнения, переводы и стоимость товаров. Показаны синхронизированные доставки."), style = MaterialTheme.typography.bodySmall)
            val trackingFormat = SimpleDateFormat("dd.MM.yyyy HH:mm", Locale.getDefault()).apply { timeZone = TimeZone.getTimeZone("Asia/Dushanbe") }
            Text(if (trackingSince == null) ct("Учёт времени начнётся при выходе на смену в обновлённом приложении.") else ct("Учёт времени ведётся с %s. Старые часы смен не восстановлены.", trackingFormat.format(Date(trackingSince))), style = MaterialTheme.typography.bodySmall)
        }
        TextButton(onClick = { viewModel.refresh(day) }, enabled = !state.loading) { Text(ct("Обновить итог")) }
        Divider()
    }
}

@Composable
private fun SummaryValue(label: String, value: String) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) { Text(label, modifier = Modifier.weight(1f)); Text(value, fontWeight = FontWeight.Bold) }
}
