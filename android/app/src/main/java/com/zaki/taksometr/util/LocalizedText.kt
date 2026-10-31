package com.zaki.taksometr.util

import androidx.compose.runtime.Composable

// Simple helper to get string by current language
@Composable
fun str(key: Map<String, String>): String {
    val lang = LocalLanguage.current
    return key[lang] ?: key["en"] ?: ""
}

/** Translates only text owned by the courier application, with explicit placeholders. */
@Composable
fun ct(source: String, vararg args: Any): String =
    CourierStrings.text(source, LocalLanguage.current, *args)

data class CourierAmount(val value: Double)
data class CourierMessage(val source: String, val args: List<Any> = emptyList()) {
    fun resolve(language: String): String = CourierStrings.text(source, language,
        *args.map { if (it is CourierAmount) CourierStrings.money(it.value, language) else it }.toTypedArray())
}
