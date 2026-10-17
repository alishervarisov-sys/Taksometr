package com.zaki.taksometr.presentation.auth

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.util.Base64
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.functions.FirebaseFunctions
import com.google.firebase.messaging.FirebaseMessaging
import com.zaki.taksometr.BuildConfig
import com.zaki.taksometr.domain.model.User
import com.zaki.taksometr.domain.repository.AuthRepository
import com.zaki.taksometr.util.Resource
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import javax.inject.Inject

data class CourierRegistrationState(
    val phone: String = "+992", val code: String = "", val challengeId: String = "",
    val resendAt: Long = 0, val applicationStatus: String? = null,
    val name: String = "", val surname: String = "", val birthYear: String = "", val city: String = "",
    val photos: Set<String> = emptySet(), val reason: String = "", val loading: Boolean = false,
    val error: String? = null, val authenticatedUser: User? = null
)

@HiltViewModel
class CourierRegistrationViewModel @Inject constructor(
    private val functions: FirebaseFunctions,
    private val authRepository: AuthRepository,
    @ApplicationContext private val context: Context
) : ViewModel() {
    private val auth = FirebaseAuth.getInstance()
    private val mutable = MutableStateFlow(CourierRegistrationState())
    val state = mutable.asStateFlow()
    init { if (auth.currentUser != null) refresh() }

    fun field(key: String, value: String) {
        if (mutable.value.loading) return
        mutable.value = when (key) {
            "phone" -> mutable.value.copy(phone = value.take(25), code = "", challengeId = "", error = null)
            "code" -> mutable.value.copy(code = value.filter { it in '0'..'9' }.take(6), error = null)
            "name" -> mutable.value.copy(name = value.take(80), error = null)
            "surname" -> mutable.value.copy(surname = value.take(80), error = null)
            "birthYear" -> mutable.value.copy(birthYear = value.filter { it in '0'..'9' }.take(4), error = null)
            "city" -> mutable.value.copy(city = value.take(120), error = null)
            else -> mutable.value
        }
    }
    private suspend fun call(name: String, data: Map<String, Any> = emptyMap()): Map<*, *> =
        functions.getHttpsCallable(name).call(data).await().getData() as? Map<*, *> ?: error("Некорректный ответ сервера")

    private fun work(block: suspend () -> Unit) {
        if (mutable.value.loading) return
        mutable.value = mutable.value.copy(loading = true, error = null)
        viewModelScope.launch {
            try { block() }
            catch (e: Exception) { mutable.value = mutable.value.copy(error = e.localizedMessage ?: "Нет связи с сервером. Повторите попытку") }
            finally { mutable.value = mutable.value.copy(loading = false) }
        }
    }
    fun requestCode() = work {
        mutable.value = mutable.value.copy(challengeId = "", code = "")
        val result = call("requestCourierLoginCode", mapOf("phone" to mutable.value.phone))
        mutable.value = mutable.value.copy(challengeId = result["challengeId"] as String, resendAt = System.currentTimeMillis() + 60_000)
    }
    fun verifyCode() = work {
        val current = mutable.value
        val result = call("verifyCourierLoginCode", mapOf("phone" to current.phone, "code" to current.code, "challengeId" to current.challengeId))
        auth.signInWithCustomToken(result["token"] as String).await()
        mutable.value = mutable.value.copy(code = "", challengeId = "")
        loadApplication()
    }
    fun refresh() = work { loadApplication() }
    private suspend fun loadApplication() {
        val result = call("getCourierApplication")
        val status = result["status"] as String
        if (status == "APPROVED") {
            when (val login = authRepository.resumeSmsLogin()) {
                is Resource.Success -> {
                    // Onboarding sessions never set the normal login flag or start courier services.
                    runCatching { authRepository.updateFcmToken(FirebaseMessaging.getInstance().token.await()) }
                    runCatching { authRepository.reportAppVersion(BuildConfig.VERSION_CODE, BuildConfig.VERSION_NAME) }
                    mutable.value = mutable.value.copy(authenticatedUser = login.data, applicationStatus = status)
                }
                is Resource.Error -> error(login.message)
                else -> Unit
            }
            return
        }
        mutable.value = mutable.value.copy(applicationStatus = status, phone = result["phone"] as? String ?: "",
            name = result["name"] as? String ?: "", surname = result["surname"] as? String ?: "",
            birthYear = result["birthYear"] as? String ?: "", city = result["city"] as? String ?: "",
            reason = result["reason"] as? String ?: "", photos = (result["photos"] as? List<*>)?.filterIsInstance<String>()?.toSet() ?: emptySet())
    }
    fun submit() = work {
        val current = mutable.value
        call("submitCourierApplication", mapOf("name" to current.name, "surname" to current.surname,
            "birthYear" to current.birthYear, "city" to current.city))
        loadApplication()
    }
    fun uploadPhoto(kind: String, uri: Uri, cameraFile: File? = null) = work {
        try {
            val jpeg = withContext(Dispatchers.IO) { preparePhoto(context, uri) }
            call("saveCourierApplicationPhoto", mapOf("kind" to kind, "jpeg" to jpeg))
            mutable.value = mutable.value.copy(photos = mutable.value.photos + kind)
        } finally { cameraFile?.delete() }
    }
    fun photoError(message: String) { mutable.value = mutable.value.copy(error = message) }
    fun signOut() {
        if (mutable.value.loading) return
        auth.signOut()
        mutable.value = CourierRegistrationState()
        File(context.cacheDir, "courier_registration").listFiles()?.forEach { it.delete() }
    }
}

