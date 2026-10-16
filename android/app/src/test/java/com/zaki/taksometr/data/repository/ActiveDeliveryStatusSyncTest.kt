package com.zaki.taksometr.data.repository

import com.zaki.taksometr.data.local.dao.DeliveryDao
import com.zaki.taksometr.data.local.entity.DeliveryEntity
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import java.lang.reflect.Proxy

class ActiveDeliveryStatusSyncTest {
    private fun order(id: String, paused: Boolean = false) = DeliveryEntity(
        id = id, courierId = "courier", courierName = "", clientPhone = "",
        status = "IN_PROGRESS", startTime = 1L, endTime = null,
        distanceMeters = 1500.0, cost = 12.0, createdAt = 1L,
        isPaused = paused, onTheWayStartedAt = 100L,
        waitingStartedAt = 1000L, waitingAccumulatedMs = 200L
    )

    private class Fixture(vararg orders: DeliveryEntity) {
        val rows = orders.associateBy { it.id }.toMutableMap()
        val deletedRoutes = mutableListOf<String>()
        val pending = mutableSetOf<String>()
        var selected: String? = orders.firstOrNull()?.id
        var selectionChanges = 0
        val dao = Proxy.newProxyInstance(DeliveryDao::class.java.classLoader,
            arrayOf(DeliveryDao::class.java)) { _, method, args ->
            when (method.name) {
                "getById" -> rows[args!![0]]
                "getActiveDeliveriesSync" -> rows.values.filter {
                    it.courierId == args!![0] && it.status == "IN_PROGRESS"
                }
                "update" -> { val row = args!![0] as DeliveryEntity; rows[row.id] = row; Unit }
                "deleteById" -> { rows.remove(args!![0]); Unit }
                else -> error("Unexpected DAO call: ${method.name}")
            }
        } as DeliveryDao
        val sync = ActiveDeliveryStatusSync(dao, { it in pending }, { deletedRoutes.add(it); Unit },
            { selected.orEmpty() }, { selected = it?.id; selectionChanges++ })
        suspend fun cancel(id: String) = sync.apply(id, "courier",
            ActiveDeliveryStatusSync.RemoteStatus(true, "courier", "CANCELLED", endTime = 4000L,
                adminOrderStage = "CANCELLED"))
    }

    @Test fun cancellationStopsLastOrderAndKeepsItsHistoryAndRoute() = runBlocking {
        val f = Fixture(order("a"))
        f.cancel("a")
        assertNull(f.selected)
        val saved = f.rows.getValue("a")
        assertEquals("CANCELLED", saved.status)
        assertEquals("CANCELLED", saved.adminOrderStage)
        assertNull(saved.waitingStartedAt)
        assertEquals(3200L, saved.waitingAccumulatedMs)
        assertEquals(1500.0, saved.distanceMeters, 0.0)
        assertTrue(saved.isSynced)
        assertTrue(f.deletedRoutes.isEmpty())
    }

    @Test fun cancellationOfPausedOrderDoesNotStopOrSwitchCurrentOrder() = runBlocking {
        val f = Fixture(order("a"), order("b", paused = true))
        f.cancel("b")
        assertEquals("a", f.selected)
        assertEquals("IN_PROGRESS", f.rows.getValue("a").status)
        assertEquals(0, f.selectionChanges)
    }

    @Test fun cancellationPromotesRemainingOrderWithoutChangingItsDistance() = runBlocking {
        val f = Fixture(order("a"), order("b", paused = true))
        f.cancel("a")
        assertEquals("b", f.selected)
        assertFalse(f.rows.getValue("b").isPaused)
        assertEquals(1500.0, f.rows.getValue("b").distanceMeters, 0.0)
        assertEquals(100L, f.rows.getValue("b").onTheWayStartedAt)
    }

    @Test fun competingPushAndListenerApplyCancellationOnlyOnce() = runBlocking {
        val f = Fixture(order("a"), order("b", paused = true))
        List(10) { async(Dispatchers.Default) { f.cancel("a") } }.awaitAll()
        assertEquals("b", f.selected)
        assertEquals(1, f.selectionChanges)
        assertEquals(3200L, f.rows.getValue("a").waitingAccumulatedMs)
    }

    @Test fun missingOfflineCreationDoesNotRemoveOrder() = runBlocking {
        val f = Fixture(order("a"))
        f.pending.add("a")
        f.sync.apply("a", "courier", ActiveDeliveryStatusSync.RemoteStatus(false))
        assertEquals("IN_PROGRESS", f.rows.getValue("a").status)
        assertEquals("a", f.selected)
    }

    @Test fun reassignmentRemovesOldCouriersOrderAndPromotesRemaining() = runBlocking {
        val f = Fixture(order("a"), order("b"))
        f.sync.apply("a", "courier", ActiveDeliveryStatusSync.RemoteStatus(true, "other", "IN_PROGRESS"))
        assertFalse(f.rows.containsKey("a"))
        assertEquals(listOf("a"), f.deletedRoutes)
        assertEquals("b", f.selected)
    }

    @Test fun serverActiveSnapshotCannotReviveOfflineCompletion() = runBlocking {
        val f = Fixture(order("a").copy(status = "COMPLETED", isSynced = false))
        f.sync.apply("a", "courier", ActiveDeliveryStatusSync.RemoteStatus(true, "courier", "IN_PROGRESS"))
        assertEquals("COMPLETED", f.rows.getValue("a").status)
        assertFalse(f.rows.getValue("a").isSynced)
    }

    @Test fun unknownStatusAndOtherLocalAccountAreIgnored() = runBlocking {
        val f = Fixture(order("a"))
        f.sync.apply("a", "courier", ActiveDeliveryStatusSync.RemoteStatus(true, "courier", "UNKNOWN"))
        f.sync.apply("a", "other", ActiveDeliveryStatusSync.RemoteStatus(true, "other", "CANCELLED"))
        assertEquals("IN_PROGRESS", f.rows.getValue("a").status)
        assertEquals("a", f.selected)
    }
}
