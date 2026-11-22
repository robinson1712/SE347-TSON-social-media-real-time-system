"use client";

import { useEffect, useRef, useState } from "react";
import { MapPin } from "lucide-react";
import { loadGoogleMaps, onMapsAuthFailure, toMapPoint, type GoogleMap, type GoogleMarker, type MapPoint } from "@/lib/google-maps";
import { isValidPin, type PlacePin } from "@/lib/place-proposal";
import { Button } from "./ui/button";

const defaultCenter = { lat: 10.7769, lng: 106.7009 };
const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY?.trim();
const mapId = process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID?.trim();
type FailurePhase = "retryable" | "unavailable";
type Phase = "loading" | "ready" | FailurePhase;
type PinMapProps = {
  pin: PlacePin | null;
  onChange: (pin: PlacePin | null) => void;
  disabled: boolean;
};

export function PlacePinMap(props: PinMapProps) {
  const [attempt, setAttempt] = useState(0);
  return <MapAttempt key={attempt} {...props} onRetry={() => setAttempt(current => current + 1)} />;
}

function MapAttempt({ pin, onChange, disabled, onRetry }: PinMapProps & { onRetry: () => void }) {
  const [phase, setPhase] = useState<Phase>(apiKey && mapId ? "loading" : "unavailable");
  const canvas = useRef<HTMLDivElement>(null);
  const map = useRef<GoogleMap | null>(null);
  const marker = useRef<GoogleMarker | null>(null);
  const locked = useRef(disabled);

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
    void loadGoogleMaps(apiKey).then(maps => {
      if (disposed || failed) return;
      const instance = new maps.Map(element, {
        center: defaultCenter, zoom: 13, mapId,
        streetViewControl: false, mapTypeControl: false, fullscreenControl: false, clickableIcons: false,
      });
      const pointMarker = new maps.marker.AdvancedMarkerElement({ title: "Vị trí đề xuất", gmpDraggable: true });
      map.current = instance;
      marker.current = pointMarker;
      const choose = (point: MapPoint | null) => {
        if (disposed || failed || locked.current || !point) return;
        const selected = { latitude: point.lat, longitude: point.lng };
        if (isValidPin(selected)) onChange(selected);
      };
      const clickListener = instance.addListener("click", event => choose(toMapPoint(event.latLng)));
      const readyListener = instance.addListener("tilesloaded", () => {
        if (disposed || failed) return;
        if (instance.getMapCapabilities().isAdvancedMarkersAvailable === false) {
          fail("unavailable");
          return;
        }
        window.clearTimeout(timer);
        setPhase("ready");
      });
      const onDragEnd = () => choose(toMapPoint(pointMarker.position));
      pointMarker.addEventListener("gmp-dragend", onDragEnd);
      teardown = () => {
        clickListener.remove();
        readyListener.remove();
        pointMarker.removeEventListener("gmp-dragend", onDragEnd);
        pointMarker.map = null;
        map.current = null;
        marker.current = null;
      };
    }).catch(() => fail("retryable"));
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      unsubscribe();
      teardown?.();
    };
  }, [onChange]);

  useEffect(() => {
    locked.current = disabled;
    if (!marker.current || phase !== "ready") return;
    marker.current.gmpDraggable = !disabled;
    marker.current.position = pin ? { lat: pin.latitude, lng: pin.longitude } : null;
    marker.current.map = pin ? map.current : null;
  }, [pin, disabled, phase]);

  function chooseCenter() {
    const position = toMapPoint(map.current?.getCenter());
    if (!position) return;
    const selected = { latitude: position.lat, longitude: position.lng };
    if (isValidPin(selected)) onChange(selected);
  }

  const showFallback = phase === "retryable" || phase === "unavailable";
  return (
    <section aria-labelledby="proposal-map-title" className="grid gap-3">
      <h2 id="proposal-map-title" className="text-lg font-semibold">Vị trí trên bản đồ</h2>
      {showFallback && (
        <div className="grid gap-2 rounded-md border border-border bg-muted/40 p-3">
          <p role="status" id="proposal-map-fallback">
            Không tải được Google Maps. Bạn vẫn có thể gửi địa chỉ để quản trị viên bổ sung ghim trước khi duyệt.
          </p>
          {phase === "retryable" && (
            <Button id="proposal-map-retry" type="button" variant="outline" className="w-fit"
              disabled={disabled} onClick={onRetry}>Thử tải lại bản đồ</Button>
          )}
        </div>
      )}
      {phase === "loading" && <p role="status" className="text-muted-foreground">Đang tải bản đồ…</p>}
      {phase === "ready" && <p className="text-muted-foreground">Nhấp vào bản đồ để đặt ghim. Kéo ghim để chỉnh vị trí.</p>}
      <div ref={canvas} role="region" aria-label="Bản đồ chọn vị trí" aria-busy={phase === "loading"}
        hidden={showFallback}
        className={`h-72 overflow-hidden rounded-md border border-border bg-muted md:h-80 ${disabled ? "pointer-events-none" : ""}`} />
      <div className="flex flex-wrap items-center gap-2">
        {phase === "ready" && <Button type="button" variant="outline" disabled={disabled} onClick={chooseCenter}>Đặt ghim tại tâm bản đồ</Button>}
        {pin && <Button type="button" variant="ghost" disabled={disabled} onClick={() => onChange(null)}>Bỏ ghim</Button>}
      </div>
      {pin && (
        <output id="proposal-selected-pin" className="flex items-center gap-2 text-sm text-muted-foreground">
          <MapPin size={16} aria-hidden="true" /> {pin.latitude.toFixed(6)}, {pin.longitude.toFixed(6)}
        </output>
      )}
    </section>
  );
}
