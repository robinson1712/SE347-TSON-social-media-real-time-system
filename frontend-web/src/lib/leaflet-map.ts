import type * as LeafletNamespace from "leaflet";

export type GeoPoint = {
  latitude: number;
  longitude: number;
};

export type MapStatus =
  | { phase: "loading" | "ready"; message: string }
  | { phase: "error"; message: string; retryable: boolean };

export type EditorialPinVariant = "primary" | "active" | "muted" | "draggable";

export const DEFAULT_MAP_TILE_URL =
  "https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png";
export const DEFAULT_MAP_TILE_SUBDOMAINS = "abc";
export const DEFAULT_MAP_TILE_MAX_ZOOM = 19;
export const DEFAULT_MAP_TILE_ATTRIBUTION =
  '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> · <a href="https://www.hotosm.org/" target="_blank" rel="noopener noreferrer">Humanitarian OpenStreetMap Team</a>';

// Legacy exported aliases retained for existing callers/tests.
export const CARTO_VOYAGER_TILE_URL = DEFAULT_MAP_TILE_URL;
export const CARTO_VOYAGER_SUBDOMAINS = DEFAULT_MAP_TILE_SUBDOMAINS;
export const CARTO_VOYAGER_MAX_ZOOM = DEFAULT_MAP_TILE_MAX_ZOOM;
export const CARTO_VOYAGER_ATTRIBUTION = DEFAULT_MAP_TILE_ATTRIBUTION;

export const HCMC_DEFAULT_CENTER: GeoPoint = {
  latitude: 10.7769,
  longitude: 106.7009,
};

export type LeafletLatLngLike = {
  lat: number;
  lng: number;
};

export type LeafletMouseEventLike = {
  latlng?: LeafletLatLngLike;
};

export type LeafletTileLayerLike = {
  addTo(map: LeafletMapLike): LeafletTileLayerLike;
  on?(type: string, fn: () => void): LeafletTileLayerLike;
  off?(type: string, fn?: () => void): LeafletTileLayerLike;
};

export type LeafletMarkerLike = {
  addTo(map: LeafletMapLike): LeafletMarkerLike;
  remove(): LeafletMarkerLike;
  setLatLng(latlng: [number, number]): LeafletMarkerLike;
  getLatLng(): LeafletLatLngLike;
  setIcon?(icon: unknown): LeafletMarkerLike;
  setZIndexOffset?(offset: number): LeafletMarkerLike;
  bindPopup?(
    content: string,
    options?: {
      closeButton?: boolean;
      offset?: [number, number];
      className?: string;
    },
  ): LeafletMarkerLike;
  setPopupContent?(content: string): LeafletMarkerLike;
  bindTooltip?(
    content: string,
    options?: {
      direction?: "top" | "bottom" | "left" | "right" | "center" | "auto";
      offset?: [number, number];
      className?: string;
      opacity?: number;
    },
  ): LeafletMarkerLike;
  setTooltipContent?(content: string): LeafletMarkerLike;
  on(type: string, fn: (event?: LeafletMouseEventLike) => void): LeafletMarkerLike;
  off(type: string, fn?: (event?: LeafletMouseEventLike) => void): LeafletMarkerLike;
  dragging?: {
    enable(): void;
    disable(): void;
  };
};

export type LeafletMapLike = {
  setView(
    center: [number, number],
    zoom?: number,
    options?: { animate?: boolean; duration?: number },
  ): LeafletMapLike;
  flyTo?(
    latlng: [number, number],
    zoom?: number,
    options?: { animate?: boolean; duration?: number },
  ): LeafletMapLike;
  panTo?(
    latlng: [number, number],
    options?: { animate?: boolean; duration?: number },
  ): LeafletMapLike;
  fitBounds?(
    bounds: [number, number][],
    options?: { padding?: [number, number]; maxZoom?: number; animate?: boolean },
  ): LeafletMapLike;
  getCenter(): LeafletLatLngLike;
  getZoom?(): number;
  invalidateSize?(options?: boolean): LeafletMapLike;
  on(type: string, fn: (event: LeafletMouseEventLike) => void): LeafletMapLike;
  off(type: string, fn?: (event: LeafletMouseEventLike) => void): LeafletMapLike;
  remove(): LeafletMapLike;
};

