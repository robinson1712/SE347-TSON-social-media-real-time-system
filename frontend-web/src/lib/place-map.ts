import {
  MAPS_MISSING_KEY_MESSAGE,
  createGooglePinContent,
  googleMapsErrorMessage,
  isGoogleMapsAuthFailed,
  isValidGeoPoint,
  loadGoogleMaps,
  normalizeCoordinate,
  observeElementResize,
  resolveGoogleMapsApiKey,
  resolveGoogleMapsMapId,
  resolveMapConstructors,
  watchGoogleMapsAuth,
  type AdvancedMarker,
  type GeoPoint,
  type GoogleMap,
  type Listener,
  type MapLocale,
  type MapStatus,
  type Maps,
  type MapsWindow,
  type MarkerConstructor,
} from "./google-maps-loader.ts";

export type { GeoPoint, MapLocale, MapStatus } from "./google-maps-loader.ts";

export interface MultiSpotEntry {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  category?: string;
  score?: number | null;
}

const PLACE_MAP_COPY = {
  vi: {
    loading: "Đang tải bản đồ Google Maps…",
    ready: "Đã hiển thị ghim vị trí trên Google Maps.",
  },
  en: {
    loading: "Loading Google Maps…",
    ready: "Place location pin displayed on Google Maps.",
  },
} as const;

export function createPlaceMap({
  element,
  point,
  title,
  locale = "vi",
  onStatus,
  apiKey = resolveGoogleMapsApiKey(),
  mapId = resolveGoogleMapsMapId(),
  host = (typeof window !== "undefined" ? window : undefined) as MapsWindow,
}: {
  element: HTMLElement;
  point: GeoPoint;
  title: string;
  locale?: MapLocale;
  onStatus: (status: MapStatus) => void;
  apiKey?: string;
  mapId?: string;
  host?: MapsWindow;
}) {
  const copy = locale === "en" ? PLACE_MAP_COPY.en : PLACE_MAP_COPY.vi;
  let active = true;
  let failure: "none" | "transient" | "auth" = "none";
  let currentPoint: GeoPoint = {
    latitude: normalizeCoordinate(point.latitude),
    longitude: normalizeCoordinate(point.longitude),
  };
  let currentTitle = title;
  let loadedMaps: Maps | undefined;
  let map: GoogleMap | undefined;
  let marker: AdvancedMarker | undefined;
  let cancelInitialization: (() => void) | undefined;
  let stopResizeObserver: (() => void) | undefined;

  const syncMarkerAttributes = () => {
    if (!marker) {
      element.removeAttribute?.("data-marker-lat");
      element.removeAttribute?.("data-marker-lng");
      return;
    }
    element.setAttribute?.("data-marker-lat", String(currentPoint.latitude));
    element.setAttribute?.("data-marker-lng", String(currentPoint.longitude));
  };

  const clearMap = () => {
    stopResizeObserver?.();
    stopResizeObserver = undefined;
    if (marker) {
      try {
        marker.map = null;
      } catch {
        /* ignore Google Maps SDK teardown errors */
      }
    }
    marker = undefined;
    map = undefined;
    loadedMaps = undefined;
    syncMarkerAttributes();
  };

  const fail = (message: string, retryable = true) => {
    const next = retryable ? "transient" : "auth";
    if (!active || failure === "auth" || failure === next) return;
    failure = next;
    cancelInitialization?.();
    clearMap();
    onStatus({ phase: "error", message, retryable });
  };

  const unwatch = host
    ? watchGoogleMapsAuth(host, () => fail(googleMapsErrorMessage("auth", locale, "place"), false))
    : () => {};

  onStatus({ phase: "loading", message: copy.loading });

  const ready = (async () => {
    try {
      if (!host) throw new Error("Interactive map requires a browser environment.");
      if (!isValidGeoPoint(currentPoint)) {
        throw new Error("Invalid place coordinates.");
      }
      const maps = await loadGoogleMaps(host, apiKey);
      if (!active || failure !== "none") return;
      loadedMaps = maps;
      const resolution = resolveMapConstructors(maps, host, () => !active || failure !== "none");
      cancelInitialization = resolution.cancel;
      let constructors;
      try {
        constructors = await resolution.promise;
      } finally {
        cancelInitialization = undefined;
      }
      if (!active || failure !== "none") return;

      const { Map, Marker } = constructors;
      const position = { lat: currentPoint.latitude, lng: currentPoint.longitude };
      element.replaceChildren?.();
      map = new Map(element, {
        center: position,
        zoom: 15,
        mapId,
        keyboardShortcuts: true,
        streetViewControl: false,
        mapTypeControl: false,
        fullscreenControl: false,
      });
      if (!active || failure !== "none") {
        clearMap();
        return;
      }

      const content = createGooglePinContent("primary", host.document);
      marker = new Marker({
        map,
        position,
        gmpDraggable: false,
        title: currentTitle,
        ...(content ? { content } : {}),
      });
      if (!active || failure !== "none") {
        clearMap();
        return;
      }
      syncMarkerAttributes();

      stopResizeObserver = observeElementResize(element, () => {
        if (!active || failure !== "none" || !map) return;
        loadedMaps?.event?.trigger?.(map, "resize");
        map.setCenter?.({ lat: currentPoint.latitude, lng: currentPoint.longitude });
      });

      onStatus({ phase: "ready", message: copy.ready });
    } catch (error) {
      const authFailed = host ? isGoogleMapsAuthFailed(host) : false;
      const missingKey = error instanceof Error && error.message === MAPS_MISSING_KEY_MESSAGE;
      fail(
        authFailed
          ? googleMapsErrorMessage("auth", locale, "place")
          : missingKey
            ? googleMapsErrorMessage("missing_key", locale, "place")
            : googleMapsErrorMessage("load", locale, "place"),
        !authFailed && !missingKey,
      );
    }
  })();

  return {
    ready,
    update(nextPoint: GeoPoint, nextTitle: string) {
      if (!isValidGeoPoint(nextPoint)) return;
      const normalizedPoint: GeoPoint = {
        latitude: normalizeCoordinate(nextPoint.latitude),
        longitude: normalizeCoordinate(nextPoint.longitude),
      };
      const samePosition =
        currentPoint.latitude === normalizedPoint.latitude &&
        currentPoint.longitude === normalizedPoint.longitude;
      const sameTitle = currentTitle === nextTitle;
      currentPoint = normalizedPoint;
      currentTitle = nextTitle;
      if (!map || !marker || !active || failure !== "none") return;

      if (!samePosition) {
        const position = { lat: currentPoint.latitude, lng: currentPoint.longitude };
        if (typeof map.panTo === "function") map.panTo(position);
        else map.setCenter?.(position);
        marker.position = position;
        syncMarkerAttributes();
      }
      if (!sameTitle) {
        marker.title = currentTitle;
      }
    },
    dispose() {
      active = false;
      cancelInitialization?.();
      unwatch();
      clearMap();
    },
  };
}

