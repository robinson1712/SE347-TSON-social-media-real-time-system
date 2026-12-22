"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { Card as AntCard } from "antd";
import { ArrowRight, Bot, Coffee, MapPin, ShoppingBag, Star, UtensilsCrossed } from "lucide-react";
import { Button } from "./ui/button";
import { useSocial } from "./social-provider";
import { assetUrl } from "@/lib/adapters";
import { monogramAvatarDataUrl, resolveAvatarSrc } from "@/lib/avatar";
import { DEFAULT_LOCALE, resolveLocaleTools, translate, type CopyKey, type Locale } from "@/lib/i18n";
import type { PlaceBusinessStatus, PlaceRecordStatus } from "@/lib/place-contract";
import { mapRelationshipError } from "@/lib/social-relationship-contract";
import type { Post } from "@/lib/types";

export interface SpatialSpot {
  id: string;
  name: string;
  area: string;
  score: number | null;
  reviewCount: number;
}

const FEATURED_LIMIT = 4;
const SUGGESTION_LIMIT = 5;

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

function safeAvatarSrc(avatar?: string, name?: string): string {
  if (typeof resolveAvatarSrc === "function") return resolveAvatarSrc(avatar, name);
  return typeof assetUrl === "function" ? assetUrl(avatar) : avatar || "";
}

function safeMonogramFallback(name?: string): string {
  if (typeof monogramAvatarDataUrl === "function") return monogramAvatarDataUrl(name);
  const label = (name || "VS").trim().slice(0, 2).toUpperCase() || "VS";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#383d5b"/><text x="50%" y="52%" dominant-baseline="central" text-anchor="middle" fill="#f4f5f8" font-family="system-ui,sans-serif" font-size="24" font-weight="700">${label}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export type PlaceMetadataRecord = {
  name?: string;
  businessStatus?: PlaceBusinessStatus;
  recordStatus?: PlaceRecordStatus;
  address?: string;
  location?: { address?: string };
  area?: { name: string } | null;
  rating?: number | null;
  reviewCount?: number;
};

function isFeaturable(place: PlaceMetadataRecord | undefined): boolean {
  return (
    (!place?.businessStatus || place.businessStatus === "ACTIVE" || place.businessStatus === "TEMPORARILY_CLOSED") &&
    (!place?.recordStatus || place.recordStatus === "ACTIVE")
  );
}

/** Places already loaded with the feed, best rated first. Never fabricates entries. */
export function deriveSpatialSpots(
  posts: readonly Post[],
  locale: Locale,
  placesById: Record<string, PlaceMetadataRecord> = {},
): SpatialSpot[] {
  const unnamed = locale === "en" ? "Pinned place" : "Địa điểm đã gắn";
  const fromPosts = new Map<string, { name: string; scores: number[]; reviews: number }>();
  for (const post of posts) {
    if (!post.placeId) continue;
    const entry = fromPosts.get(post.placeId) ?? { name: "", scores: [], reviews: 0 };
    entry.name ||= post.location?.trim() || "";
    if (typeof post.authorScore === "number") entry.scores.push(post.authorScore);
    if (post.postType === "REVIEW") entry.reviews += 1;
    fromPosts.set(post.placeId, entry);
  }

  const spots: SpatialSpot[] = [];
  for (const id of new Set([...fromPosts.keys(), ...Object.keys(placesById)])) {
    const place = placesById[id];
    const feed = fromPosts.get(id);
    const name = place?.name?.trim() || feed?.name;
    if (!isFeaturable(place) || (!feed && !name)) continue;
    const scores = feed?.scores ?? [];
    const score =
      typeof place?.rating === "number" && Number.isFinite(place.rating)
        ? place.rating
        : scores.length
          ? scores.reduce((sum, value) => sum + value, 0) / scores.length
          : null;
    spots.push({
      id,
      name: name || unnamed,
      area: place?.area?.name?.trim() || place?.location?.address?.trim() || place?.address?.trim() || "",
      score: score === null ? null : Math.round(score * 10) / 10,
      reviewCount: Math.max(feed?.reviews ?? 0, place?.reviewCount ?? 0),
    });
  }

  return spots
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.reviewCount - a.reviewCount)
    .slice(0, FEATURED_LIMIT);
}

