import { NextResponse, type NextRequest } from "next/server";
import { createGeocodeRateLimiter, resolveClientIp } from "@/lib/geocode-rate-limit";
import {
  VIETNAM_BBOX,
  buildPhotonSearchParams,
  parsePhotonFeatures,
  type GeocodedCandidate,
  type GeocodeProxyResponse,
} from "@/lib/leaflet-geocoder";

export const dynamic = "force-dynamic";

const UPSTREAM_TIMEOUT_MS = 6000;
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;
const USER_AGENT = "VibeSocial-SE214/1.0 (https://se214-r11-social.centralindia.cloudapp.azure.com)";

const cache = new Map<string, { expiresAt: number; payload: GeocodeProxyResponse }>();
const upstreamLimiter = createGeocodeRateLimiter({
  windowMs: 60_000,
  perClientLimit: 30,
  globalLimit: 120,
  maxTrackedClients: 500,
});

function getCached(key: string): GeocodeProxyResponse | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.payload;
}

function setCached(key: string, payload: GeocodeProxyResponse): void {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, payload });
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

async function fetchJsonWithTimeout(url: string): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "Accept-Language": "vi,en;q=0.8",
        "User-Agent": USER_AGENT,
      },
      signal: controller.signal,
      cache: "no-store",
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function cleanString(value: unknown): string {
  return typeof value === "string" ? value.normalize("NFC").trim() : "";
}

function parseNominatimList(payload: unknown): GeocodedCandidate[] {
  if (!Array.isArray(payload)) return [];
  const items: GeocodedCandidate[] = [];
  for (let i = 0; i < payload.length; i++) {
    const row = payload[i] as {
      place_id?: unknown;
      lat?: unknown;
      lon?: unknown;
      display_name?: unknown;
      name?: unknown;
      address?: {
        house_number?: unknown;
        road?: unknown;
        suburb?: unknown;
        city_district?: unknown;
        county?: unknown;
        city?: unknown;
        town?: unknown;
        state?: unknown;
        province?: unknown;
      };
    } | null;
    if (!row || typeof row !== "object") continue;
    const latitude = Number(row.lat);
    const longitude = Number(row.lon);
    const displayName = cleanString(row.display_name);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !displayName) continue;
    if (
      latitude < VIETNAM_BBOX.minLat ||
      latitude > VIETNAM_BBOX.maxLat ||
      longitude < VIETNAM_BBOX.minLon ||
      longitude > VIETNAM_BBOX.maxLon
    ) {
      continue;
    }
    const parts = displayName.split(",").map(part => part.trim()).filter(Boolean);
    const mainText = cleanString(row.name) || parts[0] || displayName;
    const secondaryText = parts.slice(1).join(", ");
    const street = cleanString(row.address?.road);
    const houseNumber = cleanString(row.address?.house_number);
    const district =
      cleanString(row.address?.city_district) ||
      cleanString(row.address?.suburb) ||
      cleanString(row.address?.county);
    const city = cleanString(row.address?.city) || cleanString(row.address?.town);
    const state = cleanString(row.address?.state) || cleanString(row.address?.province);
    items.push({
      placeId: `nom:${String(row.place_id ?? i)}:${latitude.toFixed(6)},${longitude.toFixed(6)}`,
      description: displayName,
      mainText,
      secondaryText,
      ...(street ? { street } : {}),
      ...(houseNumber ? { houseNumber } : {}),
      ...(district ? { district } : {}),
      ...(city ? { city } : {}),
      ...(state ? { state } : {}),
      point: { latitude, longitude },
    });
  }
  return items;
}

async function querySearch(query: string, limit: number): Promise<GeocodeProxyResponse | null> {
  const photonParams = buildPhotonSearchParams(query, limit);
  const photonRaw = await fetchJsonWithTimeout(`https://photon.komoot.io/api/?${photonParams.toString()}`);
  if (photonRaw !== null) {
    const items = parsePhotonFeatures(photonRaw);
    return { status: items.length > 0 ? "OK" : "ZERO_RESULTS", items };
  }

  // Fallback to Nominatim only when Photon upstream is unreachable.
  const nomParams = new URLSearchParams({
    format: "jsonv2",
    addressdetails: "1",
    countrycodes: "vn",
    limit: String(limit),
    q: query,
  });
  const nomRaw = await fetchJsonWithTimeout(`https://nominatim.openstreetmap.org/search?${nomParams.toString()}`);
  if (nomRaw !== null) {
    const items = parseNominatimList(nomRaw);
    return { status: items.length > 0 ? "OK" : "ZERO_RESULTS", items };
  }
  return null;
}