export type LeafletModuleLike = {
  map(
    element: HTMLElement,
    options?: {
      center?: [number, number];
      zoom?: number;
      zoomControl?: boolean;
      attributionControl?: boolean;
      scrollWheelZoom?: boolean;
      keyboard?: boolean;
    },
  ): LeafletMapLike;
  tileLayer(
    urlTemplate: string,
    options?: {
      subdomains?: string | string[];
      maxZoom?: number;
      attribution?: string;
      detectRetina?: boolean;
    },
  ): LeafletTileLayerLike;
  divIcon(options: {
    html: string;
    className: string;
    iconSize: [number, number];
    iconAnchor: [number, number];
    popupAnchor?: [number, number];
    tooltipAnchor?: [number, number];
  }): unknown;
  marker(
    latlng: [number, number],
    options?: {
      icon?: unknown;
      draggable?: boolean;
      title?: string;
      alt?: string;
      keyboard?: boolean;
      zIndexOffset?: number;
    },
  ): LeafletMarkerLike;
};

export type LeafletLoader = () => Promise<LeafletModuleLike>;

const LEAFLET_THEME_STYLE_ID = "vibesocial-leaflet-theme";

const LEAFLET_THEME_CSS = `
.vs-leaflet-map {
  background-color: var(--map-land, #ebe8e2);
  font-family: var(--font-bento-sans, system-ui, -apple-system, sans-serif);
}
.vs-leaflet-map.leaflet-container {
  background: var(--map-land, #ebe8e2);
  font-family: var(--font-bento-sans, system-ui, -apple-system, sans-serif);
  color: var(--text-main, #1c1917);
  outline: none;
}
.vs-leaflet-map.leaflet-container:focus-visible {
  outline: 2px solid var(--accent, #8b6d4b);
  outline-offset: -2px;
}
.vs-leaflet-pin {
  background: transparent !important;
  border: 0 !important;
}
.vs-leaflet-pin:focus-visible {
  outline: 2px solid var(--accent, #8b6d4b);
  outline-offset: 2px;
  border-radius: 9999px;
}
.vs-leaflet-pin-svg {
  display: block;
  overflow: visible;
  filter: drop-shadow(0 3px 6px rgba(28, 25, 23, 0.22));
  transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1);
}
.vs-leaflet-pin:hover .vs-leaflet-pin-svg,
.vs-leaflet-pin:focus-visible .vs-leaflet-pin-svg {
  transform: translateY(-2px) scale(1.04);
}
.vs-leaflet-pin--draggable {
  cursor: grab;
}
.vs-leaflet-pin--draggable:active {
  cursor: grabbing;
}
.vs-leaflet-map .leaflet-control-zoom {
  border: 1px solid var(--border-subtle, rgba(23, 22, 20, 0.12)) !important;
  border-radius: 12px !important;
  overflow: hidden;
  box-shadow: 0 6px 18px -8px rgba(28, 25, 23, 0.24) !important;
  margin: 10px !important;
}
.vs-leaflet-map .leaflet-control-zoom a {
  width: 32px !important;
  height: 32px !important;
  line-height: 30px !important;
  background-color: var(--surface-solid, #ffffff) !important;
  color: var(--text-main, #1c1917) !important;
  border-color: var(--border-subtle, rgba(23, 22, 20, 0.09)) !important;
  font-size: 15px !important;
  font-weight: 600;
  transition: background-color 0.16s cubic-bezier(0.22, 1, 0.36, 1), color 0.16s cubic-bezier(0.22, 1, 0.36, 1);
}
.vs-leaflet-map .leaflet-control-zoom a:hover {
  background-color: var(--surface-raised, #f7f5f1) !important;
  color: var(--accent-ink, #70532c) !important;
}
.vs-leaflet-map .leaflet-control-zoom a:focus-visible {
  outline: 2px solid var(--accent, #8b6d4b);
  outline-offset: -2px;
}
.vs-leaflet-map .leaflet-control-attribution {
  background: var(--surface-glass-strong, rgba(252, 251, 249, 0.92)) !important;
  color: var(--text-sub, #5c5852) !important;
  font-size: 10.5px !important;
  line-height: 1.35 !important;
  padding: 2px 8px !important;
  border-top-left-radius: 10px;
  border-top: 1px solid var(--border-subtle, rgba(23, 22, 20, 0.09));
  border-left: 1px solid var(--border-subtle, rgba(23, 22, 20, 0.09));
}
.vs-leaflet-map .leaflet-control-attribution a {
  color: var(--accent-ink, #70532c) !important;
  text-decoration: none;
}
.vs-leaflet-map .leaflet-control-attribution a:hover {
  text-decoration: underline;
}
.vs-leaflet-popup .leaflet-popup-content-wrapper {
  background: var(--surface-solid, #ffffff);
  color: var(--text-main, #1c1917);
  border: 1px solid var(--border-subtle, rgba(23, 22, 20, 0.1));
  border-radius: 12px;
  box-shadow: 0 12px 28px -12px rgba(28, 25, 23, 0.28);
  padding: 0;
}
.vs-leaflet-popup .leaflet-popup-content {
  margin: 10px 12px;
  font-family: var(--font-bento-sans, system-ui, -apple-system, sans-serif);
  font-size: 12.5px;
  line-height: 1.4;
}
.vs-leaflet-popup .leaflet-popup-tip {
  background: var(--surface-solid, #ffffff);
  border: 1px solid var(--border-subtle, rgba(23, 22, 20, 0.1));
}
.vs-leaflet-tooltip {
  background: var(--surface-solid, #ffffff) !important;
  color: var(--text-main, #1c1917) !important;
  border: 1px solid var(--border-subtle, rgba(23, 22, 20, 0.12)) !important;
  border-radius: 10px !important;
  box-shadow: 0 8px 20px -10px rgba(28, 25, 23, 0.26) !important;
  font-family: var(--font-bento-sans, system-ui, -apple-system, sans-serif);
  font-size: 12px;
  font-weight: 600;
  padding: 4px 9px !important;
}
.vs-leaflet-tooltip::before {
  border-top-color: var(--surface-solid, #ffffff) !important;
}
@media (prefers-reduced-motion: reduce) {
  .vs-leaflet-pin-svg,
  .vs-leaflet-map .leaflet-control-zoom a {
    transition: none !important;
  }
  .vs-leaflet-pin:hover .vs-leaflet-pin-svg,
  .vs-leaflet-pin:focus-visible .vs-leaflet-pin-svg {
    transform: none !important;
  }
}
`;

