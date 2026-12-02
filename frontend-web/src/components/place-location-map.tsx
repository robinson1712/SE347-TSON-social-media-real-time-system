"use client";

import { useEffect, useRef, useState } from "react";
import { MapPin, Navigation } from "lucide-react";
import {
  buildGoogleMapsDirectionsUrl,
  formatMapCoordinate,
  loadGoogleMaps,
  onMapsAuthFailure,
  type GoogleMap,
  type GoogleMarker,
  type MapPoint,
} from "@/lib/google-maps";
import { Button } from "./ui/button";

const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY?.trim();
const mapId = process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID?.trim();
type FailurePhase = "retryable" | "unavailable";
type Phase = "loading" | "ready" | FailurePhase;

type PlaceLocationMapProps = {
  placeName: string;
  address: string;
  point: MapPoint | null;
};

export function PlaceLocationMap({ placeName, address, point }: PlaceLocationMapProps) {
  const [attempt, setAttempt] = useState(0);
  const directionsUrl = buildGoogleMapsDirectionsUrl(point);

  if (!point || !directionsUrl) {
    return (
      <section aria-labelledby="place-map-title" className="grid min-w-0 gap-3">
        <h2 id="place-map-title" className="text-lg font-semibold">Vị trí trên bản đồ</h2>
        <div id="place-map-empty" role="status" className="grid min-w-0 gap-1 rounded-md border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
          <p>Địa điểm này chưa có tọa độ bản đồ.</p>
          {address && <p className="font-medium text-foreground [overflow-wrap:anywhere]">Địa chỉ: {address}</p>}
        </div>
      </section>
    );
  }

  return (
    <MapAttempt
      key={`${point.lat}:${point.lng}:${attempt}`}
      placeName={placeName}
      address={address}
      point={point}
      directionsUrl={directionsUrl}
      onRetry={() => setAttempt(current => current + 1)}
    />
  );
}

function MapAttempt({
  placeName,
  address,
  point,
  directionsUrl,
  onRetry,
}: {
  placeName: string;
  address: string;
  point: MapPoint;
  directionsUrl: string;
  onRetry: () => void;
}) {
  const [phase, setPhase] = useState<Phase>(apiKey && mapId ? "loading" : "unavailable");
  const canvas = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = canvas.current;
    if (!element || !apiKey || !mapId) return;
    let disposed = false;
    let failed = false;
    let teardown: (() => void) | undefined;

    function fail(reason: FailurePhase) {
      if (disposed || (failed && reason === "retryable")) return;
      failed = true;
      window.clearTimeout(timer);
      teardown?.();
      teardown = undefined;
      setPhase(reason);
    }

    const timer = window.setTimeout(() => fail("retryable"), 12_000);
    const unsubscribe = onMapsAuthFailure(() => fail("unavailable"));
    const center: MapPoint = { lat: point.lat, lng: point.lng };

    void loadGoogleMaps(apiKey).then(maps => {
      if (disposed || failed) return;
      const instance: GoogleMap = new maps.Map(element, {
        center,
        zoom: 16,
        mapId,
        streetViewControl: false,
        mapTypeControl: false,
        fullscreenControl: false,
        clickableIcons: false,
      });
      const marker: GoogleMarker = new maps.marker.AdvancedMarkerElement({
        title: placeName || "Vị trí địa điểm",
        gmpDraggable: false,
      });
      const readyListener = instance.addListener("tilesloaded", () => {
        if (disposed || failed) return;
        if (instance.getMapCapabilities().isAdvancedMarkersAvailable === false) {
          fail("unavailable");
          return;
        }
        window.clearTimeout(timer);
        marker.gmpDraggable = false;
        marker.position = center;
        marker.map = instance;
        setPhase("ready");
      });
      teardown = () => {
        readyListener.remove();
        marker.map = null;
      };
    }).catch(() => fail("retryable"));

    return () => {
      disposed = true;
      window.clearTimeout(timer);
      unsubscribe();
      teardown?.();
    };
  }, [placeName, point.lat, point.lng]);

  const showFallback = phase === "retryable" || phase === "unavailable";
  return (
    <section aria-labelledby="place-map-title" className="grid min-w-0 gap-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <h2 id="place-map-title" className="text-lg font-semibold">Vị trí trên bản đồ</h2>
        <Button asChild className="w-fit shrink-0">
          <a
            id="place-directions"
            href={directionsUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Navigation size={16} aria-hidden="true" />
            Chỉ đường
          </a>
        </Button>
      </div>
      {showFallback && (
        <div id="place-map-fallback" role="status" className="grid min-w-0 gap-2 rounded-md border border-border bg-muted/40 p-3">
          <p>
            Không tải được Google Maps. Bạn vẫn có thể xem thông tin và địa chỉ địa điểm bên dưới.
          </p>
          {address && (
            <p id="place-map-fallback-address" className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">
              Địa chỉ: {address}
            </p>
          )}
          {phase === "retryable" && (
            <Button id="place-map-retry" type="button" variant="outline" className="w-fit" onClick={onRetry}>
              Thử tải lại bản đồ
            </Button>
          )}
        </div>
      )}
      {phase === "loading" && <p role="status" className="text-sm text-muted-foreground">Đang tải bản đồ…</p>}
      <div
        ref={canvas}
        id="place-map-canvas"
        role="region"
        aria-label="Bản đồ vị trí địa điểm"
        aria-busy={phase === "loading"}
        hidden={showFallback}
        className="h-72 overflow-hidden rounded-md border border-border bg-muted md:h-80"
      />
      <p id="place-coordinates" className="flex items-center gap-2 text-sm text-muted-foreground">
        <MapPin size={16} aria-hidden="true" />
        Tọa độ đã xác nhận: {formatMapCoordinate(point.lat)}, {formatMapCoordinate(point.lng)}
      </p>
    </section>
  );
}
