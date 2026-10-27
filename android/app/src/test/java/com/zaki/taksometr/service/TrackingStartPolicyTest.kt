package com.zaki.taksometr.service

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class TrackingStartPolicyTest {
    private fun decide(
        source: TrackingStartSource = TrackingStartSource.VISIBLE_APP,
        visible: Boolean = false,
        location: Boolean = true,
        background: Boolean = false,
        gps: Boolean = true,
        needed: Boolean = true,
        sdk: Int = 34
    ) = TrackingStartPolicy.decide(needed, location, gps, visible, background, sdk, source)

    @Test fun visibleAppCanStartWithWhileInUsePermission() {
        assertEquals(TrackingStartDecision.START_VISIBLE, decide(visible = true))
    }

    @Test fun asyncUiActionMustWaitIfActivityWasPaused() {
        assertEquals(TrackingStartDecision.WAIT_FOR_APP, decide())
    }

    @Test fun backgroundPermissionAloneDoesNotGrantBackgroundStartExemption() {
        assertEquals(TrackingStartDecision.WAIT_FOR_APP, decide(background = true))
    }

    @Test fun bootWithWhileInUsePermissionWaitsForAppOnModernAndroid() {
        for (sdk in listOf(29, 30, 31, 33, 34, 35, 36)) {
            assertEquals("API $sdk", TrackingStartDecision.WAIT_FOR_APP,
                decide(source = TrackingStartSource.BOOT, sdk = sdk))
        }
    }

    @Test fun bootWithBackgroundAccessCanRestoreBothTrackers() {
        assertEquals(TrackingStartDecision.START_FOREGROUND, decide(source = TrackingStartSource.BOOT, background = true))
    }

    @Test fun legacyBootDoesNotRequireNonexistentBackgroundPermission() {
        assertEquals(TrackingStartDecision.START_FOREGROUND, decide(source = TrackingStartSource.BOOT, sdk = 28))
    }

    @Test fun osStickyRestartRestoresWhileInUseTracking() {
        assertEquals(TrackingStartDecision.START_FOREGROUND, decide(source = TrackingStartSource.SYSTEM_RESTART))
    }

    @Test fun stoppedShiftOrMissingDeliveryNeverRestartsForAnySource() {
        for (source in TrackingStartSource.values()) {
            assertEquals(source.name, TrackingStartDecision.NOT_NEEDED, decide(source = source, needed = false))
        }
    }

    @Test fun revokedLocationDeniesEvenBootAndStickyExemptions() {
        for (source in TrackingStartSource.values()) {
            assertEquals(source.name, TrackingStartDecision.NEED_LOCATION,
                decide(source = source, location = false, background = true, visible = true))
        }
    }

    @Test fun gpsOffDoesNotReportTrackingAsStarted() {
        for (source in TrackingStartSource.values()) {
            assertEquals(source.name, TrackingStartDecision.NEED_GPS, decide(source = source, gps = false, visible = true))
        }
    }

    @Test fun pushCannotCreateTrackerFromBackgroundEvenWithBackgroundAccess() {
        assertEquals(TrackingStartDecision.WAIT_FOR_APP, decide(source = TrackingStartSource.PUSH, background = true))
    }

    @Test fun coldOpenAndRepeatedResumeNeverArmForegroundStartWatchdog() {
        // The reported devices include Android 10 and 15. Even a boot/push recovery
        // handled after opening the app must use the visible launch path.
        for (sdk in listOf(26, 29, 31, 34, 35, 36)) {
            for (source in TrackingStartSource.values()) {
                val launches = List(3) { decide(source = source, visible = true, sdk = sdk) }
                assertEquals("API $sdk, $source", List(3) { TrackingStartDecision.START_VISIBLE }, launches)
            }
        }
    }

    @Test fun queuedUiStartIsDeferredIfUserLeavesAndCanRecoverOnReturn() {
        for (background in listOf(false, true)) {
            val sequence = listOf(true, false, true).map { visible ->
                decide(visible = visible, background = background)
            }
            assertEquals(listOf(TrackingStartDecision.START_VISIBLE,
                TrackingStartDecision.WAIT_FOR_APP, TrackingStartDecision.START_VISIBLE), sequence)
            assertFalse(sequence[1].canStart)
        }
    }

    @Test fun visibleLaunchStillRequiresActiveWorkPermissionAndGps() {
        for (source in TrackingStartSource.values()) {
            val stopped = decide(source = source, visible = true, needed = false)
            val revoked = decide(source = source, visible = true, location = false)
            val gpsOff = decide(source = source, visible = true, gps = false)
            assertEquals(TrackingStartDecision.NOT_NEEDED, stopped)
            assertEquals(TrackingStartDecision.NEED_LOCATION, revoked)
            assertEquals(TrackingStartDecision.NEED_GPS, gpsOff)
            assertFalse(stopped.canStart)
            assertFalse(revoked.canStart)
            assertFalse(gpsOff.canStart)
        }
    }
}
