"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  resolveGoogleMapsApiKey,
  resolveGoogleMapsMapId,
} from "@/lib/google-maps-loader";
import { createLeafletPlaceMap } from "@/lib/leaflet-map";
import { createPlaceMap, type GeoPoint, type MapStatus } from "@/lib/place-map";
import type { Locale } from "@/lib/i18n";

export function PlaceMap({
  point,
  placeName,
  locale = "vi",
  onStatusChange,
}: {
  point: GeoPoint | null;
  placeName: string;
  locale?: Locale;
  onStatusChange?: (status: MapStatus) => void;
}) {
  const isEn = locale === "en";
  const apiKey = resolveGoogleMapsApiKey();
  const mapId = resolveGoogleMapsMapId();
  const useGoogleMaps = apiKey.length > 0;
  const mapElement = useRef<HTMLDivElement>(null);
  const statusElement = useRef<HTMLParagraphElement>(null);
  const mapSession = useRef<
    ReturnType<typeof createPlaceMap> | ReturnType<typeof createLeafletPlaceMap> | null
  >(null);
  const latest = useRef({ point, placeName, locale, onStatusChange });
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<MapStatus>({
    phase: "loading",
    message: useGoogleMaps
      ? isEn
        ? "Loading Google Maps…"
        : "Đang tải bản đồ Google Maps…"
      : isEn
        ? "Loading map…"
        : "Đang tải bản đồ…",
  });
  const descriptionId = useId();
  const hasPoint = point !== null;
  const latitude = point?.latitude ?? null;
  const longitude = point?.longitude ?? null;

  useLayoutEffect(() => {
    const nextPoint =
      latitude !== null && longitude !== null ? { latitude, longitude } : null;
    latest.current = { point: nextPoint, placeName, locale, onStatusChange };
    if (nextPoint) {
      mapSession.current?.update(nextPoint, placeName);
    }
  }, [latitude, longitude, placeName, locale, onStatusChange]);

  useEffect(() => {
    if (!hasPoint || !latest.current.point || !mapElement.current) return;
    const onStatus = (next: MapStatus) => {
      setStatus(next);
      latest.current.onStatusChange?.(next);
    };
    const session = useGoogleMaps
      ? createPlaceMap({
          element: mapElement.current,
          point: latest.current.point,
          title: latest.current.placeName,
          locale: latest.current.locale,
          apiKey,
          mapId,
          onStatus,
        })
      : createLeafletPlaceMap({
          element: mapElement.current,
          point: latest.current.point,
          title: latest.current.placeName,
          locale: latest.current.locale,
          onStatus,
        });
    mapSession.current = session;
    return () => {
      session.dispose();
      mapSession.current = null;
    };
  }, [attempt, hasPoint, locale, apiKey, mapId, useGoogleMaps]);

  if (!point) {
    return (
      <section
        className="space-y-2 rounded-2xl border p-3.5"
        style={{
          borderColor: "var(--border-subtle)",
          backgroundColor: "var(--surface-subtle)",
        }}
        aria-label={isEn ? "Place map" : "Bản đồ địa điểm"}
      >
        <p role="status" className="m-0 text-sm text-muted-foreground">
          {isEn
            ? "This place has no pinned coordinates yet."
            : "Địa điểm chưa có tọa độ ghim trên bản đồ."}
        </p>
      </section>
    );
  }

  return (
    <section
      className="space-y-2.5 rounded-2xl border p-3"
      style={{
        borderColor: "var(--border-subtle)",
        backgroundColor: "var(--surface-raised)",
      }}
      aria-label={isEn ? "Place map" : "Bản đồ địa điểm"}
    >
      <div
        className="relative isolate z-0 overflow-hidden rounded-xl border"
        style={{
          isolation: "isolate",
          position: "relative",
          zIndex: 0,
          borderColor: "var(--border-subtle)",
          backgroundColor: "var(--map-land)",
        }}
        hidden={status.phase === "error"}
      >
        <div
          ref={mapElement}
          data-testid="place-map-canvas"
          data-map-provider={useGoogleMaps ? "google" : "leaflet"}
          data-map-ready={status.phase === "ready" ? "true" : "false"}
          data-map-lat={status.phase === "ready" ? String(point.latitude) : undefined}
          data-map-lng={status.phase === "ready" ? String(point.longitude) : undefined}
          data-map-draggable="false"
          className="h-72 w-full"
          role="region"
          aria-label={
            isEn ? `Map location for ${placeName}` : `Vị trí bản đồ của ${placeName}`
          }
          aria-describedby={descriptionId}
          aria-busy={status.phase === "loading"}
        />
        {status.phase === "loading" && (
          <div
            aria-hidden="true"
            data-testid="place-map-skeleton"
            className="pointer-events-none absolute inset-0 flex items-center justify-center animate-pulse motion-reduce:animate-none"
            style={{ backgroundColor: "var(--map-land)" }}
          >
            <span
              className="h-9 w-9 rounded-full border-2"
              style={{
                borderColor: "var(--border-accent)",
                backgroundColor: "var(--accent-soft)",
              }}
            />
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <p
          ref={statusElement}
          id={descriptionId}
          tabIndex={-1}
          role={status.phase === "error" ? "alert" : "status"}
          className={
            status.phase === "error"
              ? "m-0 text-sm text-destructive"
              : "m-0 text-xs text-muted-foreground"
          }
        >
          {status.message}
        </p>
        {status.phase === "error" && status.retryable && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="rounded-full"
            onClick={() => {
              statusElement.current?.focus();
              setAttempt(current => current + 1);
            }}
          >
            {isEn ? "Retry map" : "Thử tải lại bản đồ"}
          </Button>
        )}
      </div>
    </section>
  );
}
