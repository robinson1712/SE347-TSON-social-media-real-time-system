"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Bookmark, ChevronDown, Coffee, ExternalLink, MapPin, Plus, RotateCcw, Search, ShoppingBag, SlidersHorizontal, Star, UtensilsCrossed, X } from "lucide-react";
import { api, SessionChangedError } from "@/lib/api-client";
import { getSavedPlaces, setSavedPlace } from "@/lib/recommendation-api";
import type { PlaceSummary } from "@/lib/recommendation-contract";
import { DEFAULT_LOCALE, resolveLocaleTools, translate, type CopyKey, type Locale } from "@/lib/i18n";
import {
  buildGoogleMapsDirectionsUrl,
  businessStatusLabel,
  categoryDisplayName,
  parsePlaceDetail,
  parsePlacePage,
  priceLevelLabel,
  resolveVisiblePlaceCoverImageUrl,
  type PlaceAreaSummary,
  type PlaceDetail,
  type PlacePage,
} from "@/lib/place-contract";
import {
  amenityDisplayName,
  areaDisplayName,
  attributeSeamOptionsForCategory,
  buildPlaceSearchPath,
  CANONICAL_AMENITY_OPTIONS,
  CANONICAL_AREA_OPTIONS,
  CANONICAL_PRICE_OPTIONS,
  DEFAULT_PLACE_FILTER_CAPABILITIES,
  hasActivePlaceFilters,
  parseAmenityList,
  parseAreaList,
  PLACE_RATING_THRESHOLDS,
  priceLevelDisplayLabel,
  pruneAttributeIdsForCategory,
  toggleFilterId,
  validatePlaceSearchQuery,
  type AmenityDefinition,
} from "@/lib/place-filter-contract";
import { PROPOSAL_CATEGORIES } from "@/lib/proposal-contract";
import { sanitizeUiError } from "@/lib/ui-error";
import { SecureImage } from "./secure-media";
import { useSocial } from "./social-provider";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { PlaceCardSkeleton, Skeleton } from "./ui/skeleton";

type ResultState =
  | { key: string; status: "ready"; data: PlacePage }
  | { key: string; status: "error"; cause?: unknown };

const PAGE_SIZE = 12;

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function safeLocale(social: unknown): {
  locale: Locale;
  t: (key: CopyKey, params?: Record<string, string | number>) => string;
} {
  if (typeof resolveLocaleTools === "function") {
    const tools = resolveLocaleTools(social as { locale?: unknown; setLocale?: (next: Locale) => void });
    return { locale: tools.locale, t: tools.t };
  }
  return {
    locale: DEFAULT_LOCALE,
    t: (key, params) => (typeof translate === "function" ? translate(DEFAULT_LOCALE, key, params) : String(key)),
  };
}

function placeCategoryVisual(categoryId: string) {
  switch (categoryId) {
    case "cafe":
      return {
        Icon: Coffee,
        gradient: "var(--accent-soft)",
        iconBg: "var(--accent-soft)",
        iconColor: "var(--accent-ink)",
      };
    case "restaurant-food":
      return {
        Icon: UtensilsCrossed,
        gradient: "var(--status-open-soft)",
        iconBg: "var(--status-open-soft)",
        iconColor: "var(--status-open)",
      };
    case "fashion-store":
      return {
        Icon: ShoppingBag,
        gradient: "var(--surface-subtle)",
        iconBg: "var(--surface-subtle)",
        iconColor: "var(--text-main)",
      };
    default:
      return {
        Icon: MapPin,
        gradient: "var(--surface-subtle)",
        iconBg: "var(--accent-soft)",
        iconColor: "var(--accent-ink)",
      };
  }
}

