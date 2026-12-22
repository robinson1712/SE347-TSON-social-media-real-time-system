"use client";

import Link from "next/link";
import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import {
  BadgeCheck,
  Building2,
  Clock,
  ImagePlus,
  Info,
  MapPin,
  Pencil,
  Plus,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import "@/app/pages/fanpage.css";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  getFanpagePlaceProfile,
  listAmenities,
  updateFanpagePlaceProfile,
  uploadFanpageMedia,
} from "@/lib/fanpage-api";
import {
  CANONICAL_AMENITIES_FALLBACK,
  FANPAGE_IMAGE_TYPES,
  FANPAGE_PROFILE_MAX_IMAGES_PER_SECTION,
  FANPAGE_PROFILE_MAX_ITEMS_PER_SECTION,
  OPENING_HOURS_KEYS,
  isSafeMediaUrl,
  mapFanpageError,
  validateFanpageImageFile,
  validatePlaceProfileInput,
  type AmenityDefinitionDto,
  type FanpageDto,
  type FanpagePlaceProfileDto,
  type FanpagePlaceProfileImageDto,
  type OpeningHoursKey,
  type UpdateFanpagePlaceProfileInput,
} from "@/lib/fanpage-contract";
import {
  DEFAULT_LOCALE,
  resolveLocaleTools,
  translate,
  type CopyKey,
  type Locale,
} from "@/lib/i18n";
import {
  businessStatusLabel,
  categoryDisplayName,
  formatCoordinate,
  type PlaceDetail,
} from "@/lib/place-contract";
import { SecureImage } from "./secure-media";
import { useSocial } from "./social-provider";

type DraftItemRow = {
  name: string;
  priceText: string;
  currency: string;
  description: string;
  mediaId: string | null;
  imageUrl: string | null;
};

type ProfileLoadState = {
  key: string;
  status: "ready" | "error";
  profile: FanpagePlaceProfileDto | null;
  errorCause: unknown;
  amenities: AmenityDefinitionDto[];
};

const DAY_COPY_KEYS: Record<OpeningHoursKey, CopyKey> = {
  mon: "fanpage.infoDayMon",
  tue: "fanpage.infoDayTue",
  wed: "fanpage.infoDayWed",
  thu: "fanpage.infoDayThu",
  fri: "fanpage.infoDayFri",
  sat: "fanpage.infoDaySat",
  sun: "fanpage.infoDaySun",
  note: "fanpage.infoDayNote",
};

function safeLocale(social: unknown): {
  locale: Locale;
  t: (key: CopyKey, params?: Record<string, string | number>) => string;
} {
  if (typeof resolveLocaleTools === "function") {
    return resolveLocaleTools(
      social as { locale?: unknown; setLocale?: (next: Locale) => void },
    );
  }
  return {
    locale: DEFAULT_LOCALE,
    t: (key, params) =>
      typeof translate === "function"
        ? translate(DEFAULT_LOCALE, key, params)
        : String(key),
  };
}

function canRenderMediaUrl(url: string | null | undefined, authenticated: boolean): url is string {
  if (!isSafeMediaUrl(url)) return false;
  const trimmed = url.trim();
  return trimmed.startsWith("/api/media/") ? authenticated : true;
}

function formatItemPrice(price: number | null, currency: string | null, locale: Locale): string {
  if (price === null) return "";
  const formatted = new Intl.NumberFormat(locale === "en" ? "en-US" : "vi-VN").format(price);
  return `${formatted} ${currency?.trim() || "VND"}`;
}

function formatUpdatedTimestamp(value: string | null | undefined, locale: Locale): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(locale === "en" ? "en-US" : "vi-VN");
}

function toDraftItems(items: FanpagePlaceProfileDto["menuItems"]): DraftItemRow[] {
  return items.map((item) => ({
    name: item.name,
    priceText: item.price !== null ? String(item.price) : "",
    currency: item.currency ?? "",
    description: item.description ?? "",
    mediaId: item.mediaId ?? null,
    imageUrl: item.imageUrl ?? null,
  }));
}

function fromDraftItems(rows: readonly DraftItemRow[], locale: Locale): {
  items: UpdateFanpagePlaceProfileInput["menuItems"];
  error?: string;
} {
  const items: UpdateFanpagePlaceProfileInput["menuItems"] = [];
  for (const row of rows) {
    const trimmedPrice = row.priceText.trim();
    let price: number | null = null;
    if (trimmedPrice) {
      const parsed = Number(trimmedPrice);
      if (!Number.isFinite(parsed) || parsed < 0) {
        return {
          items: [],
          error:
            locale === "en"
              ? `Invalid price for "${row.name.trim() || "item"}".`
              : `Giá không hợp lệ cho "${row.name.trim() || "mục"}".`,
        };
      }
      price = parsed;
    }
    items.push({
      name: row.name,
      price,
      currency: row.currency.trim() || null,
      description: row.description.trim() || null,
      mediaId: row.mediaId?.trim() || null,
    });
  }
  return { items };
}

