"use client";

import Link from "next/link";
import { useState } from "react";
import {
  BadgeCheck,
  Clock,
  ExternalLink,
  Image as ImageIcon,
  ListChecks,
  ShoppingBag,
  UtensilsCrossed,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { SecureImage } from "@/components/secure-media";
import {
  OPENING_HOURS_KEYS,
  isSafeMediaUrl,
  type FanpagePlaceProfileDto,
  type FanpagePlaceProfileItemDto,
  type OpeningHoursKey,
} from "@/lib/fanpage-contract";
import { DEFAULT_LOCALE, translate, type CopyKey, type Locale } from "@/lib/i18n";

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

const COLLAPSE_ITEM_LIMIT = 4;

function filterVisibleUrl(
  url: string | null | undefined,
  authenticated: boolean,
): string | null {
  if (!url || !isSafeMediaUrl(url)) return null;
  if (!authenticated && url.startsWith("/api/media/")) return null;
  return url;
}

function formatItemPrice(
  price: number | null,
  currency: string | null,
  locale: Locale,
): string {
  if (price === null || !Number.isFinite(price)) return "";
  const formatted = new Intl.NumberFormat(
    locale === "en" ? "en-US" : "vi-VN",
  ).format(price);
  const code = currency?.trim() || "VND";
  return `${formatted} ${code}`;
}

function renderProfileMedia(url: string, alt: string, className: string) {
  if (url.startsWith("/api/media/")) {
    return <SecureImage src={url} alt={alt} className={className} />;
  }
  return <img src={url} alt={alt} className={className} loading="lazy" />;
}

function renderProfileItemsGroup({
  title,
  icon,
  items,
  expanded,
  onToggleExpand,
  authenticated,
  locale,
  t,
}: {
  title: string;
  icon: "menu" | "catalog";
  items: readonly FanpagePlaceProfileItemDto[];
  expanded: boolean;
  onToggleExpand: () => void;
  authenticated: boolean;
  locale: Locale;
  t: (key: CopyKey, params?: Record<string, string | number>) => string;
}) {
  if (items.length === 0) return null;
  const hiddenCount = Math.max(0, items.length - COLLAPSE_ITEM_LIMIT);
  const visible = expanded ? items : items.slice(0, COLLAPSE_ITEM_LIMIT);

  return (
    <div className="flex flex-col gap-2">
      <div
        className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide"
        style={{ color: "var(--text-sub)" }}
      >
        {icon === "menu" ? (
          <UtensilsCrossed size={13} aria-hidden="true" />
        ) : (
          <ShoppingBag size={13} aria-hidden="true" />
        )}
        <span>{title}</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {visible.map((item, idx) => {
          const thumbUrl = filterVisibleUrl(item.imageUrl, authenticated);
          const priceLabel = formatItemPrice(item.price, item.currency, locale);
          return (
            <div
              key={`${item.name}-${idx}`}
              className="rounded-xl border p-3 flex gap-3 items-start min-w-0"
              style={{
                borderColor: "var(--border-subtle)",
                backgroundColor: "var(--surface-subtle)",
              }}
            >
              {thumbUrl && (
                <div
                  className="w-14 h-14 rounded-lg overflow-hidden shrink-0 border"
                  style={{ borderColor: "var(--border-subtle)" }}
                >
                  {renderProfileMedia(
                    thumbUrl,
                    item.name,
                    "w-full h-full object-cover block",
                  )}
                </div>
              )}
              <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span
                    className="text-sm font-semibold break-words"
                    style={{ color: "var(--text-main)" }}
                  >
                    {item.name}
                  </span>
                  {priceLabel && (
                    <span
                      className="text-xs font-bold shrink-0 tabular-nums"
                      style={{ color: "var(--accent-ink)" }}
                    >
                      {priceLabel}
                    </span>
                  )}
                </div>
                {item.description && (
                  <p
                    className="m-0 text-xs break-words leading-relaxed"
                    style={{ color: "var(--text-sub)" }}
                  >
                    {item.description}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {hiddenCount > 0 && (
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onToggleExpand}
            className="rounded-full text-xs"
            style={{
              borderColor: "var(--border-accent)",
              color: "var(--accent-ink)",
            }}
          >
            {expanded
              ? t("fanpage.infoCollapseItems")
              : t("fanpage.infoExpandItems", { count: hiddenCount })}
          </Button>
        </div>
      )}
    </div>
  );
}

export function PlaceOfficialFanpageSection({
  profile,
  authenticated,
  locale = DEFAULT_LOCALE,
}: {
  profile: FanpagePlaceProfileDto | null;
  authenticated: boolean;
  locale?: Locale;
}) {
  const [menuExpanded, setMenuExpanded] = useState(false);
  const [catalogExpanded, setCatalogExpanded] = useState(false);

  if (!profile) return null;

  const t = (key: CopyKey, params?: Record<string, string | number>) =>
    translate(locale, key, params);

  const fanpageLabel = profile.fanpageName ?? t("fanpage.officialFallbackName");
  const hoursEntries = OPENING_HOURS_KEYS.map((key) => ({
    key,
    value: profile.openingHours[key]?.trim() ?? "",
  })).filter((entry) => entry.value.length > 0);

  const visibleGallery = profile.galleryImages
    .map((img) => ({
      mediaId: img.mediaId,
      url: filterVisibleUrl(img.url, authenticated),
    }))
    .filter((img): img is { mediaId: string; url: string } => img.url !== null);

  const visibleMenuImages = profile.menuImages
    .map((img) => ({
      mediaId: img.mediaId,
      url: filterVisibleUrl(img.url, authenticated),
    }))
    .filter((img): img is { mediaId: string; url: string } => img.url !== null);

  const visibleCatalogImages = profile.catalogImages
    .map((img) => ({
      mediaId: img.mediaId,
      url: filterVisibleUrl(img.url, authenticated),
    }))
    .filter((img): img is { mediaId: string; url: string } => img.url !== null);

  const photoGroups = [
    { key: "gallery", label: t("fanpage.infoGalleryHeading"), items: visibleGallery },
    { key: "menu", label: t("fanpage.infoMenuImagesHeading"), items: visibleMenuImages },
    { key: "catalog", label: t("fanpage.infoCatalogImagesHeading"), items: visibleCatalogImages },
  ].filter((group) => group.items.length > 0);

  const amenityBadges =
    profile.amenities.length > 0
      ? profile.amenities
      : profile.amenityIds.map((id) => ({ id, name: id }));

  return (
    <div className="bento-shell">
      <section
        data-testid="place-fanpage-profile"
        aria-label={t("place.officialFanpageHeading")}
        className="bento-core p-4 sm:p-5 flex flex-col gap-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1.5 min-w-0">
            <span
              className="inline-flex items-center gap-1.5 w-fit rounded-full px-2.5 py-0.5 text-[11px] font-semibold border"
              style={{
                borderColor: "var(--border-accent)",
                backgroundColor: "var(--accent-soft)",
                color: "var(--accent-ink)",
              }}
            >
              <BadgeCheck size={12} aria-hidden="true" />
              {t("place.officialFanpageBadge")}
            </span>
            <h2
              className="m-0 text-base sm:text-lg font-bold tracking-tight"
              style={{ color: "var(--text-main)" }}
            >
              {t("place.officialFanpageHeading")}
            </h2>
          </div>

          {authenticated ? (
            <Link
              href={`/pages/${encodeURIComponent(profile.fanpageId)}`}
              data-testid="place-fanpage-profile-link"
              className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold border transition-colors shrink-0"
              style={{
                borderColor: "var(--border-accent)",
                backgroundColor: "var(--accent-soft)",
                color: "var(--accent-ink)",
              }}
            >
              <span>{fanpageLabel}</span>
              <ExternalLink size={12} aria-hidden="true" />
            </Link>
          ) : (
            <span
              data-testid="place-fanpage-profile-badge"
              className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold border shrink-0"
              style={{
                borderColor: "var(--border-accent)",
                backgroundColor: "var(--accent-soft)",
                color: "var(--accent-ink)",
              }}
            >
              <BadgeCheck size={12} aria-hidden="true" />
              <span>{fanpageLabel}</span>
            </span>
          )}
        </div>

        {hoursEntries.length > 0 && (
          <div className="flex flex-col gap-2">
            <div
              className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide"
              style={{ color: "var(--text-sub)" }}
            >
              <Clock size={13} aria-hidden="true" />
              <span>{t("fanpage.infoOpeningHours")}</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              {hoursEntries.map(({ key, value }) => (
                <div
                  key={key}
                  className="rounded-xl border px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  style={{
                    borderColor: "var(--border-subtle)",
                    backgroundColor: "var(--surface-subtle)",
                  }}
                >
                  <span style={{ color: "var(--text-sub)" }}>
                    {t(DAY_COPY_KEYS[key])}
                  </span>
                  <span
                    className="font-semibold text-right break-words"
                    style={{ color: "var(--text-main)" }}
                  >
                    {value}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {amenityBadges.length > 0 && (
          <div className="flex flex-col gap-2">
            <div
              className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide"
              style={{ color: "var(--text-sub)" }}
            >
              <ListChecks size={13} aria-hidden="true" />
              <span>{t("fanpage.infoAmenities")}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {amenityBadges.map((amenity) => (
                <span
                  key={amenity.id}
                  className="rounded-full border px-2.5 py-1 text-xs font-medium"
                  style={{
                    borderColor: "var(--border-subtle)",
                    backgroundColor: "var(--surface-subtle)",
                    color: "var(--text-main)",
                  }}
                >
                  {amenity.name}
                </span>
              ))}
            </div>
          </div>
        )}

        {photoGroups.map((group) => (
          <div key={group.key} className="flex flex-col gap-2">
            <div
              className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide"
              style={{ color: "var(--text-sub)" }}
            >
              <ImageIcon size={13} aria-hidden="true" />
              <span>{group.label}</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {group.items.map((img) => (
                <div
                  key={`${group.key}-${img.mediaId}`}
                  className="rounded-xl overflow-hidden border aspect-[4/3]"
                  style={{
                    borderColor: "var(--border-subtle)",
                    backgroundColor: "var(--surface-subtle)",
                  }}
                >
                  {renderProfileMedia(
                    img.url,
                    `${fanpageLabel} ${group.label}`,
                    "w-full h-full object-cover block",
                  )}
                </div>
              ))}
            </div>
          </div>
        ))}

        {renderProfileItemsGroup({
          title: t("fanpage.infoMenuItemsHeading"),
          icon: "menu",
          items: profile.menuItems,
          expanded: menuExpanded,
          onToggleExpand: () => setMenuExpanded((prev) => !prev),
          authenticated,
          locale,
          t,
        })}

        {renderProfileItemsGroup({
          title: t("fanpage.infoCatalogItemsHeading"),
          icon: "catalog",
          items: profile.catalogItems,
          expanded: catalogExpanded,
          onToggleExpand: () => setCatalogExpanded((prev) => !prev),
          authenticated,
          locale,
          t,
        })}

        {hoursEntries.length === 0 &&
          amenityBadges.length === 0 &&
          photoGroups.length === 0 &&
          profile.menuItems.length === 0 &&
          profile.catalogItems.length === 0 && (
            <p className="m-0 text-xs" style={{ color: "var(--text-sub)" }}>
              {t("fanpage.infoSelfDeclaredEmpty")}
            </p>
          )}
      </section>
    </div>
  );
}
