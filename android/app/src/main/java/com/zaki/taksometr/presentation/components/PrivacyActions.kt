package com.zaki.taksometr.presentation.components

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.zaki.taksometr.BuildConfig

/** Available before sign-in, during application review and in the courier profile. */
@Composable
fun PrivacyActions() {
    val context = LocalContext.current
    var privacy by rememberSaveable { mutableStateOf(false) }
    var deletion by rememberSaveable { mutableStateOf(false) }
    var linkError by remember { mutableStateOf(false) }
    fun openPage(url: String) {
        try {
            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        } catch (_: ActivityNotFoundException) {
            linkError = true
        }
    }
    fun requestDeletionByEmail() {
        val subject = Uri.encode("Удаление аккаунта ZaKi")
        val body = Uri.encode("Прошу удалить мой аккаунт ZaKi и все связанные персональные данные.\nНомер телефона аккаунта: \nПрошу подтвердить получение запроса и сообщить о завершении удаления.")
        try {
            context.startActivity(Intent(Intent.ACTION_SENDTO,
                Uri.parse("mailto:alishervarisov@gmail.com?subject=$subject&body=$body")))
        } catch (_: ActivityNotFoundException) {
            linkError = true
        }
    }
    Column(Modifier.fillMaxWidth()) {
        TextButton(onClick = { privacy = true }) { Text("Данные и конфиденциальность") }
        TextButton(onClick = {
            if (BuildConfig.ACCOUNT_DELETION_URL.isNotBlank()) openPage(BuildConfig.ACCOUNT_DELETION_URL)
            else deletion = true
        }) { Text("Удаление аккаунта и данных") }
        if (linkError) Text("Не удалось открыть приложение. Напишите на alishervarisov@gmail.com или позвоните +992 930 309 100.", color = MaterialTheme.colorScheme.error)
    }
    if (privacy) AlertDialog(
        onDismissRequest = { privacy = false },
        title = { Text("Данные в ZaKi") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("Для входа и работы ZaKi обрабатывает данные аккаунта, номер телефона, сведения о доставках, маршрутах, балансе и операциях. При регистрации передаются данные анкеты, фотографии паспорта и скутера; фото профиля добавляется по вашему выбору.")
                Text("Во время смены и активной доставки ZaKi собирает местоположение, в том числе когда приложение закрыто или не используется. Координаты передаются диспетчеру для распределения заказов, отображения маршрута и расчёта доставки. Отслеживание работает с постоянным уведомлением. Для остановки завершите доставку и выключите смену.")
                Text("Приложение использует сервисы Google Maps и Firebase для карт, хранения данных, входа, уведомлений, аналитики использования и диагностики сбоев.")
                if (BuildConfig.PRIVACY_POLICY_URL.isBlank()) {
                    Text("Разработчик: Алишер Варисов. Вопросы о данных и их удалении: alishervarisov@gmail.com. Диспетчер: +992 930 309 100.")
                }
            }
        },
        confirmButton = { TextButton(onClick = { privacy = false }) { Text("Закрыть") } },
        dismissButton = {
            if (BuildConfig.PRIVACY_POLICY_URL.isNotBlank()) {
                TextButton(onClick = { openPage(BuildConfig.PRIVACY_POLICY_URL) }) { Text("Политика конфиденциальности") }
            }
        }
    )
    if (deletion) AlertDialog(
        onDismissRequest = { deletion = false },
        title = { Text("Удаление аккаунта и данных") },
        text = { Text("Отправьте запрос на alishervarisov@gmail.com и укажите номер телефона аккаунта. Не отправляйте пароль, SMS-коды и паспорт по email. Ответственный — Алишер Варисов. После проверки владельца аккаунт и все связанные персональные данные удаляются в течение 7 календарных дней. Кнопка откроет письмо; отправку вы подтвердите самостоятельно. Выход из приложения и его удаление с телефона не удаляют аккаунт. По вопросам можно позвонить диспетчеру: +992 930 309 100.") },
        confirmButton = {
            TextButton(onClick = { requestDeletionByEmail() }) { Text("Написать запрос") }
        },
        dismissButton = { TextButton(onClick = { deletion = false }) { Text("Закрыть") } }
    )
}
