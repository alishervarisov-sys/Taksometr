package com.zaki.taksometr.presentation.home

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.zaki.taksometr.domain.model.Delivery
import com.zaki.taksometr.presentation.theme.*
import com.zaki.taksometr.util.IntentUtils
import com.zaki.taksometr.util.Strings
import com.zaki.taksometr.util.str

/** Each accepted order has its own route, status and explicit meter handoff. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun AcceptedOrderCard(
    delivery: Delivery,
    isCurrent: Boolean,
    enabled: Boolean,
    isOpening: Boolean,
    hasOtherRunningOrder: Boolean,
    onOpen: () -> Unit
) {
    val context = LocalContext.current
    // Switching orders freezes the old meter without setting its explicit pause flag.
    val paused = !isCurrent || delivery.isPaused
    val stage = when {
        delivery.orderKind != "MARKETPLACE" -> str(if (paused) Strings.orderAccepted else Strings.orderInProgress)
        else -> str(when (delivery.adminOrderStage) {
            "ARRIVED_PICKUP" -> Strings.orderAtPickup
            "PICKED_UP" -> Strings.orderPickedUp
            "ON_THE_WAY" -> Strings.orderOnTheWay
            "ARRIVED_DESTINATION" -> Strings.orderAtDestination
            else -> Strings.orderAccepted
        })
    }
    val status = when {
        paused -> "${str(Strings.onPause)} · $stage"
        delivery.waitingStartedAt != null -> "${str(Strings.waiting)} · $stage"
        else -> stage
    }

    Card(
        onClick = onOpen,
        enabled = enabled,
        modifier = Modifier.fillMaxWidth().animateContentSize(),
        shape = RoundedCornerShape(20.dp),
        colors = CardDefaults.cardColors(containerColor = CourierSurface),
        border = BorderStroke(1.dp, if (paused) CourierLine else CourierBlue),
        elevation = CardDefaults.cardElevation(defaultElevation = 0.dp)
    ) {
        Column(modifier = Modifier.fillMaxWidth().padding(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Surface(shape = CircleShape, color = CourierBlueSoft) {
                    Icon(
                        if (paused) Icons.Default.Pause else Icons.Default.DeliveryDining,
                        contentDescription = null,
                        tint = CourierBlueDark,
                        modifier = Modifier.padding(10.dp).size(22.dp)
                    )
                }
                Spacer(Modifier.width(12.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        "${str(Strings.acceptedOrder)} #${delivery.id.takeLast(6).uppercase()}",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        color = CourierInk
                    )
                    if (delivery.restaurantName.isNotBlank()) {
                        Text(delivery.restaurantName, style = MaterialTheme.typography.bodyMedium, color = CourierMuted)
                    }
                }
            }

            Spacer(Modifier.height(12.dp))
            Surface(shape = RoundedCornerShape(8.dp), color = if (paused) CourierCanvas else CourierBlueSoft) {
                Text(
                    status,
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = if (paused) CourierMuted else CourierBlueDark
                )
            }
            Spacer(Modifier.height(16.dp))

            OrderAddressRow(
                label = str(Strings.orderPickup),
                address = delivery.pickupAddress,
                hasPoint = delivery.pickupLat != null && delivery.pickupLng != null,
                isDestination = false
            )
            if (delivery.destinationAddress.isNotBlank() ||
                (delivery.destinationLat != null && delivery.destinationLng != null)) {
                Spacer(Modifier.height(14.dp))
                OrderAddressRow(
                    label = str(Strings.orderDestination),
                    address = delivery.destinationAddress,
                    hasPoint = delivery.destinationLat != null && delivery.destinationLng != null,
                    isDestination = true
                )
            }

            Spacer(Modifier.height(16.dp))
            Divider(color = CourierLine)
            Row(
                modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(str(Strings.clientPhoneNumber), style = MaterialTheme.typography.labelSmall, color = CourierMuted)
                    Text(
                        delivery.clientPhone.ifBlank { str(Strings.orderPhoneMissing) },
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = CourierInk
                    )
                }
                if (delivery.clientPhone.isNotBlank()) {
                    FilledTonalIconButton(onClick = { IntentUtils.dialPhone(context, delivery.clientPhone) }) {
                        Icon(Icons.Default.Call, contentDescription = str(Strings.callClient))
                    }
                }
            }
            Divider(color = CourierLine)
            Row(
                modifier = Modifier.fillMaxWidth().padding(top = 14.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    str(if (paused) Strings.resumeOrder else Strings.openAcceptedOrder),
                    modifier = Modifier.weight(1f),
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.Bold,
                    color = CourierBlueDark
                )
                if (isOpening) {
                    CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                } else {
                    Icon(Icons.Default.ChevronRight, contentDescription = null, tint = CourierBlueDark)
                }
            }
            if (paused && hasOtherRunningOrder) {
                Text(
                    str(Strings.secondOrderHint),
                    modifier = Modifier.padding(top = 6.dp),
                    style = MaterialTheme.typography.bodySmall,
                    color = CourierMuted
                )
            }
        }
    }
}

@Composable
private fun OrderAddressRow(label: String, address: String, hasPoint: Boolean, isDestination: Boolean) {
    Row(verticalAlignment = Alignment.Top) {
        Icon(
            if (isDestination) Icons.Default.LocationOn else Icons.Default.TripOrigin,
            contentDescription = null,
            tint = CourierBlue,
            modifier = Modifier.padding(top = 2.dp).size(20.dp)
        )
        Spacer(Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(label, style = MaterialTheme.typography.labelSmall, color = CourierMuted)
            Text(
                address.ifBlank { str(if (hasPoint) Strings.orderMapPoint else Strings.orderAddressMissing) },
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.SemiBold,
                color = CourierInk
            )
        }
    }
}
