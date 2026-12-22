export type GeoPoint = { latitude: number; longitude: number };
export type LatLng = { lat(): number; lng(): number };
export type Position = LatLng | { lat: number; lng: number };
export type Listener = { remove(): void };
export type MapLocale = "en" | "vi";

export const HCMC_DEFAULT_CENTER: GeoPoint = {
  latitude: 10.7769,
  longitude: 106.7009,
};

export type GoogleMap = {
  getCenter(): LatLng | undefined;
  setCenter?(center: { lat: number; lng: number }): void;
  panTo?(center: { lat: number; lng: number }): void;
  setZoom?(zoom: number): void;
  getZoom?(): number | undefined;
  fitBounds?(
    bounds: unknown,
    padding?: number | { top?: number; right?: number; bottom?: number; left?: number },
  ): void;
  addListener(name: string, callback: (event: { latLng?: LatLng }) => void): Listener;
};

export type AdvancedMarker = {
  position: Position | null;
  map: GoogleMap | null;
  title?: string;
  gmpDraggable?: boolean;
  content?: HTMLElement | null;
  zIndex?: number;
  addListener(name: string, callback: () => void): Listener;
};

export type GeocoderRequest = {
  address?: string;
  location?: { lat: number; lng: number };
  placeId?: string;
  region?: string;
};

export type GeocoderResult = {
  formatted_address?: string;
  geometry?: { location?: Position };
  partial_match?: boolean;
  types?: string[];
};

export type Geocoder = {
  geocode(
    request: GeocoderRequest,
    callback?: (results: GeocoderResult[] | null, status: string) => void,
  ): Promise<{ results?: GeocoderResult[] }> | void;
};

export type AutocompletePrediction = {
  place_id?: string;
  description?: string;
  structured_formatting?: {
    main_text?: string;
    secondary_text?: string;
  };
};

export type AutocompleteService = {
  getPlacePredictions(
    request: { input: string; types?: string[] },
    callback?: (predictions: AutocompletePrediction[] | null, status: string) => void,
  ): Promise<{ predictions?: AutocompletePrediction[] }> | void;
};

export type LatLngBounds = {
  extend(point: { lat: number; lng: number }): void;
};

export type MapConstructor = new (element: HTMLElement, options: object) => GoogleMap;
export type MarkerConstructor = new (options: object) => AdvancedMarker;
export type GeocoderConstructor = new () => Geocoder;
export type AutocompleteServiceConstructor = new () => AutocompleteService;
export type LatLngBoundsConstructor = new () => LatLngBounds;

export type Maps = {
  Map?: MapConstructor;
  Geocoder?: GeocoderConstructor;
  LatLngBounds?: LatLngBoundsConstructor;
  event?: { trigger?(instance: unknown, eventName: string): void };
  marker?: { AdvancedMarkerElement: MarkerConstructor };
  places?: {
    AutocompleteService?: AutocompleteServiceConstructor;
  };
  importLibrary?(name: "maps"): Promise<{ Map: MapConstructor; LatLngBounds?: LatLngBoundsConstructor }>;
  importLibrary?(name: "marker"): Promise<{ AdvancedMarkerElement: MarkerConstructor }>;
  importLibrary?(name: "geocoding"): Promise<{ Geocoder?: GeocoderConstructor }>;
  importLibrary?(name: "places"): Promise<{ AutocompleteService?: AutocompleteServiceConstructor }>;
  importLibrary?(name: string): Promise<Record<string, unknown>>;
};

export type MapsWindow = Window & {
  google?: { maps?: Maps };
  gm_authFailure?: () => void;
};

export type MapStatus =
  | { phase: "loading" | "ready"; message: string }
  | { phase: "error"; message: string; retryable: boolean };

export type PlaceSuggestion = {
  placeId: string;
  description: string;
  mainText: string;
  secondaryText: string;
};

