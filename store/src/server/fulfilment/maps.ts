import "server-only";
import { createHash } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { type DbOrTx, schema } from "@/db/client";
import { callApi, ProviderError } from "@/server/integrations/http";
import { getIntegrationCredentials, markIntegrationResult } from "@/server/integrations/service";

/** Google Maps, called only from the server: the key is never sent to a browser. */
const TIMEOUT_MS = 8_000;
const CACHE_DAYS = 7;
const T = schema;

export class NoRouteError extends Error {}

async function apiKey(db: DbOrTx): Promise<string | null> {
  return (await getIntegrationCredentials(db, "google_maps"))?.config.apiKey ?? null;
}

/**
 * Driving distance one way in metres, or null when Google Maps is not set up. Throws NoRouteError
 * when Google answers but knows no route, and ProviderError when it does not answer.
 */
export async function roadDistance(db: DbOrTx, origin: string, destination: string): Promise<number | null> {
  const key = await apiKey(db);
  if (!key) return null;
  const cacheKey = createHash("sha256")
    .update(`${origin}|${destination}`.toLowerCase().replace(/\s+/g, " "))
    .digest("hex");
  const [hit] = await db
    .select({ metres: T.distanceCache.metres })
    .from(T.distanceCache)
    .where(and(eq(T.distanceCache.key, cacheKey), gt(T.distanceCache.expiresAt, new Date())));
  if (hit) return hit.metres;
  const metres = await lookUp(db, key, origin, destination);
  const expiresAt = new Date(Date.now() + CACHE_DAYS * 86_400_000);
  await db
    .insert(T.distanceCache)
    .values({ key: cacheKey, metres, expiresAt })
    .onConflictDoUpdate({ target: T.distanceCache.key, set: { metres, expiresAt } });
  return metres;
}

async function lookUp(db: DbOrTx, key: string, origin: string, destination: string): Promise<number> {
  try {
    const metres = await routesApi(db, key, origin, destination);
    await markIntegrationResult(db, "google_maps", null);
    return metres;
  } catch (err) {
    if (err instanceof NoRouteError) throw err;
    // Keys made before the Routes API existed often have only the older Distance Matrix API on.
    try {
      const metres = await distanceMatrix(db, key, origin, destination);
      await markIntegrationResult(db, "google_maps", null);
      return metres;
    } catch (second) {
      if (second instanceof NoRouteError) throw second;
      await markIntegrationResult(db, "google_maps", err instanceof Error ? err.message : String(err));
      throw err;
    }
  }
}

async function routesApi(db: DbOrTx, key: string, origin: string, destination: string) {
  const res = await callApi<{ routes?: { distanceMeters?: number }[]; error?: { message?: string } }>(db, {
    integration: "google_maps",
    operation: "compute_route",
    method: "POST",
    url: "https://routes.googleapis.com/directions/v2:computeRoutes",
    headers: { "x-goog-api-key": key, "x-goog-fieldmask": "routes.distanceMeters" },
    body: {
      origin: { address: origin },
      destination: { address: destination },
      travelMode: "DRIVE",
      regionCode: "ZA",
    },
    timeoutMs: TIMEOUT_MS,
  });
  if (!res.ok)
    throw new ProviderError(
      `Google Routes: ${res.data?.error?.message ?? `HTTP ${res.status}`}`,
      res.status,
      res.data,
    );
  const metres = res.data?.routes?.[0]?.distanceMeters;
  if (metres === undefined) throw new NoRouteError("No road route to this address");
  return metres;
}

async function distanceMatrix(db: DbOrTx, key: string, origin: string, destination: string) {
  const q = new URLSearchParams({
    origins: origin,
    destinations: destination,
    mode: "driving",
    units: "metric",
    region: "za",
    key,
  });
  const res = await callApi<{
    status?: string;
    error_message?: string;
    rows?: { elements?: { status?: string; distance?: { value: number } }[] }[];
  }>(db, {
    integration: "google_maps",
    operation: "distance_matrix",
    method: "GET",
    url: `https://maps.googleapis.com/maps/api/distancematrix/json?${q}`,
    timeoutMs: TIMEOUT_MS,
  });
  const element = res.data?.rows?.[0]?.elements?.[0];
  if (res.data?.status === "OK" && (element?.status === "NOT_FOUND" || element?.status === "ZERO_RESULTS"))
    throw new NoRouteError("No road route to this address");
  if (res.data?.status !== "OK" || element?.status !== "OK" || !element.distance)
    throw new ProviderError(
      `Google Distance Matrix: ${res.data?.error_message ?? res.data?.status ?? `HTTP ${res.status}`}`,
      res.status,
      res.data,
    );
  return element.distance.value;
}

export interface AddressSuggestion {
  placeId: string;
  text: string;
}

/** Address suggestions as the customer types. Empty when Google Maps is off, so they just type it. */
export async function suggestAddresses(
  db: DbOrTx,
  input: string,
  sessionToken: string,
): Promise<AddressSuggestion[]> {
  const key = await apiKey(db);
  if (!key || input.trim().length < 4) return [];
  const res = await callApi<{
    suggestions?: { placePrediction?: { placeId: string; text: { text: string } } }[];
  }>(db, {
    integration: "google_maps",
    operation: "autocomplete",
    method: "POST",
    url: "https://places.googleapis.com/v1/places:autocomplete",
    headers: { "x-goog-api-key": key },
    body: { input: input.trim(), includedRegionCodes: ["za"], sessionToken },
    timeoutMs: 4_000,
  });
  if (!res.ok) return [];
  return (res.data.suggestions ?? []).flatMap((s) =>
    s.placePrediction ? [{ placeId: s.placePrediction.placeId, text: s.placePrediction.text.text }] : [],
  );
}

export interface PlaceAddress {
  line1: string;
  suburb: string;
  city: string;
  province: string;
  postalCode: string;
}

export async function placeAddress(
  db: DbOrTx,
  placeId: string,
  sessionToken: string,
): Promise<PlaceAddress | null> {
  const key = await apiKey(db);
  if (!key || !/^[\w-]{5,300}$/.test(placeId)) return null;
  const res = await callApi<{
    addressComponents?: { longText: string; types: string[] }[];
  }>(db, {
    integration: "google_maps",
    operation: "place_details",
    method: "GET",
    url: `https://places.googleapis.com/v1/places/${placeId}?sessionToken=${encodeURIComponent(sessionToken)}`,
    headers: { "x-goog-api-key": key, "x-goog-fieldmask": "addressComponents" },
    timeoutMs: 5_000,
  });
  if (!res.ok) return null;
  const part = (...types: string[]) =>
    res.data.addressComponents?.find((c) => types.some((t) => c.types.includes(t)))?.longText ?? "";
  return {
    line1: `${part("street_number")} ${part("route")}`.trim(),
    suburb: part("sublocality", "sublocality_level_1", "neighborhood"),
    city: part("locality", "administrative_area_level_2"),
    province: part("administrative_area_level_1"),
    postalCode: part("postal_code"),
  };
}