let cachedLeafletPromise: Promise<LeafletModuleLike> | null = null;

export function escapeMapHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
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

export function geoPointFromLatLng(latlng: LeafletLatLngLike | null | undefined): GeoPoint | null {
  if (!latlng) return null;
  const candidate = {
    latitude: normalizeCoordinate(latlng.lat),
    longitude: normalizeCoordinate(latlng.lng),
  };
  return isValidGeoPoint(candidate) ? candidate : null;
}

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function ensureLeafletThemeStyles(doc?: Document | null): void {
  const targetDoc = doc ?? (typeof document !== "undefined" ? document : null);
  if (!targetDoc?.head || typeof targetDoc.getElementById !== "function") return;
  if (targetDoc.getElementById(LEAFLET_THEME_STYLE_ID)) return;
  const style = targetDoc.createElement("style");
  style.id = LEAFLET_THEME_STYLE_ID;
  style.textContent = LEAFLET_THEME_CSS;
  targetDoc.head.appendChild(style);
}

export function createEditorialPinMarkup(variant: EditorialPinVariant = "primary"): string {
  if (variant === "muted") {
    return [
      '<svg class="vs-leaflet-pin-svg" width="28" height="36" viewBox="0 0 28 36" fill="none" aria-hidden="true" focusable="false">',
      '<ellipse cx="14" cy="33" rx="5.5" ry="1.9" fill="#1c1917" fill-opacity="0.22" />',
      '<path d="M14 3 C8.4 3 4 7.4 4 13 C4 20.1 12.2 28.4 13.4 29.7 C13.7 30.1 14.3 30.1 14.6 29.7 C15.8 28.4 24 20.1 24 13 C24 7.4 19.6 3 14 3 Z" fill="#1c1917" stroke="#ffffff" stroke-width="2.2" stroke-linejoin="round" />',
      '<circle cx="14" cy="13" r="3.4" fill="#d6b685" />',
      "</svg>",
    ].join("");
  }

  const isActive = variant === "active";
  const isDraggable = variant === "draggable";
  return [
    '<svg class="vs-leaflet-pin-svg" width="36" height="46" viewBox="0 0 36 46" fill="none" aria-hidden="true" focusable="false">',
    '<ellipse cx="18" cy="42.5" rx="7.5" ry="2.4" fill="#1c1917" fill-opacity="0.24" />',
    isActive
      ? '<circle cx="18" cy="17" r="15" fill="#8b6d4b" fill-opacity="0.18" />'
      : "",
    '<path d="M18 4 C10.8 4 5 9.8 5 17 C5 26.2 15.8 36.8 17.3 38.4 C17.7 38.8 18.3 38.8 18.7 38.4 C20.2 36.8 31 26.2 31 17 C31 9.8 25.2 4 18 4 Z" fill="#8b6d4b" stroke="#ffffff" stroke-width="2.4" stroke-linejoin="round" />',
    '<circle cx="18" cy="17" r="7.2" stroke="#ffffff" stroke-opacity="0.3" stroke-width="1" />',
    '<circle cx="18" cy="17" r="4.3" fill="#faf7f2" stroke="#1c1917" stroke-opacity="0.14" stroke-width="0.8" />',
    isDraggable ? '<circle cx="18" cy="17" r="1.6" fill="#1c1917" />' : "",
    "</svg>",
  ].join("");
}