export type GeocodeOutcome =
  | { ok: true; point: GeoPoint; formattedAddress: string; partialMatch?: boolean }
  | { ok: false; reason: "zero_results" | "unavailable" }
  | { ok: false; reason: "rate_limited"; retryAfterSeconds?: number }
  | { ok: false; reason: "ambiguous"; suggestions: PlaceSuggestion[] };

export const MAPS_AUTH_MESSAGE =
  "Google Maps authentication failed. You can still use a street address. Check your API key configuration, billing, and access restrictions; save your draft before reloading the page.";
export const MAPS_LOAD_MESSAGE =
  "Unable to load Google Maps. You can still use a street address or retry the map.";
export const MAPS_MISSING_KEY_MESSAGE =
  "Google Maps is not configured. You can still use a street address.";

export function resolveGoogleMapsApiKey(): string {
  return (process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? "").trim();
}

export function resolveGoogleMapsMapId(): string {
  const configured = (process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID ?? "").trim();
  return configured || "DEMO_MAP_ID";
}

export function normalizeCoordinate(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}

export function isValidGeoPoint(value: unknown): value is GeoPoint {
  if (!value || typeof value !== "object") return false;
  const { latitude, longitude } = value as { latitude?: unknown; longitude?: unknown };
  return (
    typeof latitude === "number" &&
    typeof longitude === "number" &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180
  );
}

export function extractGeoPoint(position: Position | null | undefined): GeoPoint | null {
  if (!position) return null;
  const rawLat = typeof position.lat === "function" ? position.lat() : position.lat;
  const rawLng = typeof position.lng === "function" ? position.lng() : position.lng;
  const latitude = normalizeCoordinate(rawLat);
  const longitude = normalizeCoordinate(rawLng);
  return isValidGeoPoint({ latitude, longitude }) ? { latitude, longitude } : null;
}

export function googleMapsErrorMessage(
  kind: "auth" | "load" | "missing_key",
  locale: MapLocale = "en",
  context: "picker" | "place" = "picker",
): string {
  if (context === "place") {
    if (locale === "en") {
      if (kind === "auth") {
        return "Google Maps authentication failed. You can still view the address and use Directions.";
      }
      if (kind === "missing_key") {
        return "Google Maps is not configured. You can still view the address and use Directions.";
      }
      return "Unable to load Google Maps. You can still view the address, use Directions, or retry.";
    }
    if (kind === "auth") {
      return "Không thể xác thực Google Maps. Bạn vẫn có thể xem địa chỉ và dùng nút Chỉ đường.";
    }
    if (kind === "missing_key") {
      return "Google Maps chưa được cấu hình. Bạn vẫn có thể xem địa chỉ và dùng nút Chỉ đường.";
    }
    return "Không thể tải Google Maps. Bạn vẫn có thể xem địa chỉ, dùng nút Chỉ đường hoặc thử tải lại bản đồ.";
  }

  if (locale === "vi") {
    if (kind === "auth") {
      return "Xác thực Google Maps thất bại. Bạn vẫn có thể nhập địa chỉ đường.";
    }
    if (kind === "missing_key") {
      return "Google Maps chưa được cấu hình. Bạn vẫn có thể nhập địa chỉ đường.";
    }
    return "Không thể tải Google Maps. Bạn vẫn có thể nhập địa chỉ đường hoặc thử tải lại bản đồ.";
  }

  if (kind === "auth") return MAPS_AUTH_MESSAGE;
  if (kind === "missing_key") return MAPS_MISSING_KEY_MESSAGE;
  return MAPS_LOAD_MESSAGE;
}

export type GooglePinVariant = "primary" | "active" | "muted" | "draggable";

