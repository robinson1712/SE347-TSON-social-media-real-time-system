"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type MutableRefObject } from "react";
import { Button } from "@/components/ui/button";
import {
  resolveGoogleMapsApiKey,
  resolveGoogleMapsMapId,
} from "@/lib/google-maps-loader";
import { createLeafletGeocoderClient } from "@/lib/leaflet-geocoder";
import { createLeafletLocationPicker } from "@/lib/leaflet-map";
import {
  createProposalLocationPicker,
  type GeocodeOutcome,
  type PickerStatus,
  type PlaceSuggestion,
  type ProposalLocationPickerSession,
  type ProposalPoint,
} from "@/lib/proposal-location-picker";
import type { Locale } from "@/lib/i18n";

export type { GeocodeOutcome, PickerStatus, PlaceSuggestion, ProposalPoint };

export type ProposalLocationPickerControls = {
  provider?: "google" | "leaflet";
  geocodeAddress(address: string): Promise<GeocodeOutcome>;
  selectPrediction(placeId: string): Promise<GeocodeOutcome>;
  getSuggestions(input: string): Promise<PlaceSuggestion[]>;
  panTo(point: ProposalPoint): void;
};

export function ProposalLocationPicker({
  value,
  onChange,
  disabled = false,
  locale = "en",
  onStatusChange,
  onReverseGeocode,
  controlsRef,
}: {
  value: ProposalPoint | null;
  onChange: (point: ProposalPoint) => void;
  disabled?: boolean;
  locale?: Locale;
  onStatusChange?: (status: PickerStatus) => void;
  onReverseGeocode?: (address: string, point: ProposalPoint) => void;
  controlsRef?: MutableRefObject<ProposalLocationPickerControls | null>;
}) {
  const isVi = locale === "vi";
  const apiKey = resolveGoogleMapsApiKey();
  const mapId = resolveGoogleMapsMapId();
  const useGoogleMaps = apiKey.length > 0;
  const mapElement = useRef<HTMLDivElement>(null);
  const statusElement = useRef<HTMLParagraphElement>(null);
  const picker = useRef<ProposalLocationPickerSession | null>(null);
  const latest = useRef({ value, onChange, disabled, locale, onStatusChange, onReverseGeocode });
  const lastCoords = useRef<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<PickerStatus>({
    phase: "loading",
    message: useGoogleMaps
      ? isVi
        ? "Đang tải bản đồ Google Maps…"
        : "Loading Google Maps…"
      : isVi
        ? "Đang tải bản đồ…"
        : "Loading map…",
  });
  const descriptionId = useId();
  const coordsKey = value ? `${value.latitude},${value.longitude}` : null;

  useLayoutEffect(() => {
    latest.current = { value, onChange, disabled, locale, onStatusChange, onReverseGeocode };
    picker.current?.setDisabled(disabled);
    if (lastCoords.current !== coordsKey) {
      lastCoords.current = coordsKey;
      picker.current?.setValue(value);
    }
  }, [value, coordsKey, onChange, disabled, locale, onStatusChange, onReverseGeocode]);

  useEffect(() => {
    if (!mapElement.current) return;
    const onPointChange = (point: ProposalPoint) => {
      if (!latest.current.disabled) latest.current.onChange(point);
    };
    const onStatus = (next: PickerStatus) => {
      setStatus(next);
      latest.current.onStatusChange?.(next);
    };
    const session: ProposalLocationPickerSession = useGoogleMaps
      ? createProposalLocationPicker({
          element: mapElement.current,
          value: latest.current.value,
          disabled: latest.current.disabled,
          locale: latest.current.locale,
          apiKey,
          mapId,
          onChange: onPointChange,
          onStatus,
          onReverseGeocode: (address, point) => {
            if (!latest.current.disabled) latest.current.onReverseGeocode?.(address, point);
          },
        })
      : (() => {
          let disposed = false;
          const geocoder = createLeafletGeocoderClient();
          const leaflet = createLeafletLocationPicker({
            element: mapElement.current,
            value: latest.current.value,
            disabled: latest.current.disabled,
            locale: latest.current.locale,
            onChange: onPointChange,
            onStatus,
            onReverseGeocode: (address, point) => {
              if (!disposed && !latest.current.disabled) {
                latest.current.onReverseGeocode?.(address, point);
              }
            },
            reverseGeocode: point => geocoder.reverseGeocode(point),
          });
          const applyGeocodedOutcome = (outcome: GeocodeOutcome): GeocodeOutcome => {
            if (!disposed && !latest.current.disabled && outcome.ok) {
              leaflet.setValue(outcome.point, { pan: true });
              onPointChange(outcome.point);
            }
            return outcome;
          };
          return {
            ready: leaflet.ready,
            setValue: (point, options) => leaflet.setValue(point, options),
            setDisabled: nextDisabled => leaflet.setDisabled(nextDisabled),
            placeAtCenter: () => leaflet.placeAtCenter(),
            geocodeAddress: async address => {
              if (disposed) return { ok: false as const, reason: "unavailable" as const };
              return applyGeocodedOutcome(await geocoder.geocodeAddress(address));
            },
            selectPrediction: async placeId => {
              if (disposed) return { ok: false as const, reason: "unavailable" as const };
              return applyGeocodedOutcome(await geocoder.selectPrediction(placeId));
            },
            getSuggestions: async input => {
              if (disposed) return [];
              return geocoder.getSuggestions(input);
            },
            dispose: () => {
              disposed = true;
              leaflet.dispose();
            },
          };
        })();
    picker.current = session;
    if (controlsRef) {
      controlsRef.current = {
        provider: useGoogleMaps ? "google" : "leaflet",
        geocodeAddress: address => session.geocodeAddress(address),
        selectPrediction: placeId => session.selectPrediction(placeId),
        getSuggestions: input => session.getSuggestions(input),
        panTo: point => session.setValue(point, { pan: true }),
      };
    }
    return () => {
      if (controlsRef) {
        controlsRef.current = null;
      }
      session.dispose();
      picker.current = null;
    };
  }, [attempt, locale, apiKey, mapId, controlsRef, useGoogleMaps]);

  return (
    <section
      className="space-y-3 rounded-2xl border p-3.5"
      style={{
        borderColor: "var(--border-subtle)",
        backgroundColor: "var(--surface-raised)",
      }}
      aria-label={isVi ? "Chọn vị trí đề xuất" : "Proposal location picker"}
    >
      <p
        ref={statusElement}
        id={descriptionId}
        tabIndex={-1}
        role={status.phase === "error" ? "alert" : "status"}
        className={
          status.phase === "error"
            ? "m-0 text-sm text-destructive"
            : "m-0 text-sm text-muted-foreground"
        }
      >
        {status.message}
      </p>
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
          data-testid="proposal-map-canvas"
          data-map-provider={useGoogleMaps ? "google" : "leaflet"}
          data-map-ready={status.phase === "ready" ? "true" : "false"}
          data-map-lat={value ? String(value.latitude) : undefined}
          data-map-lng={value ? String(value.longitude) : undefined}
          data-map-draggable={disabled ? "false" : "true"}
          className={
            disabled
              ? "h-80 w-full pointer-events-none opacity-60"
              : "h-80 w-full cursor-crosshair"
          }
          role="region"
          aria-label={isVi ? "Bản đồ chọn vị trí đề xuất" : "Proposal location map"}
          aria-describedby={descriptionId}
          aria-busy={status.phase === "loading"}
          inert={disabled || undefined}
        >
          <div ref={mapElement} className="h-full w-full" />
        </div>
        {status.phase === "loading" && (
          <div
            aria-hidden="true"
            data-testid="proposal-picker-skeleton"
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
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          className="rounded-full"
          disabled={disabled || status.phase !== "ready"}
          onClick={() => {
            if (!disabled) picker.current?.placeAtCenter();
          }}
        >
          {isVi ? "Đặt ghim ở tâm bản đồ" : "Place pin at map center"}
        </Button>
        {status.phase === "error" && status.retryable && (
          <Button
            type="button"
            variant="outline"
            className="rounded-full"
            disabled={disabled}
            onClick={() => {
              if (disabled) return;
              statusElement.current?.focus();
              setAttempt(current => current + 1);
            }}
          >
            {isVi ? "Thử tải lại bản đồ" : "Retry map"}
          </Button>
        )}
      </div>
      <p
        role="status"
        className={
          value
            ? "m-0 rounded-xl border border-border bg-background px-3 py-2 text-sm font-medium tabular-nums"
            : "m-0 text-sm text-muted-foreground"
        }
      >
        {value
          ? `${isVi ? "Ghim đã chọn: " : "Selected pin: "}${value.latitude}, ${value.longitude}`
          : isVi
            ? "Chưa có ghim. Tìm địa chỉ ở trên hoặc nhấp lên bản đồ."
            : "No pin yet. Search an address above or click the map."}
      </p>
    </section>
  );
}
