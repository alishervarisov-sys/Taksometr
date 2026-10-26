package com.zaki.taksometr.domain.model

import org.junit.Assert.*
import org.junit.Test
import java.time.Instant
import java.time.LocalDate

class CourierScheduleTest {
    private val monday = LocalDate.parse("2026-10-26")
    private fun at(value: String) = Instant.parse(value).toEpochMilli()
    private fun week(day: Int, cell: ScheduledHours) = CourierWeekSchedule(monday, 1, listOf(
        CourierScheduleRow("mine", "Одинаковое имя", "", List(7) { if (it == day) cell else null }),
        CourierScheduleRow("other", "Одинаковое имя", "", List(7) { null })
    ))

    @Test fun shiftUsesDushanbeTimeAndExclusiveEnd() {
        val schedule = week(0, ScheduledHours(540, 1200))
        assertNull(activeScheduledShift(listOf(schedule), "mine", at("2026-10-26T03:59:59Z")))
        assertNotNull(activeScheduledShift(listOf(schedule), "mine", at("2026-10-26T04:00:00Z")))
        assertNotNull(activeScheduledShift(listOf(schedule), "mine", at("2026-10-26T14:59:59Z")))
        assertNull(activeScheduledShift(listOf(schedule), "mine", at("2026-10-26T15:00:00Z")))
        assertNull(activeScheduledShift(listOf(schedule), "other", at("2026-10-26T05:00:00Z")))
    }

    @Test fun sundayNightContinuesIntoNextWeek() {
        val schedule = week(6, ScheduledHours(1320, 120))
        assertNotNull(activeScheduledShift(listOf(schedule), "mine", at("2026-11-01T20:59:59Z")))
        assertNull(activeScheduledShift(listOf(schedule), "mine", at("2026-11-01T21:00:00Z")))
        assertEquals(LocalDate.parse("2026-11-02"), scheduleMonday(at("2026-11-01T19:00:00Z")))
    }

    @Test fun offDaysAndMissingScheduleNeverCreateAShift() {
        assertNull(activeScheduledShift(emptyList(), "mine", at("2026-10-26T05:00:00Z")))
        assertNull(activeScheduledShift(listOf(week(0, ScheduledHours(540, 1200))), "mine", at("2026-10-27T05:00:00Z")))
        assertNull(parseCourierSchedule(monday, null))
        assertEquals("22:00–02:00 (+1)", ScheduledHours(1320, 120).label())
    }

    @Test fun readsPublishedContract() {
        val data = mapOf("weekStart" to "2026-10-26", "timezone" to "Asia/Dushanbe", "revision" to 2L,
            "rows" to listOf(mapOf("courierId" to "mine", "name" to "Курьер", "city" to "Душанбе", "days" to
                listOf(mapOf("startMinute" to 540L, "endMinute" to 1200L), null, null, null, null, null, null))))
        val parsed = parseCourierSchedule(monday, data)!!
        assertEquals(2L, parsed.revision)
        assertEquals("09:00–20:00", parsed.rows.single().days.first()!!.label())
    }
}