async function queryReverse(lat: number, lng: number): Promise<GeocodeProxyResponse | null> {
  const photonParams = new URLSearchParams({
    lat: String(lat),
    lon: String(lng),
    limit: "1",
  });
  const photonRaw = await fetchJsonWithTimeout(`https://photon.komoot.io/reverse?${photonParams.toString()}`);
  if (photonRaw !== null) {
    const items = parsePhotonFeatures(photonRaw);
    return { status: items.length > 0 ? "OK" : "ZERO_RESULTS", items };
  }

  const nomParams = new URLSearchParams({
    format: "jsonv2",
    addressdetails: "1",
    lat: String(lat),
    lon: String(lng),
  });
  const nomRaw = await fetchJsonWithTimeout(`https://nominatim.openstreetmap.org/reverse?${nomParams.toString()}`);
  if (nomRaw && typeof nomRaw === "object") {
    const items = parseNominatimList([nomRaw]);
    return { status: items.length > 0 ? "OK" : "ZERO_RESULTS", items };
  }
  return null;
}

function rateLimitExceeded(retryAfterSeconds: number) {
  return NextResponse.json(
    { error: "Too many geocoding requests" },
    { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } },
  );
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const mode = (searchParams.get("mode") || "search").trim().toLowerCase();
  const clientIp = resolveClientIp(request.headers);

  if (mode === "reverse") {
    const lat = Number(searchParams.get("lat"));
    const lng = Number(searchParams.get("lng"));
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return NextResponse.json({ status: "ZERO_RESULTS", items: [] }, { status: 400 });
    }
    const cacheKey = `rev:${lat.toFixed(5)},${lng.toFixed(5)}`;
    const cached = getCached(cacheKey);
    if (cached) {
      return NextResponse.json(cached, { headers: { "Cache-Control": "private, max-age=60" } });
    }
    const gate = upstreamLimiter.consume(clientIp);
    if (!gate.allowed) {
      return rateLimitExceeded(gate.retryAfterSeconds);
    }
    const result = await queryReverse(lat, lng);
    if (!result) {
      return NextResponse.json({ error: "Geocoding upstream unavailable" }, { status: 503 });
    }
    setCached(cacheKey, result);
    return NextResponse.json(result, { headers: { "Cache-Control": "private, max-age=60" } });
  }

  if (mode !== "search" && mode !== "suggest") {
    return NextResponse.json({ status: "ZERO_RESULTS", items: [] }, { status: 400 });
  }

  const rawQuery = (searchParams.get("q") || "").normalize("NFC").trim();
  if (!rawQuery || rawQuery.length > 256) {
    return NextResponse.json({ status: "ZERO_RESULTS", items: [] }, { status: 200 });
  }
  if (mode === "suggest" && rawQuery.length < 3) {
    return NextResponse.json({ status: "ZERO_RESULTS", items: [] }, { status: 200 });
  }

  const limit = 5;
  const cacheKey = `${mode}:${rawQuery.toLowerCase()}`;
  const cached = getCached(cacheKey);
  if (cached) {
    return NextResponse.json(cached, { headers: { "Cache-Control": "private, max-age=60" } });
  }

  const gate = upstreamLimiter.consume(clientIp);
  if (!gate.allowed) {
    return rateLimitExceeded(gate.retryAfterSeconds);
  }

  const result = await querySearch(rawQuery, limit);
  if (!result) {
    return NextResponse.json({ error: "Geocoding upstream unavailable" }, { status: 503 });
  }
  setCached(cacheKey, result);
  return NextResponse.json(result, { headers: { "Cache-Control": "private, max-age=60" } });
}
