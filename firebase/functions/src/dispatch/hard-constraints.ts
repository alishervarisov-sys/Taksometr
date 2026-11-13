import {DispatchConfig, GeoPoint} from "./contracts";
import {courierActiveOrderLimit} from "../courier-capacity";

export type DispatchWorkload = {activeChain?: boolean; reservedUntil?: number};

export function validLocation(value: any): value is GeoPoint & {timestamp: number} {
  return !!value && Number.isFinite(value.latitude) && Number.isFinite(value.longitude) &&
    Number.isFinite(value.timestamp) && Math.abs(value.latitude) <= 90 && Math.abs(value.longitude) <= 180;
}

/** Returns a diagnostic reason instead of a boolean so history explains exclusions. */
export function hardConstraintFailure(
  courier: any,
  order: any,
  attemptedCourierIds: Set<string>,
  activeOrders: number,
  now: number,
  config: DispatchConfig,
  workload: DispatchWorkload = {}
): string | null {
  if (courier.role !== "COURIER") return "NOT_A_COURIER";
  if (courier.selfRegistered === true && courier.onboardingStatus !== "APPROVED") return "NOT_APPROVED";
  if (courier.isBlocked === true) return "BLOCKED";
  // isOnShift is the established availability flag. isOnline currently means
  // "has an IN_PROGRESS delivery" in this project, so using it would exclude idle couriers.
  if (courier.isOnShift === false || courier.isActive === false || courier.dispatchAvailable === false) return "OFFLINE";
  if (!Number.isFinite(courier.balance) || courier.balance < 5) return "INSUFFICIENT_BALANCE";
  if (workload.activeChain) return "ACTIVE_CHAIN";
  if (Number(workload.reservedUntil || 0) > now) return "COURIER_RESERVED";
  if (attemptedCourierIds.has(courier.id)) return "ALREADY_ATTEMPTED";
  if (!validLocation(courier.lastLocation)) return "MISSING_GPS";
  if (now - courier.lastLocation.timestamp > config.maxGpsAgeSeconds * 1000) return "STALE_GPS";
  if (activeOrders >= Math.min(config.maxActiveOrdersPerCourier, courierActiveOrderLimit(courier.activeOrderLimit))) return "MAX_ACTIVE_ORDERS";
  if (order.requiredVehicleType && courier.vehicleType !== order.requiredVehicleType) return "VEHICLE_MISMATCH";
  if (Array.isArray(courier.allowedH3Cells) && order.pickupH3Cell && !courier.allowedH3Cells.includes(order.pickupH3Cell)) return "OUTSIDE_ALLOWED_ZONE";
  if (order.status !== "PENDING" || order.orderKind !== "MARKETPLACE") return "ORDER_UNAVAILABLE";
  return null;
}
