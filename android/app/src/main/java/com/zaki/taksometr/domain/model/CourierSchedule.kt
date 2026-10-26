package com.zaki.taksometr.domain.model

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.TemporalAdjusters
import java.time.DayOfWeek

val scheduleZone: ZoneId = ZoneId.of("Asia/Dushanbe")

data class ScheduledHours(val startMinute: Int, val endMinute: Int) {
    val overnight: Boolean get() = endMinute < startMinute
    fun label(): String = "${timeLabel(startMinute)}–${timeLabel(endMinute)}${if (overnight) " (+1)" else ""}"
}

data class CourierScheduleRow(val courierId: String, val name: String, val city: String, val days: List<ScheduledHours?>)
data class CourierWeekSchedule(val weekStart: LocalDate, val revision: Long, val rows: List<CourierScheduleRow>)
data class ScheduledShift(val startMillis: Long, val endMillis: Long)

fun scheduleMonday(nowMillis: Long): LocalDate = Instant.ofEpochMilli(nowMillis).atZone(scheduleZone)
    .toLocalDate().with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))

fun timeLabel(minute: Int): String = "${(minute / 60).toString().padStart(2, '0')}:${(minute % 60).toString().padStart(2, '0')}"

fun activeScheduledShift(weeks: List<CourierWeekSchedule>, courierId: String, nowMillis: Long): ScheduledShift? {
    if (courierId.isBlank()) return null
    for (week in weeks) {
        val row = week.rows.find { it.courierId == courierId } ?: continue
        row.days.forEachIndexed { index, cell ->
            if (cell != null) {
                val day = week.weekStart.plusDays(index.toLong())
                val start = day.atStartOfDay(scheduleZone).plusMinutes(cell.startMinute.toLong()).toInstant().toEpochMilli()
                val end = day.plusDays(if (cell.overnight) 1 else 0).atStartOfDay(scheduleZone).plusMinutes(cell.endMinute.toLong()).toInstant().toEpochMilli()
                if (nowMillis >= start && nowMillis < end) return ScheduledShift(start, end)
            }
        }
    }
    return null
}

fun parseCourierSchedule(weekStart: LocalDate, data: Map<String, Any>?): CourierWeekSchedule? {
    if (data == null) return null
    require(data["weekStart"] == weekStart.toString() && data["timezone"] == "Asia/Dushanbe")
    val rows = (data["rows"] as? List<*>)?.map { raw ->
        val row = raw as? Map<*, *> ?: error("Некорректная строка графика")
        val days = (row["days"] as? List<*>)?.map { value ->
            if (value == null) null else {
                val cell = value as? Map<*, *> ?: error("Некорректная смена")
                val start = (cell["startMinute"] as? Number)?.toInt() ?: error("Нет времени начала")
                val end = (cell["endMinute"] as? Number)?.toInt() ?: error("Нет времени окончания")
                require(start in 0..1439 && end in 0..1439 && start != end)
                ScheduledHours(start, end)
            }
        } ?: error("Нет дней недели")
        require(days.size == 7)
        CourierScheduleRow(row["courierId"] as? String ?: error("Нет курьера"), row["name"] as? String ?: "Курьер", row["city"] as? String ?: "", days)
    } ?: error("Нет строк графика")
    return CourierWeekSchedule(weekStart, (data["revision"] as? Number)?.toLong() ?: 0L, rows)
}
