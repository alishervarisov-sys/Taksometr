package com.zaki.taksometr.util

import org.junit.Assert.*
import org.junit.Test

class CourierLocalizationTest {
    @Test fun everyEntryHasAllLanguagesAndMatchingPlaceholders() {
        val placeholders = Regex("%(?:[0-9]+\\$)?s")
        assertTrue(CourierStrings.catalog.size >= 100)
        CourierStrings.catalog.forEach { (source, translations) ->
            assertEquals(source, setOf("tg", "ru", "en"), translations.keys)
            translations.forEach { (language, text) ->
                assertTrue("$source / $language", text.isNotBlank())
                assertEquals("$source / $language", placeholders.findAll(source).count(), placeholders.findAll(text).count())
                val args = placeholders.findAll(source).map { "A 50% <name>" }.toList().toTypedArray()
                CourierStrings.text(source, language, *args)
            }
        }
    }

    @Test fun rentalAndAmountsSwitchLanguagesWithoutLosingCents() {
        assertEquals("Иҷораи скутер", CourierStrings.text("Аренда скутера", "tg"))
        assertEquals("Scooter rental", CourierStrings.text("Аренда скутера", "en"))
        for (language in listOf("ru", "tg", "en")) {
            val amount = CourierStrings.money(-25.25, language).replace(',', '.')
            assertTrue(amount, amount.contains("-25.25"))
            assertTrue(CourierStrings.money(0.01, language).replace(',', '.').contains("0.01"))
        }
        assertTrue(CourierStrings.money(30.25, "tg").endsWith("сомонӣ"))
        assertTrue(CourierStrings.money(30.25, "en").endsWith("TJS"))
    }

    @Test fun systemDescriptionsTranslateButFreeTextRemainsVerbatim() {
        assertEquals("Scooter rental for 2026-10-31", CourierStrings.description("Аренда скутера за 2026-10-31", "en"))
        assertEquals("10% delivery commission", CourierStrings.description("Комиссия 10% за доставку", "en"))
        val note = "Комментарий администратора: доставка на улицу Рудаки, 50% скидки"
        assertEquals(note, CourierStrings.description(note, "tg"))
        assertEquals("Scooter rental", CourierStrings.text("Аренда скутера", "unknown"))
    }

    @Test fun successMessagesResolveAtDisplayTimeAndPreserveNames() {
        val message = CourierMessage("Перевод %s отправлен: %s", listOf(CourierAmount(25.5), "Алишер 50%"))
        assertTrue(message.resolve("tg").contains("сомонӣ"))
        assertTrue(message.resolve("en").contains("TJS"))
        assertTrue(message.resolve("en").contains("Алишер 50%"))
        assertFalse(message.resolve("en").contains("Перевод"))
    }
}