export function createEditorialPinIcon(
  L: LeafletModuleLike,
  variant: EditorialPinVariant = "primary",
): unknown {
  const isMuted = variant === "muted";
  return L.divIcon({
    html: createEditorialPinMarkup(variant),
    className: `vs-leaflet-pin vs-leaflet-pin--${variant}`,
    iconSize: isMuted ? [28, 36] : [36, 46],
    iconAnchor: isMuted ? [14, 33] : [18, 43],
    popupAnchor: isMuted ? [0, -30] : [0, -39],
    tooltipAnchor: isMuted ? [0, -28] : [0, -36],
  });
}

export function createVoyagerTileLayer(L: LeafletModuleLike): LeafletTileLayerLike {
  return L.tileLayer(CARTO_VOYAGER_TILE_URL, {
    subdomains: CARTO_VOYAGER_SUBDOMAINS,
    maxZoom: CARTO_VOYAGER_MAX_ZOOM,
    attribution: CARTO_VOYAGER_ATTRIBUTION,
    detectRetina: true,
  });
}

export function watchTileLayerAvailability(
  layer: LeafletTileLayerLike,
  onUnavailable: () => void,
): () => void {
  if (typeof layer.on !== "function") return () => {};
  let loadedTiles = 0;
  let failedTiles = 0;
  let reported = false;
  let disposed = false;

  const onTileLoad = () => {
    loadedTiles += 1;
  };
  const onTileError = () => {
    failedTiles += 1;
  };
  const onLoad = () => {
    if (!reported && !disposed && loadedTiles === 0 && failedTiles > 0) {
      reported = true;
      queueMicrotask(() => {
        if (!disposed) onUnavailable();
      });
    }
  };

  layer.on("tileload", onTileLoad);
  layer.on("tileerror", onTileError);
  layer.on("load", onLoad);

  return () => {
    disposed = true;
    layer.off?.("tileload", onTileLoad);
    layer.off?.("tileerror", onTileError);
    layer.off?.("load", onLoad);
  };
}

export function moveMapView(
  map: LeafletMapLike,
  point: GeoPoint,
  zoom?: number,
): void {
  const target: [number, number] = [point.latitude, point.longitude];
  const resolvedZoom = zoom ?? map.getZoom?.() ?? 15;
  const reduced = prefersReducedMotion();
  if (!reduced && typeof map.flyTo === "function") {
    map.flyTo(target, resolvedZoom, { animate: true, duration: 0.55 });
    return;
  }
  if (!reduced && typeof map.panTo === "function" && zoom === undefined) {
    map.panTo(target, { animate: true, duration: 0.45 });
    return;
  }
  map.setView(target, resolvedZoom, { animate: false });
}

export function scheduleMapResize(map: LeafletMapLike): () => void {
  if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
    return () => {};
  }
  const frameId = window.requestAnimationFrame(() => {
    map.invalidateSize?.(false);
  });
  return () => {
    window.cancelAnimationFrame?.(frameId);
  };
}

export async function loadLeafletClient(): Promise<LeafletModuleLike> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    throw new Error("Interactive map requires a browser environment.");
  }
  if (cachedLeafletPromise) return cachedLeafletPromise;

  const pending = (async () => {
    ensureLeafletThemeStyles(document);
    await import("leaflet/dist/leaflet.css");
    const mod = (await import("leaflet")) as
      | (typeof LeafletNamespace & { default?: typeof LeafletNamespace })
      | { default: typeof LeafletNamespace };
    const resolved =
      "default" in mod && mod.default && typeof mod.default.map === "function"
        ? mod.default
        : (mod as typeof LeafletNamespace);
    if (!resolved || typeof resolved.map !== "function") {
      throw new Error("Unable to initialize Leaflet map runtime.");
    }
    return resolved as unknown as LeafletModuleLike;
  })().catch(error => {
    if (cachedLeafletPromise === pending) {
      cachedLeafletPromise = null;
    }
    throw error;
  });

  cachedLeafletPromise = pending;
  return pending;
}