export function FanpageInfoPanel({
  page,
  officialPlace,
  isOwner,
  isManager = false,
}: {
  page: FanpageDto;
  officialPlace: PlaceDetail | null;
  isOwner: boolean;
  isManager?: boolean;
}) {
  const social = useSocial();
  const { locale, t } = safeLocale(social);
  const authenticated = Boolean(social?.session || social?.self?.id);
  const canEditProfile = isOwner || isManager;
  const isVerifiedBranch = Boolean(page.verified && page.officialPlaceId);

  const [reloadTick, setReloadTick] = useState(0);
  const profileKey = isVerifiedBranch ? `${page.id}:${page.officialPlaceId}:${reloadTick}` : "";
  const [profileLoad, setProfileLoad] = useState<ProfileLoadState | null>(null);

  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [actionError, setActionError] = useState("");
  const [actionNotice, setActionNotice] = useState("");

  const [draftHours, setDraftHours] = useState<Record<string, string>>({});
  const [draftAmenityIds, setDraftAmenityIds] = useState<string[]>([]);
  const [draftGallery, setDraftGallery] = useState<FanpagePlaceProfileImageDto[]>([]);
  const [draftMenuImages, setDraftMenuImages] = useState<FanpagePlaceProfileImageDto[]>([]);
  const [draftCatalogImages, setDraftCatalogImages] = useState<FanpagePlaceProfileImageDto[]>([]);
  const [draftMenuItems, setDraftMenuItems] = useState<DraftItemRow[]>([]);
  const [draftCatalogItems, setDraftCatalogItems] = useState<DraftItemRow[]>([]);

  useEffect(() => {
    if (!page.verified || !page.officialPlaceId) return;
    const targetKey = `${page.id}:${page.officialPlaceId}:${reloadTick}`;
    let alive = true;
    void Promise.all([
      getFanpagePlaceProfile(page.id),
      listAmenities().catch(() => [...CANONICAL_AMENITIES_FALLBACK]),
    ])
      .then(([loadedProfile, loadedAmenities]) => {
        if (!alive) return;
        setProfileLoad({
          key: targetKey,
          status: "ready",
          profile: loadedProfile,
          errorCause: null,
          amenities:
            loadedAmenities.length > 0
              ? loadedAmenities
              : [...CANONICAL_AMENITIES_FALLBACK],
        });
      })
      .catch((cause) => {
        if (!alive) return;
        setProfileLoad({
          key: targetKey,
          status: "error",
          profile: null,
          errorCause: cause,
          amenities: [...CANONICAL_AMENITIES_FALLBACK],
        });
      });
    return () => {
      alive = false;
    };
  }, [page.id, page.verified, page.officialPlaceId, reloadTick]);

  const profileStatus: "idle" | "loading" | "ready" | "error" = !isVerifiedBranch
    ? "idle"
    : profileLoad?.key === profileKey
      ? profileLoad.status
      : "loading";
  const profile =
    profileStatus === "ready" && profileLoad?.key === profileKey
      ? profileLoad.profile
      : null;
  const amenitiesCatalog =
    profileLoad?.key === profileKey && profileLoad.amenities.length > 0
      ? profileLoad.amenities
      : [...CANONICAL_AMENITIES_FALLBACK];
  const loadError =
    profileStatus === "error" && profileLoad?.key === profileKey
      ? mapFanpageError(profileLoad.errorCause, "update_place_profile", locale)
      : "";

  function beginEdit() {
    if (!profile || profileStatus !== "ready" || !canEditProfile) return;
    setActionError("");
    setActionNotice("");
    setDraftHours({ ...profile.openingHours });
    setDraftAmenityIds([...profile.amenityIds]);
    setDraftGallery([...profile.galleryImages]);
    setDraftMenuImages([...profile.menuImages]);
    setDraftCatalogImages([...profile.catalogImages]);
    setDraftMenuItems(toDraftItems(profile.menuItems));
    setDraftCatalogItems(toDraftItems(profile.catalogItems));
    setEditing(true);
  }

  function toggleAmenity(amenityId: string) {
    setDraftAmenityIds((prev) =>
      prev.includes(amenityId)
        ? prev.filter((id) => id !== amenityId)
        : [...prev, amenityId],
    );
  }

  async function handleSectionImageUpload(
    event: ChangeEvent<HTMLInputElement>,
    section: "gallery" | "menu" | "catalog",
  ) {
    setActionError("");
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const validation = validateFanpageImageFile(file, locale);
    if (validation) {
      setActionError(validation);
      return;
    }
    const targetList =
      section === "gallery"
        ? draftGallery
        : section === "menu"
          ? draftMenuImages
          : draftCatalogImages;
    if (targetList.length >= FANPAGE_PROFILE_MAX_IMAGES_PER_SECTION) {
      setActionError(
        locale === "en"
          ? `Maximum ${FANPAGE_PROFILE_MAX_IMAGES_PER_SECTION} images per section.`
          : `Tối đa ${FANPAGE_PROFILE_MAX_IMAGES_PER_SECTION} ảnh cho mỗi mục.`,
      );
      return;
    }
    setUploading(true);
    try {
      const uploaded = await uploadFanpageMedia(file, "PAGE");
      const entry: FanpagePlaceProfileImageDto = {
        mediaId: uploaded.id,
        url: uploaded.url,
      };
      const appendUnique = (prev: FanpagePlaceProfileImageDto[]) =>
        prev.some((img) => img.mediaId === entry.mediaId) ? prev : [...prev, entry];
      if (section === "gallery") setDraftGallery(appendUnique);
      else if (section === "menu") setDraftMenuImages(appendUnique);
      else setDraftCatalogImages(appendUnique);
    } catch (cause) {
      setActionError(mapFanpageError(cause, "upload_media", locale));
    } finally {
      setUploading(false);
    }
  }

  async function handleItemImageUpload(
    event: ChangeEvent<HTMLInputElement>,
    kind: "menu" | "catalog",
    index: number,
  ) {
    setActionError("");
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const validation = validateFanpageImageFile(file, locale);
    if (validation) {
      setActionError(validation);
      return;
    }
    setUploading(true);
    try {
      const uploaded = await uploadFanpageMedia(file, "PAGE");
      const updater = (prev: DraftItemRow[]) =>
        prev.map((row, idx) =>
          idx === index
            ? { ...row, mediaId: uploaded.id, imageUrl: uploaded.url }
            : row,
        );
      if (kind === "menu") setDraftMenuItems(updater);
      else setDraftCatalogItems(updater);
    } catch (cause) {
      setActionError(mapFanpageError(cause, "upload_media", locale));
    } finally {
      setUploading(false);
    }
  }

  async function handleSaveProfile(event: FormEvent) {
    event.preventDefault();
    if (!profile || profileStatus !== "ready" || !canEditProfile || saving) return;
    setActionError("");
    setActionNotice("");

    const menuParsed = fromDraftItems(draftMenuItems, locale);
    if (menuParsed.error) {
      setActionError(menuParsed.error);
      return;
    }
    const catalogParsed = fromDraftItems(draftCatalogItems, locale);
    if (catalogParsed.error) {
      setActionError(catalogParsed.error);
      return;
    }

    const openingHours: Record<string, string> = {};
    for (const key of OPENING_HOURS_KEYS) {
      const val = draftHours[key]?.trim();
      if (val) openingHours[key] = val;
    }

    const payload: UpdateFanpagePlaceProfileInput = {
      openingHours,
      galleryImageIds: draftGallery.map((img) => img.mediaId),
      menuImageIds: draftMenuImages.map((img) => img.mediaId),
      catalogImageIds: draftCatalogImages.map((img) => img.mediaId),
      menuItems: menuParsed.items,
      catalogItems: catalogParsed.items,
      amenityIds: draftAmenityIds,
    };

    const validation = validatePlaceProfileInput(payload, locale);
    if (validation) {
      setActionError(validation);
      return;
    }

    setSaving(true);
    try {
      const updated = await updateFanpagePlaceProfile(page.id, payload);
      setProfileLoad((prev) => ({
        key: profileKey,
        status: "ready",
        profile: updated,
        errorCause: null,
        amenities: prev?.amenities ?? [...CANONICAL_AMENITIES_FALLBACK],
      }));
      setEditing(false);
      setActionNotice(t("fanpage.infoSavedOk"));
    } catch (cause) {
      setActionError(mapFanpageError(cause, "update_place_profile", locale));
    } finally {
      setSaving(false);
    }
  }

  const amenityNameMap = new Map(amenitiesCatalog.map((item) => [item.id, item.name]));
  const visibleGallery = (profile?.galleryImages ?? []).filter((img) =>
    canRenderMediaUrl(img.url, authenticated),
  );
  const visibleMenuImages = (profile?.menuImages ?? []).filter((img) =>
    canRenderMediaUrl(img.url, authenticated),
  );
  const visibleCatalogImages = (profile?.catalogImages ?? []).filter((img) =>
    canRenderMediaUrl(img.url, authenticated),
  );
  const hasHours = Boolean(
    profile && OPENING_HOURS_KEYS.some((key) => Boolean(profile.openingHours[key]?.trim())),
  );
  const hasAmenities = Boolean(profile && (profile.amenities.length > 0 || profile.amenityIds.length > 0));
  const hasPhotos =
    visibleGallery.length > 0 ||
    visibleMenuImages.length > 0 ||
    visibleCatalogImages.length > 0;
  const hasItems = Boolean(
    profile && (profile.menuItems.length > 0 || profile.catalogItems.length > 0),
  );
  const hasSelfDeclaredContent = hasHours || hasAmenities || hasPhotos || hasItems;

  return (
    <section
      aria-label={t("fanpage.tabInfo")}
      className="grid grid-cols-1 lg:grid-cols-2 gap-4 min-w-0"
    >
      {/* Section A: Canonical Place Information (BR-18) */}
      <div className="bento-shell">
        <div
          data-testid="fanpage-canonical-info"
          className="bento-core p-4 sm:p-5 flex flex-col gap-3.5 h-full"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h2
              className="m-0 text-base font-bold flex items-center gap-2"
              style={{ color: "var(--text-main)" }}
            >
              <Building2 size={16} aria-hidden="true" />
              <span>{t("fanpage.infoCanonicalHeading")}</span>
            </h2>
            <span className="fanpage-status-pill" data-status="PENDING">
              <ShieldAlert size={12} aria-hidden="true" />
              {t("fanpage.infoCanonicalBadge")}
            </span>
          </div>

          {officialPlace ? (
            <dl className="m-0 flex flex-col gap-2.5 text-sm min-w-0">
              <div className="flex flex-col gap-0.5">
                <dt
                  className="text-xs font-semibold uppercase tracking-wide"
                  style={{ color: "var(--text-sub)" }}
                >
                  {t("fanpage.linkedPlace")}
                </dt>
                <dd className="m-0 font-bold fanpage-wrap">
                  <Link
                    href={`/places/${encodeURIComponent(officialPlace.id)}`}
                    className="no-underline hover:underline"
                    style={{ color: "var(--accent-ink)" }}
                  >
                    {officialPlace.name}
                  </Link>
                </dd>
              </div>

              <div className="flex flex-col gap-0.5">
                <dt
                  className="text-xs font-semibold uppercase tracking-wide"
                  style={{ color: "var(--text-sub)" }}
                >
                  {t("fanpage.categoryLabel")}
                </dt>
                <dd className="m-0 fanpage-wrap" style={{ color: "var(--text-main)" }}>
                  {categoryDisplayName(officialPlace.primaryCategoryId, locale)}
                </dd>
              </div>

              <div className="flex flex-col gap-0.5">
                <dt
                  className="text-xs font-semibold uppercase tracking-wide"
                  style={{ color: "var(--text-sub)" }}
                >
                  {t("fanpage.infoBusinessStatus")}
                </dt>
                <dd className="m-0">
                  <span
                    className="fanpage-status-pill"
                    data-status={
                      officialPlace.businessStatus === "ACTIVE"
                        ? "APPROVED"
                        : officialPlace.businessStatus === "TEMPORARILY_CLOSED"
                          ? "PENDING"
                          : "CLOSED"
                    }
                  >
                    {businessStatusLabel(officialPlace.businessStatus, locale)}
                  </span>
                </dd>
              </div>

              <div className="flex flex-col gap-0.5">
                <dt
                  className="text-xs font-semibold uppercase tracking-wide flex items-center gap-1"
                  style={{ color: "var(--text-sub)" }}
                >
                  <MapPin size={12} aria-hidden="true" />
                  {t("fanpage.infoAddress")}
                </dt>
                <dd className="m-0 fanpage-wrap" style={{ color: "var(--text-main)" }}>
                  {officialPlace.location.address}
                </dd>
              </div>

              {officialPlace.location.latitude !== null &&
                officialPlace.location.longitude !== null && (
                  <div className="flex flex-col gap-0.5">
                    <dt
                      className="text-xs font-semibold uppercase tracking-wide"
                      style={{ color: "var(--text-sub)" }}
                    >
                      {t("fanpage.infoCoordinates")}
                    </dt>
                    <dd
                      className="m-0 text-xs tabular-nums fanpage-wrap"
                      style={{ color: "var(--text-sub)" }}
                    >
                      {formatCoordinate(officialPlace.location.latitude)},{" "}
                      {formatCoordinate(officialPlace.location.longitude)}
                    </dd>
                  </div>
                )}
            </dl>
          ) : (
            <p
              className="m-0 text-sm fanpage-wrap"
              style={{ color: "var(--text-sub)" }}
            >
              {t("fanpage.infoCanonicalUnlinked")}
            </p>
          )}
        </div>
      </div>

      {/* Section B: Self-Declared Fanpage Info & Amenities (BR-18 / BR-28) */}
      <div className="bento-shell">
        <div
          data-testid="fanpage-self-declared-info"
          className="bento-core p-4 sm:p-5 flex flex-col gap-3.5 h-full"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h2
              className="m-0 text-base font-bold flex items-center gap-2"
              style={{ color: "var(--text-main)" }}
            >
              <BadgeCheck size={16} aria-hidden="true" />
              <span>{t("fanpage.infoSelfDeclaredHeading")}</span>
            </h2>
            <span className="fanpage-status-pill" data-status="APPROVED">
              {t("fanpage.infoSelfDeclaredBadge")}
            </span>
          </div>

          {page.description && (
            <p
              className="m-0 text-sm fanpage-wrap"
              style={{ color: "var(--text-main)" }}
            >
              {page.description}
            </p>
          )}

          {actionError && (
            <div role="alert" className="fanpage-alert fanpage-wrap">
              {actionError}
            </div>
          )}
          {actionNotice && (
            <div role="status" className="fanpage-status-banner fanpage-wrap">
              {actionNotice}
            </div>
          )}

          {!isVerifiedBranch ? (
            <div
              role="status"
              className="mt-auto rounded-2xl border p-3 text-xs flex items-start gap-2 fanpage-wrap"
              style={{
                backgroundColor: "var(--surface-subtle)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-sub)",
              }}
            >
              <Info size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span>{t("fanpage.infoUnverifiedNotice")}</span>
            </div>
          ) : profileStatus === "loading" ? (
            <p role="status" className="m-0 text-xs" style={{ color: "var(--text-sub)" }}>
              {t("fanpage.infoLoading")}
            </p>
          ) : profileStatus === "error" ? (
            <div role="alert" className="fanpage-alert flex flex-wrap items-center justify-between gap-2 fanpage-wrap">
              <span>{loadError || t("fanpage.infoLoadError")}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="fanpage-profile-retry"
                className="rounded-full"
                onClick={() => setReloadTick((c) => c + 1)}
              >
                {t("fanpage.infoRetry")}
              </Button>
            </div>
          ) : editing && profile && canEditProfile ? (
            <form
              data-form="fanpage-place-profile"
              onSubmit={handleSaveProfile}
              className="flex flex-col gap-4 min-w-0"
            >
              {/* Opening hours */}
              <div className="flex flex-col gap-2">
                <h3
                  className="m-0 text-xs font-bold uppercase tracking-wide"
                  style={{ color: "var(--text-sub)" }}
                >
                  {t("fanpage.infoOpeningHours")}
                </h3>
                <div className="fanpage-hours-grid">
                  {OPENING_HOURS_KEYS.map((dayKey) => (
                    <div key={dayKey} className="flex flex-col gap-1">
                      <label
                        htmlFor={`fanpage-hours-${dayKey}`}
                        className="text-xs font-semibold"
                        style={{ color: "var(--text-sub)" }}
                      >
                        {t(DAY_COPY_KEYS[dayKey])}
                      </label>
                      <Input
                        id={`fanpage-hours-${dayKey}`}
                        data-testid={`fanpage-hours-input-${dayKey}`}
                        value={draftHours[dayKey] ?? ""}
                        onChange={(event) =>
                          setDraftHours((prev) => ({
                            ...prev,
                            [dayKey]: event.target.value,
                          }))
                        }
                        maxLength={120}
                        placeholder={t("fanpage.infoOpeningHoursPlaceholder")}
                        className="fanpage-input"
                        disabled={saving || uploading}
                      />
                    </div>
                  ))}
                </div>
              </div>

              {/* Amenities toggles */}
              <div className="flex flex-col gap-2">
                <h3
                  className="m-0 text-xs font-bold uppercase tracking-wide"
                  style={{ color: "var(--text-sub)" }}
                >
                  {t("fanpage.infoAmenities")}
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {amenitiesCatalog.map((amenity) => {
                    const active = draftAmenityIds.includes(amenity.id);
                    return (
                      <button
                        key={amenity.id}
                        type="button"
                        data-amenity-id={amenity.id}
                        aria-pressed={active}
                        disabled={saving || uploading}
                        onClick={() => toggleAmenity(amenity.id)}
                        className="fanpage-chip"
                      >
                        {amenity.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Photo Buckets: Gallery, Menu, Catalog */}
              {(
                [
                  {
                    section: "gallery" as const,
                    heading: t("fanpage.infoGalleryHeading"),
                    items: draftGallery,
                    setItems: setDraftGallery,
                    testId: "fanpage-gallery-upload",
                    inputId: "fanpage-gallery-file",
                  },
                  {
                    section: "menu" as const,
                    heading: t("fanpage.infoMenuImagesHeading"),
                    items: draftMenuImages,
                    setItems: setDraftMenuImages,
                    testId: "fanpage-menu-upload",
                    inputId: "fanpage-menu-file",
                  },
                  {
                    section: "catalog" as const,
                    heading: t("fanpage.infoCatalogImagesHeading"),
                    items: draftCatalogImages,
                    setItems: setDraftCatalogImages,
                    testId: "fanpage-catalog-upload",
                    inputId: "fanpage-catalog-file",
                  },
                ] as const
              ).map((bucket) => (
                <div key={bucket.section} className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3
                      className="m-0 text-xs font-bold uppercase tracking-wide"
                      style={{ color: "var(--text-sub)" }}
                    >
                      {bucket.heading} ({bucket.items.length}/{FANPAGE_PROFILE_MAX_IMAGES_PER_SECTION})
                    </h3>
                    <label
                      htmlFor={bucket.inputId}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer px-3 py-1 rounded-full border"
                      style={{
                        backgroundColor: "var(--surface-subtle)",
                        borderColor: "var(--border-subtle)",
                        color: "var(--text-main)",
                      }}
                    >
                      <ImagePlus size={13} aria-hidden="true" />
                      <span>{t("fanpage.infoAddPhoto")}</span>
                      <input
                        id={bucket.inputId}
                        data-testid={bucket.testId}
                        type="file"
                        accept={FANPAGE_IMAGE_TYPES.join(",")}
                        className="sr-only"
                        disabled={saving || uploading}
                        onChange={(event) =>
                          void handleSectionImageUpload(event, bucket.section)
                        }
                      />
                    </label>
                  </div>
                  {bucket.items.length > 0 && (
                    <div className="fanpage-evidence-grid">
                      {bucket.items.map((img) => (
                        <div key={img.mediaId} className="relative">
                          {canRenderMediaUrl(img.url, authenticated) &&
                            (img.url.startsWith("/api/media/") ? (
                              <SecureImage
                                src={img.url}
                                alt={bucket.heading}
                                className="w-full h-24 object-cover rounded-xl block"
                              />
                            ) : (
                              <img
                                src={img.url}
                                alt={bucket.heading}
                                className="w-full h-24 object-cover rounded-xl block"
                              />
                            ))}
                          <button
                            type="button"
                            aria-label={t("fanpage.infoRemovePhoto")}
                            disabled={saving || uploading}
                            onClick={() =>
                              bucket.setItems((prev) =>
                                prev.filter((row) => row.mediaId !== img.mediaId),
                              )
                            }
                            className="absolute top-1.5 right-1.5 inline-flex items-center justify-center size-6 rounded-full border cursor-pointer"
                            style={{
                              backgroundColor: "var(--surface-card)",
                              borderColor: "var(--border-subtle)",
                              color: "var(--danger)",
                            }}
                          >
                            <X size={12} aria-hidden="true" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}

              {/* Menu Items & Catalog Items Editors */}
              {(
                [
                  {
                    kind: "menu" as const,
                    heading: t("fanpage.infoMenuItemsHeading"),
                    rows: draftMenuItems,
                    setRows: setDraftMenuItems,
                    addTestId: "fanpage-add-menu-item",
                  },
                  {
                    kind: "catalog" as const,
                    heading: t("fanpage.infoCatalogItemsHeading"),
                    rows: draftCatalogItems,
                    setRows: setDraftCatalogItems,
                    addTestId: "fanpage-add-catalog-item",
                  },
                ] as const
              ).map((section) => (
                <div key={section.kind} className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3
                      className="m-0 text-xs font-bold uppercase tracking-wide"
                      style={{ color: "var(--text-sub)" }}
                    >
                      {section.heading} ({section.rows.length}/{FANPAGE_PROFILE_MAX_ITEMS_PER_SECTION})
                    </h3>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-testid={section.addTestId}
                      className="rounded-full"
                      disabled={
                        saving ||
                        uploading ||
                        section.rows.length >= FANPAGE_PROFILE_MAX_ITEMS_PER_SECTION
                      }
                      onClick={() =>
                        section.setRows((prev) => [
                          ...prev,
                          {
                            name: "",
                            priceText: "",
                            currency: "",
                            description: "",
                            mediaId: null,
                            imageUrl: null,
                          },
                        ])
                      }
                    >
                      <Plus size={13} aria-hidden="true" />
                      <span>{t("fanpage.infoAddItem")}</span>
                    </Button>
                  </div>
                  {section.rows.map((row, idx) => (
                    <div
                      key={`${section.kind}-${idx}`}
                      className="rounded-2xl border p-3 flex flex-col gap-2 min-w-0"
                      style={{
                        backgroundColor: "var(--surface-subtle)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div className="flex flex-col gap-1 sm:col-span-2">
                          <label
                            htmlFor={`fanpage-${section.kind}-name-${idx}`}
                            className="text-xs font-semibold"
                            style={{ color: "var(--text-sub)" }}
                          >
                            {t("fanpage.infoItemNameLabel")}
                          </label>
                          <Input
                            id={`fanpage-${section.kind}-name-${idx}`}
                            data-testid={`fanpage-${section.kind}-item-name-${idx}`}
                            value={row.name}
                            maxLength={120}
                            disabled={saving || uploading}
                            onChange={(event) =>
                              section.setRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, name: event.target.value } : r,
                                ),
                              )
                            }
                            className="fanpage-input"
                          />
                        </div>
                        <div className="flex flex-col gap-1">
                          <label
                            htmlFor={`fanpage-${section.kind}-price-${idx}`}
                            className="text-xs font-semibold"
                            style={{ color: "var(--text-sub)" }}
                          >
                            {t("fanpage.infoItemPriceLabel")}
                          </label>
                          <Input
                            id={`fanpage-${section.kind}-price-${idx}`}
                            type="number"
                            min={0}
                            value={row.priceText}
                            disabled={saving || uploading}
                            onChange={(event) =>
                              section.setRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, priceText: event.target.value } : r,
                                ),
                              )
                            }
                            className="fanpage-input"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div className="flex flex-col gap-1">
                          <label
                            htmlFor={`fanpage-${section.kind}-currency-${idx}`}
                            className="text-xs font-semibold"
                            style={{ color: "var(--text-sub)" }}
                          >
                            {t("fanpage.infoItemCurrencyLabel")}
                          </label>
                          <Input
                            id={`fanpage-${section.kind}-currency-${idx}`}
                            value={row.currency}
                            maxLength={10}
                            placeholder="VND"
                            disabled={saving || uploading}
                            onChange={(event) =>
                              section.setRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, currency: event.target.value } : r,
                                ),
                              )
                            }
                            className="fanpage-input"
                          />
                        </div>
                        <div className="flex flex-col gap-1 sm:col-span-2">
                          <label
                            htmlFor={`fanpage-${section.kind}-desc-${idx}`}
                            className="text-xs font-semibold"
                            style={{ color: "var(--text-sub)" }}
                          >
                            {t("fanpage.infoItemDescLabel")}
                          </label>
                          <Input
                            id={`fanpage-${section.kind}-desc-${idx}`}
                            value={row.description}
                            maxLength={500}
                            disabled={saving || uploading}
                            onChange={(event) =>
                              section.setRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, description: event.target.value } : r,
                                ),
                              )
                            }
                            className="fanpage-input"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label
                          htmlFor={`fanpage-${section.kind}-photo-${idx}`}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer px-2.5 py-1 rounded-full border"
                          style={{
                            backgroundColor: "var(--surface-card)",
                            borderColor: "var(--border-subtle)",
                            color: "var(--text-main)",
                          }}
                        >
                          <ImagePlus size={12} aria-hidden="true" />
                          <span>{t("fanpage.infoItemPhotoLabel")}</span>
                          <input
                            id={`fanpage-${section.kind}-photo-${idx}`}
                            type="file"
                            accept={FANPAGE_IMAGE_TYPES.join(",")}
                            className="sr-only"
                            disabled={saving || uploading}
                            onChange={(event) =>
                              void handleItemImageUpload(event, section.kind, idx)
                            }
                          />
                        </label>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={saving || uploading}
                          onClick={() =>
                            section.setRows((prev) => prev.filter((_, i) => i !== idx))
                          }
                          style={{ color: "var(--danger)" }}
                        >
                          <Trash2 size={13} aria-hidden="true" />
                          <span>{t("fanpage.infoRemoveItem")}</span>
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              ))}

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t" style={{ borderColor: "var(--border-subtle)" }}>
                <Button
                  type="submit"
                  data-testid="fanpage-profile-save"
                  className="rounded-full"
                  disabled={saving || uploading}
                  style={{
                    backgroundColor: "var(--accent)",
                    color: "var(--accent-fg)",
                  }}
                >
                  {saving ? t("fanpage.infoSaving") : t("fanpage.infoSaveButton")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="rounded-full"
                  disabled={saving || uploading}
                  onClick={() => {
                    setEditing(false);
                    setActionError("");
                  }}
                >
                  {t("fanpage.cancel")}
                </Button>
              </div>
            </form>
          ) : (
            <div className="flex flex-col gap-3 text-sm min-w-0">
              {canEditProfile && profileStatus === "ready" && (
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid="fanpage-profile-edit-btn"
                    className="rounded-full"
                    onClick={beginEdit}
                  >
                    <Pencil size={13} aria-hidden="true" />
                    <span>{t("fanpage.infoEditButton")}</span>
                  </Button>
                </div>
              )}

              {profile && hasSelfDeclaredContent ? (
                <div className="flex flex-col gap-3.5 min-w-0">
                  {hasHours && (
                    <div className="flex items-start gap-2 min-w-0">
                      <Clock size={15} className="shrink-0 mt-0.5" aria-hidden="true" />
                      <div className="flex flex-col gap-1 min-w-0 flex-1">
                        <div
                          className="text-xs font-semibold uppercase tracking-wide"
                          style={{ color: "var(--text-sub)" }}
                        >
                          {t("fanpage.infoOpeningHours")}
                        </div>
                        <dl className="m-0 flex flex-col gap-1 text-xs">
                          {OPENING_HOURS_KEYS.map((dayKey) => {
                            const val = profile.openingHours[dayKey]?.trim();
                            if (!val) return null;
                            return (
                              <div key={dayKey} className="flex flex-wrap gap-2">
                                <dt className="font-semibold" style={{ color: "var(--text-sub)" }}>
                                  {t(DAY_COPY_KEYS[dayKey])}:
                                </dt>
                                <dd className="m-0 font-semibold fanpage-wrap">{val}</dd>
                              </div>
                            );
                          })}
                        </dl>
                      </div>
                    </div>
                  )}

                  {hasAmenities && (
                    <div className="flex flex-col gap-1.5">
                      <div
                        className="text-xs font-semibold uppercase tracking-wide"
                        style={{ color: "var(--text-sub)" }}
                      >
                        {t("fanpage.infoAmenities")}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {(profile.amenities.length > 0
                          ? profile.amenities
                          : profile.amenityIds.map((aid) => ({
                              id: aid,
                              name: amenityNameMap.get(aid) ?? aid,
                            }))
                        ).map((item) => (
                          <span key={item.id} className="fanpage-chip" aria-pressed="true">
                            {item.name}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {(
                    [
                      { key: "gallery", heading: t("fanpage.infoGalleryHeading"), images: visibleGallery },
                      { key: "menu", heading: t("fanpage.infoMenuImagesHeading"), images: visibleMenuImages },
                      { key: "catalog", heading: t("fanpage.infoCatalogImagesHeading"), images: visibleCatalogImages },
                    ] as const
                  ).map(
                    (bucket) =>
                      bucket.images.length > 0 && (
                        <div key={bucket.key} className="flex flex-col gap-1.5">
                          <div
                            className="text-xs font-semibold uppercase tracking-wide"
                            style={{ color: "var(--text-sub)" }}
                          >
                            {bucket.heading}
                          </div>
                          <div className="fanpage-evidence-grid">
                            {bucket.images.map((img) =>
                              img.url.startsWith("/api/media/") ? (
                                <SecureImage
                                  key={img.mediaId}
                                  src={img.url}
                                  alt={bucket.heading}
                                  className="w-full h-24 object-cover rounded-xl block"
                                />
                              ) : (
                                <img
                                  key={img.mediaId}
                                  src={img.url}
                                  alt={bucket.heading}
                                  className="w-full h-24 object-cover rounded-xl block"
                                />
                              ),
                            )}
                          </div>
                        </div>
                      ),
                  )}

                  {(
                    [
                      { key: "menu", heading: t("fanpage.infoMenuItemsHeading"), items: profile.menuItems },
                      { key: "catalog", heading: t("fanpage.infoCatalogItemsHeading"), items: profile.catalogItems },
                    ] as const
                  ).map(
                    (section) =>
                      section.items.length > 0 && (
                        <div key={section.key} className="flex flex-col gap-1.5">
                          <div
                            className="text-xs font-semibold uppercase tracking-wide"
                            style={{ color: "var(--text-sub)" }}
                          >
                            {section.heading}
                          </div>
                          <ul className="m-0 p-0 list-none flex flex-col gap-2">
                            {section.items.map((item, idx) => (
                              <li
                                key={`${section.key}-read-${idx}`}
                                className="rounded-2xl border p-2.5 flex items-start gap-2.5 min-w-0"
                                style={{
                                  backgroundColor: "var(--surface-subtle)",
                                  borderColor: "var(--border-subtle)",
                                }}
                              >
                                {canRenderMediaUrl(item.imageUrl, authenticated) &&
                                  (item.imageUrl.startsWith("/api/media/") ? (
                                    <SecureImage
                                      src={item.imageUrl}
                                      alt={item.name}
                                      className="size-12 rounded-xl object-cover shrink-0"
                                    />
                                  ) : (
                                    <img
                                      src={item.imageUrl}
                                      alt={item.name}
                                      className="size-12 rounded-xl object-cover shrink-0"
                                    />
                                  ))}
                                <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="font-semibold fanpage-wrap">{item.name}</span>
                                    {item.price !== null && (
                                      <span
                                        className="text-xs font-bold tabular-nums"
                                        style={{ color: "var(--accent-ink)" }}
                                      >
                                        {formatItemPrice(item.price, item.currency, locale)}
                                      </span>
                                    )}
                                  </div>
                                  {item.description && (
                                    <p
                                      className="m-0 text-xs fanpage-wrap"
                                      style={{ color: "var(--text-sub)" }}
                                    >
                                      {item.description}
                                    </p>
                                  )}
                                </div>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ),
                  )}
                </div>
              ) : (
                <p
                  className="m-0 text-sm fanpage-wrap"
                  style={{ color: "var(--text-sub)" }}
                >
                  {t("fanpage.infoSelfDeclaredEmpty")}
                </p>
              )}

              {profile?.updatedAt && (
                <p className="m-0 text-xs tabular-nums" style={{ color: "var(--text-sub)" }}>
                  {t("fanpage.infoUpdatedAt", {
                    time: formatUpdatedTimestamp(profile.updatedAt, locale),
                  })}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