function formatSpotTitle(spot: MultiSpotEntry): string {
  const base = spot.name.trim() || spot.id;
  if (typeof spot.score === "number" && Number.isFinite(spot.score)) {
    return `${base} (${spot.score.toFixed(1)}/5)`;
  }
  return base;
}

function coordinateFingerprint(spots: readonly MultiSpotEntry[]): string {
  return spots.map(s => `${s.id}:${s.latitude}:${s.longitude}`).join("|");
}

function filterValidSpots(spots: readonly MultiSpotEntry[]): MultiSpotEntry[] {
  const seen = new Set<string>();
  const valid: MultiSpotEntry[] = [];
  for (const spot of spots) {
    if (!spot?.id || seen.has(spot.id)) continue;
    if (!isValidGeoPoint({ latitude: spot.latitude, longitude: spot.longitude })) continue;
    seen.add(spot.id);
    valid.push({
      ...spot,
      latitude: normalizeCoordinate(spot.latitude),
      longitude: normalizeCoordinate(spot.longitude),
    });
  }
  return valid;
}

export function createGoogleMultiSpotsMap({
  element,
  spots,
  activePlaceId,
  onSelectSpot,
  onStatus,
  apiKey = resolveGoogleMapsApiKey(),
  mapId = resolveGoogleMapsMapId(),
  locale = "vi",
  host = (typeof window !== "undefined" ? window : undefined) as MapsWindow,
}: {
  element: HTMLElement;
  spots: readonly MultiSpotEntry[];
  activePlaceId: string | null;
  onSelectSpot: (id: string) => void;
  onStatus?: (status: MapStatus) => void;
  apiKey?: string;
  mapId?: string;
  locale?: MapLocale;
  host?: MapsWindow;
}) {
  let active = true;
  let failure: "none" | "transient" | "auth" = "none";
  let currentSpots = filterValidSpots(spots);
  let currentActiveId: string | null =
    currentSpots.find(s => s.id === activePlaceId)?.id ?? currentSpots[0]?.id ?? null;
  let lastCoordKey = coordinateFingerprint(currentSpots);
  let loadedMaps: Maps | undefined;
  let map: GoogleMap | undefined;
  let MarkerCtor: MarkerConstructor | undefined;
  let cancelInitialization: (() => void) | undefined;
  let stopResizeObserver: (() => void) | undefined;

  const markerMap = new Map<
    string,
    { spot: MultiSpotEntry; marker: AdvancedMarker; listener: Listener; isActive: boolean }
  >();

  const fitMapToSpots = (targetSpots: readonly MultiSpotEntry[]) => {
    if (!map || !targetSpots.length) return;
    if (targetSpots.length === 1) {
      const only = targetSpots[0];
      map.setCenter?.({ lat: only.latitude, lng: only.longitude });
      map.setZoom?.(14);
      return;
    }
    const BoundsCtor = loadedMaps?.LatLngBounds;
    if (BoundsCtor && typeof map.fitBounds === "function") {
      const bounds = new BoundsCtor();
      for (const spot of targetSpots) {
        bounds.extend({ lat: spot.latitude, lng: spot.longitude });
      }
      map.fitBounds(bounds, 28);
      return;
    }
    const focused = targetSpots.find(s => s.id === currentActiveId) ?? targetSpots[0];
    if (focused) {
      map.setCenter?.({ lat: focused.latitude, lng: focused.longitude });
    }
  };

  const applyMarkersInPlace = (nextSpots: readonly MultiSpotEntry[], shouldRefit: boolean) => {
    if (!map || !MarkerCtor || !active || failure !== "none") return;
    const nextIds = new Set(nextSpots.map(s => s.id));

    for (const [id, entry] of markerMap.entries()) {
      if (!nextIds.has(id)) {
        entry.listener.remove();
        entry.marker.map = null;
        markerMap.delete(id);
      }
    }

    for (const spot of nextSpots) {
      const isSelected = spot.id === currentActiveId;
      const existing = markerMap.get(spot.id);
      const nextTitle = formatSpotTitle(spot);
      const position = { lat: spot.latitude, lng: spot.longitude };

      if (!existing) {
        const content = createGooglePinContent(isSelected ? "active" : "muted", host?.document);
        const marker = new MarkerCtor({
          map,
          position,
          gmpDraggable: false,
          title: nextTitle,
          zIndex: isSelected ? 500 : 100,
          ...(content ? { content } : {}),
        });
        const spotId = spot.id;
        const listener = marker.addListener("click", () => {
          if (!active || failure !== "none") return;
          onSelectSpot(spotId);
        });
        markerMap.set(spot.id, { spot, marker, listener, isActive: isSelected });
      } else {
        const posChanged =
          existing.spot.latitude !== spot.latitude || existing.spot.longitude !== spot.longitude;
        if (posChanged) {
          existing.marker.position = position;
        }
        if (existing.marker.title !== nextTitle) {
          existing.marker.title = nextTitle;
        }
        if (existing.isActive !== isSelected) {
          existing.marker.zIndex = isSelected ? 500 : 100;
          const content = createGooglePinContent(isSelected ? "active" : "muted", host?.document);
          if (content) existing.marker.content = content;
          existing.isActive = isSelected;
        }
        existing.spot = spot;
      }
    }

    if (shouldRefit) {
      fitMapToSpots(nextSpots);
    }
  };

  const clearMap = () => {
    stopResizeObserver?.();
    stopResizeObserver = undefined;
    for (const entry of markerMap.values()) {
      try {
        entry.listener.remove();
        entry.marker.map = null;
      } catch {
        /* ignore Google Maps SDK teardown errors */
      }
    }
    markerMap.clear();
    map = undefined;
    MarkerCtor = undefined;
    loadedMaps = undefined;
  };

  const fail = (message: string, retryable = true) => {
    const next = retryable ? "transient" : "auth";
    if (!active || failure === "auth" || failure === next) return;
    failure = next;
    cancelInitialization?.();
    clearMap();
    onStatus?.({ phase: "error", message, retryable });
  };

  const unwatch = host
    ? watchGoogleMapsAuth(host, () => fail(googleMapsErrorMessage("auth", locale, "place"), false))
    : () => {};

  if (currentSpots.length === 0) {
    return {
      ready: Promise.resolve(),
      syncSpots(nextSpots: readonly MultiSpotEntry[]) {
        currentSpots = filterValidSpots(nextSpots);
        if (!currentSpots.some(s => s.id === currentActiveId)) {
          currentActiveId = currentSpots[0]?.id ?? null;
        }
      },
      setActive(nextActiveId: string | null) {
        currentActiveId =
          currentSpots.find(s => s.id === nextActiveId)?.id ?? currentSpots[0]?.id ?? null;
      },
      dispose() {
        active = false;
        unwatch();
        clearMap();
      },
    };
  }

  onStatus?.({
    phase: "loading",
    message: locale === "en" ? "Loading Google Maps…" : "Đang tải bản đồ Google Maps…",
  });

  const ready = (async () => {
    try {
      if (!host) throw new Error("Interactive map requires a browser environment.");
      const maps = await loadGoogleMaps(host, apiKey);
      if (!active || failure !== "none") return;
      loadedMaps = maps;
      const resolution = resolveMapConstructors(maps, host, () => !active || failure !== "none");
      cancelInitialization = resolution.cancel;
      let constructors;
      try {
        constructors = await resolution.promise;
      } finally {
        cancelInitialization = undefined;
      }
      if (!active || failure !== "none") return;

      const { Map, Marker } = constructors;
      MarkerCtor = Marker;
      const initialSpot =
        currentSpots.find(s => s.id === currentActiveId) ?? currentSpots[0];
      element.replaceChildren?.();
      map = new Map(element, {
        center: { lat: initialSpot.latitude, lng: initialSpot.longitude },
        zoom: 13,
        mapId,
        keyboardShortcuts: true,
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: false,
      });
      if (!active || failure !== "none") {
        clearMap();
        return;
      }

      lastCoordKey = coordinateFingerprint(currentSpots);
      applyMarkersInPlace(currentSpots, currentSpots.length > 1);

      stopResizeObserver = observeElementResize(element, () => {
        if (!active || failure !== "none" || !map) return;
        loadedMaps?.event?.trigger?.(map, "resize");
        const focused =
          currentSpots.find(s => s.id === currentActiveId) ?? currentSpots[0] ?? null;
        if (currentSpots.length > 1) {
          fitMapToSpots(currentSpots);
        } else if (focused) {
          map.setCenter?.({ lat: focused.latitude, lng: focused.longitude });
        }
      });

      onStatus?.({
        phase: "ready",
        message: locale === "en" ? "Google Maps ready." : "Bản đồ Google Maps đã sẵn sàng.",
      });
    } catch (error) {
      const authFailed = host ? isGoogleMapsAuthFailed(host) : false;
      const missingKey = error instanceof Error && error.message === MAPS_MISSING_KEY_MESSAGE;
      fail(
        authFailed
          ? googleMapsErrorMessage("auth", locale, "place")
          : missingKey
            ? googleMapsErrorMessage("missing_key", locale, "place")
            : googleMapsErrorMessage("load", locale, "place"),
        !authFailed && !missingKey,
      );
    }
  })();

  return {
    ready,
    syncSpots(nextSpots: readonly MultiSpotEntry[]) {
      currentSpots = filterValidSpots(nextSpots);
      if (!currentSpots.some(s => s.id === currentActiveId)) {
        currentActiveId = currentSpots[0]?.id ?? null;
      }
      const nextCoordKey = coordinateFingerprint(currentSpots);
      const coordsChanged = nextCoordKey !== lastCoordKey;
      lastCoordKey = nextCoordKey;
      if (!active || failure !== "none" || !map || !MarkerCtor) return;
      applyMarkersInPlace(currentSpots, coordsChanged);
    },
    setActive(nextActiveId: string | null) {
      const target =
        currentSpots.find(s => s.id === nextActiveId) ?? currentSpots[0] ?? null;
      const resolvedId = target?.id ?? null;
      if (resolvedId === currentActiveId) return;
      currentActiveId = resolvedId;
      if (!active || failure !== "none" || !map || !target) return;

      for (const entry of markerMap.values()) {
        const isSelected = entry.spot.id === currentActiveId;
        if (entry.isActive !== isSelected) {
          entry.marker.zIndex = isSelected ? 500 : 100;
          const content = createGooglePinContent(isSelected ? "active" : "muted", host?.document);
          if (content) entry.marker.content = content;
          entry.isActive = isSelected;
        }
      }
      const pos = { lat: target.latitude, lng: target.longitude };
      if (typeof map.panTo === "function") map.panTo(pos);
      else map.setCenter?.(pos);
    },
    dispose() {
      active = false;
      cancelInitialization?.();
      unwatch();
      clearMap();
    },
  };
}
