package com.zaki.taksometr.data.repository

import android.content.Context
import android.content.SharedPreferences
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.functions.FirebaseFunctions
import com.google.firebase.messaging.FirebaseMessaging
import com.zaki.taksometr.domain.model.AppVersionConfig
import com.zaki.taksometr.domain.model.User
import com.zaki.taksometr.domain.model.UserRole
import com.zaki.taksometr.domain.repository.AuthRepository
import com.zaki.taksometr.service.ShiftTrackingService
import com.zaki.taksometr.util.Constants
import com.zaki.taksometr.util.Resource
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.tasks.await
import java.security.MessageDigest
import javax.inject.Inject
import javax.inject.Singleton

internal fun DocumentSnapshot.activeOrderLimit(): Int =
    if ((get("activeOrderLimit") as? Number)?.toDouble() == 1.0) 1 else Constants.MAX_CONCURRENT_DELIVERIES

@Singleton
class AuthRepositoryImpl @Inject constructor(
    private val context: Context,
    private val firestore: FirebaseFirestore,
    private val functions: FirebaseFunctions,
    private val prefs: SharedPreferences
) : AuthRepository {

    override suspend fun login(login: String, password: String): Resource<User> {
        return try {
            val hashedPassword = hashPassword(password)
            val snapshot = firestore.collection(Constants.COLLECTION_USERS)
                .whereEqualTo("login", login)
                .whereEqualTo("passwordHash", hashedPassword)
                .get()
                .await()

            if (snapshot.isEmpty) {
                return Resource.Error("Неверный логин или пароль")
            }

            val doc = snapshot.documents.first()
            val user = User(
                id = doc.id,
                login = doc.getString("login") ?: "",
                name = doc.getString("name") ?: "",
                phone = doc.getString("phone") ?: "",
                city = doc.getString("city") ?: "",
                role = UserRole.valueOf(doc.getString("role") ?: "COURIER"),
                isOnline = doc.getBoolean("isOnline") ?: false,
                isOnShift = doc.getBoolean("isOnShift") ?: true,
                isBlocked = doc.getBoolean("isBlocked") ?: false,
                balanceTransferEnabled = doc.getBoolean("balanceTransferEnabled") ?: true,
                balance = doc.getDouble("balance") ?: 0.0,
                createdAt = doc.getLong("createdAt") ?: 0L,
                fcmToken = doc.getString("fcmToken") ?: "",
                photoBase64 = doc.getString("photoBase64") ?: "",
                rating = doc.getDouble("rating") ?: 0.0,
                ratingCount = (doc.getLong("ratingCount") ?: 0L).toInt(),
                lowBalanceNotificationActive = doc.getBoolean("lowBalanceNotificationActive") ?: false,
                lowBalanceNotificationId = doc.getString("lowBalanceNotificationId") ?: "",
                pendingTopUpRequestId = doc.getString("pendingTopUpRequestId") ?: "",
                pendingTopUpAmount = doc.getDouble("pendingTopUpAmount") ?: 0.0,
                rentalEnabled = doc.getBoolean("rentalEnabled") ?: false,
                rentalDailyAmount = doc.getDouble("rentalDailyAmount") ?: 0.0,
                rentalDebitTime = doc.getString("rentalDebitTime") ?: "",
                rentalNextDebitAt = doc.getLong("rentalNextDebitAt") ?: 0L,
                rentalLastDebitAt = doc.getLong("rentalLastDebitAt") ?: 0L,
                preferredLanguage = doc.getString("preferredLanguage").orEmpty(),
                activeOrderLimit = doc.activeOrderLimit()
            )

            if (user.isBlocked) {
                return Resource.Error("Аккаунт заблокирован. Обратитесь к администратору.")
            }

            // A previous applicant session must never leak into a password login.
            FirebaseAuth.getInstance().signOut()

            // The main app login establishes the session used by chat as well.
            // Never derive authentication from a locally saved courier ID.
            if (user.role == UserRole.COURIER) {
                val response = functions.getHttpsCallable("courierChatLogin")
                    .call(mapOf("login" to login, "password" to password)).await().getData() as? Map<*, *>
                val token = response?.get("token") as? String
                    ?: return Resource.Error("Не удалось подтвердить вход. Повторите попытку")
                val session = FirebaseAuth.getInstance().signInWithCustomToken(token).await()
                if (session.user?.uid != user.id) {
                    FirebaseAuth.getInstance().signOut()
                    return Resource.Error("Не удалось подтвердить аккаунт")
                }
            }

            // Save session
            prefs.edit()
                .putString(Constants.PREF_USER_ID, user.id)
                .putString(Constants.PREF_USER_NAME, user.name)
                .putString(Constants.PREF_USER_ROLE, user.role.name)
                .putBoolean(Constants.PREF_IS_LOGGED_IN, true)
                .putBoolean(Constants.PREF_IS_ON_SHIFT, user.isOnShift)
                .apply()

            Resource.Success(user)
        } catch (e: Exception) {
            Resource.Error("Ошибка входа: ${e.localizedMessage}")
        }
    }

    override suspend fun resumeSmsLogin(): Resource<User> {
        return try {
            val uid = FirebaseAuth.getInstance().currentUser?.uid ?: return Resource.Error("Подтвердите номер телефона")
            val doc = firestore.collection(Constants.COLLECTION_USERS).document(uid).get().await()
            if (!doc.exists() || doc.getString("role") != "COURIER" || doc.getBoolean("isBlocked") == true ||
                (doc.getBoolean("selfRegistered") == true && doc.getString("onboardingStatus") != "APPROVED")) {
                return Resource.Error("Аккаунт не допущен к работе. Обратитесь к администратору")
            }
            val user = User(
                id = uid, login = doc.getString("login") ?: "", name = doc.getString("name") ?: "",
                phone = doc.getString("phone") ?: "", city = doc.getString("city") ?: "",
                role = UserRole.COURIER, isOnShift = doc.getBoolean("isOnShift") ?: true,
                isOnline = doc.getBoolean("isOnline") ?: false, balance = doc.getDouble("balance") ?: 0.0,
                rentalEnabled = doc.getBoolean("rentalEnabled") ?: false,
                rentalDailyAmount = doc.getDouble("rentalDailyAmount") ?: 0.0,
                rentalDebitTime = doc.getString("rentalDebitTime") ?: "",
                rentalNextDebitAt = doc.getLong("rentalNextDebitAt") ?: 0L,
                rentalLastDebitAt = doc.getLong("rentalLastDebitAt") ?: 0L,
                preferredLanguage = doc.getString("preferredLanguage").orEmpty(),
                activeOrderLimit = doc.activeOrderLimit()
            )
            prefs.edit().putString(Constants.PREF_USER_ID, uid).putString(Constants.PREF_USER_NAME, user.name)
                .putString(Constants.PREF_USER_ROLE, UserRole.COURIER.name).putBoolean(Constants.PREF_IS_LOGGED_IN, true)
                .putBoolean(Constants.PREF_IS_ON_SHIFT, user.isOnShift).apply()
            Resource.Success(user)
        } catch (e: Exception) { Resource.Error("Не удалось открыть аккаунт: ${e.localizedMessage}") }
    }

    override suspend fun logout() {
        // Closing a shift is best-effort; a failed call does not prevent local logout.
        if (prefs.getString(Constants.PREF_USER_ROLE, "") == "COURIER") {
            runCatching { kotlinx.coroutines.withTimeout(5000) { setOnShift(false) } }
        }
        // Stop the continuous shift tracker so it doesn't keep running for a
        // logged-out session.
        ShiftTrackingService.stop(context)
        com.zaki.taksometr.service.LocationTrackingService.stopService(context)
        com.zaki.taksometr.util.BalanceNotification.clear(context)
        com.zaki.taksometr.util.ChatNotification.clear(context)
        if (FirebaseAuth.getInstance().currentUser?.uid == getSavedUserId() && getSavedUserRole() == UserRole.COURIER) {
            try { kotlinx.coroutines.withTimeout(3000) {
                val token = FirebaseMessaging.getInstance().token.await()
                functions.getHttpsCallable("courierChatUnregisterDevice").call(mapOf("fcmToken" to token)).await()
            } } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException && e !is kotlinx.coroutines.TimeoutCancellationException) throw e
            }
        }
        FirebaseAuth.getInstance().signOut()
        prefs.edit()
            .remove(Constants.PREF_USER_ID)
            .remove(Constants.PREF_USER_NAME)
            .remove(Constants.PREF_USER_ROLE)
            .putBoolean(Constants.PREF_IS_LOGGED_IN, false)
            .putBoolean(Constants.PREF_IS_ON_SHIFT, false)
            .remove(Constants.PREF_ACTIVE_DELIVERY_ID)
            .remove(Constants.PREF_PENDING_MARKETPLACE_DELIVERY_ID)
            .apply()
    }

    override fun getCurrentUser(): Flow<User?> = callbackFlow {
        val userId = prefs.getString(Constants.PREF_USER_ID, null)
        if (userId == null) {
            trySend(null)
            close()
            return@callbackFlow
        }

        val listener = firestore.collection(Constants.COLLECTION_USERS)
            .document(userId)
            .addSnapshotListener { snapshot, error ->
                if (error != null || snapshot == null || !snapshot.exists()) {
                    trySend(null)
                    return@addSnapshotListener
                }

                val user = User(
                    id = snapshot.id,
                    login = snapshot.getString("login") ?: "",
                    name = snapshot.getString("name") ?: "",
                    phone = snapshot.getString("phone") ?: "",
                    city = snapshot.getString("city") ?: "",
                    role = UserRole.valueOf(snapshot.getString("role") ?: "COURIER"),
                    isOnline = snapshot.getBoolean("isOnline") ?: false,
                    isOnShift = snapshot.getBoolean("isOnShift") ?: true,
                    isBlocked = snapshot.getBoolean("isBlocked") ?: false,
                    balanceTransferEnabled = snapshot.getBoolean("balanceTransferEnabled") ?: true,
                    balance = snapshot.getDouble("balance") ?: 0.0,
                    createdAt = snapshot.getLong("createdAt") ?: 0L,
                    fcmToken = snapshot.getString("fcmToken") ?: "",
                    photoBase64 = snapshot.getString("photoBase64") ?: "",
                    rating = snapshot.getDouble("rating") ?: 0.0,
                    ratingCount = (snapshot.getLong("ratingCount") ?: 0L).toInt(),
                    lowBalanceNotificationActive = snapshot.getBoolean("lowBalanceNotificationActive") ?: false,
                    lowBalanceNotificationId = snapshot.getString("lowBalanceNotificationId") ?: "",
                    pendingTopUpRequestId = snapshot.getString("pendingTopUpRequestId") ?: "",
                    pendingTopUpAmount = snapshot.getDouble("pendingTopUpAmount") ?: 0.0,
                    rentalEnabled = snapshot.getBoolean("rentalEnabled") ?: false,
                    rentalDailyAmount = snapshot.getDouble("rentalDailyAmount") ?: 0.0,
                    rentalDebitTime = snapshot.getString("rentalDebitTime") ?: "",
                    rentalNextDebitAt = snapshot.getLong("rentalNextDebitAt") ?: 0L,
                    rentalLastDebitAt = snapshot.getLong("rentalLastDebitAt") ?: 0L,
                    preferredLanguage = snapshot.getString("preferredLanguage").orEmpty(),
                    activeOrderLimit = snapshot.activeOrderLimit()
                )
                // Keep the shift-flag mirror in sync (covers admin-side changes).
                prefs.edit().putBoolean(Constants.PREF_IS_ON_SHIFT, user.isOnShift).apply()
                trySend(user)
            }

        awaitClose { listener.remove() }
    }

    override fun isLoggedIn(): Boolean {
        return prefs.getBoolean(Constants.PREF_IS_LOGGED_IN, false)
    }

    override fun getSavedUserId(): String? =
        prefs.getString(Constants.PREF_USER_ID, null)

    override fun getSavedUserRole(): UserRole? =
        prefs.getString(Constants.PREF_USER_ROLE, null)?.let { savedRole ->
            runCatching { UserRole.valueOf(savedRole) }.getOrNull()
        }

    override suspend fun updateFcmToken(token: String) {
        val userId = prefs.getString(Constants.PREF_USER_ID, null) ?: return
        if (FirebaseAuth.getInstance().currentUser?.uid == userId && getSavedUserRole() == UserRole.COURIER) {
            try { functions.getHttpsCallable("courierChatRegisterDevice").call(mapOf("fcmToken" to token)).await() }
            catch (e: Exception) { if (e is kotlinx.coroutines.CancellationException) throw e }
        }
        firestore.collection(Constants.COLLECTION_USERS)
            .document(userId)
            .update("fcmToken", token)
            .await()
    }

    override suspend fun setPreferredLanguage(language: String): Boolean {
        val userId = getSavedUserId() ?: return false
        if (FirebaseAuth.getInstance().currentUser?.uid != userId || getSavedUserRole() != UserRole.COURIER) return false
        functions.getHttpsCallable("setCourierLanguage").call(mapOf("language" to language)).await()
        return true
    }

    override suspend fun reportAppVersion(versionCode: Int, versionName: String) {
        val userId = prefs.getString(Constants.PREF_USER_ID, null) ?: return
        try {
            firestore.collection(Constants.COLLECTION_USERS)
                .document(userId)
                .update(
                    mapOf(
                        "appVersionCode" to versionCode,
                        "appVersionName" to versionName,
                        "appVersionUpdatedAt" to System.currentTimeMillis()
                    )
                )
                .await()
        } catch (e: Exception) {
            // Version reporting is best-effort; never break the app over it.
        }
    }

    override fun observeAppVersionConfig(): Flow<AppVersionConfig?> = callbackFlow {
        val listener = firestore.collection(Constants.COLLECTION_SETTINGS)
            .document(Constants.SETTINGS_DOC_APP_VERSION)
            .addSnapshotListener { snapshot, error ->
                if (error != null || snapshot == null || !snapshot.exists()) {
                    trySend(AppVersionConfig())
                    return@addSnapshotListener
                }
                trySend(
                    AppVersionConfig(
                        minVersionCode = (snapshot.getLong("minVersionCode") ?: 0L).toInt(),
                        minVersionName = snapshot.getString("minVersionName") ?: "",
                        enabled = snapshot.getBoolean("enabled") ?: false,
                        message = snapshot.getString("message") ?: "",
                        updateUrl = snapshot.getString("updateUrl") ?: ""
                    )
                )
            }
        awaitClose { listener.remove() }
    }

    override suspend fun updateProfilePhoto(photoBase64: String): Resource<Unit> {
        val userId = prefs.getString(Constants.PREF_USER_ID, null)
            ?: return Resource.Error("Пользователь не найден")
        return try {
            firestore.collection(Constants.COLLECTION_USERS)
                .document(userId)
                .update("photoBase64", photoBase64)
                .await()
            Resource.Success(Unit)
        } catch (e: Exception) {
            Resource.Error("Не удалось сохранить фото: ${e.localizedMessage}")
        }
    }

    override suspend fun setOnShift(isOnShift: Boolean): Resource<Unit> {
        val userId = prefs.getString(Constants.PREF_USER_ID, null)
            ?: return Resource.Error("Пользователь не найден")
        return try {
            functions.getHttpsCallable("setCourierShift").call(mapOf("courierId" to userId, "isOnShift" to isOnShift)).await()
            prefs.edit().putBoolean(Constants.PREF_IS_ON_SHIFT, isOnShift).apply()
            Resource.Success(Unit)
        } catch (e: Exception) {
            Resource.Error("Не удалось изменить статус смены: ${e.localizedMessage}")
        }
    }

    private fun hashPassword(password: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
        val hashBytes = digest.digest(password.toByteArray(Charsets.UTF_8))
        return hashBytes.joinToString("") { "%02x".format(it) }
    }
}