function renderPlaceCard(
  place: PlaceDetail,
  locale: Locale,
  t: (key: CopyKey, params?: Record<string, string | number>) => string,
  authenticated: boolean,
  failedCoverUrls: ReadonlySet<string>,
  onCoverError: (url: string) => void,
  savedState?: {
    savedIds: ReadonlySet<string>;
    savingId: string | null;
    onToggleSave: (place: PlaceDetail) => void;
  },
) {
  const directionsUrl = buildGoogleMapsDirectionsUrl(place.location.latitude, place.location.longitude);
  const primaryLabel = categoryDisplayName(place.primaryCategoryId, locale, place.primaryCategory?.name);
  const secondaryItems = place.secondaryCategoryIds.map(id => {
    const serverName = place.secondaryCategories?.find(cat => cat.id === id)?.name;
    return { id, label: categoryDisplayName(id, locale, serverName) };
  });
  const hasScore = typeof place.rating === "number" && Number.isFinite(place.rating);
  const isClosed = place.businessStatus !== "ACTIVE";
  const { Icon: CategoryIcon, gradient, iconBg, iconColor } = placeCategoryVisual(place.primaryCategoryId);
  const coverUrl = resolveVisiblePlaceCoverImageUrl(place.coverImageUrl, authenticated);
  const showCover = Boolean(coverUrl && !failedCoverUrls.has(coverUrl));

  return (
    <div key={place.id} className="bento-shell">
      <article
        data-testid={`place-card-${place.id}`}
        className="bento-core overflow-hidden flex flex-col justify-between h-full min-w-0"
      >
        {showCover && coverUrl ? (
          <Link
            href={`/places/${encodeURIComponent(place.id)}`}
            data-testid={`place-card-cover-${place.id}`}
            className="block relative h-40 w-full overflow-hidden border-b"
            style={{ backgroundColor: "var(--surface-subtle)", borderColor: "var(--border-subtle)" }}
          >
            {coverUrl.startsWith("/api/media/") ? (
              <SecureImage
                src={coverUrl}
                alt={place.name}
                allowAnonymous
                className="h-40 w-full object-cover"
              />
            ) : (
              <img
                src={coverUrl}
                alt={place.name}
                loading="lazy"
                className="h-40 w-full object-cover"
                onError={() => onCoverError(coverUrl)}
              />
            )}
          </Link>
        ) : (
          <Link
            href={`/places/${encodeURIComponent(place.id)}`}
            data-testid={`place-card-cover-fallback-${place.id}`}
            aria-hidden="true"
            tabIndex={-1}
            className="flex relative h-40 w-full items-center justify-center overflow-hidden border-b no-underline"
            style={{ backgroundColor: gradient, borderColor: "var(--border-subtle)" }}
          >
            <span
              className="inline-flex h-12 w-12 items-center justify-center rounded-2xl border"
              style={{
                backgroundColor: iconBg,
                borderColor: "var(--border-subtle)",
                color: iconColor,
              }}
            >
              <CategoryIcon size={24} strokeWidth={1.75} aria-hidden="true" />
            </span>
          </Link>
        )}
        {/* Warm Category Header Strip */}
        <div
          className="px-4 py-3 flex items-center justify-between gap-2 border-b"
          style={{ background: gradient, borderColor: "var(--border-subtle)" }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
              style={{ backgroundColor: iconBg, color: iconColor }}
              aria-hidden="true"
            >
              <CategoryIcon size={16} />
            </span>
            <span
              className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold truncate"
              style={{ backgroundColor: "var(--surface-card)", color: "var(--text-main)" }}
            >
              {primaryLabel}
            </span>
          </div>

          <div
            data-testid={`place-card-rating-${place.id}`}
            className="shrink-0 rounded-full border px-2.5 py-1 text-right tabular-nums"
            style={{
              backgroundColor: hasScore ? "var(--surface-card)" : "var(--surface-subtle)",
              borderColor: hasScore ? "color-mix(in srgb, var(--score-amber) 35%, var(--border-subtle))" : "var(--border-subtle)",
              color: hasScore ? "var(--score-amber)" : "var(--text-sub)",
            }}
          >
            {hasScore ? (
              <span className="inline-flex items-center gap-1 text-xs font-bold">
                <Star size={12} fill="currentColor" aria-hidden="true" />
                <span>{(place.rating as number).toFixed(1)}</span>
                {typeof place.reviewCount === "number" && (
                  <span className="text-[10.5px] font-medium opacity-80">
                    ({t("places.reviewsCount", { count: place.reviewCount })})
                  </span>
                )}
              </span>
            ) : (
              <span className="text-[11px] font-semibold">{t("places.unratedBadge")}</span>
            )}
          </div>
        </div>

        <div className="p-4 flex flex-col justify-between gap-3 flex-1 min-w-0">
          <div className="min-w-0 space-y-2">
            {(secondaryItems.length > 0 || isClosed || place.priceLevel || place.area) && (
              <div className="flex flex-wrap items-center gap-1.5">
                {secondaryItems.map(cat => (
                  <span
                    key={cat.id}
                    className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium border"
                    style={{
                      backgroundColor: "var(--surface-subtle)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-sub)",
                    }}
                  >
                    {cat.label}
                  </span>
                ))}
                {isClosed && (
                  <span
                    data-testid={`place-card-status-${place.id}`}
                    className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                    style={
                      place.businessStatus === "TEMPORARILY_CLOSED"
                        ? { backgroundColor: "var(--score-amber-soft)", color: "var(--score-amber)" }
                        : { backgroundColor: "color-mix(in srgb, var(--danger) 12%, transparent)", color: "var(--danger)" }
                    }
                  >
                    {businessStatusLabel(place.businessStatus, locale)}
                  </span>
                )}
                {place.priceLevel && (
                  <span
                    data-testid={`place-card-price-${place.id}`}
                    className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold border break-words"
                    style={{
                      backgroundColor: "var(--surface-subtle)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-main)",
                    }}
                  >
                    {priceLevelLabel(place.priceLevel, locale)}
                  </span>
                )}
                {place.area && (
                  <span
                    data-testid={`place-card-area-${place.id}`}
                    className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium border break-words"
                    style={{
                      backgroundColor: "var(--surface-subtle)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-sub)",
                    }}
                  >
                    {areaDisplayName(place.area, locale)}
                  </span>
                )}
              </div>
            )}

            <h2 className="m-0 text-[17px] font-bold leading-snug tracking-tight break-words [overflow-wrap:anywhere]" style={{ color: "var(--text-main)" }}>
              <Link
                href={`/places/${encodeURIComponent(place.id)}`}
                className="no-underline hover:underline"
                style={{ color: "inherit" }}
              >
                {place.name}
              </Link>
            </h2>

            <p className="m-0 flex items-start gap-1.5 text-[12.5px] leading-relaxed break-words [overflow-wrap:anywhere]" style={{ color: "var(--text-sub)" }}>
              <MapPin size={13} className="mt-0.5 shrink-0" style={{ color: "var(--accent)" }} aria-hidden="true" />
              <span>{place.location.address}</span>
            </p>
          </div>

          <div
            className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <Link
              href={`/places/${encodeURIComponent(place.id)}`}
              data-testid={`place-card-view-${place.id}`}
              className="vibe-cta inline-flex items-center rounded-full px-3.5 py-1.5 text-xs font-semibold no-underline"
              style={{ background: "var(--vibe-gradient)", color: "var(--cta-fg)" }}
            >
              {t("places.viewDetail")}
            </Link>

            <div className="flex flex-wrap items-center gap-1.5">
              {authenticated && savedState && (() => {
                const isSaved = savedState.savedIds.has(place.id);
                const busy = savedState.savingId === place.id;
                return (
                  <button
                    type="button"
                    data-testid={`place-save-btn-${place.id}`}
                    data-saved={isSaved ? "true" : "false"}
                    aria-pressed={isSaved}
                    disabled={busy}
                    onClick={() => savedState.onToggleSave(place)}
                    className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold border cursor-pointer transition-[background-color,border-color] duration-150"
                    style={
                      isSaved
                        ? {
                            backgroundColor: "var(--accent-soft)",
                            borderColor: "var(--accent)",
                            color: "var(--accent-ink)",
                          }
                        : {
                            backgroundColor: "var(--surface-solid)",
                            borderColor: "var(--border-strong)",
                            color: "var(--text-main)",
                          }
                    }
                  >
                    <Bookmark size={12} fill={isSaved ? "currentColor" : "none"} aria-hidden="true" />
                    <span>{isSaved ? t("saved.buttonSaved") : t("saved.buttonSave")}</span>
                  </button>
                );
              })()}
              {directionsUrl && (
                <a
                  href={directionsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid={`place-card-directions-${place.id}`}
                  className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold border border-[var(--border-strong)] bg-[var(--surface-solid)] text-foreground no-underline hover:bg-[var(--surface-tray)] transition-[background-color,border-color,transform] duration-150"
                >
                  <span>{t("places.directions")}</span>
                  <ExternalLink size={11} aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
        </div>
      </article>
    </div>
  );
}

function normalizeInitialCategory(value: string | undefined): string {
  const trimmed = value?.trim();
  if (trimmed && PROPOSAL_CATEGORIES.some(cat => cat.id === trimmed)) {
    return trimmed;
  }
  return "all";
}

function foldVietnameseSearchText(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

export function PlaceDiscovery({
  initialCategory,
  requestPlaces,
  requestAmenities,
  requestAreas,
}: {
  initialCategory?: string;
  requestPlaces?: (path: string, options?: { signal?: AbortSignal; anonymous?: boolean }) => Promise<unknown>;
  requestAmenities?: (options?: { signal?: AbortSignal; anonymous?: boolean }) => Promise<unknown>;
  requestAreas?: (options?: { signal?: AbortSignal; anonymous?: boolean }) => Promise<unknown>;
}) {
  const social = useSocial();
  const { locale, t } = safeLocale(social);
  const sessionObj =
    (social as { session?: { accountId?: string; user?: { id?: string } } | null } | null | undefined)?.session ??
    (typeof api.getSession === "function" ? (api.getSession() as { accountId?: string; user?: { id?: string } } | null) : null);
  const authenticated = Boolean(sessionObj);
  const sessionAccountKey = sessionObj
    ? (sessionObj.accountId || sessionObj.user?.id || "__auth__")
    : "";

  const normalizedInitialCategory = normalizeInitialCategory(initialCategory);
  const [searchInput, setSearchInput] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [categoryId, setCategoryId] = useState<string>(normalizedInitialCategory);
  const [minRating, setMinRating] = useState<number | null>(null);
  const [selectedAttributeIds, setSelectedAttributeIds] = useState<string[]>([]);
  const [selectedAmenityIds, setSelectedAmenityIds] = useState<string[]>([]);
  const [selectedPriceLevels, setSelectedPriceLevels] = useState<string[]>([]);
  const [selectedAreaIds, setSelectedAreaIds] = useState<string[]>([]);
  const [amenityOptions, setAmenityOptions] = useState<AmenityDefinition[]>(() =>
    CANONICAL_AMENITY_OPTIONS.map(option => ({ id: option.id, name: option.labelVi })),
  );
  const [amenitiesStatus, setAmenitiesStatus] = useState<"loading" | "ready" | "fallback">("loading");
  const [amenitiesReloadToken, setAmenitiesReloadToken] = useState(0);
  const [areaOptions, setAreaOptions] = useState<PlaceAreaSummary[]>(() => [...CANONICAL_AREA_OPTIONS]);
  const [areasStatus, setAreasStatus] = useState<"loading" | "ready" | "fallback">("loading");
  const [areasReloadToken, setAreasReloadToken] = useState(0);
  const [page, setPage] = useState(0);
  const [reloadToken, setReloadToken] = useState(0);
  const [resultState, setResultState] = useState<ResultState | null>(null);
  const [savedOnly, setSavedOnly] = useState(false);
  const [savedReloadToken, setSavedReloadToken] = useState(0);
  const [savedPlacesState, setSavedPlacesState] = useState<{
    key: string;
    status: "ready" | "error";
    items: PlaceSummary[];
  }>({ key: "", status: "ready", items: [] });
  const [hydratedSavedState, setHydratedSavedState] = useState<{ key: string; byId: Record<string, PlaceDetail> }>({ key: "", byId: {} });
  const [savedHydrationFailedState, setSavedHydrationFailedState] = useState<{ key: string; ids: Record<string, true> }>({ key: "", ids: {} });
  const [savingPlaceId, setSavingPlaceId] = useState<string | null>(null);
  const [failedCoverUrls, setFailedCoverUrls] = useState<ReadonlySet<string>>(() => new Set());
  const markCoverFailed = (url: string) => {
    setFailedCoverUrls(prev => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  };

  const requestSeq = useRef(0);
  const fetcherRef = useRef(requestPlaces);
  useEffect(() => {
    fetcherRef.current = requestPlaces;
  }, [requestPlaces]);

  const amenitiesFetcherRef = useRef(requestAmenities);
  useEffect(() => {
    amenitiesFetcherRef.current = requestAmenities;
  }, [requestAmenities]);

  const areasFetcherRef = useRef(requestAreas);
  useEffect(() => {
    areasFetcherRef.current = requestAreas;
  }, [requestAreas]);

  const savedListKey = `${sessionAccountKey}:${savedReloadToken}`;
  useEffect(() => {
    if (!authenticated || typeof getSavedPlaces !== "function") {
      return;
    }
    let active = true;
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    void getSavedPlaces(controller?.signal)
      .then(items => {
        if (!active) return;
        if (Array.isArray(items)) {
          setSavedPlacesState({ key: savedListKey, status: "ready", items });
        } else {
          setSavedPlacesState(prev => ({
            key: savedListKey,
            status: "error",
            items: prev.key.startsWith(`${sessionAccountKey}:`) ? prev.items : [],
          }));
        }
      })
      .catch(cause => {
        if (!active || isAbortError(cause)) return;
        setSavedPlacesState(prev => ({
          key: savedListKey,
          status: "error",
          items: prev.key.startsWith(`${sessionAccountKey}:`) ? prev.items : [],
        }));
      });
    return () => {
      active = false;
      controller?.abort();
    };
  }, [authenticated, savedListKey, sessionAccountKey]);

  const savedListLoading =
    authenticated && typeof getSavedPlaces === "function" && savedPlacesState.key !== savedListKey;
  const savedListError =
    authenticated && savedPlacesState.key === savedListKey && savedPlacesState.status === "error";
  const effectiveSavedPlaces =
    authenticated && savedPlacesState.key.startsWith(`${sessionAccountKey}:`) ? savedPlacesState.items : [];
  const hydratedSavedById =
    authenticated && hydratedSavedState.key === sessionAccountKey ? hydratedSavedState.byId : {};
  const settledSavedFailures =
    authenticated && savedHydrationFailedState.key === sessionAccountKey ? savedHydrationFailedState.ids : {};
  const effectiveSavedOnly = authenticated && savedOnly;
  const hasServerOnlyPlaceFilters = selectedAttributeIds.length > 0 || selectedAmenityIds.length > 0;
  const savedPlaceIds = new Set(effectiveSavedPlaces.map(item => item.placeId));

  function handleToggleSavePlace(place: PlaceDetail) {
    if (!authenticated || savingPlaceId === place.id || typeof setSavedPlace !== "function") return;
    const wasSaved = savedPlaceIds.has(place.id);
    const nextSaved = !wasSaved;
    const summary: PlaceSummary = {
      placeId: place.id,
      name: place.name,
      categoryId: place.primaryCategoryId,
      categoryName: categoryDisplayName(place.primaryCategoryId, locale, place.primaryCategory?.name),
      rating: place.rating ?? null,
    };
    const updateSavedItems = (updater: (curr: PlaceSummary[]) => PlaceSummary[]) => {
      setSavedPlacesState(prev => ({
        key: savedListKey,
        status: "ready",
        items: updater(prev.key.startsWith(`${sessionAccountKey}:`) ? prev.items : []),
      }));
    };
    setSavingPlaceId(place.id);
    if (nextSaved) {
      updateSavedItems(curr => [...curr.filter(item => item.placeId !== place.id), summary]);
    } else {
      updateSavedItems(curr => curr.filter(item => item.placeId !== place.id));
    }
    void setSavedPlace(place.id, nextSaved)
      .then(() => {
        if (typeof social.setToast === "function") {
          social.setToast(nextSaved ? t("saved.toastAdded") : t("saved.toastRemoved"));
        }
      })
      .catch(() => {
        if (nextSaved) {
          updateSavedItems(curr => curr.filter(item => item.placeId !== place.id));
        } else {
          updateSavedItems(curr => [...curr.filter(item => item.placeId !== place.id), summary]);
        }
        if (typeof social.setToast === "function") {
          social.setToast(locale === "en" ? "Could not update saved place." : "Không thể cập nhật địa điểm đã lưu.", true);
        }
      })
      .finally(() => {
        setSavingPlaceId(current => (current === place.id ? null : current));
      });
  }

  useEffect(() => {
    let active = true;
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const call =
      amenitiesFetcherRef.current ??
      ((options?: { signal?: AbortSignal; anonymous?: boolean }) => api.request<unknown>("/api/amenities", options));
    const options = controller
      ? { signal: controller.signal, anonymous: !authenticated }
      : { anonymous: !authenticated };

    void call(options)
      .then(raw => {
        if (!active) return;
        const parsed = parseAmenityList(raw);
        if (!parsed) {
          setAmenitiesStatus("fallback");
          return;
        }
        setAmenityOptions(parsed);
        setAmenitiesStatus("ready");
      })
      .catch(cause => {
        if (!active) return;
        if (cause instanceof SessionChangedError || isAbortError(cause)) return;
        setAmenitiesStatus("fallback");
      });

    return () => {
      active = false;
      controller?.abort();
    };
  }, [amenitiesReloadToken, authenticated]);

  useEffect(() => {
    let active = true;
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const call =
      areasFetcherRef.current ??
      ((options?: { signal?: AbortSignal; anonymous?: boolean }) => api.request<unknown>("/api/areas", options));
    const options = controller
      ? { signal: controller.signal, anonymous: !authenticated }
      : { anonymous: !authenticated };

    void call(options)
      .then(raw => {
        if (!active) return;
        const parsed = parseAreaList(raw);
        if (!parsed) {
          setAreasStatus("fallback");
          return;
        }
        setAreaOptions(parsed);
        setAreasStatus("ready");
      })
      .catch(cause => {
        if (!active) return;
        if (cause instanceof SessionChangedError || isAbortError(cause)) return;
        setAreasStatus("fallback");
      });

    return () => {
      active = false;
      controller?.abort();
    };
  }, [areasReloadToken, authenticated]);

  const queryValidationError = validatePlaceSearchQuery(searchInput, locale);

  useEffect(() => {
    if (searchInput === appliedQuery) return;
    if (validatePlaceSearchQuery(searchInput, locale) !== null) return;
    const timer = setTimeout(() => {
      setAppliedQuery(searchInput);
      setPage(0);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput, appliedQuery, locale]);

  const requestKey = `${appliedQuery}\0${categoryId}\0${minRating ?? ""}\0${selectedAttributeIds.join(",")}\0${selectedAmenityIds.join(",")}\0${selectedPriceLevels.join(",")}\0${selectedAreaIds.join(",")}\0${page}\0${reloadToken}\0${authenticated ? "1" : "0"}`;
  const queryPath = buildPlaceSearchPath(
    {
      q: appliedQuery,
      categoryId,
      minRating,
      attributeIds: selectedAttributeIds,
      amenityIds: selectedAmenityIds,
      priceLevels: selectedPriceLevels,
      areaIds: selectedAreaIds,
      page,
      size: PAGE_SIZE,
    },
    DEFAULT_PLACE_FILTER_CAPABILITIES,
  );

  useEffect(() => {
    let active = true;
    const seq = ++requestSeq.current;
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const call =
      fetcherRef.current ??
      ((path: string, options?: { signal?: AbortSignal; anonymous?: boolean }) => api.request<unknown>(path, options));
    const options = controller
      ? { signal: controller.signal, anonymous: !authenticated }
      : { anonymous: !authenticated };

    void call(queryPath, options)
      .then(raw => {
        if (!active || seq !== requestSeq.current) return;
        const parsed = parsePlacePage(raw);
        if (!parsed) {
          setResultState({ key: requestKey, status: "error" });
          return;
        }
        setResultState({ key: requestKey, status: "ready", data: parsed });
      })
      .catch(cause => {
        if (!active || seq !== requestSeq.current) return;
        if (cause instanceof SessionChangedError || isAbortError(cause)) return;
        setResultState({ key: requestKey, status: "error", cause });
      });

    return () => {
      active = false;
      controller?.abort();
    };
  }, [requestKey, queryPath, authenticated]);

  const loading = resultState === null || resultState.key !== requestKey;
  const filtersActive = effectiveSavedOnly || hasActivePlaceFilters({
    q: searchInput || appliedQuery,
    categoryId,
    minRating,
    attributeIds: selectedAttributeIds,
    amenityIds: selectedAmenityIds,
    priceLevels: selectedPriceLevels,
    areaIds: selectedAreaIds,
  });
  const attributeOptions = attributeSeamOptionsForCategory(categoryId, locale);
  const allAttributeOptions = attributeSeamOptionsForCategory("all", locale);
  const hasActiveFilterPills =
    categoryId !== "all" ||
    minRating !== null ||
    selectedAttributeIds.length > 0 ||
    selectedAmenityIds.length > 0 ||
    selectedPriceLevels.length > 0 ||
    selectedAreaIds.length > 0;

  function handleSearchSubmit(event: FormEvent) {
    event.preventDefault();
    if (queryValidationError !== null) return;
    setAppliedQuery(searchInput);
    setPage(0);
  }

  function handleSelectCategory(nextCategory: string) {
    setCategoryId(nextCategory);
    setSelectedAttributeIds(prev => pruneAttributeIdsForCategory(prev, nextCategory));
    setPage(0);
  }

  function handleSelectRating(nextRating: number | null) {
    setMinRating(nextRating);
    setPage(0);
  }

  function handleToggleAttribute(id: string) {
    setSelectedAttributeIds(prev => toggleFilterId(prev, id));
    setPage(0);
  }

  function handleToggleAmenity(id: string) {
    setSelectedAmenityIds(prev => toggleFilterId(prev, id));
    setPage(0);
  }

  function handleTogglePriceLevel(id: string) {
    setSelectedPriceLevels(prev => toggleFilterId(prev, id));
    setPage(0);
  }

  function handleToggleArea(id: string) {
    setSelectedAreaIds(prev => toggleFilterId(prev, id));
    setPage(0);
  }

  function handleRetryAmenities() {
    setAmenitiesStatus("loading");
    setAmenitiesReloadToken(current => current + 1);
  }

  function handleRetryAreas() {
    setAreasStatus("loading");
    setAreasReloadToken(current => current + 1);
  }

  function handleClearAll() {
    setSearchInput("");
    setAppliedQuery("");
    setCategoryId("all");
    setMinRating(null);
    setSelectedAttributeIds([]);
    setSelectedAmenityIds([]);
    setSelectedPriceLevels([]);
    setSelectedAreaIds([]);
    setSavedOnly(false);
    setSavedHydrationFailedState({ key: sessionAccountKey, ids: {} });
    setPage(0);
  }

  const readyData = resultState?.status === "ready" ? resultState.data : null;
  const loadedPlaceIds = new Set(readyData ? readyData.content.map(item => item.id) : []);
  const pendingSavedIds =
    effectiveSavedOnly && !hasServerOnlyPlaceFilters && readyData && !loading
      ? effectiveSavedPlaces
          .map(item => item.placeId)
          .filter(id => id && !loadedPlaceIds.has(id) && !hydratedSavedById[id] && !settledSavedFailures[id])
          .slice(0, 30)
      : [];
  const pendingSavedKey = pendingSavedIds.join(",");
  const hydratingSaved = pendingSavedIds.length > 0;
  const savedHydrationError =
    effectiveSavedOnly &&
    !hasServerOnlyPlaceFilters &&
    Object.keys(settledSavedFailures).some(
      id => savedPlaceIds.has(id) && !loadedPlaceIds.has(id) && !hydratedSavedById[id],
    );
  const savedBusy = effectiveSavedOnly && (savedListLoading || hydratingSaved);
  const savedViewError = effectiveSavedOnly && !savedBusy && (savedListError || savedHydrationError);

  function handleRetrySaved() {
    setSavedHydrationFailedState({ key: sessionAccountKey, ids: {} });
    if (savedListError) {
      setSavedReloadToken(current => current + 1);
    }
  }

  useEffect(() => {
    if (!effectiveSavedOnly || hasServerOnlyPlaceFilters || !pendingSavedKey) return;
    const batch = pendingSavedKey.split(",").filter(Boolean);
    if (batch.length === 0) return;
    let active = true;
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const call =
      fetcherRef.current ??
      ((path: string, options?: { signal?: AbortSignal; anonymous?: boolean }) => api.request<unknown>(path, options));
    void Promise.allSettled(
      batch.map(async id => {
        const raw = await call(`/api/places/${encodeURIComponent(id)}`, controller ? { signal: controller.signal } : undefined);
        return parsePlaceDetail(raw);
      }),
    ).then(results => {
      if (!active) return;
      const additions: Record<string, PlaceDetail> = {};
      const failedIds: Record<string, true> = {};
      results.forEach((entry, index) => {
        if (entry.status === "fulfilled" && entry.value) {
          additions[entry.value.id] = entry.value;
        } else {
          failedIds[batch[index]] = true;
        }
      });
      if (Object.keys(additions).length > 0) {
        setHydratedSavedState(prev => ({
          key: sessionAccountKey,
          byId: { ...(prev.key === sessionAccountKey ? prev.byId : {}), ...additions },
        }));
      }
      if (Object.keys(failedIds).length > 0) {
        setSavedHydrationFailedState(prev => ({
          key: sessionAccountKey,
          ids: { ...(prev.key === sessionAccountKey ? prev.ids : {}), ...failedIds },
        }));
      }
    });
    return () => {
      active = false;
      controller?.abort();
    };
  }, [effectiveSavedOnly, hasServerOnlyPlaceFilters, pendingSavedKey, sessionAccountKey]);

  const matchesActivePlaceFilters = (place: PlaceDetail) => {
    if (categoryId !== "all" && place.primaryCategoryId !== categoryId && !place.secondaryCategoryIds.includes(categoryId)) {
      return false;
    }
    if (minRating !== null && (typeof place.rating !== "number" || place.rating < minRating)) {
      return false;
    }
    if (selectedPriceLevels.length > 0 && (!place.priceLevel || !selectedPriceLevels.includes(place.priceLevel))) {
      return false;
    }
    if (selectedAreaIds.length > 0 && (!place.area?.id || !selectedAreaIds.includes(place.area.id))) {
      return false;
    }
    if (appliedQuery.trim()) {
      const tokens = foldVietnameseSearchText(appliedQuery.trim()).split(/\s+/).filter(Boolean);
      const hay = foldVietnameseSearchText(`${place.name} ${place.location.address}`);
      if (!tokens.every(token => hay.includes(token))) return false;
    }
    return true;
  };
  const visiblePlaces = readyData
    ? effectiveSavedOnly
      ? (() => {
          const byId = new Map<string, PlaceDetail>();
          for (const place of readyData.content) {
            if (savedPlaceIds.has(place.id)) byId.set(place.id, place);
          }
          if (!hasServerOnlyPlaceFilters) {
            for (const saved of effectiveSavedPlaces) {
              if (byId.has(saved.placeId)) continue;
              const hydrated = hydratedSavedById[saved.placeId];
              if (hydrated && matchesActivePlaceFilters(hydrated)) {
                byId.set(hydrated.id, hydrated);
              }
            }
          }
          return [...byId.values()];
        })()
      : readyData.content
    : [];
  const advancedFilterCount =
    selectedAttributeIds.length +
    selectedAmenityIds.length +
    selectedPriceLevels.length +
    selectedAreaIds.length;

  return (
    <div className="flex flex-col gap-4 min-w-0 pb-8">
      <div className="bento-shell">
        <section className="bento-core p-4 sm:p-5 flex flex-col gap-4 min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <p className="m-0 text-sm break-words" style={{ color: "var(--text-sub)" }}>
                {t("places.discoverSubtitle")}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {filtersActive && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-testid="place-filter-clear"
                  onClick={handleClearAll}
                  className="rounded-lg min-h-[38px] shrink-0"
                >
                  <RotateCcw size={13} aria-hidden="true" />
                  <span>{t("places.filterClearAll")}</span>
                </Button>
              )}
              {authenticated && (
                <Link
                  href="/proposals"
                  data-testid="place-discovery-propose-cta"
                  className="inline-flex items-center gap-1.5 rounded-lg px-3.5 min-h-[38px] text-xs font-semibold no-underline shrink-0"
                  style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}
                >
                  <Plus size={14} aria-hidden="true" />
                  <span>{locale === "en" ? "Propose a place" : "Đề xuất địa điểm"}</span>
                </Link>
              )}
            </div>
          </div>

          <form
            data-testid="place-filter-form"
            onSubmit={handleSearchSubmit}
            className="flex flex-wrap sm:flex-nowrap items-center gap-2 min-w-0"
          >
            <label htmlFor="place-filter-search-input" className="sr-only">
              {t("places.searchLabel")}
            </label>
            <div className="relative flex-1 min-w-[180px]">
              <Input
                id="place-filter-search-input"
                type="search"
                data-testid="place-filter-search"
                value={searchInput}
                onChange={event => setSearchInput(event.target.value)}
                placeholder={t("places.searchPlaceholder")}
                aria-invalid={queryValidationError !== null}
                className="rounded-xl h-11 pr-10"
              />
              {searchInput && (
                <button
                  type="button"
                  data-testid="place-filter-search-clear"
                  aria-label={t("places.searchClearInput")}
                  onClick={() => {
                    setSearchInput("");
                    setAppliedQuery("");
                    setPage(0);
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-7 h-7 rounded-full border-0 cursor-pointer"
                  style={{ backgroundColor: "var(--surface-subtle)", color: "var(--text-sub)" }}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              )}
            </div>
            <Button
              type="submit"
              variant="secondary"
              data-testid="place-filter-submit"
              disabled={queryValidationError !== null}
              className="rounded-xl h-11 px-4 shrink-0"
            >
              <Search size={15} aria-hidden="true" />
              <span>{t("places.searchSubmit")}</span>
            </Button>
          </form>

          {queryValidationError && (
            <p
              role="alert"
              data-testid="place-filter-validation"
              className="m-0 text-xs font-medium break-words"
              style={{ color: "var(--danger)" }}
            >
              {queryValidationError}
            </p>
          )}

          {/* Category & Minimum rating primary controls */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 min-w-0">
            <div className="flex flex-col gap-2 min-w-0">
              <span className="text-xs font-semibold" style={{ color: "var(--text-sub)" }}>
                {t("places.filterCategoryLabel")}
              </span>
              <div role="group" aria-label={t("places.filterCategoryLabel")} className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  data-testid="place-filter-category-all"
                  aria-pressed={categoryId === "all"}
                  onClick={() => handleSelectCategory("all")}
                  className="rounded-lg px-3 min-h-[38px] text-xs font-semibold border cursor-pointer"
                  style={{
                    backgroundColor: categoryId === "all" ? "var(--accent)" : "var(--surface-subtle)",
                    borderColor: categoryId === "all" ? "var(--accent)" : "var(--border-subtle)",
                    color: categoryId === "all" ? "var(--accent-fg)" : "var(--text-main)",
                  }}
                >
                  {t("places.filterCategoryAll")}
                </button>
                {PROPOSAL_CATEGORIES.map(category => {
                  const active = categoryId === category.id;
                  return (
                    <button
                      key={category.id}
                      type="button"
                      data-testid={`place-filter-category-${category.id}`}
                      aria-pressed={active}
                      onClick={() => handleSelectCategory(category.id)}
                      className="rounded-lg px-3 min-h-[38px] text-xs font-semibold border cursor-pointer"
                      style={{
                        backgroundColor: active ? "var(--accent)" : "var(--surface-subtle)",
                        borderColor: active ? "var(--accent)" : "var(--border-subtle)",
                        color: active ? "var(--accent-fg)" : "var(--text-main)",
                      }}
                    >
                      {categoryDisplayName(category.id, locale, category.label)}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col gap-2 min-w-0">
              <span className="text-xs font-semibold" style={{ color: "var(--text-sub)" }}>
                {t("places.filterRatingLabel")}
              </span>
              <div role="group" aria-label={t("places.filterRatingLabel")} className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  data-testid="place-filter-rating-any"
                  aria-pressed={minRating === null}
                  onClick={() => handleSelectRating(null)}
                  className="rounded-lg px-3 min-h-[38px] text-xs font-semibold border cursor-pointer"
                  style={{
                    backgroundColor: minRating === null ? "var(--accent)" : "var(--surface-subtle)",
                    borderColor: minRating === null ? "var(--accent)" : "var(--border-subtle)",
                    color: minRating === null ? "var(--accent-fg)" : "var(--text-main)",
                  }}
                >
                  {t("places.filterRatingAny")}
                </button>
                {PLACE_RATING_THRESHOLDS.map(threshold => {
                  const active = minRating === threshold;
                  const cleanLabel = t("places.filterRatingAtLeast", { score: String(threshold) }).replace(/★/g, "").trim();
                  return (
                    <button
                      key={threshold}
                      type="button"
                      data-testid={`place-filter-rating-${threshold}`}
                      aria-pressed={active}
                      onClick={() => handleSelectRating(threshold)}
                      className="inline-flex items-center gap-1 rounded-lg px-3 min-h-[38px] text-xs font-semibold tabular-nums border cursor-pointer"
                      style={{
                        backgroundColor: active ? "var(--score-amber)" : "var(--surface-subtle)",
                        borderColor: active ? "var(--score-amber)" : "var(--border-subtle)",
                        color: active ? "var(--accent-fg)" : "var(--text-main)",
                      }}
                    >
                      <Star size={12} fill={active ? "currentColor" : "none"} aria-hidden="true" />
                      <span>{cleanLabel}</span>
                    </button>
                  );
                })}
                {authenticated && (
                  <button
                    type="button"
                    data-testid="place-filter-saved-only"
                    aria-pressed={effectiveSavedOnly}
                    onClick={() => {
                      setSavedOnly(prev => {
                        const next = !prev;
                        if (next) {
                          setSavedHydrationFailedState({ key: sessionAccountKey, ids: {} });
                          if (savedListError) setSavedReloadToken(current => current + 1);
                        }
                        return next;
                      });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg px-3 min-h-[38px] text-xs font-semibold tabular-nums border cursor-pointer"
                    style={{
                      backgroundColor: effectiveSavedOnly ? "var(--accent)" : "var(--surface-subtle)",
                      borderColor: effectiveSavedOnly ? "var(--accent)" : "var(--border-subtle)",
                      color: effectiveSavedOnly ? "var(--accent-fg)" : "var(--text-main)",
                    }}
                  >
                    <Bookmark size={12} fill={effectiveSavedOnly ? "currentColor" : "none"} aria-hidden="true" />
                    <span>
                      {locale === "en" ? "Saved" : "Đã lưu"}
                      {effectiveSavedPlaces.length > 0 ? ` (${effectiveSavedPlaces.length})` : ""}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Progressive Disclosure for Advanced Filters (Attributes, Amenities, Price, Area) */}
          <details
            data-testid="place-advanced-filters"
            className="group rounded-xl border"
            style={{
              backgroundColor: "var(--surface-canvas)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <summary
              className="flex items-center justify-between gap-2 px-3.5 py-2.5 min-h-[42px] text-xs font-semibold cursor-pointer list-none select-none"
              style={{ color: "var(--text-main)" }}
            >
              <span className="inline-flex items-center gap-2">
                <SlidersHorizontal size={14} style={{ color: "var(--accent)" }} aria-hidden="true" />
                <span>
                  {locale === "en"
                    ? "More filters"
                    : "Bộ lọc nâng cao"}
                </span>
                {advancedFilterCount > 0 && (
                  <span
                    className="tabular-nums rounded-full px-2 py-0.5 text-[11px] font-bold"
                    style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}
                  >
                    {advancedFilterCount}
                  </span>
                )}
              </span>
              <ChevronDown
                size={15}
                className="shrink-0 transition-transform group-open:rotate-180"
                style={{ color: "var(--text-sub)" }}
                aria-hidden="true"
              />
            </summary>

            <div className="px-3.5 pb-4 pt-2 flex flex-col gap-4 border-t" style={{ borderColor: "var(--border-subtle)" }}>
          {/* Review Attributes filter chips */}
          <div className="flex flex-col gap-2 min-w-0">
            <div className="flex flex-wrap items-baseline justify-between gap-2 min-w-0">
              <span className="text-xs font-semibold" style={{ color: "var(--text-main)" }}>
                {t("places.filterAttributesLabel")}
              </span>
              <p id="place-filter-attributes-hint" className="m-0 text-[11px] break-words" style={{ color: "var(--text-sub)" }}>
                {t("places.seamAttributesHint")}
              </p>
            </div>
            <div
              role="group"
              data-testid="place-filter-attributes-group"
              aria-label={t("places.filterAttributesLabel")}
              aria-describedby="place-filter-attributes-hint"
              className="flex flex-wrap gap-1.5 min-w-0"
            >
              {attributeOptions.map(attr => {
                const active = selectedAttributeIds.includes(attr.id);
                return (
                  <button
                    key={attr.id}
                    type="button"
                    data-testid={`place-filter-attr-${attr.id}`}
                    aria-pressed={active}
                    onClick={() => handleToggleAttribute(attr.id)}
                    className="rounded-full px-3 py-1.5 text-xs font-semibold border cursor-pointer"
                    style={{
                      backgroundColor: active ? "var(--accent)" : "var(--surface-subtle)",
                      borderColor: active ? "var(--accent)" : "var(--border-subtle)",
                      color: active ? "var(--accent-fg)" : "var(--text-main)",
                    }}
                  >
                    {attr.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Self-Declared Amenities filter chips (BR-28 separated from Review scores) */}
          <div className="flex flex-col gap-2 min-w-0">
            <div className="flex flex-wrap items-baseline justify-between gap-2 min-w-0">
              <span className="text-xs font-bold uppercase tracking-wider" style={{ color: "var(--text-sub)" }}>
                {t("places.filterAmenitiesLabel")}
              </span>
              <p id="place-filter-amenities-hint" className="m-0 text-[11px] break-words" style={{ color: "var(--text-sub)" }}>
                {t("places.seamAmenitiesHint")}
              </p>
            </div>
            {amenitiesStatus === "loading" && (
              <p
                role="status"
                data-testid="place-amenities-loading"
                className="m-0 text-[11px] break-words"
                style={{ color: "var(--text-sub)" }}
              >
                {t("places.amenitiesLoading")}
              </p>
            )}
            {amenitiesStatus === "fallback" && (
              <div
                data-testid="place-amenities-fallback"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-[11px] min-w-0"
                style={{
                  backgroundColor: "var(--surface-subtle)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-sub)",
                }}
              >
                <span className="break-words min-w-0">{t("places.amenitiesFallbackNotice")}</span>
                <button
                  type="button"
                  data-testid="place-amenities-retry"
                  onClick={handleRetryAmenities}
                  className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold border cursor-pointer shrink-0"
                  style={{
                    backgroundColor: "var(--surface-card)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--accent-ink)",
                  }}
                >
                  {t("shell.retry")}
                </button>
              </div>
            )}
            <div
              role="group"
              data-testid="place-filter-amenities-group"
              aria-label={t("places.filterAmenitiesLabel")}
              aria-describedby="place-filter-amenities-hint"
              className="flex flex-wrap gap-1.5 min-w-0"
            >
              {amenityOptions.map(amenity => {
                const active = selectedAmenityIds.includes(amenity.id);
                return (
                  <button
                    key={amenity.id}
                    type="button"
                    data-testid={`place-filter-amenity-${amenity.id}`}
                    aria-pressed={active}
                    onClick={() => handleToggleAmenity(amenity.id)}
                    className="rounded-full px-3 py-1.5 text-xs font-semibold border cursor-pointer"
                    style={{
                      backgroundColor: active ? "var(--accent)" : "var(--surface-subtle)",
                      borderColor: active ? "var(--accent)" : "var(--border-subtle)",
                      color: active ? "var(--accent-fg)" : "var(--text-main)",
                    }}
                  >
                    {amenityDisplayName(amenity.id, amenity.name, locale)}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Price Tier filter chips */}
          <div className="flex flex-col gap-2 min-w-0">
            <div className="flex flex-wrap items-baseline justify-between gap-2 min-w-0">
              <span className="text-xs font-bold uppercase tracking-wider" style={{ color: "var(--text-sub)" }}>
                {t("places.filterPriceLabel")}
              </span>
              <p id="place-filter-price-hint" className="m-0 text-[11px] break-words" style={{ color: "var(--text-sub)" }}>
                {t("places.seamPriceHint")}
              </p>
            </div>
            <div
              role="group"
              data-testid="place-filter-price-group"
              aria-label={t("places.filterPriceLabel")}
              aria-describedby="place-filter-price-hint"
              className="flex flex-wrap gap-1.5 min-w-0"
            >
              {CANONICAL_PRICE_OPTIONS.map(option => {
                const active = selectedPriceLevels.includes(option.id);
                return (
                  <button
                    key={option.id}
                    type="button"
                    data-testid={`place-filter-price-${option.id}`}
                    aria-pressed={active}
                    onClick={() => handleTogglePriceLevel(option.id)}
                    className="rounded-full px-3 py-1.5 text-xs font-semibold tabular-nums border cursor-pointer break-words"
                    style={{
                      backgroundColor: active ? "var(--accent)" : "var(--surface-subtle)",
                      borderColor: active ? "var(--accent)" : "var(--border-subtle)",
                      color: active ? "var(--accent-fg)" : "var(--text-main)",
                    }}
                  >
                    {locale === "en" ? option.labelEn : option.labelVi}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Area filter chips */}
          <div className="flex flex-col gap-2 min-w-0">
            <div className="flex flex-wrap items-baseline justify-between gap-2 min-w-0">
              <span className="text-xs font-bold uppercase tracking-wider" style={{ color: "var(--text-sub)" }}>
                {t("places.filterAreaLabel")}
              </span>
              <p id="place-filter-area-hint" className="m-0 text-[11px] break-words" style={{ color: "var(--text-sub)" }}>
                {t("places.seamAreaHint")}
              </p>
            </div>
            {areasStatus === "loading" && (
              <p
                role="status"
                data-testid="place-areas-loading"
                className="m-0 text-[11px] break-words"
                style={{ color: "var(--text-sub)" }}
              >
                {t("places.areasLoading")}
              </p>
            )}
            {areasStatus === "fallback" && (
              <div
                data-testid="place-areas-fallback"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-[11px] min-w-0"
                style={{
                  backgroundColor: "var(--surface-subtle)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-sub)",
                }}
              >
                <span className="break-words min-w-0">{t("places.areasFallbackNotice")}</span>
                <button
                  type="button"
                  data-testid="place-areas-retry"
                  onClick={handleRetryAreas}
                  className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold border cursor-pointer shrink-0"
                  style={{
                    backgroundColor: "var(--surface-card)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--accent-ink)",
                  }}
                >
                  {t("shell.retry")}
                </button>
              </div>
            )}
            <div
              role="group"
              data-testid="place-filter-area-group"
              aria-label={t("places.filterAreaLabel")}
              aria-describedby="place-filter-area-hint"
              className="flex flex-wrap gap-1.5 min-w-0"
            >
              {areaOptions.map(area => {
                const active = selectedAreaIds.includes(area.id);
                return (
                  <button
                    key={area.id}
                    type="button"
                    data-testid={`place-filter-area-${area.id}`}
                    aria-pressed={active}
                    onClick={() => handleToggleArea(area.id)}
                    className="rounded-full px-3 py-1.5 text-xs font-semibold border cursor-pointer break-words"
                    style={{
                      backgroundColor: active ? "var(--accent)" : "var(--surface-subtle)",
                      borderColor: active ? "var(--accent)" : "var(--border-subtle)",
                      color: active ? "var(--accent-fg)" : "var(--text-main)",
                    }}
                  >
                    {areaDisplayName(area, locale)}
                  </button>
                );
              })}
            </div>
          </div>
            </div>
          </details>

          {hasActiveFilterPills && (
            <div
              data-testid="place-filter-active-pills"
              className="flex flex-wrap items-center gap-1.5 pt-2 border-t min-w-0"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <span className="text-[11px] font-semibold shrink-0" style={{ color: "var(--text-sub)" }}>
                {t("places.activeFiltersLabel")}
              </span>
              {categoryId !== "all" && (() => {
                const label = categoryDisplayName(
                  categoryId,
                  locale,
                  PROPOSAL_CATEGORIES.find(c => c.id === categoryId)?.label,
                );
                return (
                  <button
                    key="category"
                    type="button"
                    data-testid="place-filter-remove-category"
                    aria-label={t("places.removeFilter", { label })}
                    onClick={() => handleSelectCategory("all")}
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold border cursor-pointer"
                    style={{
                      backgroundColor: "var(--accent-soft)",
                      borderColor: "var(--accent)",
                      color: "var(--accent-ink)",
                    }}
                  >
                    <span>{label}</span>
                    <X size={11} aria-hidden="true" />
                  </button>
                );
              })()}
              {minRating !== null && (() => {
                const label = t("places.filterRatingAtLeast", { score: String(minRating) });
                return (
                  <button
                    key="rating"
                    type="button"
                    data-testid="place-filter-remove-rating"
                    aria-label={t("places.removeFilter", { label })}
                    onClick={() => handleSelectRating(null)}
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold border cursor-pointer"
                    style={{
                      backgroundColor: "var(--score-amber-soft)",
                      borderColor: "var(--score-amber)",
                      color: "var(--score-amber)",
                    }}
                  >
                    <span>{label}</span>
                    <X size={11} aria-hidden="true" />
                  </button>
                );
              })()}
              {selectedAttributeIds.map(id => {
                const label =
                  attributeOptions.find(attr => attr.id === id)?.label ??
                  allAttributeOptions.find(attr => attr.id === id)?.label ??
                  id;
                return (
                  <button
                    key={`attr-${id}`}
                    type="button"
                    data-testid={`place-filter-remove-attr-${id}`}
                    aria-label={t("places.removeFilter", { label })}
                    onClick={() => handleToggleAttribute(id)}
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold border cursor-pointer"
                    style={{
                      backgroundColor: "var(--accent-soft)",
                      borderColor: "var(--accent)",
                      color: "var(--accent-ink)",
                    }}
                  >
                    <span>{label}</span>
                    <X size={11} aria-hidden="true" />
                  </button>
                );
              })}
              {selectedAmenityIds.map(id => {
                const serverName = amenityOptions.find(amenity => amenity.id === id)?.name;
                const label = amenityDisplayName(id, serverName, locale);
                return (
                  <button
                    key={`amenity-${id}`}
                    type="button"
                    data-testid={`place-filter-remove-amenity-${id}`}
                    aria-label={t("places.removeFilter", { label })}
                    onClick={() => handleToggleAmenity(id)}
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold border cursor-pointer"
                    style={{
                      backgroundColor: "var(--accent-soft)",
                      borderColor: "var(--accent)",
                      color: "var(--accent-ink)",
                    }}
                  >
                    <span>{label}</span>
                    <X size={11} aria-hidden="true" />
                  </button>
                );
              })}
              {selectedPriceLevels.map(id => {
                const label = priceLevelDisplayLabel(id, locale);
                return (
                  <button
                    key={`price-${id}`}
                    type="button"
                    data-testid={`place-filter-remove-price-${id}`}
                    aria-label={t("places.removeFilter", { label })}
                    onClick={() => handleTogglePriceLevel(id)}
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold border cursor-pointer break-words"
                    style={{
                      backgroundColor: "var(--accent-soft)",
                      borderColor: "var(--accent)",
                      color: "var(--accent-ink)",
                    }}
                  >
                    <span>{label}</span>
                    <X size={11} aria-hidden="true" />
                  </button>
                );
              })}
              {selectedAreaIds.map(id => {
                const area = areaOptions.find(item => item.id === id) ?? { id };
                const label = areaDisplayName(area, locale);
                return (
                  <button
                    key={`area-${id}`}
                    type="button"
                    data-testid={`place-filter-remove-area-${id}`}
                    aria-label={t("places.removeFilter", { label })}
                    onClick={() => handleToggleArea(id)}
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold border cursor-pointer break-words"
                    style={{
                      backgroundColor: "var(--accent-soft)",
                      borderColor: "var(--accent)",
                      color: "var(--accent-ink)",
                    }}
                  >
                    <span>{label}</span>
                    <X size={11} aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Status strip & results summary */}
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0 px-1">
        {readyData ? (
          <p data-testid="place-discovery-summary" className="m-0 text-xs font-semibold tabular-nums" style={{ color: "var(--text-sub)" }}>
            {savedBusy && visiblePlaces.length === 0
              ? t("places.discoveryLoading")
              : savedViewError && visiblePlaces.length === 0
                ? (locale === "en" ? "Could not load saved places" : "Không tải được địa điểm đã lưu")
                : t("places.resultsSummary", { total: effectiveSavedOnly ? visiblePlaces.length : readyData.totalElements })}
          </p>
        ) : (
          <span />
        )}
        {(loading || savedBusy) && readyData && (
          <div
            role="status"
            data-testid="place-discovery-loading"
            aria-label={t("places.discoveryLoading")}
            className="inline-flex items-center gap-2"
          >
            <span className="sr-only">{t("places.discoveryLoading")}</span>
            <Skeleton className="h-5 w-28 rounded-full" />
          </div>
        )}
      </div>

      {loading && !readyData && (
        <div
          role="status"
          data-testid="place-discovery-loading"
          aria-label={t("places.discoveryLoading")}
        >
          <span className="sr-only">{t("places.discoveryLoading")}</span>
          <PlaceCardSkeleton count={4} />
        </div>
      )}

      {resultState?.status === "error" && (
        <div className="bento-shell">
          <div role="alert" className="bento-core p-4 flex flex-wrap items-center justify-between gap-3">
            <p className="m-0 text-sm break-words" style={{ color: "var(--danger)" }}>
              {sanitizeUiError(resultState.cause, t("shell.loadFailed"), locale)}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="place-discovery-retry"
              onClick={() => setReloadToken(current => current + 1)}
              className="rounded-full shrink-0"
            >
              {t("shell.retry")}
            </Button>
          </div>
        </div>
      )}

      {!loading && readyData && !effectiveSavedOnly && readyData.content.length === 0 && (
        <div className="bento-shell">
          <div data-testid="place-discovery-empty" className="bento-core p-8 text-center flex flex-col items-center gap-2.5">
            <p className="m-0 text-sm font-semibold" style={{ color: "var(--text-main)" }}>
              {t("places.discoveryEmpty")}
            </p>
            <p className="m-0 text-xs max-w-md leading-relaxed" style={{ color: "var(--text-sub)" }}>
              {t("places.discoveryEmptyHint")}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 mt-2">
              {filtersActive && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-testid="place-discovery-empty-clear"
                  onClick={handleClearAll}
                  className="rounded-lg min-h-[40px]"
                >
                  {t("places.filterClearAll")}
                </Button>
              )}
              {authenticated && (
                <Link
                  href="/proposals"
                  data-testid="place-discovery-empty-propose"
                  className="inline-flex items-center gap-1.5 rounded-lg px-4 min-h-[40px] text-xs font-semibold no-underline"
                  style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}
                >
                  <Plus size={14} aria-hidden="true" />
                  <span>{locale === "en" ? "Propose a new place" : "Đề xuất địa điểm mới"}</span>
                </Link>
              )}
            </div>
          </div>
        </div>
      )}

      {readyData && !loading && savedBusy && visiblePlaces.length === 0 && (
        <div
          role="status"
          data-testid="place-discovery-saved-loading"
          aria-label={t("places.discoveryLoading")}
        >
          <span className="sr-only">{t("places.discoveryLoading")}</span>
          <PlaceCardSkeleton count={2} />
        </div>
      )}

      {readyData && !loading && savedViewError && visiblePlaces.length === 0 && (
        <div className="bento-shell">
          <div role="alert" data-testid="place-discovery-saved-error" className="bento-core p-6 text-center flex flex-col items-center gap-2.5">
            <p className="m-0 text-sm font-semibold" style={{ color: "var(--danger)" }}>
              {locale === "en"
                ? "Could not load your saved places right now."
                : "Không tải được danh sách địa điểm đã lưu lúc này."}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="place-discovery-saved-retry"
                onClick={handleRetrySaved}
                className="rounded-lg min-h-[38px]"
              >
                {t("shell.retry")}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setSavedOnly(false)}
                className="rounded-lg min-h-[38px]"
              >
                {locale === "en" ? "Show all places" : "Xem tất cả địa điểm"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {readyData && !loading && effectiveSavedOnly && !savedBusy && !savedViewError && visiblePlaces.length === 0 && (
        <div className="bento-shell">
          <div data-testid="place-discovery-saved-empty" className="bento-core p-8 text-center flex flex-col items-center gap-2.5">
            <p className="m-0 text-sm font-semibold" style={{ color: "var(--text-main)" }}>
              {locale === "en" ? "No saved places match the current view" : "Chưa có địa điểm đã lưu nào khớp bộ lọc hiện tại"}
            </p>
            {effectiveSavedPlaces.length > 0 && (
              <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
                {effectiveSavedPlaces.slice(0, 6).map(item => (
                  <Link
                    key={item.placeId}
                    href={`/places/${encodeURIComponent(item.placeId)}`}
                    className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold no-underline"
                    style={{ borderColor: "var(--border-strong)", color: "var(--accent-ink)" }}
                  >
                    <Bookmark size={12} aria-hidden="true" />
                    <span>{item.name}</span>
                  </Link>
                ))}
              </div>
            )}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setSavedOnly(false)}
              className="rounded-lg min-h-[38px] mt-1"
            >
              {locale === "en" ? "Show all places" : "Xem tất cả địa điểm"}
            </Button>
          </div>
        </div>
      )}

      {readyData && visiblePlaces.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 min-w-0">
          {visiblePlaces.map(place =>
            renderPlaceCard(place, locale, t, authenticated, failedCoverUrls, markCoverFailed, {
              savedIds: savedPlaceIds,
              savingId: savingPlaceId,
              onToggleSave: handleToggleSavePlace,
            }),
          )}
        </div>
      )}

      {(!effectiveSavedOnly || hasServerOnlyPlaceFilters) && readyData && readyData.totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="place-discovery-prev"
            disabled={page <= 0 || loading}
            onClick={() => setPage(current => Math.max(0, current - 1))}
            className="rounded-full"
          >
            {t("places.pagePrev")}
          </Button>
          <span data-testid="place-discovery-page-indicator" className="text-xs font-semibold tabular-nums" style={{ color: "var(--text-sub)" }}>
            {t("places.pageIndicator", { page: readyData.page + 1, total: readyData.totalPages })}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="place-discovery-next"
            disabled={readyData.last || loading}
            onClick={() => setPage(current => current + 1)}
            className="rounded-full"
          >
            {t("places.pageNext")}
          </Button>
        </div>
      )}
    </div>
  );
}