export interface MultiSpotEntry {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  category?: string;
  score?: number | null;
}

function buildSpotTooltipHtml(spot: MultiSpotEntry): string {
  const safeName = escapeMapHtml(spot.name.trim() || spot.id);
  if (typeof spot.score === "number" && Number.isFinite(spot.score)) {
    return `<span>${safeName}</span> <span style="margin-left:6px;opacity:0.75;font-variant-numeric:tabular-nums">${spot.score.toFixed(1)}/5</span>`;
  }
  return safeName;
}

export function createMultiSpotsMap({
  element,
  spots,
  activePlaceId,
  onSelectSpot,
  onStatus,
  loadLeaflet = loadLeafletClient,
}: {
  element: HTMLElement;
  spots: readonly MultiSpotEntry[];
  activePlaceId: string | null;
  onSelectSpot: (id: string) => void;
  onStatus?: (status: MapStatus) => void;
  loadLeaflet?: LeafletLoader;
}) {
  let validSpots = spots.filter(spot =>
    isValidGeoPoint({ latitude: spot.latitude, longitude: spot.longitude }),
  );
  let active = true;
  let leafletRef: LeafletModuleLike | null = null;
  let map: LeafletMapLike | null = null;
  let cancelResize: (() => void) | null = null;
  let currentActiveId: string | null =
    validSpots.find(s => s.id === activePlaceId)?.id ?? validSpots[0]?.id ?? null;
  const markerEntries: Array<{
    spot: MultiSpotEntry;
    marker: LeafletMarkerLike;
    onClick: () => void;
  }> = [];

  const renderMarkers = (shouldFit: boolean) => {
    if (!active || !map || !leafletRef) return;
    for (const entry of markerEntries.splice(0)) {
      entry.marker.off("click", entry.onClick);
      entry.marker.remove();
    }
    const activeIcon = createEditorialPinIcon(leafletRef, "active");
    const mutedIcon = createEditorialPinIcon(leafletRef, "muted");
    for (const spot of validSpots) {
      const isSelected = spot.id === currentActiveId;
      const marker = leafletRef
        .marker([spot.latitude, spot.longitude], {
          icon: isSelected ? activeIcon : mutedIcon,
          draggable: false,
          title: spot.name,
          alt: spot.name,
          keyboard: true,
          zIndexOffset: isSelected ? 500 : 100,
        })
        .addTo(map);

      marker.bindTooltip?.(buildSpotTooltipHtml(spot), {
        direction: "top",
        offset: [0, -6],
        className: "vs-leaflet-tooltip",
        opacity: 0.98,
      });

      const spotId = spot.id;
      const onClick = () => {
        if (!active) return;
        onSelectSpot(spotId);
      };
      marker.on("click", onClick);
      markerEntries.push({ spot, marker, onClick });
    }
    if (shouldFit && validSpots.length > 1 && typeof map.fitBounds === "function") {
      map.fitBounds(
        validSpots.map(spot => [spot.latitude, spot.longitude] as [number, number]),
        { padding: [28, 28], maxZoom: 15, animate: false },
      );
    }
  };

  const cleanup = () => {
    cancelResize?.();
    cancelResize = null;
    for (const entry of markerEntries.splice(0)) {
      entry.marker.off("click", entry.onClick);
      entry.marker.remove();
    }
    map?.remove();
    map = null;
    leafletRef = null;
    element.replaceChildren?.();
  };

  if (validSpots.length === 0) {
    return {
      ready: Promise.resolve(),
      setActive() {},
      syncSpots() {},
      dispose() {
        active = false;
        cleanup();
      },
    };
  }

  onStatus?.({ phase: "loading", message: "Loading map…" });

  const ready = (async () => {
    try {
      const L = await loadLeaflet();
      if (!active) return;
      leafletRef = L;
      element.replaceChildren?.();

      const initialSpot =
        validSpots.find(s => s.id === currentActiveId) ?? validSpots[0];
      const mapInstance = L.map(element, {
        center: [initialSpot.latitude, initialSpot.longitude],
        zoom: 14,
        zoomControl: true,
        attributionControl: true,
        scrollWheelZoom: false,
        keyboard: true,
      });
      map = mapInstance;

      createVoyagerTileLayer(L).addTo(mapInstance);
      renderMarkers(true);

      cancelResize = scheduleMapResize(mapInstance);
      onStatus?.({ phase: "ready", message: "Interactive map ready." });
    } catch {
      if (!active) return;
      cleanup();
      onStatus?.({
        phase: "error",
        message: "Unable to load interactive map.",
        retryable: true,
      });
    }
  })();

  return {
    ready,
    setActive(nextActiveId: string | null) {
      const target =
        validSpots.find(s => s.id === nextActiveId) ?? validSpots[0] ?? null;
      const resolvedId = target?.id ?? null;
      if (resolvedId === currentActiveId) return;
      currentActiveId = resolvedId;
      if (!active || !map || !leafletRef || !target) return;

      const activeIcon = createEditorialPinIcon(leafletRef, "active");
      const mutedIcon = createEditorialPinIcon(leafletRef, "muted");
      for (const entry of markerEntries) {
        const isSelected = entry.spot.id === currentActiveId;
        entry.marker.setIcon?.(isSelected ? activeIcon : mutedIcon);
        entry.marker.setZIndexOffset?.(isSelected ? 500 : 100);
      }
      moveMapView(map, { latitude: target.latitude, longitude: target.longitude });
    },
    syncSpots(nextSpots: readonly MultiSpotEntry[]) {
      const filtered = nextSpots.filter(spot =>
        isValidGeoPoint({ latitude: spot.latitude, longitude: spot.longitude }),
      );
      const prevKey = validSpots.map(s => `${s.id}:${s.latitude}:${s.longitude}`).join("|");
      const nextKey = filtered.map(s => `${s.id}:${s.latitude}:${s.longitude}`).join("|");
      validSpots = filtered;
      currentActiveId =
        validSpots.find(s => s.id === currentActiveId)?.id ?? validSpots[0]?.id ?? null;
      if (!active || !map || !leafletRef) return;
      if (prevKey !== nextKey) {
        renderMarkers(true);
      } else {
        for (const entry of markerEntries) {
          const updated = validSpots.find(s => s.id === entry.spot.id);
          if (updated) {
            entry.spot = updated;
            entry.marker.setTooltipContent?.(buildSpotTooltipHtml(updated));
          }
        }
      }
    },
    dispose() {
      active = false;
      cleanup();
    },
  };
}