export function createGooglePinContent(
  variant: GooglePinVariant = "primary",
  doc?: Document | null,
): HTMLElement | undefined {
  const targetDoc = doc ?? (typeof document !== "undefined" ? document : null);
  if (!targetDoc || typeof targetDoc.createElement !== "function") return undefined;

  const wrapper = targetDoc.createElement("div");
  wrapper.setAttribute("data-google-pin", variant);
  wrapper.style.lineHeight = "0";
  wrapper.style.pointerEvents = "auto";
  if (variant === "draggable") {
    wrapper.style.cursor = "grab";
  }

  const svgMarkup =
    variant === "muted"
      ? [
          '<svg width="28" height="36" viewBox="0 0 28 36" fill="none" aria-hidden="true" focusable="false">',
          '<ellipse cx="14" cy="33" rx="5.5" ry="1.9" fill="#1c1917" fill-opacity="0.24" />',
          '<path d="M14 3 C8.4 3 4 7.4 4 13 C4 20.1 12.2 28.4 13.4 29.7 C13.7 30.1 14.3 30.1 14.6 29.7 C15.8 28.4 24 20.1 24 13 C24 7.4 19.6 3 14 3 Z" fill="#1c1917" stroke="#ffffff" stroke-width="2.2" stroke-linejoin="round" />',
          '<circle cx="14" cy="13" r="3.4" fill="#d6b685" />',
          "</svg>",
        ].join("")
      : [
          '<svg width="36" height="46" viewBox="0 0 36 46" fill="none" aria-hidden="true" focusable="false">',
          '<ellipse cx="18" cy="42.5" rx="7.5" ry="2.4" fill="#1c1917" fill-opacity="0.26" />',
          variant === "active"
            ? '<circle cx="18" cy="17" r="15" fill="#8b6d4b" fill-opacity="0.2" />'
            : "",
          '<path d="M18 4 C10.8 4 5 9.8 5 17 C5 26.2 15.8 36.8 17.3 38.4 C17.7 38.8 18.3 38.8 18.7 38.4 C20.2 36.8 31 26.2 31 17 C31 9.8 25.2 4 18 4 Z" fill="#8b6d4b" stroke="#ffffff" stroke-width="2.4" stroke-linejoin="round" />',
          '<circle cx="18" cy="17" r="7.2" stroke="#ffffff" stroke-opacity="0.3" stroke-width="1" />',
          '<circle cx="18" cy="17" r="4.3" fill="#faf7f2" stroke="#1c1917" stroke-opacity="0.14" stroke-width="0.8" />',
          variant === "draggable" ? '<circle cx="18" cy="17" r="1.6" fill="#1c1917" />' : "",
          "</svg>",
        ].join("");

  wrapper.innerHTML = svgMarkup;
  return wrapper;
}

export function observeElementResize(
  element: HTMLElement | null | undefined,
  onVisibleResize: (size: { width: number; height: number }) => void,
): () => void {
  if (!element || typeof ResizeObserver !== "function") return () => {};
  let lastWidth = 0;
  let lastHeight = 0;
  const observer = new ResizeObserver(entries => {
    const entry = entries[0];
    if (!entry) return;
    const width = Math.round(entry.contentRect?.width ?? 0);
    const height = Math.round(entry.contentRect?.height ?? 0);
    if (width <= 0 || height <= 0) {
      lastWidth = 0;
      lastHeight = 0;
      return;
    }
    if (width !== lastWidth || height !== lastHeight) {
      lastWidth = width;
      lastHeight = height;
      onVisibleResize({ width, height });
    }
  });
  try {
    observer.observe(element);
  } catch {
    return () => {};
  }
  return () => observer.disconnect();
}

type LoaderState = {
  pending?: Promise<Maps>;
  failedScripts: WeakSet<HTMLScriptElement>;
  authFailed: boolean;
  subscribers: Set<() => void>;
  authPrevious?: () => void;
  authHook?: () => void;
};

const loads = new WeakMap<MapsWindow, LoaderState>();

