package com.zaki.taksometr.service

enum class TrackingKind { DELIVERY, SHIFT }

enum class TrackingStartSource { VISIBLE_APP, BOOT, SYSTEM_RESTART, PUSH }

enum class TrackingStartDecision {
    START_VISIBLE, START_FOREGROUND, NOT_NEEDED, NEED_LOCATION, NEED_GPS, WAIT_FOR_APP;

    val canStart: Boolean
        get() = this == START_VISIBLE || this == START_FOREGROUND
}

/** Both background-start eligibility and while-in-use access must be satisfied. */
object TrackingStartPolicy {
    fun decide(
        needed: Boolean,
        hasLocation: Boolean,
        gpsEnabled: Boolean,
        activityResumed: Boolean,
        hasBackgroundLocation: Boolean,
        sdk: Int,
        source: TrackingStartSource
    ): TrackingStartDecision = when {
        !needed -> TrackingStartDecision.NOT_NEEDED
        !hasLocation -> TrackingStartDecision.NEED_LOCATION
        !gpsEnabled -> TrackingStartDecision.NEED_GPS
        // A visible app may use startService and promote inside onStartCommand.
        // Do not arm the foreground-start watchdog for UI start/stop races.
        activityResumed -> TrackingStartDecision.START_VISIBLE
        // Only the OS may perform a sticky restart; callers cannot use this exemption.
        source == TrackingStartSource.SYSTEM_RESTART -> TrackingStartDecision.START_FOREGROUND
        source == TrackingStartSource.BOOT && (sdk < 29 || hasBackgroundLocation) -> TrackingStartDecision.START_FOREGROUND
        else -> TrackingStartDecision.WAIT_FOR_APP
    }
}
