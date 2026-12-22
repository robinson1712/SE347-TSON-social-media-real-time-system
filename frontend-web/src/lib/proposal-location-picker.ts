import {
  HCMC_DEFAULT_CENTER,
  MAPS_MISSING_KEY_MESSAGE,
  createGooglePinContent,
  extractGeoPoint,
  fetchPlaceSuggestions,
  geocodeAddress as runGeocodeAddress,
  geocodePlaceId as runGeocodePlaceId,
  googleMapsErrorMessage,
  isGoogleMapsAuthFailed,
  isValidGeoPoint,
  loadGoogleMaps,
  normalizeCoordinate,
  observeElementResize,
  resolveGoogleMapsApiKey,
  resolveGoogleMapsMapId,
  resolveMapConstructors,
  reverseGeocodePoint,
  watchGoogleMapsAuth,
  type AdvancedMarker,
  type GeoPoint,
  type GeocodeOutcome,
  type GoogleMap,
  type Listener,
  type MapLocale,
  type MapStatus,
  type Maps,
  type MapsWindow,
  type PlaceSuggestion,
} from "./google-maps-loader.ts";

export type ProposalPoint = GeoPoint;
export type PickerStatus = MapStatus;
export type { GeocodeOutcome, MapLocale, PlaceSuggestion };

const PICKER_COPY = {
  vi: {
    loading: "Đang tải bản đồ Google Maps…",
    ready:
      "Nhấp lên bản đồ, tìm địa chỉ ở trên, hoặc đặt ghim ở tâm rồi kéo ghim để chỉnh vị trí.",
    pinTitle: "Vị trí đề xuất",
  },
  en: {
    loading: "Loading Google Maps…",
    ready:
      "Click the map, search an address above, or place a pin at center, then drag the pin to adjust the location.",
    pinTitle: "Proposed location",
  },
} as const;

export type ProposalLocationPickerSession = {
  ready: Promise<void>;
  setValue(point: ProposalPoint | null, options?: { pan?: boolean }): void;
  setDisabled(disabled: boolean): void;
  placeAtCenter(): void;
  geocodeAddress(address: string): Promise<GeocodeOutcome>;
  selectPrediction(placeId: string): Promise<GeocodeOutcome>;
  getSuggestions(input: string): Promise<PlaceSuggestion[]>;
  dispose(): void;
};