function loaderState(host: MapsWindow): LoaderState {
  let state = loads.get(host);
  if (!state) {
    state = { authFailed: false, failedScripts: new WeakSet(), subscribers: new Set() };
    loads.set(host, state);
  }
  return state;
}

export function isGoogleMapsAuthFailed(host: MapsWindow): boolean {
  return loaderState(host).authFailed;
}

export function watchGoogleMapsAuth(host: MapsWindow, callback: () => void): () => void {
  const state = loaderState(host);
  // Share the hook across consumers and preserve any pre-existing handler.
  if (!state.subscribers.size) {
    state.authPrevious = host.gm_authFailure;
    const hook = () => {
      if (host.gm_authFailure !== hook) return;
      state.authFailed = true;
      const previous = state.authPrevious;
      for (const subscriber of [...state.subscribers]) subscriber();
      previous?.();
    };
    state.authHook = hook;
    host.gm_authFailure = hook;
  }
  state.subscribers.add(callback);
  return () => {
    state.subscribers.delete(callback);
    if (!state.subscribers.size && host.gm_authFailure === state.authHook) {
      host.gm_authFailure = state.authPrevious;
    }
  };
}

export function loadGoogleMaps(host: MapsWindow, apiKey: string): Promise<Maps> {
  const state = loaderState(host);
  if (state.authFailed) return Promise.reject(new Error(MAPS_AUTH_MESSAGE));
  if (state.pending) return state.pending;
  if (host.google?.maps?.Map || host.google?.maps?.importLibrary) {
    return Promise.resolve(host.google.maps);
  }
  if (!apiKey.trim()) return Promise.reject(new Error(MAPS_MISSING_KEY_MESSAGE));

  const existing = [
    ...host.document.querySelectorAll<HTMLScriptElement>(
      'script[src^="https://maps.googleapis.com/maps/api/js"]',
    ),
  ].find(script => !state.failedScripts.has(script));
  const script = existing ?? host.document.createElement("script");
  if (!existing) {
    script.src =
      "https://maps.googleapis.com/maps/api/js?key=" +
      encodeURIComponent(apiKey) +
      "&v=weekly&libraries=marker,places";
  }
  const pending = new Promise<Maps>((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      host.clearTimeout(timer);
      script.removeEventListener("load", loaded);
      script.removeEventListener("error", failed);
      unwatch();
      if (error || !(host.google?.maps?.Map || host.google?.maps?.importLibrary)) {
        state.failedScripts.add(script);
        // Only remove our own tag, and never remove an executed SDK.
        if (!existing && !host.google?.maps) script.remove();
        reject(error ?? new Error(MAPS_LOAD_MESSAGE));
      } else {
        resolve(host.google.maps);
      }
    };
    const loaded = () => finish(state.authFailed ? new Error(MAPS_AUTH_MESSAGE) : undefined);
    const failed = () => finish(new Error(MAPS_LOAD_MESSAGE));
    const unwatch = watchGoogleMapsAuth(host, () => finish(new Error(MAPS_AUTH_MESSAGE)));
    const timer = host.setTimeout(failed, 15000);
    script.addEventListener("load", loaded);
    script.addEventListener("error", failed);
    if (!existing) {
      script.async = true;
      script.defer = true;
      host.document.head.appendChild(script);
    }
  }).finally(() => {
    if (state.pending === pending) state.pending = undefined;
  });
  state.pending = pending;
  return pending;
}