export function createLeafletPlaceMap({
  element,
  point,
  title,
  locale = "vi",
  onStatus,
  loadLeaflet = loadLeafletClient,
}: {
  element: HTMLElement;
  point: GeoPoint;
  title: string;
  locale?: MapLocale;
  onStatus: (status: MapStatus) => void;
  loadLeaflet?: LeafletLoader;
}) {
  const isEn = locale === "en";
  let active = true;
  let failed = false;
  let currentPoint: GeoPoint = {
    latitude: normalizeCoordinate(point.latitude),
    longitude: normalizeCoordinate(point.longitude),
  };
  let currentTitle = title;
  let map: LeafletMapLike | null = null;
  let marker: LeafletMarkerLike | null = null;
  let cancelResize: (() => void) | null = null;
  let unwatchTiles: (() => void) | null = null;

  const syncMarkerAttributes = () => {
    if (!marker) {
      element.removeAttribute?.("data-marker-lat");
      element.removeAttribute?.("data-marker-lng");
      return;
    }
    element.setAttribute?.("data-marker-lat", String(currentPoint.latitude));
    element.setAttribute?.("data-marker-lng", String(currentPoint.longitude));
  };

  const cleanup = () => {
    cancelResize?.();
    cancelResize = null;
    unwatchTiles?.();
    unwatchTiles = null;
    marker?.remove();
    marker = null;
    map?.remove();
    map = null;
    syncMarkerAttributes();
    element.replaceChildren?.();
  };

  const fail = () => {
    if (!active || failed) return;
    failed = true;
    cleanup();
    onStatus({
      phase: "error",
      message: isEn
        ? "Unable to load interactive map. You can still view the address, use Directions, or retry."
        : "Không thể tải bản đồ tương tác. Bạn vẫn có thể xem địa chỉ, dùng nút Chỉ đường hoặc thử tải lại bản đồ.",
      retryable: true,
    });
  };

  onStatus({
    phase: "loading",
    message: isEn ? "Loading map…" : "Đang tải bản đồ…",
  });

  const ready = (async () => {
    try {
      if (!isValidGeoPoint(currentPoint)) {
        throw new Error("Invalid place coordinates.");
      }
      const L = await loadLeaflet();
      if (!active || failed) return;
      element.replaceChildren?.();

      const mapInstance = L.map(element, {
        center: [currentPoint.latitude, currentPoint.longitude],
        zoom: 15,
        zoomControl: true,
        attributionControl: true,
        scrollWheelZoom: false,
        keyboard: true,
      });
      map = mapInstance;

      const tileLayer = createVoyagerTileLayer(L).addTo(mapInstance);
      unwatchTiles = watchTileLayerAvailability(tileLayer, fail);

      marker = L.marker([currentPoint.latitude, currentPoint.longitude], {
        icon: createEditorialPinIcon(L, "primary"),
        draggable: false,
        title: currentTitle,
        alt: currentTitle,
        keyboard: true,
      }).addTo(mapInstance);
      marker.bindTooltip?.(escapeMapHtml(currentTitle.trim() || "Place"), {
        direction: "top",
        offset: [0, -6],
        className: "vs-leaflet-tooltip",
        opacity: 0.98,
      });
      syncMarkerAttributes();

      cancelResize = scheduleMapResize(mapInstance);
      onStatus({
        phase: "ready",
        message: isEn
          ? "Place location pin displayed on map."
          : "Đã hiển thị ghim vị trí trên bản đồ.",
      });
    } catch {
      fail();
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
      if (!active || failed || !map || !marker) return;
      if (!samePosition) {
        marker.setLatLng([currentPoint.latitude, currentPoint.longitude]);
        moveMapView(map, currentPoint);
        syncMarkerAttributes();
      }
      if (!sameTitle) {
        marker.setTooltipContent?.(escapeMapHtml(currentTitle.trim() || "Place"));
      }
    },
    dispose() {
      active = false;
      cleanup();
    },
  };
}

export type MapLocale = "en" | "vi";

export function createLeafletLocationPicker({
  element,
  value,
  onChange,
  onStatus,
  onReverseGeocode,
  reverseGeocode,
  disabled = false,
  locale = "en",
  loadLeaflet = loadLeafletClient,
}: {
  element: HTMLElement;
  value: GeoPoint | null;
  onChange: (point: GeoPoint) => void;
  onStatus: (status: MapStatus) => void;
  onReverseGeocode?: (address: string, point: GeoPoint) => void;
  reverseGeocode?: (point: GeoPoint) => Promise<string | null>;
  disabled?: boolean;
  locale?: MapLocale;
  loadLeaflet?: LeafletLoader;
}) {
  const isVi = locale === "vi";
  let active = true;
  let failed = false;
  let isDisabled = disabled;
  let reverseSeq = 0;
  let selected: GeoPoint | null =
    value && isValidGeoPoint(value)
      ? {
          latitude: normalizeCoordinate(value.latitude),
          longitude: normalizeCoordinate(value.longitude),
        }
      : null;
  let lastEmittedKey: string | null = null;
  let leafletRef: LeafletModuleLike | null = null;
  let map: LeafletMapLike | null = null;
  let marker: LeafletMarkerLike | null = null;
  let cancelResize: (() => void) | null = null;
  let unwatchTiles: (() => void) | null = null;

  const syncMarkerAttributes = () => {
    if (!selected || !marker) {
      element.removeAttribute?.("data-marker-lat");
      element.removeAttribute?.("data-marker-lng");
      return;
    }
    element.setAttribute?.("data-marker-lat", String(selected.latitude));
    element.setAttribute?.("data-marker-lng", String(selected.longitude));
  };

  const triggerReverseGeocode = (point: GeoPoint) => {
    if (!onReverseGeocode || !reverseGeocode || !active || failed || isDisabled) return;
    const seq = ++reverseSeq;
    void reverseGeocode(point).then(formatted => {
      if (!active || failed || isDisabled || seq !== reverseSeq || !formatted) return;
      onReverseGeocode(formatted, point);
    });
  };

  const syncDraggableState = () => {
    if (!marker?.dragging) return;
    if (isDisabled) {
      marker.dragging.disable();
    } else {
      marker.dragging.enable();
    }
  };

  const onDragEnd = () => {
    if (!marker) return;
    choose(geoPointFromLatLng(marker.getLatLng()));
  };

  const onMapClick = (event: LeafletMouseEventLike) => {
    choose(geoPointFromLatLng(event?.latlng));
  };

  const syncMarker = (panIfExternal: boolean, forcePan = false) => {
    if (!map || !leafletRef || !active || failed) return;
    if (!selected) {
      if (marker) {
        marker.off("dragend", onDragEnd);
        marker.remove();
        marker = null;
      }
      syncMarkerAttributes();
      return;
    }

    const latlng: [number, number] = [selected.latitude, selected.longitude];
    if (!marker) {
      marker = leafletRef
        .marker(latlng, {
          icon: createEditorialPinIcon(leafletRef, "draggable"),
          draggable: true,
          title: isVi ? "Vị trí đề xuất" : "Proposed location",
          alt: isVi ? "Vị trí đề xuất" : "Proposed location",
          keyboard: true,
          zIndexOffset: 500,
        })
        .addTo(map);
      marker.on("dragend", onDragEnd);
    } else {
      marker.setLatLng(latlng);
    }
    syncDraggableState();
    syncMarkerAttributes();

    const nextKey = `${selected.latitude},${selected.longitude}`;
    if (forcePan) {
      const currentZoom = map.getZoom?.();
      const targetZoom = currentZoom === undefined || currentZoom < 16 ? 16 : currentZoom;
      moveMapView(map, selected, targetZoom);
    } else if (panIfExternal && nextKey !== lastEmittedKey) {
      moveMapView(map, selected);
    }
    lastEmittedKey = null;
  };

  const choose = (point: GeoPoint | null) => {
    if (!active || failed) return;
    if (isDisabled) {
      syncMarker(false);
      return;
    }
    try {
      if (point) {
        selected = point;
        lastEmittedKey = `${point.latitude},${point.longitude}`;
        onChange(point);
      }
    } finally {
      syncMarker(false);
    }
    if (point) {
      triggerReverseGeocode(point);
    }
  };

  const cleanup = () => {
    cancelResize?.();
    cancelResize = null;
    unwatchTiles?.();
    unwatchTiles = null;
    if (marker) {
      marker.off("dragend", onDragEnd);
      marker.remove();
      marker = null;
    }
    if (map) {
      map.off("click", onMapClick);
      map.remove();
      map = null;
    }
    leafletRef = null;
    element.replaceChildren?.();
  };

  const fail = () => {
    if (!active || failed) return;
    failed = true;
    cleanup();
    onStatus({
      phase: "error",
      message: isVi
        ? "Không thể tải bản đồ tương tác. Bạn vẫn có thể nhập địa chỉ đường hoặc thử tải lại."
        : "Unable to load the interactive map. You can still enter a street address or retry.",
      retryable: true,
    });
  };

  onStatus({
    phase: "loading",
    message: isVi ? "Đang tải bản đồ…" : "Loading map…",
  });

  const ready = (async () => {
    try {
      const L = await loadLeaflet();
      if (!active) return;
      leafletRef = L;
      element.replaceChildren?.();

      const centerPoint = selected ?? HCMC_DEFAULT_CENTER;
      const initialZoom = selected ? 15 : 13;
      const mapInstance = L.map(element, {
        center: [centerPoint.latitude, centerPoint.longitude],
        zoom: initialZoom,
        zoomControl: true,
        attributionControl: true,
        scrollWheelZoom: true,
        keyboard: true,
      });
      map = mapInstance;

      const tileLayer = createVoyagerTileLayer(L).addTo(mapInstance);
      unwatchTiles = watchTileLayerAvailability(tileLayer, fail);
      mapInstance.on("click", onMapClick);
      syncMarker(false);
      cancelResize = scheduleMapResize(mapInstance);

      onStatus({
        phase: "ready",
        message: isVi
          ? "Nhấp vào bản đồ hoặc kéo ghim để chọn vị trí chính xác."
          : "Click the map or drag the pin to adjust the location.",
      });
    } catch {
      fail();
    }
  })();

  return {
    ready,
    setValue(point: GeoPoint | null, options?: { pan?: boolean }) {
      const normalized =
        point && isValidGeoPoint(point)
          ? {
              latitude: normalizeCoordinate(point.latitude),
              longitude: normalizeCoordinate(point.longitude),
            }
          : null;
      const unchanged =
        selected === null && normalized === null
          ? true
          : selected !== null &&
            normalized !== null &&
            selected.latitude === normalized.latitude &&
            selected.longitude === normalized.longitude;
      selected = normalized;
      if (!active || failed) return;
      syncMarker(!unchanged, Boolean(options?.pan));
    },
    setDisabled(nextDisabled: boolean) {
      isDisabled = nextDisabled;
      if (!active || failed) return;
      syncDraggableState();
    },
    placeAtCenter() {
      if (!map || !active || failed || isDisabled) return;
      choose(geoPointFromLatLng(map.getCenter()));
    },
    dispose() {
      active = false;
      reverseSeq++;
      cleanup();
    },
  };
}


