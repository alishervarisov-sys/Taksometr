package com.zaki.taksometr.presentation.auth

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.hilt.navigation.compose.hiltViewModel
import com.zaki.taksometr.domain.model.User
import kotlinx.coroutines.delay
import java.io.File

@Composable
fun CourierRegistrationScreen(
    onLoginSuccess: (User) -> Unit,
    onPasswordLogin: () -> Unit,
    viewModel: CourierRegistrationViewModel = hiltViewModel()
) {
    val state by viewModel.state.collectAsState()
    var currentTime by remember { mutableStateOf(System.currentTimeMillis()) }
    LaunchedEffect(state.resendAt) {
        while (true) { currentTime = System.currentTimeMillis(); delay(1000) }
    }
    LaunchedEffect(state.authenticatedUser?.id) { state.authenticatedUser?.let(onLoginSuccess) }
    val editable = state.applicationStatus in listOf("DRAFT", "REJECTED")
    Column(Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text("ZaKi", style = MaterialTheme.typography.displaySmall, color = MaterialTheme.colorScheme.primary)
        if (state.applicationStatus == null) {
            Text("Вход по номеру телефона", style = MaterialTheme.typography.headlineSmall)
            Text("Новый курьер после подтверждения номера заполнит анкету. Действующий курьер войдёт в свой аккаунт.")
            OutlinedTextField(value = state.phone, onValueChange = { viewModel.field("phone", it) }, label = { Text("Номер телефона") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone), singleLine = true, enabled = !state.loading, modifier = Modifier.fillMaxWidth())
            val seconds = ((state.resendAt - currentTime + 999) / 1000).coerceAtLeast(0)
            OutlinedButton(onClick = viewModel::requestCode, enabled = !state.loading && seconds == 0L && state.phone.count { it.isDigit() } >= 9, modifier = Modifier.fillMaxWidth()) {
                Text(if (seconds > 0) "Повторная SMS через $seconds с" else if (state.challengeId.isBlank()) "Получить код по SMS" else "Отправить код повторно")
            }
            if (state.challengeId.isNotBlank()) {
                OutlinedTextField(value = state.code, onValueChange = { viewModel.field("code", it) }, label = { Text("Код из SMS") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword), singleLine = true, enabled = !state.loading, modifier = Modifier.fillMaxWidth())
                Button(onClick = viewModel::verifyCode, enabled = !state.loading && state.code.length == 6, modifier = Modifier.fillMaxWidth()) { Text("Подтвердить номер") }
            }
            TextButton(onClick = { viewModel.signOut(); onPasswordLogin() }, enabled = !state.loading) { Text("Войти по логину и паролю") }
        } else {
            Text("Анкета курьера", style = MaterialTheme.typography.headlineSmall)
            Text("Подтверждённый номер: ${state.phone}")
            when (state.applicationStatus) {
                "PENDING" -> {
                    Text("Заявка на проверке", style = MaterialTheme.typography.titleLarge)
                    Text("Администратор проверит данные и документы. До одобрения доступ к работе закрыт.")
                    Button(onClick = viewModel::refresh, enabled = !state.loading) { Text("Проверить решение") }
                }
                "REJECTED" -> {
                    Text("Заявка отклонена", color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.titleMedium)
                    Text("Причина: ${state.reason}")
                    Text("Исправьте данные или замените фотографии и отправьте заявку повторно.")
                }
            }
            if (editable) {
                listOf("name" to "Имя", "surname" to "Фамилия", "birthYear" to "Год рождения", "city" to "Город / район").forEach { (key, label) ->
                    val value = when (key) { "name" -> state.name; "surname" -> state.surname; "birthYear" -> state.birthYear; else -> state.city }
                    OutlinedTextField(value = value, onValueChange = { viewModel.field(key, it) }, label = { Text(label) }, singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = if (key == "birthYear") KeyboardType.Number else KeyboardType.Text), enabled = !state.loading, modifier = Modifier.fillMaxWidth())
                }
                listOf("passportFront" to "Паспорт — лицевая сторона", "passportBack" to "Паспорт — обратная сторона", "scooter" to "Фото скутера").forEach { (kind, label) ->
                    RegistrationPhotoPicker(kind, label, kind in state.photos, state.loading, viewModel)
                }
                Text("Проверьте, что текст паспорта читается, а скутер виден целиком. Документы доступны только сотрудникам, проверяющим заявки.", style = MaterialTheme.typography.bodySmall)
                Button(onClick = viewModel::submit, enabled = !state.loading && state.photos.size == 3 && state.name.isNotBlank() && state.surname.isNotBlank() && state.birthYear.length == 4 && state.city.isNotBlank(), modifier = Modifier.fillMaxWidth()) {
                    Text(if (state.applicationStatus == "REJECTED") "Отправить повторно" else "Отправить на проверку")
                }
            }
            TextButton(onClick = { viewModel.signOut() }, enabled = !state.loading) { Text("Выйти / другой номер") }
        }
        if (state.loading) CircularProgressIndicator()
        state.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        com.zaki.taksometr.presentation.components.PrivacyActions()
    }
}

@Composable
private fun RegistrationPhotoPicker(kind: String, label: String, uploaded: Boolean, busy: Boolean, viewModel: CourierRegistrationViewModel) {
    val context = LocalContext.current
    var cameraPath by rememberSaveable { mutableStateOf<String?>(null) }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { success ->
        cameraPath?.let { path ->
            val file = File(path)
            if (success) viewModel.uploadPhoto(kind, FileProvider.getUriForFile(context, "${context.packageName}.deliveryphotos", file), file)
            else file.delete()
        }
        cameraPath = null
    }
    val gallery = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri -> if (uri != null) viewModel.uploadPhoto(kind, uri) }
    OutlinedCard(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(12.dp)) {
            Text(label, style = MaterialTheme.typography.titleSmall)
            Text(if (uploaded) "Фото загружено ✓" else "Фото обязательно", color = if (uploaded) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant)
            Row {
                TextButton(enabled = !busy, onClick = {
                    try {
                        val directory = File(context.cacheDir, "courier_registration").apply { mkdirs() }
                        val file = File.createTempFile("camera_", ".jpg", directory)
                        cameraPath = file.absolutePath
                        camera.launch(FileProvider.getUriForFile(context, "${context.packageName}.deliveryphotos", file))
                    } catch (_: Exception) {
                        cameraPath?.let { File(it).delete() }; cameraPath = null
                        viewModel.photoError("Не удалось открыть камеру. Выберите фото из памяти телефона")
                    }
                }) { Text("Камера") }
                TextButton(enabled = !busy, onClick = { try { gallery.launch("image/*") } catch (_: Exception) { viewModel.photoError("Не удалось открыть фотографии") } }) { Text("Из телефона") }
            }
        }
    }
}