export function resolveMapConstructors(
  maps: Maps,
  host: MapsWindow,
  isCancelled: () => boolean,
  timeoutMs = 15000,
): { promise: Promise<{ Map: MapConstructor; Marker: MarkerConstructor }>; cancel: () => void } {
  let timer: number | undefined;
  let cancel = () => {};
  const deadline = new Promise<never>((_, reject) => {
    cancel = () => {
      host.clearTimeout(timer);
      reject(new Error(MAPS_LOAD_MESSAGE));
    };
    timer = host.setTimeout(cancel, timeoutMs);
  });
  const libraries = (async () => {
    const Map = maps.Map ?? (await maps.importLibrary?.("maps"))?.Map;
    if (isCancelled()) throw new Error(MAPS_LOAD_MESSAGE);
    const Marker =
      maps.marker?.AdvancedMarkerElement ??
      (await maps.importLibrary?.("marker"))?.AdvancedMarkerElement;
    if (!Map || !Marker) throw new Error(MAPS_LOAD_MESSAGE);
    return { Map, Marker };
  })();
  if (isCancelled()) cancel();
  const promise = Promise.race([libraries, deadline]).finally(() => {
    host.clearTimeout(timer);
  });
  return { promise, cancel };
}

async function resolveGeocoderConstructor(maps: Maps): Promise<GeocoderConstructor | null> {
  if (maps.Geocoder) return maps.Geocoder;
  try {
    const lib = await maps.importLibrary?.("geocoding");
    const ctor = (lib as { Geocoder?: GeocoderConstructor } | undefined)?.Geocoder;
    return typeof ctor === "function" ? ctor : null;
  } catch {
    return null;
  }
}

async function resolveAutocompleteServiceConstructor(
  maps: Maps,
): Promise<AutocompleteServiceConstructor | null> {
  if (maps.places?.AutocompleteService) return maps.places.AutocompleteService;
  try {
    const lib = await maps.importLibrary?.("places");
    const ctor = (lib as { AutocompleteService?: AutocompleteServiceConstructor } | undefined)
      ?.AutocompleteService;
    return typeof ctor === "function" ? ctor : null;
  } catch {
    return null;
  }
}

async function executeGeocode(
  geocoder: Geocoder,
  request: GeocoderRequest,
): Promise<{ results: GeocoderResult[]; status: string }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (results: GeocoderResult[] | null | undefined, status: string) => {
      if (settled) return;
      settled = true;
      resolve({ results: Array.isArray(results) ? results : [], status });
    };
    try {
      const maybePromise = geocoder.geocode(request, (results, status) => {
        finish(results, status || (results?.length ? "OK" : "ZERO_RESULTS"));
      });
      if (
        maybePromise &&
        typeof (maybePromise as Promise<{ results?: GeocoderResult[] }>).then === "function"
      ) {
        (maybePromise as Promise<{ results?: GeocoderResult[] }>).then(
          response => {
            const list = Array.isArray(response?.results) ? response.results : [];
            finish(list, list.length ? "OK" : "ZERO_RESULTS");
          },
          error => {
            if (settled) return;
            const code =
              error && typeof error === "object" && "code" in error
                ? String((error as { code?: unknown }).code)
                : "";
            if (code === "ZERO_RESULTS") {
              finish([], "ZERO_RESULTS");
            } else {
              settled = true;
              reject(error);
            }
          },
        );
      }
    } catch (error) {
      if (!settled) {
        settled = true;
        reject(error);
      }
    }
  });
}