// The component's actual Google Maps SDK wiring lives here so node:test can drive SDK events.
export function createProposalLocationPicker({
  element,
  value,
  onChange,
  onStatus,
  onReverseGeocode,
  disabled = false,
  locale = "en",
  apiKey = resolveGoogleMapsApiKey(),
  mapId = resolveGoogleMapsMapId(),
  host = (typeof window !== "undefined" ? window : undefined) as MapsWindow,
}: {
  element: HTMLElement;
  value: ProposalPoint | null;
  onChange: (point: ProposalPoint) => void;
  onStatus: (status: PickerStatus) => void;
  onReverseGeocode?: (address: string, point: ProposalPoint) => void;
  disabled?: boolean;
  locale?: MapLocale;
  apiKey?: string;
  mapId?: string;
  host?: MapsWindow;
}): ProposalLocationPickerSession {
  const copy = locale === "vi" ? PICKER_COPY.vi : PICKER_COPY.en;
  let active = true;
  let failure: "none" | "transient" | "auth" = "none";
  let isDisabled = disabled;
  let selected: ProposalPoint | null =
    value && isValidGeoPoint(value)
      ? {
          latitude: normalizeCoordinate(value.latitude),
          longitude: normalizeCoordinate(value.longitude),
        }
      : null;
  let loadedMaps: Maps | undefined;
  let map: GoogleMap | undefined;
  let marker: AdvancedMarker | undefined;
  let cancelInitialization: (() => void) | undefined;
  let stopResizeObserver: (() => void) | undefined;
  let reverseSeq = 0;
  const listeners: Listener[] = [];

  const syncMarkerAttributes = () => {
    if (!selected || !marker || !marker.map) {
      element.removeAttribute?.("data-marker-lat");
      element.removeAttribute?.("data-marker-lng");
      return;
    }
    element.setAttribute?.("data-marker-lat", String(selected.latitude));
    element.setAttribute?.("data-marker-lng", String(selected.longitude));
  };

  const clearMap = () => {
    stopResizeObserver?.();
    stopResizeObserver = undefined;
    for (const listener of listeners.splice(0)) {
      try {
        listener.remove();
      } catch {
        /* ignore Google Maps SDK teardown errors */
      }
    }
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
    ? watchGoogleMapsAuth(host, () => fail(googleMapsErrorMessage("auth", locale, "picker"), false))
    : () => {};

  const syncMarker = (pan = false) => {
    if (!marker || !map) return;
    const position = selected ? { lat: selected.latitude, lng: selected.longitude } : null;
    marker.position = position;
    marker.map = selected ? map : null;
    marker.gmpDraggable = !isDisabled;
    syncMarkerAttributes();
    if (pan && position) {
      if (typeof map.panTo === "function") map.panTo(position);
      else map.setCenter?.(position);
      if (typeof map.setZoom === "function") {
        const currentZoom = map.getZoom?.();
        if (currentZoom === undefined || currentZoom < 16) {
          map.setZoom(16);
        }
      }
    }
  };

  const triggerReverseGeocode = (point: ProposalPoint) => {
    if (!onReverseGeocode || !loadedMaps || !active || failure !== "none") return;
    const seq = ++reverseSeq;
    const mapsRef = loadedMaps;
    void reverseGeocodePoint(mapsRef, point).then(formatted => {
      if (!active || failure !== "none" || seq !== reverseSeq || isDisabled || !formatted) return;
      onReverseGeocode(formatted, point);
    });
  };

  const choose = (point: ProposalPoint | null, options?: { pan?: boolean; reverse?: boolean }) => {
    if (!active || failure !== "none") return;
    if (isDisabled) {
      syncMarker(false);
      return;
    }
    // Only setValue commits selection; native dragging must also be reconciled.
    try {
      if (point) onChange(point);
    } finally {
      syncMarker(Boolean(options?.pan));
    }
    if (point && options?.reverse !== false) {
      triggerReverseGeocode(point);
    }
  };

  onStatus({ phase: "loading", message: copy.loading });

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
      const center = selected
        ? { lat: selected.latitude, lng: selected.longitude }
        : { lat: HCMC_DEFAULT_CENTER.latitude, lng: HCMC_DEFAULT_CENTER.longitude };
      element.replaceChildren?.();
      map = new Map(element, {
        center,
        zoom: 14,
        mapId,
        keyboardShortcuts: true,
        streetViewControl: false,
        mapTypeControl: false,
        fullscreenControl: false,
      });
      // Authentication may fail synchronously inside SDK constructors.
      if (!active || failure !== "none") {
        clearMap();
        return;
      }

      const content = createGooglePinContent("draggable", host.document);
      marker = new Marker({
        map: null,
        gmpDraggable: !isDisabled,
        title: copy.pinTitle,
        ...(content ? { content } : {}),
      });
      if (!active || failure !== "none") {
        clearMap();
        return;
      }

      syncMarker(false);
      listeners.push(
        map.addListener("click", event => choose(extractGeoPoint(event?.latLng), { reverse: true })),
      );
      listeners.push(
        marker.addListener("dragend", () => choose(extractGeoPoint(marker?.position), { reverse: true })),
      );

      stopResizeObserver = observeElementResize(element, () => {
        if (!active || failure !== "none" || !map) return;
        loadedMaps?.event?.trigger?.(map, "resize");
      });

      onStatus({ phase: "ready", message: copy.ready });
    } catch (error) {
      const authFailed = host ? isGoogleMapsAuthFailed(host) : false;
      const missingKey = error instanceof Error && error.message === MAPS_MISSING_KEY_MESSAGE;
      fail(
        authFailed
          ? googleMapsErrorMessage("auth", locale, "picker")
          : missingKey
            ? googleMapsErrorMessage("missing_key", locale, "picker")
            : googleMapsErrorMessage("load", locale, "picker"),
        !authFailed && !missingKey,
      );
    }
  })();

  return {
    ready,
    setValue(point: ProposalPoint | null, options?: { pan?: boolean }) {
      selected =
        point && isValidGeoPoint(point)
          ? {
              latitude: normalizeCoordinate(point.latitude),
              longitude: normalizeCoordinate(point.longitude),
            }
          : null;
      if (!active || failure !== "none") return;
      syncMarker(Boolean(options?.pan));
    },
    setDisabled(nextDisabled: boolean) {
      isDisabled = nextDisabled;
      if (marker) {
        marker.gmpDraggable = !isDisabled;
      }
    },
    placeAtCenter() {
      choose(extractGeoPoint(map?.getCenter()), { reverse: true });
    },
    async geocodeAddress(address: string): Promise<GeocodeOutcome> {
      if (!active || failure !== "none" || !loadedMaps) {
        return { ok: false, reason: "unavailable" };
      }
      const outcome = await runGeocodeAddress(loadedMaps, address);
      if (!active || failure !== "none" || isDisabled) {
        return outcome;
      }
      if (outcome.ok) {
        selected = outcome.point;
        syncMarker(true);
        onChange(outcome.point);
      }
      return outcome;
    },
    async selectPrediction(placeId: string): Promise<GeocodeOutcome> {
      if (!active || failure !== "none" || !loadedMaps) {
        return { ok: false, reason: "unavailable" };
      }
      const outcome = await runGeocodePlaceId(loadedMaps, placeId);
      if (!active || failure !== "none" || isDisabled) {
        return outcome;
      }
      if (outcome.ok) {
        selected = outcome.point;
        syncMarker(true);
        onChange(outcome.point);
      }
      return outcome;
    },
    async getSuggestions(input: string): Promise<PlaceSuggestion[]> {
      if (!active || failure !== "none" || !loadedMaps) return [];
      return fetchPlaceSuggestions(loadedMaps, input);
    },
    dispose() {
      active = false;
      reverseSeq++;
      cancelInitialization?.();
      unwatch();
      clearMap();
    },
  };
}
