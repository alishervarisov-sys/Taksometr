import * as assert from "assert";
import {distanceMeters, searchCells, toH3Cell} from "./h3-service";
import {hungarianAssignment} from "./hungarian-assignment-service";
import {calculateScore, sortCandidates} from "./scoring-service";
import {DEFAULT_DISPATCH_CONFIG} from "./contracts";
import {hardConstraintFailure} from "./hard-constraints";
import {applyGoogleRoadMetrics} from "./routes-api-service";

async function run(): Promise<void> {
  // One order / nearby courier: H3 identifies a candidate and geo distance stays exact.
  const pickup = {latitude: 38.5598, longitude: 68.7870};
  const cell = toH3Cell(pickup, 8);
  assert.ok(searchCells(pickup, 8, 0).includes(cell));
  assert.ok(distanceMeters(pickup, {latitude: 38.5600, longitude: 68.7870}) < 30);

  // Load and idle time must be able to beat a slightly shorter ETA.
  const loaded = {id: "loaded", name: "", phone: "", location: pickup, h3Cell: cell, distanceMeters: 500,
    etaSeconds: 180, etaSource: "GEODESIC_FALLBACK" as const, activeOrders: 2, idleTimeSeconds: 60};
  const idle = {...loaded, id: "idle", etaSeconds: 210, activeOrders: 0, idleTimeSeconds: 3600};
  const ranked = sortCandidates([{...loaded, score: calculateScore(loaded, DEFAULT_DISPATCH_CONFIG)},
    {...idle, score: calculateScore(idle, DEFAULT_DISPATCH_CONFIG)}]);
  assert.strictEqual(ranked[0].id, "idle");

  // Batch assignment must minimise the total matrix cost rather than greedily reuse a courier.
  const result = hungarianAssignment([[12, 35, 18], [25, 10, 20], [16, 22, 8]]);
  assert.deepStrictEqual(result.sort((a, b) => a.row - b.row), [
    {row: 0, column: 0}, {row: 1, column: 1}, {row: 2, column: 2},
  ]);

  const now = Date.now();
  const courier = {id: "eligible", role: "COURIER", balance: 5, isOnShift: true,
    lastLocation: {...pickup, timestamp: now}};
  const order = {status: "PENDING", orderKind: "MARKETPLACE"};
  const failure = (changes: any = {}, count = 0, workload = {}) => hardConstraintFailure(
    {...courier, ...changes}, order, new Set(), count, now, DEFAULT_DISPATCH_CONFIG, workload);
  assert.strictEqual(failure(), null);
  for (const balance of [0, 4.99, undefined, NaN, "100"]) assert.strictEqual(failure({balance}), "INSUFFICIENT_BALANCE");
  assert.strictEqual(failure({}, 0, {activeChain: true}), "ACTIVE_CHAIN");
  assert.strictEqual(failure({}, 0, {reservedUntil: now + 1}), "COURIER_RESERVED");
  assert.strictEqual(failure({}, 0, {reservedUntil: now}), null);
  assert.strictEqual(failure({activeOrderLimit: 1}, 1), "MAX_ACTIVE_ORDERS");
  assert.strictEqual(failure({activeOrderLimit: 2}, 1), null);
  assert.strictEqual(hardConstraintFailure(courier, order, new Set(), 2, now,
    {...DEFAULT_DISPATCH_CONFIG, maxActiveOrdersPerCourier: 20}), "MAX_ACTIVE_ORDERS");

  const originalFetch = globalThis.fetch;
  const originalKey = process.env.GOOGLE_ROUTES_API_KEY;
  const originalWarn = console.warn;
  process.env.GOOGLE_ROUTES_API_KEY = "test-only-no-network";
  console.warn = () => undefined;
  try {
    const four = Array.from({length: 4}, (_, index) => ({...idle, location: {...pickup, timestamp: now}, id: `courier-${index}`,
      etaSeconds: index + 1, score: index + 1}));
    globalThis.fetch = async (_url, options) => {
      const body = JSON.parse(String(options?.body));
      assert.strictEqual(body.routingPreference, "TRAFFIC_AWARE");
      assert.strictEqual(body.origins.length, 4, "Every candidate must receive road metrics");
      assert.deepStrictEqual(Object.keys(body.origins[0].waypoint.location.latLng).sort(), ["latitude", "longitude"]);
      assert.deepStrictEqual(Object.keys(body.destinations[0].waypoint.location.latLng).sort(), ["latitude", "longitude"]);
      return new Response(JSON.stringify(four.map((_, index) => ({...(index ? {originIndex: index} : {}),
        condition: "ROUTE_EXISTS", duration: `${index === 3 ? 10 : 100}s`, distanceMeters: 1000}))));
    };
    const refined = await applyGoogleRoadMetrics(four, {...pickup, address: "Pickup"} as typeof pickup, DEFAULT_DISPATCH_CONFIG);
    assert.ok(refined.every(candidate => candidate.etaSource === "GOOGLE_ROUTES"));
    assert.strictEqual(sortCandidates(refined)[0].id, "courier-3", "Fourth candidate must compete on real road ETA");

    globalThis.fetch = async () => new Response(JSON.stringify([
      {originIndex: 0, condition: "ROUTE_EXISTS", duration: "10s", distanceMeters: 1000},
    ]));
    assert.deepStrictEqual(await applyGoogleRoadMetrics(four, pickup, DEFAULT_DISPATCH_CONFIG), four,
      "A partial response must fall back for the whole search");
    globalThis.fetch = async () => new Response(JSON.stringify(four.map((_, originIndex) => ({originIndex,
      condition: "ROUTE_EXISTS", status: {code: originIndex === 1 ? 13 : 0}, duration: "10s", distanceMeters: 1000}))));
    assert.deepStrictEqual(await applyGoogleRoadMetrics(four, pickup, DEFAULT_DISPATCH_CONFIG), four);
    globalThis.fetch = async () => new Response(JSON.stringify(four.map((_, originIndex) => originIndex === 1
      ? {originIndex, condition: "ROUTE_NOT_FOUND", status: {code: 5}}
      : {originIndex, condition: "ROUTE_EXISTS", duration: "10s", distanceMeters: 1000})));
    assert.deepStrictEqual((await applyGoogleRoadMetrics(four, pickup, DEFAULT_DISPATCH_CONFIG)).map(c => c.id),
      ["courier-0", "courier-2", "courier-3"]);

    const many = Array.from({length: 101}, (_, index) => ({...four[0], id: `many-${index}`}));
    const sizes: number[] = [];
    globalThis.fetch = async (_url, options) => {
      const origins = JSON.parse(String(options?.body)).origins;
      sizes.push(origins.length);
      return new Response(JSON.stringify(origins.map((_: unknown, originIndex: number) => ({originIndex,
        condition: "ROUTE_EXISTS", duration: "100s", distanceMeters: 2000}))));
    };
    assert.strictEqual((await applyGoogleRoadMetrics(many, pickup, DEFAULT_DISPATCH_CONFIG)).length, 101);
    assert.deepStrictEqual(sizes, [100, 1]);
    globalThis.fetch = async (_url, options) => {
      const origins = JSON.parse(String(options?.body)).origins;
      if (origins.length === 1) return new Response("Unavailable", {status: 503});
      return new Response(JSON.stringify(origins.map((_: unknown, originIndex: number) => ({originIndex,
        condition: "ROUTE_EXISTS", duration: "100s", distanceMeters: 2000}))));
    };
    assert.deepStrictEqual(await applyGoogleRoadMetrics(many, pickup, DEFAULT_DISPATCH_CONFIG), many,
      "A failed chunk must not leave mixed road/geodesic metrics");
    globalThis.fetch = async () => { throw new Error("Simulated timeout"); };
    assert.deepStrictEqual(await applyGoogleRoadMetrics(four, pickup, DEFAULT_DISPATCH_CONFIG), four);
    delete process.env.GOOGLE_ROUTES_API_KEY;
    assert.deepStrictEqual(await applyGoogleRoadMetrics(four, pickup, DEFAULT_DISPATCH_CONFIG), four);
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
    if (originalKey === undefined) delete process.env.GOOGLE_ROUTES_API_KEY;
    else process.env.GOOGLE_ROUTES_API_KEY = originalKey;
  }
}

run().then(() => console.log("Smart Dispatch algorithm, eligibility and road ETA checks passed"))
  .catch(error => { console.error(error); process.exitCode = 1; });
