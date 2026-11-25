export type MapPoint = { lat: number; lng: number };
export type PlaceLocation = {
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
};
type LatLng = { lat(): number; lng(): number };
type Coordinate = MapPoint | LatLng;
type MapEvent = { latLng?: LatLng | null };
type Listener = { remove(): void };

export type GoogleMap = {
  addListener(name: "click" | "tilesloaded", fn: (event: MapEvent) => void): Listener;
  getCenter(): LatLng | undefined;
  getMapCapabilities(): { isAdvancedMarkersAvailable?: boolean };
};

export type GoogleMarker = EventTarget & {
  map: GoogleMap | null;
  position?: Coordinate | null;
  gmpDraggable: boolean;
};

type Maps = {
  Map: new (element: HTMLElement, options: {
    center: MapPoint;
    zoom: number;
    mapId: string;
    streetViewControl: boolean;
    mapTypeControl: boolean;
    fullscreenControl: boolean;
    clickableIcons: boolean;
  }) => GoogleMap;
  marker: { AdvancedMarkerElement: new (options: {
    title: string;
    gmpDraggable: boolean;
  }) => GoogleMarker };
};

type MapsWindow = Window & {
  google?: { maps?: Maps };
  gm_authFailure?: () => void;
  vibeSocialMapsReady?: () => void;
};

let pending: Promise<Maps> | undefined;
let authFailed = false;
const authListeners = new Set<() => void>();

export function onMapsAuthFailure(listener: () => void) {
  authListeners.add(listener);
  if (authFailed) listener();
  return () => { authListeners.delete(listener); };
}

export function isValidCoordinates(latitude: unknown, longitude: unknown): boolean {
  return typeof latitude === "number" && typeof longitude === "number"
    && Number.isFinite(latitude) && Number.isFinite(longitude)
    && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
}

export function resolvePlacePoint(location: PlaceLocation | null | undefined): MapPoint | null {
  if (!location || !isValidCoordinates(location.latitude, location.longitude)) return null;
  return { lat: location.latitude as number, lng: location.longitude as number };
}

export function formatMapCoordinate(value: number): string {
  if (!Number.isFinite(value)) throw new RangeError("Tọa độ bản đồ phải là số hữu hạn.");
  const rounded = Number(value.toFixed(8));
  const normalized = Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
  const fixed = normalized.toFixed(8).replace(/0+$/, "");
  const [whole, fraction = ""] = fixed.split(".");
  return `${whole}.${fraction.padEnd(4, "0")}`;
}

export function buildGoogleMapsDirectionsUrl(point: MapPoint | null | undefined): string | null {
  if (!point || !isValidCoordinates(point.lat, point.lng)) return null;
  const url = new URL("https://www.google.com/maps/dir/");
  url.search = new URLSearchParams({
    api: "1",
    destination: `${formatMapCoordinate(point.lat)},${formatMapCoordinate(point.lng)}`,
  }).toString();
  return url.toString();
}

export function buildGoogleMapsScriptUrl(key: string): string {
  const src = new URL("https://maps.googleapis.com/maps/api/js");
  src.search = new URLSearchParams({
    key,
    callback: "vibeSocialMapsReady",
    libraries: "marker",
    loading: "async",
    language: "vi",
    v: "weekly",
  }).toString();
  return src.toString();
}

export function toMapPoint(value: Coordinate | null | undefined): MapPoint | null {
  if (!value) return null;
  return {
    lat: typeof value.lat === "function" ? value.lat() : value.lat,
    lng: typeof value.lng === "function" ? value.lng() : value.lng,
  };
}

export function loadGoogleMaps(key: string): Promise<Maps> {
  const host = window as MapsWindow;
  if (!key || authFailed) return Promise.reject(new Error("Google Maps is unavailable"));
  if (pending) return pending;
  const loaded = host.google?.maps;
  if (loaded?.Map && loaded.marker?.AdvancedMarkerElement) return Promise.resolve(loaded);

  pending = new Promise<Maps>((resolve, reject) => {
    const script = document.createElement("script");
    // A view can time out while this script is still downloading. Keep sharing
    // the same promise until the browser or SDK reports success or failure.
    function fail() {
      script.remove();
      reject(new Error("Google Maps did not load"));
    }
    host.gm_authFailure = () => {
      authFailed = true;
      authListeners.forEach(listener => listener());
      fail();
    };
    host.vibeSocialMapsReady = () => {
      const maps = host.google?.maps;
      if (!authFailed && maps?.Map && maps.marker?.AdvancedMarkerElement) resolve(maps);
      else fail();
    };
    script.src = buildGoogleMapsScriptUrl(key);
    script.async = true;
    script.onerror = fail;
    document.head.appendChild(script);
  }).catch(error => {
    pending = undefined;
    throw error;
  });
  return pending;
}
