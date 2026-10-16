package com.zaki.taksometr.data.repository

import com.zaki.taksometr.data.local.dao.DeliveryDao
import com.zaki.taksometr.data.local.entity.DeliveryEntity
import com.zaki.taksometr.domain.model.DeliveryStatus
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** Applies authoritative server changes without reviving locally queued completions. */
internal class ActiveDeliveryStatusSync(
    private val deliveries: DeliveryDao,
    private val hasPendingOperation: suspend (String) -> Boolean,
    private val deleteRoute: suspend (String) -> Unit,
    private val currentId: () -> String,
    private val selectCurrent: (DeliveryEntity?) -> Unit
) {
    private val mutex = Mutex()

    data class RemoteStatus(
        val exists: Boolean,
        val courierId: String? = null,
        val status: String? = null,
        val endTime: Long? = null,
        val cost: Double? = null,
        val distanceMeters: Double? = null,
        val adminOrderStage: String? = null
    )

    suspend fun apply(id: String, courierId: String, remote: RemoteStatus) = mutex.withLock {
        val local = deliveries.getById(id) ?: return@withLock
        if (local.courierId != courierId || local.status != "IN_PROGRESS") return@withLock
        // A missing document is normal for a delivery created while offline.
        if (!remote.exists && hasPendingOperation(id)) return@withLock
        val removed = !remote.exists || remote.courierId != courierId
        if (!removed && (remote.status == "IN_PROGRESS" ||
                DeliveryStatus.values().none { it.name == remote.status })) return@withLock

        // Select before publishing the Room change so UI/tracking see the same order.
        // Do not call a server waiting-stage endpoint for the cancelled order.
        if (currentId() == id) {
            val remaining = deliveries.getActiveDeliveriesSync(courierId).firstOrNull { it.id != id }
            selectCurrent(remaining)
            if (remaining?.isPaused == true) deliveries.update(remaining.copy(isPaused = false))
        }
        if (removed) {
            deliveries.deleteById(id)
            deleteRoute(id)
        } else {
            val waitingMs = local.waitingStartedAt?.let { started ->
                ((remote.endTime ?: started) - started).coerceAtLeast(0L)
            } ?: 0L
            deliveries.update(local.copy(
                status = remote.status!!,
                endTime = remote.endTime,
                cost = remote.cost ?: local.cost,
                distanceMeters = remote.distanceMeters ?: local.distanceMeters,
                adminOrderStage = remote.adminOrderStage ?: local.adminOrderStage,
                waitingStartedAt = null,
                waitingAccumulatedMs = local.waitingAccumulatedMs + waitingMs,
                isSynced = true
            ))
        }
    }
}
