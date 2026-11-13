package com.zaki.taksometr.data.repository

import android.content.Context
import android.content.SharedPreferences
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.Query
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.ListenerRegistration
import com.google.firebase.firestore.MetadataChanges
import com.google.firebase.firestore.Source
import com.google.firebase.functions.FirebaseFunctions
import com.google.firebase.functions.FirebaseFunctionsException
import com.zaki.taksometr.data.local.dao.DeliveryDao
import com.zaki.taksometr.data.local.dao.PendingCompletionDao
import com.zaki.taksometr.data.local.dao.PendingOperationDao
import com.zaki.taksometr.data.local.dao.RoutePointDao
import com.zaki.taksometr.data.local.entity.DeliveryEntity
import com.zaki.taksometr.data.local.entity.PendingCompletionEntity
import com.zaki.taksometr.data.local.entity.PendingOperationEntity
import com.zaki.taksometr.domain.model.Delivery
import com.zaki.taksometr.domain.model.DeliveryOrderItem
import com.zaki.taksometr.domain.model.DeliveryStatus
import com.zaki.taksometr.domain.model.GeoPoint
import com.zaki.taksometr.domain.repository.DeliveryRepository
import com.zaki.taksometr.domain.repository.TariffRepository
import com.zaki.taksometr.domain.repository.TodayStats
import com.zaki.taksometr.service.CompletionSyncWorker
import com.zaki.taksometr.service.OperationSyncWorker
import com.zaki.taksometr.util.Constants
import com.zaki.taksometr.util.LocalizationManager
import com.zaki.taksometr.util.LocationUtils
import com.zaki.taksometr.util.Resource
import com.zaki.taksometr.util.Strings
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.shareIn
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject
import java.util.*
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class DeliveryRepositoryImpl @Inject constructor(
    @ApplicationContext private val context: Context,
    private val firestore: FirebaseFirestore,
    private val functions: FirebaseFunctions,
    private val deliveryDao: DeliveryDao,
    private val routePointDao: RoutePointDao,
    private val pendingCompletionDao: PendingCompletionDao,
    private val pendingOperationDao: PendingOperationDao,
    private val tariffRepository: TariffRepository,
    private val prefs: SharedPreferences
) : DeliveryRepository {

    private val offlineCreateMutex = Mutex()

    private fun orderLimitMessage(): String =
        Strings.orderCapacityHint.getValue(LocalizationManager.getCurrentLanguage(prefs).code)

    private fun isOrderLimitError(error: Exception): Boolean =
        error is FirebaseFunctionsException &&
            (error.details as? Map<*, *>)?.get("reason") == "ACTIVE_ORDER_LIMIT"

    /** True when the device currently has a usable (validated) internet connection. */
    private fun isNetworkAvailable(): Boolean {
        return try {
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                ?: return false
            val network = cm.activeNetwork ?: return false
            val caps = cm.getNetworkCapabilities(network) ?: return false
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        } catch (e: Exception) {
            false
        }
    }

    private val userId: String
        get() = prefs.getString(Constants.PREF_USER_ID, "") ?: ""

    private val statusScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val activeFlows = mutableMapOf<String, Flow<List<Delivery>>>()
    private val statusSync by lazy {
        ActiveDeliveryStatusSync(deliveryDao,
            hasPendingOperation = { pendingOperationDao.getById(it) != null },
            deleteRoute = { routePointDao.deleteByDeliveryId(it) },
            currentId = { getCurrentActiveDeliveryId() },
            selectCurrent = { remaining ->
                prefs.edit().apply {
                    if (remaining == null) remove(Constants.PREF_ACTIVE_DELIVERY_ID)
                    else putString(Constants.PREF_ACTIVE_DELIVERY_ID, remaining.id)
                    val onTheWay = remaining?.onTheWayStartedAt
                    if (onTheWay != null) putLong(Constants.PREF_ON_THE_WAY_STARTED_AT, onTheWay)
                    else remove(Constants.PREF_ON_THE_WAY_STARTED_AT)
                }.apply()
            })
    }

    private suspend fun applyRemoteStatus(doc: DocumentSnapshot, courierId: String) {
        if (userId != courierId) return
        statusSync.apply(doc.id, courierId, ActiveDeliveryStatusSync.RemoteStatus(
            exists = doc.exists(), courierId = doc.getString("courierId"),
            status = doc.getString("status"), endTime = doc.getLong("endTime"),
            cost = doc.getDouble("cost"), distanceMeters = doc.getDouble("distanceMeters"),
            adminOrderStage = doc.getString("adminOrderStage")
        ))
    }

    override suspend fun createDelivery(clientPhone: String, deliveryType: String): Resource<Delivery> {
        // Offline: don't block the courier. Create the delivery locally with a
        // client-generated id (which the server later uses as the Firestore
        // document id, so the replayed create is idempotent) and queue the
        // server call for OperationSyncWorker.
        if (!isNetworkAvailable()) {
            return createDeliveryOffline(clientPhone, deliveryType)
        }

        return try {
            // Call Cloud Function to create delivery (server-side validation)
            val data = hashMapOf(
                "courierId" to userId,
                "clientPhone" to clientPhone,
                "deliveryType" to deliveryType
            )

            android.util.Log.d("DeliveryRepo", "=== SENDING TO FIREBASE ===")
            android.util.Log.d("DeliveryRepo", "Request data: $data")

            val result = functions
                .getHttpsCallable("createDelivery")
                .call(data)
                .await()

            @Suppress("UNCHECKED_CAST")
            val responseData = result.getData() as Map<String, Any>
            android.util.Log.d("DeliveryRepo", "createDelivery response: $responseData")

            val deliveryId = responseData["deliveryId"] as String
            val responseDeliveryType = responseData["deliveryType"] as? String ?: "default"
            val responseFixedPrice = (responseData["fixedPrice"] as? Number)?.toDouble()

            android.util.Log.d("DeliveryRepo", "Parsed - deliveryId: $deliveryId, type: $responseDeliveryType, price: $responseFixedPrice")

            val delivery = Delivery(
                id = deliveryId,
                courierId = userId,
                courierName = responseData["courierName"] as? String ?: "",
                clientPhone = clientPhone,
                status = DeliveryStatus.IN_PROGRESS,
                startTime = System.currentTimeMillis(),
                deliveryType = responseDeliveryType,
                fixedPrice = responseFixedPrice
            )

            android.util.Log.d("DeliveryRepo", "Created delivery object: $delivery")

            // Save locally
            deliveryDao.insert(DeliveryEntity.fromDelivery(delivery))

            // Make this the current (running) delivery; freezes the meter of the
            // previously-current one if the courier already had an active order.
            makeCurrent(deliveryId)

            Resource.Success(delivery)
        } catch (e: Exception) {
            android.util.Log.e("DeliveryRepo", "Error creating delivery", e)
            if (isOrderLimitError(e)) return Resource.Error(orderLimitMessage())
            // Connectivity dropped mid-call — fall back to the offline path so
            // the courier can still start the meter right away.
            if (!isNetworkAvailable()) {
                android.util.Log.w("DeliveryRepo", "Network lost during create — creating offline")
                return createDeliveryOffline(clientPhone, deliveryType)
            }
            Resource.Error("Ошибка создания доставки: ${e.localizedMessage}")
        }
    }

    /**
     * Creates the delivery fully locally: a UUID id (later reused as the
     * Firestore document id by the server, which makes the queued create
     * idempotent — a replay can never produce a duplicate order), the fixed
     * price from the local tariff cache, and a queued CREATE_DELIVERY operation
     * that OperationSyncWorker replays once the network is back.
     */
    private suspend fun createDeliveryOffline(
        clientPhone: String,
        deliveryType: String
    ): Resource<Delivery> = offlineCreateMutex.withLock {
        val courierId = userId
        val activeOrderLimit = try {
            firestore.collection(Constants.COLLECTION_USERS).document(courierId)
                .get(Source.CACHE).await().activeOrderLimit()
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            Constants.MAX_CONCURRENT_DELIVERIES
        }
        if (deliveryDao.getActiveDeliveriesSync(courierId).size >= activeOrderLimit) {
            return@withLock Resource.Error(orderLimitMessage())
        }
        val deliveryId = UUID.randomUUID().toString()
        val courierName = prefs.getString(Constants.PREF_USER_NAME, "") ?: ""

        // Resolve the fixed price locally from the tariff cache.
        var actualType = deliveryType
        var fixedPrice: Double? = null
        if (deliveryType != "default" && deliveryType != "heavyCargoMeter") {
            val fixedTypes = tariffRepository.getFixedDeliveryTypes()
            val price = fixedTypes[deliveryType]
            if (price != null && price > 0) {
                fixedPrice = price
            } else {
                actualType = "default"
            }
        }

        val now = System.currentTimeMillis()
        val delivery = Delivery(
            id = deliveryId,
            courierId = courierId,
            courierName = courierName,
            clientPhone = clientPhone,
            status = DeliveryStatus.IN_PROGRESS,
            startTime = now,
            deliveryType = actualType,
            fixedPrice = fixedPrice,
            createdAt = now
        )

        deliveryDao.insert(DeliveryEntity.fromDelivery(delivery).copy(isSynced = false))
        makeCurrent(deliveryId)

        pendingOperationDao.insert(
            PendingOperationEntity(
                id = deliveryId,
                type = PendingOperationEntity.TYPE_CREATE_DELIVERY,
                payload = JSONObject()
                    .put("deliveryId", deliveryId)
                    .put("clientPhone", clientPhone)
                    .put("deliveryType", actualType)
                    .put("fixedPrice", fixedPrice ?: JSONObject.NULL)
                    .toString()
            )
        )
        OperationSyncWorker.schedule(context)

        android.util.Log.w("DeliveryRepo", "Created delivery OFFLINE: $deliveryId (queued for sync)")
        Resource.Success(delivery)
    }

    override suspend fun getFixedDeliveryTypes(): Resource<Map<String, Double>> {
        // Served from the local tariff cache (Room + memory) — no network, no
        // UI blocking. The cache refreshes from Firestore in the background.
        return try {
            Resource.Success(tariffRepository.getFixedDeliveryTypes())
        } catch (e: Exception) {
            android.util.Log.e("DeliveryRepo", "Error loading cached tariffs", e)
            Resource.Error("Ошибка загрузки тарифов: ${e.localizedMessage}")
        }
    }

    override suspend fun completeDelivery(deliveryId: String, waitingMinutes: Double, recipientCode: String, confirmationPhotoBase64: String): Resource<Delivery> {
        var confirmationRequired = deliveryDao.getById(deliveryId)?.let { it.requiresRecipientCode || it.requiresDeliveryPhoto } == true
        android.util.Log.d("DeliveryRepo", "=== COMPLETE DELIVERY START ===")
        android.util.Log.d("DeliveryRepo", "deliveryId=$deliveryId")
        android.util.Log.d("DeliveryRepo", "waitingMinutes=$waitingMinutes")
        android.util.Log.d("DeliveryRepo", "userId=$userId")

        // Offline: don't fail the courier. Queue the completion locally with a
        // best-effort cost estimate and finalize it on the server later via
        // CompletionSyncWorker as soon as the network is back.
        if (!isNetworkAvailable()) {
            if (confirmationRequired) return Resource.Error("Для подтверждения вручения нужен интернет. Повторите после подключения")
            android.util.Log.w("DeliveryRepo", "No network — queueing completion offline")
            return enqueueOfflineCompletion(deliveryId, waitingMinutes)
        }

        return try {
            // First check Firestore for the actual status of this delivery
            val firestoreDoc = firestore.collection(Constants.COLLECTION_DELIVERIES).document(deliveryId).get().await()
            if (firestoreDoc.exists()) {
                confirmationRequired = firestoreDoc.getBoolean("requiresRecipientCode") == true || firestoreDoc.getBoolean("requiresDeliveryPhoto") == true
                val firestoreStatus = firestoreDoc.getString("status") ?: "unknown"
                android.util.Log.d("DeliveryRepo", "Firestore delivery status: $firestoreStatus")
                
                if (firestoreStatus != "IN_PROGRESS") {
                    android.util.Log.e("DeliveryRepo", "Delivery status in Firestore is '$firestoreStatus', not 'IN_PROGRESS'")
                    
                    // If already completed on server, update local status
                    if (firestoreStatus == "COMPLETED") {
                        val cost = firestoreDoc.getDouble("cost") ?: 0.0
                        val distance = firestoreDoc.getDouble("distanceMeters") ?: 0.0
                        
                        // Update local DB to COMPLETED
                        val localEntity = deliveryDao.getById(deliveryId)
                        localEntity?.let {
                            deliveryDao.update(it.copy(
                                status = DeliveryStatus.COMPLETED.name,
                                cost = cost,
                                distanceMeters = distance,
                                endTime = firestoreDoc.getLong("endTime") ?: System.currentTimeMillis(),
                                recipientCodeVerified = firestoreDoc.getBoolean("recipientCodeVerified") == true,
                                deliveryPhotoSubmitted = firestoreDoc.getBoolean("deliveryPhotoSubmitted") == true,
                                deliveryConfirmedAt = firestoreDoc.getLong("deliveryConfirmedAt"),
                                isSynced = true
                            ))
                        }
                        
                        // Switch to remaining active (paused) delivery if any, else clear.
                        switchToRemainingActiveOrClear(deliveryId)
                        
                        val delivery = firestoreDoc.toDeliveryModel()
                        
                        android.util.Log.d("DeliveryRepo", "Delivery already completed on server. Synced locally.")
                        return Resource.Success(delivery)
                    }
                    
                    return Resource.Error(
                        "Доставка не в статусе 'В процессе' (статус на сервере: $firestoreStatus). " +
                        "Пожалуйста, обновите экран."
                    )
                }
            } else {
                android.util.Log.w("DeliveryRepo", "Delivery $deliveryId not found in Firestore!")
                return Resource.Error("Доставка не найдена на сервере. Возможно, она была удалена.")
            }

            // Get route points from local DB
            val points = routePointDao.getPointsByDeliveryIdSync(deliveryId)
            android.util.Log.d("DeliveryRepo", "Route points count: ${points.size}")

            // For MARKETPLACE orders only count route from ON_THE_WAY stage.
            // Prefer the per-delivery timestamp; fall back to the legacy global
            // pref for orders that reached ON_THE_WAY before this update.
            val completingEntity = deliveryDao.getById(deliveryId)
            val isMarketplace = completingEntity?.orderKind == "MARKETPLACE"
            val onTheWayAt = completingEntity?.onTheWayStartedAt
                ?: prefs.getLong(Constants.PREF_ON_THE_WAY_STARTED_AT, 0L)
            val routePoints = if (isMarketplace && onTheWayAt > 0) {
                points.filter { it.timestamp >= onTheWayAt }
            } else {
                points
            }
            android.util.Log.d("DeliveryRepo", "Route points for cost (filtered): ${routePoints.size}")

            val routeData = routePoints.map { point ->
                hashMapOf(
                    "latitude" to point.latitude,
                    "longitude" to point.longitude,
                    "timestamp" to point.timestamp,
                    "accuracy" to point.accuracy,
                    // Skip the segment ending at a resume/gap point on the server too.
                    "gap" to point.isGap
                )
            }

            // Call Cloud Function to complete and calculate cost
            val data = hashMapOf(
                "deliveryId" to deliveryId,
                "courierId" to userId,
                "route" to routeData,
                "endTime" to System.currentTimeMillis(),
                "waitingMinutes" to waitingMinutes,
                "recipientCode" to recipientCode.trim(),
                "confirmationPhotoBase64" to confirmationPhotoBase64
            )

            android.util.Log.d("DeliveryRepo", "Calling completeDelivery cloud function...")
            // Recipient code and photo must never be logged.

            val result = functions
                .getHttpsCallable("completeDelivery")
                .call(data)
                .await()

            @Suppress("UNCHECKED_CAST")
            val responseData = result.getData() as Map<String, Any>
            android.util.Log.d("DeliveryRepo", "completeDelivery response: $responseData")
            
            val cost = (responseData["cost"] as? Number)?.toDouble() ?: 0.0
            val distance = (responseData["distanceMeters"] as? Number)?.toDouble() ?: 0.0

            val delivery = firestoreDoc.toDeliveryModel().copy(
                status = DeliveryStatus.COMPLETED,
                endTime = (responseData["endTime"] as? Number)?.toLong() ?: System.currentTimeMillis(),
                distanceMeters = distance,
                cost = cost,
                recipientCodeVerified = firestoreDoc.getBoolean("requiresRecipientCode") == true,
                deliveryPhotoSubmitted = firestoreDoc.getBoolean("requiresDeliveryPhoto") == true,
                deliveryConfirmedAt = (responseData["deliveryConfirmedAt"] as? Number)?.toLong(),
                route = points.map { it.toGeoPoint() }
            )

            // Update local DB
            deliveryDao.update(DeliveryEntity.fromDelivery(delivery).copy(isSynced = true))

            // If the courier still has another active (paused) delivery, make it
            // the current one; otherwise clear the active-delivery prefs.
            switchToRemainingActiveOrClear(deliveryId)

            android.util.Log.d("DeliveryRepo", "=== COMPLETE DELIVERY SUCCESS ===")
            Resource.Success(delivery)
        } catch (e: Exception) {
            android.util.Log.e("DeliveryRepo", "=== COMPLETE DELIVERY ERROR ===")
            android.util.Log.e("DeliveryRepo", "Error: ${e.message}", e)

            // If the failure was caused by connectivity dropping mid-call, don't
            // block the courier: queue the completion and finalize it later.
            if (!isNetworkAvailable()) {
                if (confirmationRequired) return Resource.Error("Для подтверждения вручения нужен интернет. Повторите после подключения")
                android.util.Log.w("DeliveryRepo", "Network lost during completion — queueing offline")
                return enqueueOfflineCompletion(deliveryId, waitingMinutes)
            }

            // Check if this is a Firebase Functions error with a specific message
            val errorMessage = e.localizedMessage ?: e.message ?: "Неизвестная ошибка"
            
            Resource.Error("Ошибка завершения доставки: $errorMessage")
        }
    }

    /**
     * Persists an offline completion: marks the local delivery COMPLETED with a
     * locally-estimated distance/cost, records it in the [pendingCompletionDao]
     * queue, promotes any remaining paused delivery, and schedules the sync
     * worker. The authoritative cost is written back when the worker finalizes
     * the delivery on the server.
     */
    private suspend fun enqueueOfflineCompletion(
        deliveryId: String,
        waitingMinutes: Double
    ): Resource<Delivery> {
        val entity = deliveryDao.getById(deliveryId)
            ?: return Resource.Error("Доставка не найдена локально")

        if (entity.requiresRecipientCode || entity.requiresDeliveryPhoto) {
            return Resource.Error("Для подтверждения вручения нужен интернет")
        }
        val endTime = System.currentTimeMillis()

        // Estimate distance/cost locally the same way the active screen does, so
        // the completion screen shows a sensible value until the server syncs.
        val points = routePointDao.getPointsByDeliveryIdSync(deliveryId).map { it.toGeoPoint() }
        val isMarketplace = entity.orderKind == "MARKETPLACE"
        val onTheWayAt = entity.onTheWayStartedAt
            ?: prefs.getLong(Constants.PREF_ON_THE_WAY_STARTED_AT, 0L)
        val distancePoints = if (isMarketplace && onTheWayAt > 0) {
            points.filter { it.timestamp >= onTheWayAt }
        } else {
            points
        }
        val estimatedDistance = LocationUtils.calculateTotalDistance(distancePoints)
        val estimatedCost = try {
            tariffRepository.calculateCost(estimatedDistance, entity.deliveryType)
        } catch (e: Exception) {
            entity.cost
        }

        pendingCompletionDao.insert(
            PendingCompletionEntity(
                deliveryId = deliveryId,
                courierId = userId,
                waitingMinutes = waitingMinutes,
                endTime = endTime
            )
        )

        val completedEntity = entity.copy(
            status = DeliveryStatus.COMPLETED.name,
            endTime = endTime,
            waitingMinutes = waitingMinutes,
            distanceMeters = estimatedDistance,
            cost = estimatedCost,
            isPaused = false,
            isSynced = false
        )
        deliveryDao.update(completedEntity)

        switchToRemainingActiveOrClear(deliveryId)
        CompletionSyncWorker.schedule(context)

        android.util.Log.d("DeliveryRepo", "Offline completion queued for $deliveryId (est cost=$estimatedCost)")
        return Resource.Success(completedEntity.toDelivery())
    }

    override suspend fun syncPendingCompletions(): Resource<Unit> {
        val pending = pendingCompletionDao.getAll()
        if (pending.isEmpty()) return Resource.Success(Unit)

        android.util.Log.d("DeliveryRepo", "syncPendingCompletions: ${pending.size} queued")
        var allDone = true

        for (item in pending) {
            try {
                val doc = firestore.collection(Constants.COLLECTION_DELIVERIES)
                    .document(item.deliveryId).get().await()

                // The order vanished on the server — nothing to finalize.
                if (!doc.exists()) {
                    // Unless it was created offline and its create operation is
                    // still queued: keep the completion so it finalizes right
                    // after the create is replayed.
                    if (pendingOperationDao.getById(item.deliveryId) != null) {
                        allDone = false
                        continue
                    }
                    pendingCompletionDao.deleteById(item.deliveryId)
                    continue
                }

                when (doc.getString("status")) {
                    "COMPLETED" -> {
                        // Already completed server-side; reconcile local values.
                        val cost = doc.getDouble("cost") ?: 0.0
                        val distance = doc.getDouble("distanceMeters") ?: 0.0
                        deliveryDao.getById(item.deliveryId)?.let {
                            deliveryDao.update(
                                it.copy(
                                    status = DeliveryStatus.COMPLETED.name,
                                    cost = cost,
                                    distanceMeters = distance,
                                    endTime = doc.getLong("endTime") ?: item.endTime,
                                    isSynced = true
                                )
                            )
                        }
                        pendingCompletionDao.deleteById(item.deliveryId)
                    }

                    "IN_PROGRESS" -> {
                        val points = routePointDao.getPointsByDeliveryIdSync(item.deliveryId)
                        val localEntity = deliveryDao.getById(item.deliveryId)
                        val isMarketplace = localEntity?.orderKind == "MARKETPLACE"
                        val onTheWayAt = localEntity?.onTheWayStartedAt
                            ?: prefs.getLong(Constants.PREF_ON_THE_WAY_STARTED_AT, 0L)
                        val routePoints = if (isMarketplace && onTheWayAt > 0) {
                            points.filter { it.timestamp >= onTheWayAt }
                        } else {
                            points
                        }
                        val routeData = routePoints.map { point ->
                            hashMapOf(
                                "latitude" to point.latitude,
                                "longitude" to point.longitude,
                                "timestamp" to point.timestamp,
                                "accuracy" to point.accuracy,
                                "gap" to point.isGap
                            )
                        }
                        val data = hashMapOf(
                            "deliveryId" to item.deliveryId,
                            "courierId" to item.courierId,
                            "route" to routeData,
                            "endTime" to item.endTime,
                            "waitingMinutes" to item.waitingMinutes
                        )
                        val result = functions.getHttpsCallable("completeDelivery").call(data).await()
                        @Suppress("UNCHECKED_CAST")
                        val responseData = result.getData() as Map<String, Any>
                        val cost = (responseData["cost"] as? Number)?.toDouble() ?: 0.0
                        val distance = (responseData["distanceMeters"] as? Number)?.toDouble() ?: 0.0
                        deliveryDao.getById(item.deliveryId)?.let {
                            deliveryDao.update(
                                it.copy(
                                    status = DeliveryStatus.COMPLETED.name,
                                    cost = cost,
                                    distanceMeters = distance,
                                    endTime = item.endTime,
                                    isSynced = true
                                )
                            )
                        }
                        pendingCompletionDao.deleteById(item.deliveryId)
                        android.util.Log.d("DeliveryRepo", "Pending completion synced: ${item.deliveryId}")
                    }

                    else -> {
                        // CANCELLED / PENDING or other terminal state — can't be
                        // completed anymore, so drop it from the queue.
                        pendingCompletionDao.deleteById(item.deliveryId)
                    }
                }
            } catch (e: Exception) {
                android.util.Log.e("DeliveryRepo", "syncPendingCompletions item failed: ${item.deliveryId}", e)
                // Keep it in the queue and retry later (likely a network hiccup).
                allDone = false
                if (!isNetworkAvailable()) break
            }
        }

        return if (allDone) Resource.Success(Unit) else Resource.Error("Есть несинхронизированные завершения")
    }

    /**
     * Replays the generic offline operation queue in FIFO order. Each operation
     * is idempotent on the server, so a retry after a partial failure can never
     * apply the same change twice. Also flushes the offline completion queue
     * afterwards.
     */
    override suspend fun syncPendingOperations(): Resource<Unit> {
        val ops = pendingOperationDao.getAll()
        if (ops.isEmpty()) {
            // Nothing queued — still make sure offline completions are flushed.
            return syncPendingCompletions()
        }

        android.util.Log.d("DeliveryRepo", "syncPendingOperations: ${ops.size} queued")
        var allDone = true

        for (op in ops) {
            try {
                when (op.type) {
                    PendingOperationEntity.TYPE_CREATE_DELIVERY -> {
                        val payload = op.payloadJson()
                        val deliveryId = payload.getString("deliveryId")
                        functions.getHttpsCallable("createDelivery")
                            .call(hashMapOf(
                                "deliveryId" to deliveryId,
                                "courierId" to userId,
                                "clientPhone" to payload.getString("clientPhone"),
                                "deliveryType" to payload.optString("deliveryType", "default")
                            ))
                            .await()
                        // The server reused our id / the doc already existed —
                        // either way it now exists server-side. Reconcile fields.
                        deliveryDao.getById(deliveryId)?.let { entity ->
                            val remote = firestore.collection(Constants.COLLECTION_DELIVERIES)
                                .document(deliveryId)
                                .get()
                                .await()
                            val updated = if (remote.exists()) {
                                entity.copy(
                                    courierName = remote.getString("courierName") ?: entity.courierName,
                                    deliveryType = remote.getString("deliveryType") ?: entity.deliveryType,
                                    fixedPrice = remote.getDouble("fixedPrice") ?: entity.fixedPrice,
                                    startTime = remote.getLong("startTime") ?: entity.startTime,
                                    isSynced = true
                                )
                            } else {
                                entity.copy(isSynced = true)
                            }
                            deliveryDao.update(updated)
                        }
                        pendingOperationDao.deleteById(op.id)
                        android.util.Log.d("DeliveryRepo", "Pending create synced: $deliveryId")
                    }

                    PendingOperationEntity.TYPE_CANCEL_DELIVERY -> {
                        val payload = op.payloadJson()
                        val deliveryId = payload.getString("deliveryId")
                        functions.getHttpsCallable("cancelDelivery")
                            .call(hashMapOf(
                                "deliveryId" to deliveryId,
                                "courierId" to userId
                            ))
                            .await()
                        pendingOperationDao.deleteById(op.id)
                        android.util.Log.d("DeliveryRepo", "Pending cancel synced: $deliveryId")
                    }

                    PendingOperationEntity.TYPE_MARKETPLACE_STAGE -> {
                        val payload = op.payloadJson()
                        val data = hashMapOf<String, Any>(
                            "deliveryId" to payload.getString("deliveryId"),
                            "courierId" to userId
                        )
                        if (!payload.isNull("stage")) data["stage"] = payload.getString("stage")
                        if (!payload.isNull("waitingAction")) data["waitingAction"] = payload.getString("waitingAction")
                        functions.getHttpsCallable("updateMarketplaceDeliveryStage")
                            .call(data)
                            .await()
                        pendingOperationDao.deleteById(op.id)
                        android.util.Log.d("DeliveryRepo", "Pending stage synced: ${payload.getString("deliveryId")}")
                    }

                    PendingOperationEntity.TYPE_COURIER_LOCATION -> {
                        val payload = op.payloadJson()
                        firestore.collection(Constants.COLLECTION_USERS)
                            .document(payload.getString("courierId"))
                            .update(mapOf(
                                "lastLocation" to mapOf(
                                    "latitude" to payload.getDouble("latitude"),
                                    "longitude" to payload.getDouble("longitude"),
                                    "timestamp" to payload.getLong("timestamp")
                                )
                            ))
                            .await()
                        pendingOperationDao.deleteById(op.id)
                    }
                }
            } catch (e: Exception) {
                val message = e.message ?: ""
                val isTerminal = when (op.type) {
                    PendingOperationEntity.TYPE_CREATE_DELIVERY ->
                        // Server permanently refuses this create (courier blocked,
                        // balance too low, or above the concurrency limit).
                        message.contains("blocked") ||
                            message.contains("Недостаточно средств") ||
                            message.contains("maximum number of active deliveries")
                    PendingOperationEntity.TYPE_CANCEL_DELIVERY ->
                        message.contains("not found") || message.contains("Delivery not found")
                    PendingOperationEntity.TYPE_MARKETPLACE_STAGE ->
                        // The order was completed/cancelled/reassigned server-side
                        // in the meantime — the server state is authoritative.
                        message.contains("not found") ||
                            message.contains("Not authorized") ||
                            message.contains("not a marketplace") ||
                            message.contains("not in progress") ||
                            message.contains("Delivery is not in progress")
                    else -> false
                }

                if (isTerminal) {
                    android.util.Log.w("DeliveryRepo", "Dropping terminal-failed op ${op.id}: $message")
                    pendingOperationDao.deleteById(op.id)
                    if (op.type == PendingOperationEntity.TYPE_CREATE_DELIVERY) {
                        // The server refused the offline-created order — cancel it
                        // locally so the courier's active list stays consistent.
                        val deliveryId = op.payloadJson().getString("deliveryId")
                        deliveryDao.getById(deliveryId)?.let { entity ->
                            deliveryDao.update(
                                entity.copy(status = DeliveryStatus.CANCELLED.name, isSynced = true)
                            )
                        }
                        routePointDao.deleteByDeliveryId(deliveryId)
                        switchToRemainingActiveOrClear(deliveryId)
                    }
                } else {
                    android.util.Log.e("DeliveryRepo", "syncPendingOperations op failed: ${op.id}", e)
                    pendingOperationDao.incrementAttempts(op.id)
                    allDone = false
                    if (!isNetworkAvailable()) break
                }
            }
        }

        if (!allDone) {
            return Resource.Error("Есть несинхронизированные операции")
        }
        return syncPendingCompletions()
    }

        override suspend fun cancelDelivery(deliveryId: String): Resource<Unit> {
        android.util.Log.d("DeliveryRepo", "=== CANCEL DELIVERY ===")
        android.util.Log.d("DeliveryRepo", "deliveryId=$deliveryId")

        // Offline: cancel locally and queue the server call.
        if (!isNetworkAvailable()) {
            return cancelDeliveryOffline(deliveryId)
        }

        return try {
            val data = hashMapOf(
                "deliveryId" to deliveryId,
                "courierId" to userId
            )
            android.util.Log.d("DeliveryRepo", "Calling cancelDelivery cloud function...")
            functions.getHttpsCallable("cancelDelivery").call(data).await()
            android.util.Log.d("DeliveryRepo", "cancelDelivery cloud function succeeded")

            // Update local
            val entity = deliveryDao.getById(deliveryId)
            entity?.let {
                android.util.Log.d("DeliveryRepo", "Updating local status to CANCELLED")
                deliveryDao.update(it.copy(status = DeliveryStatus.CANCELLED.name, isSynced = true))
            }

            // Clear route points
            routePointDao.deleteByDeliveryId(deliveryId)
            // Switch to the remaining active (paused) delivery if any, else clear.
            switchToRemainingActiveOrClear(deliveryId)

            android.util.Log.d("DeliveryRepo", "=== CANCEL DELIVERY SUCCESS ===")
            Resource.Success(Unit)
        } catch (e: Exception) {
            android.util.Log.e("DeliveryRepo", "=== CANCEL DELIVERY ERROR ===")
            android.util.Log.e("DeliveryRepo", "Error: ${e.message}", e)
            // Connectivity dropped mid-call — fall back to the offline path.
            if (!isNetworkAvailable()) {
                return cancelDeliveryOffline(deliveryId)
            }
            Resource.Error("Ошибка отмены доставки: ${e.localizedMessage}")
        }
    }

    /**
     * Cancels the delivery locally and queues a CANCEL_DELIVERY operation; the
     * server call is replayed by OperationSyncWorker once the network is back.
     */
    private suspend fun cancelDeliveryOffline(deliveryId: String): Resource<Unit> {
        val entity = deliveryDao.getById(deliveryId)
            ?: return Resource.Error("Доставка не найдена локально")

        deliveryDao.update(
            entity.copy(status = DeliveryStatus.CANCELLED.name, isSynced = false)
        )
        routePointDao.deleteByDeliveryId(deliveryId)
        switchToRemainingActiveOrClear(deliveryId)

        pendingOperationDao.insert(
            PendingOperationEntity(
                id = "cancel_$deliveryId",
                type = PendingOperationEntity.TYPE_CANCEL_DELIVERY,
                payload = JSONObject()
                    .put("deliveryId", deliveryId)
                    .toString()
            )
        )
        OperationSyncWorker.schedule(context)

        android.util.Log.w("DeliveryRepo", "Cancelled delivery OFFLINE: $deliveryId (queued for sync)")
        return Resource.Success(Unit)
    }

    override fun getActiveDelivery(): Flow<Delivery?> {
        // Return the delivery whose meter is currently running (the one stored in
        // PREF_ACTIVE_DELIVERY_ID). Fall back to the first active one if the pref
        // is missing/stale (e.g. after completing the previous current delivery).
        return getActiveDeliveries().map { list ->
            val currentId = prefs.getString(Constants.PREF_ACTIVE_DELIVERY_ID, "") ?: ""
            val current = list.firstOrNull { it.id == currentId } ?: list.firstOrNull()
            current
        }
    }

    override fun getActiveDeliveries(): Flow<List<Delivery>> {
        val courierId = userId
        return synchronized(activeFlows) {
            activeFlows.getOrPut(courierId) {
                channelFlow {
                    val listeners = mutableMapOf<String, ListenerRegistration>()
                    try {
                        deliveryDao.getActiveDeliveries(courierId).collect { local ->
                            val ids = local.map { it.id }.toSet()
                            (listeners.keys - ids).forEach { listeners.remove(it)?.remove() }
                            for (id in ids - listeners.keys) {
                                listeners[id] = firestore.collection(Constants.COLLECTION_DELIVERIES)
                                    .document(id).addSnapshotListener(MetadataChanges.INCLUDE) { doc, error ->
                                        if (error != null) {
                                            android.util.Log.w("DeliveryRepo", "Active status listener failed: $id", error)
                                        } else if (doc != null && !doc.metadata.isFromCache &&
                                            !doc.metadata.hasPendingWrites()) {
                                            launch {
                                                try { applyRemoteStatus(doc, courierId) }
                                                catch (e: CancellationException) { throw e }
                                                catch (e: Exception) {
                                                    android.util.Log.e("DeliveryRepo", "Active status sync failed: $id", e)
                                                }
                                            }
                                        }
                                    }
                            }
                            send(local.map { it.toDelivery() })
                        }
                    } finally {
                        listeners.values.forEach { it.remove() }
                    }
                }.shareIn(statusScope, SharingStarted.WhileSubscribed(5_000, 0), replay = 1)
            }
        }
    }

    override fun getCurrentActiveDeliveryId(): String {
        return prefs.getString(Constants.PREF_ACTIVE_DELIVERY_ID, "") ?: ""
    }

    override suspend fun setCurrentActiveDelivery(deliveryId: String) {
        makeCurrent(deliveryId)
    }

    override suspend fun setDeliveryPaused(deliveryId: String, paused: Boolean) {
        val entity = deliveryDao.getById(deliveryId) ?: return
        // When pausing, also freeze any running waiting timer (accumulate it).
        if (paused && entity.waitingStartedAt != null) {
            val add = (System.currentTimeMillis() - entity.waitingStartedAt).coerceAtLeast(0L)
            deliveryDao.update(
                entity.copy(
                    isPaused = true,
                    waitingAccumulatedMs = entity.waitingAccumulatedMs + add,
                    waitingStartedAt = null
                )
            )
        } else {
            deliveryDao.update(entity.copy(isPaused = paused))
        }
    }

    override suspend fun setDeliveryWaiting(deliveryId: String, waiting: Boolean) {
        val entity = deliveryDao.getById(deliveryId) ?: return
        val now = System.currentTimeMillis()
        if (waiting) {
            // Start waiting (only if not already running).
            if (entity.waitingStartedAt == null) {
                deliveryDao.update(entity.copy(waitingStartedAt = now))
            }
        } else {
            // Stop waiting: accumulate the running interval into the frozen total.
            val startedAt = entity.waitingStartedAt
            if (startedAt != null) {
                val add = (now - startedAt).coerceAtLeast(0L)
                deliveryDao.update(
                    entity.copy(
                        waitingAccumulatedMs = entity.waitingAccumulatedMs + add,
                        waitingStartedAt = null
                    )
                )
            }
        }
    }

    /**
     * Sets [deliveryId] as the current running delivery and freezes the meter of
     * the previously-current delivery by stopping (accumulating) its running
     * waiting time. Also keeps the legacy global ON_THE_WAY pref in sync with the
     * new current delivery for backward compatibility.
     */
    private suspend fun makeCurrent(deliveryId: String) {
        val previousId = prefs.getString(Constants.PREF_ACTIVE_DELIVERY_ID, "") ?: ""
        if (previousId.isNotEmpty() && previousId != deliveryId) {
            val previous = deliveryDao.getById(previousId)
            if (previous != null && previous.status == DeliveryStatus.IN_PROGRESS.name) {
                // Freeze waiting on the delivery being paused.
                val startedAt = previous.waitingStartedAt
                if (startedAt != null) {
                    val add = (System.currentTimeMillis() - startedAt).coerceAtLeast(0L)
                    deliveryDao.update(
                        previous.copy(
                            waitingAccumulatedMs = previous.waitingAccumulatedMs + add,
                            waitingStartedAt = null
                        )
                    )
                    // For marketplace orders, tell the server to stop the waiting timer too.
                    if (previous.orderKind == "MARKETPLACE") {
                        runCatching { updateMarketplaceDeliveryStage(previousId, null, "STOP") }
                    }
                }
            }
        }

        val current = deliveryDao.getById(deliveryId)
        // A delivery that becomes current runs — clear any explicit pause flag.
        if (current != null && current.isPaused) {
            deliveryDao.update(current.copy(isPaused = false))
        }
        val editor = prefs.edit().putString(Constants.PREF_ACTIVE_DELIVERY_ID, deliveryId)
        // Keep the legacy global pref aligned with the new current delivery so
        // marketplace distance filtering stays correct when switching.
        val onTheWay = current?.onTheWayStartedAt
        if (onTheWay != null && onTheWay > 0) {
            editor.putLong(Constants.PREF_ON_THE_WAY_STARTED_AT, onTheWay)
        } else {
            editor.remove(Constants.PREF_ON_THE_WAY_STARTED_AT)
        }
        editor.apply()
    }

    /**
     * After a delivery is completed/cancelled, promote any remaining IN_PROGRESS
     * delivery to be the current (running) one, or clear the active prefs when the
     * courier has no more active deliveries.
     */
    private suspend fun switchToRemainingActiveOrClear(finishedDeliveryId: String) {
        val remaining = deliveryDao.getActiveDeliveriesSync(userId)
            .firstOrNull { it.id != finishedDeliveryId }
        if (remaining != null) {
            makeCurrent(remaining.id)
        } else {
            prefs.edit()
                .remove(Constants.PREF_ACTIVE_DELIVERY_ID)
                .remove(Constants.PREF_ON_THE_WAY_STARTED_AT)
                .apply()
        }
    }

    override suspend fun syncRemoteActiveDelivery(): Resource<Delivery?> {
        val courierId = userId
        return try {
            // Fetch up to the concurrency limit of active deliveries and mirror
            // them locally so both a current and a paused order survive an app
            // restart / re-login.
            val snapshot = firestore.collection(Constants.COLLECTION_DELIVERIES)
                .whereEqualTo("courierId", courierId)
                .whereEqualTo("status", "IN_PROGRESS")
                .limit(Constants.MAX_CONCURRENT_DELIVERIES.toLong())
                .get(Source.SERVER)
                .await()

            if (userId != courierId) return Resource.Success(null)

            val remote = snapshot.documents.mapNotNull { runCatching { it.toDeliveryModel() }.getOrNull() }
            // An IN_PROGRESS query excludes cancellations/reassignments. Reconcile
            // those local rows by document; an empty query alone proves nothing offline.
            val remoteIds = remote.map { it.id }.toSet()
            deliveryDao.getActiveDeliveriesSync(courierId).filter { it.id !in remoteIds }.forEach {
                syncDeliveryStatusFromFirestore(it.id)
            }
            if (remote.isEmpty()) {
                // Also clear a restored preference whose local row no longer exists.
                // A queued offline creation remains active locally and keeps its selection.
                if (userId == courierId && deliveryDao.getActiveDeliveriesSync(courierId).isEmpty()) {
                    prefs.edit().remove(Constants.PREF_ACTIVE_DELIVERY_ID)
                        .remove(Constants.PREF_ON_THE_WAY_STARTED_AT).apply()
                }
                return Resource.Success(null)
            }

            remote.forEach { delivery ->
                // Preserve locally-tracked pause/meter fields that don't live on
                // the server document.
                val local = deliveryDao.getById(delivery.id)
                val pickupWasReset = delivery.orderKind == "MARKETPLACE" &&
                    delivery.adminOrderStage == "ACCEPTED" &&
                    local?.adminOrderStage !in listOf(null, "ACCEPTED")
                val stoppedWaitingMs = if (
                    local?.waitingStartedAt != null && delivery.waitingStartedAt == null
                ) {
                    local.waitingAccumulatedMs +
                        (System.currentTimeMillis() - local.waitingStartedAt).coerceAtLeast(0L)
                } else {
                    local?.waitingAccumulatedMs ?: 0L
                }
                val serverWaitingMs = (delivery.waitingMinutes * 60000.0).toLong()
                val merged = DeliveryEntity.fromDelivery(delivery).copy(
                    isSynced = true,
                    waitingAccumulatedMs = maxOf(stoppedWaitingMs, serverWaitingMs),
                    onTheWayStartedAt = if (pickupWasReset) null
                        else local?.onTheWayStartedAt ?: delivery.onTheWayStartedAt,
                    isPaused = local?.isPaused ?: false
                )
                deliveryDao.insert(merged)
                if (pickupWasReset && delivery.id == getCurrentActiveDeliveryId()) {
                    prefs.edit().remove(Constants.PREF_ON_THE_WAY_STARTED_AT).apply()
                }
            }
            prefs.edit().remove(Constants.PREF_PENDING_MARKETPLACE_DELIVERY_ID).apply()

            // Only set the current delivery if none is validly set yet, so we don't
            // override the courier's current selection when two orders are active.
            val currentId = prefs.getString(Constants.PREF_ACTIVE_DELIVERY_ID, "") ?: ""
            val currentStillActive = remote.any { it.id == currentId }
            if (!currentStillActive) {
                makeCurrent(remote.first().id)
            }

            val current = remote.firstOrNull { it.id == getCurrentActiveDeliveryId() } ?: remote.first()
            Resource.Success(current)
        } catch (e: Exception) {
            Resource.Error("Ошибка синхронизации заказа: ${e.localizedMessage}")
        }
    }

    private suspend fun fetchDeliveryById(deliveryId: String): Resource<Delivery> {
        return try {
            val doc = firestore.collection(Constants.COLLECTION_DELIVERIES)
                .document(deliveryId)
                .get()
                .await()

            if (!doc.exists()) {
                return Resource.Error("Заказ не найден после принятия")
            }

            val delivery = doc.toDeliveryModel()
            if (delivery.courierId != userId || delivery.status != DeliveryStatus.IN_PROGRESS) {
                return Resource.Error("Заказ не стал активным для текущего курьера")
            }

            deliveryDao.insert(DeliveryEntity.fromDelivery(delivery).copy(isSynced = true))
            prefs.edit()
                .remove(Constants.PREF_PENDING_MARKETPLACE_DELIVERY_ID)
                .apply()
            // Make the newly accepted order the current one; this pauses (freezes)
            // the previously-current delivery if the courier already had one.
            makeCurrent(delivery.id)

            Resource.Success(delivery)
        } catch (e: Exception) {
            Resource.Error("Ошибка загрузки принятого заказа: ${e.localizedMessage}")
        }
    }

    override suspend fun acceptMarketplaceDelivery(deliveryId: String): Resource<Delivery> {
        return try {
            functions.getHttpsCallable("acceptMarketplaceDelivery")
                .call(hashMapOf(
                    "deliveryId" to deliveryId,
                    "courierId" to userId
                ))
                .await()

            val fetched = fetchDeliveryById(deliveryId)
            when (fetched) {
                is Resource.Success -> Resource.Success(fetched.data!!)
                is Resource.Error -> fetched
                is Resource.Loading -> Resource.Error("Не удалось загрузить принятый заказ")
            }
        } catch (e: Exception) {
            Resource.Error(if (isOrderLimitError(e)) orderLimitMessage() else "Ошибка принятия заказа: ${e.localizedMessage}")
        }
    }

    override suspend fun declineSmartDispatchOffer(deliveryId: String): Resource<Unit> {
        return try {
            functions.getHttpsCallable("declineSmartDispatchOffer")
                .call(hashMapOf("deliveryId" to deliveryId, "courierId" to userId))
                .await()
            Resource.Success(Unit)
        } catch (e: Exception) {
            Resource.Error("Ошибка отказа от заказа: ${e.localizedMessage}")
        }
    }

    override suspend fun updateMarketplaceDeliveryStage(
        deliveryId: String,
        stage: String?,
        waitingAction: String?
    ): Resource<Unit> {
        val data = hashMapOf<String, Any>(
            "deliveryId" to deliveryId,
            "courierId" to userId
        )
        if (stage != null) data["stage"] = stage
        if (waitingAction != null) data["waitingAction"] = waitingAction

        // Offline: update the local state immediately (optimistic, the meter
        // and waiting timer must not depend on the network) and queue the
        // server call for OperationSyncWorker.
        if (!isNetworkAvailable()) {
            return updateMarketplaceStageOffline(deliveryId, stage, waitingAction)
        }

        return try {
            functions.getHttpsCallable("updateMarketplaceDeliveryStage")
                .call(data)
                .await()

            applyMarketplaceStageLocally(deliveryId, stage, waitingAction)
            Resource.Success(Unit)
        } catch (e: Exception) {
            android.util.Log.e("DeliveryRepo", "Error updating marketplace stage", e)
            // Connectivity dropped mid-call — apply locally and queue.
            if (!isNetworkAvailable()) {
                return updateMarketplaceStageOffline(deliveryId, stage, waitingAction)
            }
            Resource.Error("Ошибка обновления статуса заказа: ${e.localizedMessage}")
        }
    }

    /**
     * Applies the stage/waiting change to the local DB right away and queues a
     * MARKETPLACE_STAGE operation. The server call is idempotent (it sets an
     * absolute stage and guards START/STOP), so a replay is safe.
     */
    private suspend fun updateMarketplaceStageOffline(
        deliveryId: String,
        stage: String?,
        waitingAction: String?
    ): Resource<Unit> {
        applyMarketplaceStageLocally(deliveryId, stage, waitingAction)

        pendingOperationDao.insert(
            PendingOperationEntity(
                // One queued op per stage/waiting action, newest wins on replay.
                id = "stage_${deliveryId}_${stage ?: waitingAction ?: ""}_${System.currentTimeMillis()}",
                type = PendingOperationEntity.TYPE_MARKETPLACE_STAGE,
                payload = JSONObject()
                    .put("deliveryId", deliveryId)
                    .put("stage", stage ?: JSONObject.NULL)
                    .put("waitingAction", waitingAction ?: JSONObject.NULL)
                    .toString()
            )
        )
        OperationSyncWorker.schedule(context)

        android.util.Log.w(
            "DeliveryRepo",
            "Marketplace stage updated OFFLINE: $deliveryId stage=$stage waiting=$waitingAction (queued)"
        )
        return Resource.Success(Unit)
    }

    /** Persists the stage/waiting change to the local DB (shared online/offline path). */
    private suspend fun applyMarketplaceStageLocally(
        deliveryId: String,
        stage: String?,
        waitingAction: String?
    ) {
        val now = System.currentTimeMillis()
        val current = deliveryDao.getById(deliveryId)
        current?.let {
            // Maintain persisted waiting so it survives pausing/switching.
            var accumulated = it.waitingAccumulatedMs
            var waitingStartedAt = it.waitingStartedAt
            when (waitingAction) {
                "START" -> if (waitingStartedAt == null) waitingStartedAt = now
                "STOP" -> if (waitingStartedAt != null) {
                    accumulated += (now - waitingStartedAt).coerceAtLeast(0L)
                    waitingStartedAt = null
                }
            }
            val onTheWayStartedAt = if (stage == "ON_THE_WAY" && it.onTheWayStartedAt == null) {
                now
            } else {
                it.onTheWayStartedAt
            }
            deliveryDao.update(it.copy(
                adminOrderStage = stage ?: it.adminOrderStage,
                waitingStartedAt = waitingStartedAt,
                waitingAccumulatedMs = accumulated,
                onTheWayStartedAt = onTheWayStartedAt
            ))
        }
        if (stage == "ON_THE_WAY") {
            // Keep the legacy global pref for backward compatibility (used as a
            // fallback for deliveries that reached ON_THE_WAY before this update).
            prefs.edit()
                .putLong(Constants.PREF_ON_THE_WAY_STARTED_AT,
                    current?.onTheWayStartedAt ?: now)
                .apply()
        }
    }

    override fun getDeliveryHistory(courierId: String): Flow<List<Delivery>> {
        return deliveryDao.getDeliveriesByCourier(courierId).map { list ->
            list.map { it.toDelivery() }
        }
    }

    override suspend fun syncHistoryFromFirestore(courierId: String): Resource<Unit> {
        return try {
            val docs = firestore.collection(Constants.COLLECTION_DELIVERIES)
                .whereEqualTo("courierId", courierId)
                .orderBy("createdAt", Query.Direction.DESCENDING)
                .limit(200)
                .get()
                .await()

            docs.documents.forEach { doc ->
                try {
                    val delivery = doc.toDeliveryModel()
                    deliveryDao.insert(DeliveryEntity.fromDelivery(delivery).copy(isSynced = true))
                } catch (e: Exception) {
                    android.util.Log.w("DeliveryRepo", "Skipping malformed delivery doc ${doc.id}", e)
                }
            }

            android.util.Log.d("DeliveryRepo", "Synced ${docs.size()} deliveries from Firestore for courier $courierId")
            Resource.Success(Unit)
        } catch (e: Exception) {
            android.util.Log.e("DeliveryRepo", "Error syncing history from Firestore", e)
            Resource.Error("Ошибка загрузки истории: ${e.localizedMessage}")
        }
    }

    override fun searchDeliveries(phone: String): Flow<List<Delivery>> {
        return deliveryDao.searchByPhone(phone, userId).map { list ->
            list.map { it.toDelivery() }
        }
    }

    override fun getDeliveriesByDateRange(startDate: Long, endDate: Long): Flow<List<Delivery>> {
        return deliveryDao.getByDateRange(startDate, endDate, userId).map { list ->
            list.map { it.toDelivery() }
        }
    }

    override suspend fun getDeliveryById(deliveryId: String): Resource<Delivery> {
        return try {
            val entity = deliveryDao.getById(deliveryId)
            if (entity != null) {
                val points = routePointDao.getPointsByDeliveryIdSync(deliveryId)
                Resource.Success(entity.toDelivery().copy(route = points.map { it.toGeoPoint() }))
            } else {
                // Fetch from Firestore
                val doc = firestore.collection(Constants.COLLECTION_DELIVERIES)
                    .document(deliveryId)
                    .get()
                    .await()

                if (!doc.exists()) {
                    return Resource.Error("Доставка не найдена")
                }

                @Suppress("UNCHECKED_CAST")
                val routeList = doc.get("route") as? List<Map<String, Any>> ?: emptyList()
                val route = routeList.map { point ->
                    GeoPoint(
                        latitude = (point["latitude"] as? Number)?.toDouble() ?: 0.0,
                        longitude = (point["longitude"] as? Number)?.toDouble() ?: 0.0,
                        timestamp = (point["timestamp"] as? Number)?.toLong() ?: 0L,
                        accuracy = (point["accuracy"] as? Number)?.toFloat() ?: 0f
                    )
                }

                val delivery = doc.toDeliveryModel().copy(route = route)
                Resource.Success(delivery)
            }
        } catch (e: Exception) {
            Resource.Error("Ошибка загрузки доставки: ${e.localizedMessage}")
        }
    }

    override suspend fun updateRoute(deliveryId: String, points: List<GeoPoint>) {
        // Route is saved locally via RoutePointDao, synced on completion
    }

    override suspend fun updateDistance(deliveryId: String, distanceMeters: Double) {
        deliveryDao.updateActiveDistance(deliveryId, distanceMeters)
    }

        override fun getTodayStats(courierId: String): Flow<TodayStats> {
        val calendar = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        val todayStart = calendar.timeInMillis

        return combine(
            deliveryDao.getTodayDeliveryCount(courierId, todayStart),
            deliveryDao.getTodayEarnings(courierId, todayStart)
        ) { count, earnings ->
            TodayStats(deliveryCount = count, totalEarnings = earnings)
        }
    }

    override suspend fun syncDeliveryStatusFromFirestore(deliveryId: String): Resource<Delivery?> {
        android.util.Log.d("DeliveryRepo", "=== SYNC DELIVERY STATUS ===")
        android.util.Log.d("DeliveryRepo", "deliveryId=$deliveryId")
        
        val courierId = userId
        return try {
            val doc = firestore.collection(Constants.COLLECTION_DELIVERIES)
                .document(deliveryId)
                .get(Source.SERVER)
                .await()

            applyRemoteStatus(doc, courierId)
            
            if (!doc.exists()) {
                android.util.Log.w("DeliveryRepo", "Delivery $deliveryId not found in Firestore!")
                // An offline-created delivery has no server document yet — its
                // create operation is still queued. Never delete it; schedule a
                // sync instead so the document appears as soon as possible.
                if (pendingOperationDao.getById(deliveryId) != null) {
                    android.util.Log.d("DeliveryRepo", "Delivery $deliveryId has a pending create op — keeping local")
                    OperationSyncWorker.schedule(context)
                    val localEntity = deliveryDao.getById(deliveryId)
                    return Resource.Success(localEntity?.toDelivery())
                }
                return Resource.Success(null)
            }
            
            val firestoreStatus = doc.getString("status") ?: "COMPLETED"
            android.util.Log.d("DeliveryRepo", "Firestore status: $firestoreStatus")
            
            val firestoreCourierId = doc.getString("courierId") ?: ""
            if (firestoreCourierId != courierId || userId != courierId) {
                return Resource.Success(null)
            }
            
            val delivery = if (doc.exists()) {
                val routeList = doc.get("route") as? List<Map<String, Any>> ?: emptyList()
                val route = routeList.map { point ->
                    GeoPoint(
                        latitude = (point["latitude"] as? Number)?.toDouble() ?: 0.0,
                        longitude = (point["longitude"] as? Number)?.toDouble() ?: 0.0,
                        timestamp = (point["timestamp"] as? Number)?.toLong() ?: 0L,
                        accuracy = (point["accuracy"] as? Number)?.toFloat() ?: 0f
                    )
                }

                doc.toDeliveryModel().copy(route = route)
            } else null
            
            android.util.Log.d("DeliveryRepo", "=== SYNC COMPLETE ===")
            Resource.Success(delivery)
        } catch (e: Exception) {
            android.util.Log.e("DeliveryRepo", "Error syncing delivery status: ${e.message}")
            Resource.Error("Ошибка синхронизации статуса: ${e.localizedMessage}")
        }
    }

    override suspend fun clearStaleActiveDelivery() {
        android.util.Log.d("DeliveryRepo", "=== CLEAR STALE ACTIVE DELIVERY ===")
        try {
            // Reconcile every local active order, including the paused one.
            val remote = syncRemoteActiveDelivery()
            if (remote is Resource.Success && remote.data != null) {
                android.util.Log.d("DeliveryRepo", "Synced remote active delivery: ${remote.data.id}")
            }
        } catch (e: Exception) {
            android.util.Log.e("DeliveryRepo", "Error clearing stale delivery: ${e.message}")
        }
    }

    private fun com.google.firebase.firestore.DocumentSnapshot.toDeliveryModel(): Delivery {
        val routeList = get("route") as? List<Map<String, Any>> ?: emptyList()
        val route = routeList.map { point ->
            GeoPoint(
                latitude = (point["latitude"] as? Number)?.toDouble() ?: 0.0,
                longitude = (point["longitude"] as? Number)?.toDouble() ?: 0.0,
                timestamp = (point["timestamp"] as? Number)?.toLong() ?: 0L,
                accuracy = (point["accuracy"] as? Number)?.toFloat() ?: 0f
            )
        }
        val orderItems = (get("items") as? List<*>)?.mapNotNull { rawItem ->
            val item = rawItem as? Map<*, *> ?: return@mapNotNull null
            DeliveryOrderItem(
                name = (item["name"] ?: item["product_name"] ?: "Позиция").toString(),
                quantity = (item["quantity"] as? Number)?.toDouble() ?: 1.0,
                price = (item["price"] as? Number)?.toDouble() ?: 0.0,
                imageUrl = (item["imageUrl"] ?: item["image_url"] ?: "").toString()
            )
        } ?: emptyList()

        return Delivery(
            id = id,
            courierId = getString("courierId") ?: "",
            courierName = getString("courierName") ?: "",
            clientPhone = getString("clientPhone") ?: "",
            status = DeliveryStatus.valueOf(getString("status") ?: "IN_PROGRESS"),
            startTime = getLong("startTime") ?: 0L,
            endTime = getLong("endTime"),
            distanceMeters = getDouble("distanceMeters") ?: 0.0,
            cost = getDouble("cost") ?: 0.0,
            route = route,
            deliveryType = getString("deliveryType") ?: "default",
            fixedPrice = getDouble("fixedPrice"),
            createdAt = getLong("createdAt") ?: 0L,
            orderKind = getString("orderKind") ?: "REGULAR",
            adminOrderStage = getString("adminOrderStage"),
            comment = getString("comment") ?: "",
            restaurantName = getString("restaurantName") ?: "",
            orderItems = orderItems,
            productsPrice = getDouble("productsPrice") ?: 0.0,
            totalPrice = getDouble("totalPrice") ?: 0.0,
            pickupAddress = (get("pickup") as? Map<*, *>)?.get("address") as? String ?: "",
            pickupLat = ((get("pickup") as? Map<*, *>)?.get("latitude") as? Number)?.toDouble(),
            pickupLng = ((get("pickup") as? Map<*, *>)?.get("longitude") as? Number)?.toDouble(),
            destinationAddress = (get("destination") as? Map<*, *>)?.get("address") as? String ?: "",
            destinationLat = ((get("destination") as? Map<*, *>)?.get("latitude") as? Number)?.toDouble(),
            destinationLng = ((get("destination") as? Map<*, *>)?.get("longitude") as? Number)?.toDouble(),
            waitingMinutes = getDouble("waitingMinutes") ?: 0.0,
            waitingStartedAt = getLong("waitingStartedAt"),
            courierPhone = getString("courierPhone") ?: "",
            waitingAccumulatedMs = ((getDouble("waitingMinutes") ?: 0.0) * 60000.0).toLong(),
            onTheWayStartedAt = getLong("onTheWayStartedAt"),
            acceptanceLimitMinutes = (getLong("acceptanceLimitMinutes") ?: 10L).toInt(),
            acceptanceDurationMs = getLong("acceptanceDurationMs"),
            requiresRecipientCode = getBoolean("requiresRecipientCode") == true,
            requiresDeliveryPhoto = getBoolean("requiresDeliveryPhoto") == true,
            recipientCodeVerified = getBoolean("recipientCodeVerified") == true,
            deliveryPhotoSubmitted = getBoolean("deliveryPhotoSubmitted") == true,
            deliveryConfirmedAt = getLong("deliveryConfirmedAt")
        )
    }
}
