export type MapPoint = { lat: number; lng: number };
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
    const src = new URL("https://maps.googleapis.com/maps/api/js");
    src.search = new URLSearchParams({
      key,
      callback: "vibeSocialMapsReady",
      libraries: "marker",
      loading: "async",
      language: "vi",
      v: "weekly",
    }).toString();
    script.src = src.toString();
    script.async = true;
    script.onerror = fail;
    document.head.appendChild(script);
  }).catch(error => {
    pending = undefined;
    throw error;
  });
  return pending;
}