export async function geocodeAddress(maps: Maps, address: string): Promise<GeocodeOutcome> {
  const trimmed = address.trim();
  if (!trimmed) return { ok: false, reason: "zero_results" };
  const GeocoderCtor = await resolveGeocoderConstructor(maps);
  if (!GeocoderCtor) return { ok: false, reason: "unavailable" };
  try {
    const geocoder = new GeocoderCtor();
    const { results, status } = await executeGeocode(geocoder, { address: trimmed });
    if (status === "ZERO_RESULTS" || results.length === 0) {
      return { ok: false, reason: "zero_results" };
    }
    if (status !== "OK") {
      return { ok: false, reason: "unavailable" };
    }
    const first = results[0];
    const point = extractGeoPoint(first?.geometry?.location);
    if (!point) return { ok: false, reason: "zero_results" };
    const formattedAddress =
      typeof first?.formatted_address === "string" && first.formatted_address.trim()
        ? first.formatted_address.trim()
        : trimmed;
    return {
      ok: true,
      point,
      formattedAddress,
      ...(first?.partial_match ? { partialMatch: true } : {}),
    };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

export async function geocodePlaceId(maps: Maps, placeId: string): Promise<GeocodeOutcome> {
  const trimmed = placeId.trim();
  if (!trimmed) return { ok: false, reason: "zero_results" };
  const GeocoderCtor = await resolveGeocoderConstructor(maps);
  if (!GeocoderCtor) return { ok: false, reason: "unavailable" };
  try {
    const geocoder = new GeocoderCtor();
    const { results, status } = await executeGeocode(geocoder, { placeId: trimmed });
    if (status === "ZERO_RESULTS" || results.length === 0) {
      return { ok: false, reason: "zero_results" };
    }
    if (status !== "OK") {
      return { ok: false, reason: "unavailable" };
    }
    const first = results[0];
    const point = extractGeoPoint(first?.geometry?.location);
    if (!point) return { ok: false, reason: "zero_results" };
    const formattedAddress =
      typeof first?.formatted_address === "string" && first.formatted_address.trim()
        ? first.formatted_address.trim()
        : "";
    return { ok: true, point, formattedAddress };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

export async function reverseGeocodePoint(
  maps: Maps,
  point: GeoPoint,
): Promise<string | null> {
  if (!isValidGeoPoint(point)) return null;
  const GeocoderCtor = await resolveGeocoderConstructor(maps);
  if (!GeocoderCtor) return null;
  try {
    const geocoder = new GeocoderCtor();
    const { results, status } = await executeGeocode(geocoder, {
      location: { lat: point.latitude, lng: point.longitude },
    });
    if (status !== "OK" || !results.length) return null;
    const formatted = results[0]?.formatted_address;
    return typeof formatted === "string" && formatted.trim() ? formatted.trim() : null;
  } catch {
    return null;
  }
}

export async function fetchPlaceSuggestions(
  maps: Maps,
  input: string,
): Promise<PlaceSuggestion[]> {
  const trimmed = input.trim();
  if (trimmed.length < 3) return [];
  const ServiceCtor = await resolveAutocompleteServiceConstructor(maps);
  if (!ServiceCtor) return [];
  try {
    const service = new ServiceCtor();
    const predictions = await new Promise<AutocompletePrediction[]>((resolve) => {
      let settled = false;
      const finish = (items: AutocompletePrediction[] | null | undefined, status?: string) => {
        if (settled) return;
        settled = true;
        if (status && status !== "OK" && status !== "ZERO_RESULTS") {
          resolve([]);
          return;
        }
        resolve(Array.isArray(items) ? items : []);
      };
      try {
        const maybePromise = service.getPlacePredictions({ input: trimmed }, (items, status) => {
          finish(items, status);
        });
        if (
          maybePromise &&
          typeof (maybePromise as Promise<{ predictions?: AutocompletePrediction[] }>).then ===
            "function"
        ) {
          (maybePromise as Promise<{ predictions?: AutocompletePrediction[] }>).then(
            response => finish(response?.predictions ?? [], "OK"),
            () => finish([], "ERROR"),
          );
        }
      } catch {
        finish([], "ERROR");
      }
    });

    const result: PlaceSuggestion[] = [];
    const seen = new Set<string>();
    for (const item of predictions) {
      const placeId = typeof item?.place_id === "string" ? item.place_id.trim() : "";
      const description = typeof item?.description === "string" ? item.description.trim() : "";
      if (!placeId || !description || seen.has(placeId)) continue;
      seen.add(placeId);
      const mainText = item.structured_formatting?.main_text?.trim() || description;
      const secondaryText = item.structured_formatting?.secondary_text?.trim() || "";
      result.push({ placeId, description, mainText, secondaryText });
      if (result.length >= 5) break;
    }
    return result;
  } catch {
    return [];
  }
}