export function SpatialMapRail() {
  const social = useSocial();
  const { locale, t } = safeLocale(social);
  const {
    self,
    feedPosts = [],
    placesById = {},
    people = [],
    friends = [],
    following = [],
    blocked = [],
    toggleFollow,
    setToast,
  } = social;

  const [pendingUser, setPendingUser] = useState("");
  const pendingRef = useRef(false);

  const spots = deriveSpatialSpots(feedPosts, locale, placesById);
  const suggestions = people
    .filter(
      person =>
        person.id &&
        person.id !== self.id &&
        !blocked.includes(person.id) &&
        !friends.includes(person.id) &&
        !following.includes(person.id),
    )
    .slice(0, SUGGESTION_LIMIT);

  async function handleFollow(userId: string) {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPendingUser(userId);
    try {
      await toggleFollow(userId);
    } catch (cause) {
      setToast(mapRelationshipError(cause, "follow", locale), true);
    } finally {
      pendingRef.current = false;
      setPendingUser("");
    }
  }

  return (
    <aside
      data-testid="spatial-map-rail"
      className="flex flex-col gap-4 min-w-0 lg:sticky lg:top-[76px]"
      aria-label={t("rail.ariaLabel")}
    >
      {/* Explore by Domain Shortcuts (Ant Design Card) */}
      <AntCard
        size="small"
        aria-label={locale === "en" ? "Explore categories" : "Khám phá theo lĩnh vực"}
        title={
          <span className="text-sm font-semibold">
            {locale === "en" ? "Explore by vibe" : "Khám phá theo lĩnh vực"}
          </span>
        }
        extra={
          <Link
            href="/places"
            data-testid="spatial-explore-places-link"
            aria-label={`${t("rail.seeAll")} – ${t("places.discoverCta")}`}
            className="text-xs font-semibold no-underline"
            style={{ color: "var(--accent-ink)" }}
          >
            {t("rail.seeAll")}
          </Link>
        }
        styles={{ body: { padding: 14 } }}
      >
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                [Coffee, locale === "en" ? "Café" : "Cà phê", "/places?category=cafe"],
                [UtensilsCrossed, locale === "en" ? "Food" : "Ẩm thực", "/places?category=restaurant-food"],
                [ShoppingBag, locale === "en" ? "Fashion" : "Thời trang", "/places?category=fashion-store"],
              ] as const
            ).map(([Icon, label, href]) => (
              <Link
                key={label}
                href={href}
                className="flex flex-col items-center justify-center gap-1.5 rounded-xl p-3 text-xs font-semibold no-underline border transition-colors hover:border-[var(--border-accent)]"
                style={{
                  backgroundColor: "var(--surface-subtle)",
                  borderColor: "transparent",
                  color: "var(--text-main)",
                }}
              >
                <Icon size={17} style={{ color: "var(--accent-ink)" }} aria-hidden="true" />
                <span className="truncate max-w-full">{label}</span>
              </Link>
            ))}
          </div>
      </AntCard>

      {/* AI assistant shortcut */}
      <Link
        href="/assistant"
        data-testid="rail-assistant-link"
        className="bento-core flex items-center gap-3 p-3.5 no-underline border transition-colors hover:border-[var(--border-accent)]"
        style={{ color: "var(--text-main)" }}
      >
        <span
          className="w-10 h-10 rounded-xl inline-flex items-center justify-center shrink-0"
          style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-ink)" }}
        >
          <Bot size={20} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{t("nav.assistant")}</span>
          <span className="block text-xs leading-relaxed" style={{ color: "var(--text-sub)" }}>
            {t("rail.assistantHint")}
          </span>
        </span>
        <ArrowRight size={16} className="shrink-0" style={{ color: "var(--accent-ink)" }} aria-hidden="true" />
      </Link>

      {/* Featured places */}
      <AntCard
        size="small"
        aria-label={t("rail.featuredTitle")}
        title={<span className="text-sm font-semibold">{t("rail.featuredTitle")}</span>}
        styles={{ body: { padding: 8 } }}
      >
        {spots.length === 0 ? (
          <p data-testid="rail-places-empty" className="m-0 p-1.5 text-xs leading-relaxed" style={{ color: "var(--text-sub)" }}>
            {t("rail.featuredEmpty")}{" "}
            <Link href="/proposals" className="font-semibold no-underline" style={{ color: "var(--accent-ink)" }}>
              {t("rail.proposePlace")}
            </Link>
          </p>
        ) : (
          <ul className="m-0 p-0 list-none flex flex-col">
            {spots.map(spot => (
              <li key={spot.id}>
                <Link
                  href={`/places/${encodeURIComponent(spot.id)}`}
                  data-testid={`rail-place-${spot.id}`}
                  className="flex items-center gap-2.5 min-h-[48px] rounded-xl px-2 py-1.5 no-underline transition-colors hover:bg-[var(--surface-subtle)]"
                >
                  <MapPin size={16} className="shrink-0" style={{ color: "var(--accent-ink)" }} aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-semibold truncate" style={{ color: "var(--text-main)" }}>
                      {spot.name}
                    </span>
                    {spot.area && (
                      <span className="block text-[11px] truncate" style={{ color: "var(--text-sub)" }}>
                        {spot.area}
                      </span>
                    )}
                  </span>
                  {spot.score !== null && (
                    <span
                      className="shrink-0 inline-flex items-center gap-0.5 text-xs font-bold tabular-nums"
                      style={{ color: "var(--score-amber)" }}
                    >
                      <Star size={11} fill="currentColor" aria-hidden="true" />
                      {spot.score.toFixed(1)}
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </AntCard>

      {/* People to Follow */}
      <section className="bento-shell" aria-label={t("shell.suggestionsTitle")}>
        <div className="bento-core p-4">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="text-sm font-bold m-0" style={{ color: "var(--text-main)" }}>
              {t("shell.suggestionsTitle")}
            </h3>
            <Link
              className="text-xs font-semibold no-underline"
              style={{ color: "var(--accent-ink)" }}
              href="/friends/suggestions"
            >
              {t("friends.tabAll")}
            </Link>
          </div>
          {suggestions.length === 0 ? (
            <p className="text-xs m-0" style={{ color: "var(--text-sub)" }}>
              {t("shell.suggestionsEmpty")}
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {suggestions.map(person => {
                const isFollowing = following.includes(person.id);
                return (
                  <div key={person.id} className="flex items-center gap-2.5 min-w-0">
                    <Link href={`/profile/${encodeURIComponent(person.id)}`} className="shrink-0">
                      <img
                        className="w-10 h-10 rounded-full object-cover block border"
                        style={{ borderColor: "var(--border-subtle)" }}
                        width={40}
                        height={40}
                        src={safeAvatarSrc(person.avatar, person.name)}
                        alt={person.name}
                        onError={e => {
                          e.currentTarget.onerror = null;
                          e.currentTarget.src = safeMonogramFallback(person.name);
                        }}
                      />
                    </Link>
                    <Link
                      href={`/profile/${encodeURIComponent(person.id)}`}
                      className="min-w-0 flex-1 text-[13.5px] font-semibold truncate no-underline"
                      style={{ color: "var(--text-main)" }}
                      title={person.name}
                    >
                      {person.name}
                    </Link>
                    <Button
                      variant="ghost"
                      className={`follow-action-btn shrink-0 rounded-full px-3 h-8 text-xs font-semibold ${isFollowing ? "following" : ""}`}
                      data-user={person.id}
                      aria-pressed={isFollowing}
                      disabled={!!pendingUser}
                      onClick={() => void handleFollow(person.id)}
                    >
                      {isFollowing ? t("shell.following") : t("shell.follow")}
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </aside>
  );
}