/** Bound memory, correct all EXIF orientations and strip metadata before upload. */
internal fun preparePhoto(context: Context, uri: Uri): String {
    val directory = File(context.cacheDir, "courier_registration").apply { mkdirs() }
    val file = File.createTempFile("upload_", ".jpg", directory)
    try {
        context.contentResolver.openInputStream(uri)?.use { input ->
            file.outputStream().use { output ->
                val buffer = ByteArray(16 * 1024)
                var total = 0
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    total += count
                    require(total <= 20 * 1024 * 1024) { "Выберите фото размером до 20 МБ" }
                    output.write(buffer, 0, count)
                }
            }
        } ?: error("Не удалось открыть фото")
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, bounds)
        require(bounds.outWidth in 1..30000 && bounds.outHeight in 1..30000) { "Выберите корректное изображение" }
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / sample > 1600) sample *= 2
        var bitmap = BitmapFactory.decodeFile(file.absolutePath, BitmapFactory.Options().apply { inSampleSize = sample }) ?: error("Не удалось прочитать фото")
        try {
            val orientation = runCatching {
                ExifInterface(file.absolutePath).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
            }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)
            val matrix = Matrix().apply {
                when (orientation) {
                    2 -> setScale(-1f, 1f)
                    3 -> setRotate(180f)
                    4 -> setScale(1f, -1f)
                    5 -> { setRotate(90f); postScale(-1f, 1f) }
                    6 -> setRotate(90f)
                    7 -> { setRotate(-90f); postScale(-1f, 1f) }
                    8 -> setRotate(-90f)
                }
            }
            val rotated = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
            if (rotated !== bitmap) { bitmap.recycle(); bitmap = rotated }
            var quality = 88
            while (true) {
                val bytes = ByteArrayOutputStream().use { output -> bitmap.compress(Bitmap.CompressFormat.JPEG, quality, output); output.toByteArray() }
                if (bytes.size <= 300 * 1024) return Base64.encodeToString(bytes, Base64.NO_WRAP)
                if (quality > 48) { quality -= 10; continue }
                require(maxOf(bitmap.width, bitmap.height) > 640) { "Не удалось сжать фото. Выберите другое изображение" }
                val smaller = Bitmap.createScaledBitmap(bitmap, bitmap.width * 3 / 4, bitmap.height * 3 / 4, true)
                bitmap.recycle(); bitmap = smaller; quality = 80
            }
        } finally { bitmap.recycle() }
    } finally { file.delete() }
}
