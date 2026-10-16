import {CourierCandidate, DispatchConfig, GeoPoint} from "./contracts";
import {calculateScore} from "./scoring-service";

const ROUTE_MATRIX_URL = "https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix";
// Keep individual requests bounded while evaluating the entire candidate set.
const ROUTING_CHUNK_SIZE = 100;

type MatrixElement = {
  originIndex?: number;
  distanceMeters?: number;
  duration?: string;
  condition?: string;
  status?: {code?: number};
};

function secondsFromGoogleDuration(value: unknown): number | null {
  const match = typeof value === "string" ? /^(\d+(?:\.\d+)?)s$/.exec(value) : null;
  return match ? Math.round(Number(match[1])) : null;
}

/** Never rank road ETAs against optimistic straight-line estimates in one search. */
export async function applyGoogleRoadMetrics(
  candidates: CourierCandidate[],
  pickup: GeoPoint,
  config: DispatchConfig
): Promise<CourierCandidate[]> {
  const apiKey = process.env.GOOGLE_ROUTES_API_KEY?.trim();
  if (!apiKey || candidates.length === 0) return candidates;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4_000);
  try {
    const chunks = Array.from({length: Math.ceil(candidates.length / ROUTING_CHUNK_SIZE)},
      (_, index) => candidates.slice(index * ROUTING_CHUNK_SIZE, (index + 1) * ROUTING_CHUNK_SIZE));
    const results = await Promise.all(chunks.map(async selected => {
      const response = await fetch(ROUTE_MATRIX_URL, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": apiKey,
          "X-Goog-FieldMask": "originIndex,destinationIndex,duration,distanceMeters,condition,status",
        },
        body: JSON.stringify({
          origins: selected.map(candidate => ({waypoint: {location: {latLng: {
            latitude: candidate.location.latitude, longitude: candidate.location.longitude,
          }}}})),
          destinations: [{waypoint: {location: {latLng: {latitude: pickup.latitude, longitude: pickup.longitude}}}}],
          travelMode: "DRIVE",
          routingPreference: "TRAFFIC_AWARE",
        }),
      });
      if (!response.ok) throw new Error(`Google Routes HTTP ${response.status}`);
      const elements = await response.json() as MatrixElement[];
      if (!Array.isArray(elements)) throw new Error("Invalid route matrix response");
      const metrics = new Map<number, {distanceMeters: number; etaSeconds: number} | null>();
      for (const element of elements) {
        // Protobuf JSON may omit zero-valued originIndex and status.code.
        const index = element.originIndex ?? 0;
        if (!Number.isInteger(index) || index < 0 || index >= selected.length ||
            metrics.has(index)) throw new Error("Invalid route matrix element");
        if (element.condition === "ROUTE_NOT_FOUND") {
          metrics.set(index, null);
          continue;
        }
        if ((element.status?.code ?? 0) !== 0) throw new Error("Route matrix element failed");
        const etaSeconds = secondsFromGoogleDuration(element.duration);
        if (element.condition !== "ROUTE_EXISTS" || !Number.isFinite(element.distanceMeters) ||
            Number(element.distanceMeters) < 0 || etaSeconds == null || !Number.isFinite(etaSeconds)) {
          throw new Error("Incomplete road metrics");
        }
        metrics.set(index, {distanceMeters: Number(element.distanceMeters), etaSeconds});
      }
      if (metrics.size !== selected.length) throw new Error("Incomplete route matrix");
      return selected.flatMap((candidate, index) => {
        const metric = metrics.get(index)!;
        if (!metric) return [];
        const refined = {...candidate, ...metric, etaSource: "GOOGLE_ROUTES" as const};
        return [{...refined, score: calculateScore(refined, config)}];
      });
    }));
    return results.flat();
  } catch (error) {
    console.warn("[DISPATCH] Google Routes request failed; using geodesic ETA", error);
    return candidates;
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}
