"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Coffee,
  Compass,
  MapPin,
  Shirt,
  Star,
  Users,
  Utensils,
} from "lucide-react";
import { useSocial } from "./social-provider";
import {
  DEFAULT_LOCALE,
  resolveLocaleTools,
  translate,
  type CopyKey,
  type Locale,
} from "@/lib/i18n";
import { categoryDisplayName } from "@/lib/place-contract";
import {
  getRecommendations,
  logRecommendationEvents,
} from "@/lib/recommendation-api";
import type {
  FriendPraise,
  Recommendation,
  RecommendationResult,
} from "@/lib/recommendation-contract";

type StripState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; result: RecommendationResult }
  | { status: "collapsing" }
  | { status: "hidden" };

const STRIP_LIMIT = 6;
const FAIL_SOFT_TIMEOUT_MS = 8_000;
const COLLAPSE_DURATION_MS = 220;
const sessionEmptyCache = new Set<string>();

function safeLocale(social: unknown): {
  locale: Locale;
  t: (key: CopyKey, params?: Record<string, string | number>) => string;
} {
  if (typeof resolveLocaleTools === "function") {
    const tools = resolveLocaleTools(
      social as { locale?: unknown; setLocale?: (next: Locale) => void },
    );
    return { locale: tools.locale, t: tools.t };
  }
  return {
    locale: DEFAULT_LOCALE,
    t: (key, params) =>
      typeof translate === "function"
        ? translate(DEFAULT_LOCALE, key, params)
        : String(key),
  };
}

function CategoryGlyph({ categoryId }: { categoryId: string }) {
  switch (categoryId) {
    case "cafe":
      return <Coffee size={15} strokeWidth={1.9} aria-hidden="true" />;
    case "restaurant-food":
      return <Utensils size={15} strokeWidth={1.9} aria-hidden="true" />;
    case "fashion-store":
      return <Shirt size={15} strokeWidth={1.9} aria-hidden="true" />;
    default:
      return <MapPin size={15} strokeWidth={1.9} aria-hidden="true" />;
  }
}

function formatFriendPraise(
  praise: FriendPraise,
  locale: Locale,
  numbers: Intl.NumberFormat,
): string {
  const first = praise.names[0]?.split(/\s+/u)[0];
  if (locale === "en") {
    if (first) {
      return praise.count === 1
        ? `${first} enjoyed this spot`
        : `${first} and ${numbers.format(praise.count - 1)} friends liked this`;
    }
    return praise.count === 1
      ? "A friend enjoyed this spot"
      : `${numbers.format(praise.count)} friends liked this`;
  }
  if (first) {
    return praise.count === 1
      ? `${first} đánh giá tích cực`
      : `${first} và ${numbers.format(praise.count - 1)} bạn bè thích quán này`;
  }
  return praise.count === 1
    ? "1 bạn bè đánh giá tích cực"
    : `${numbers.format(praise.count)} bạn bè thích quán này`;
}

function resolveCardSignal(
  item: Recommendation,
  locale: Locale,
  numbers: Intl.NumberFormat,
): string {
  if (item.friendPraise) {
    return formatFriendPraise(item.friendPraise, locale, numbers);
  }
  if (item.shortReason.trim()) {
    return item.shortReason.trim();
  }
  if (item.reasons[0]?.trim()) {
    return item.reasons[0].trim();
  }
  if (item.aspectChips[0]?.label) {
    return item.aspectChips[0].label;
  }
  return locale === "en"
    ? `${numbers.format(item.reviewCount)} community reviews`
    : `${numbers.format(item.reviewCount)} đánh giá cộng đồng`;
}

export function FeedForYouStrip() {
  const social = useSocial();
  const { locale, t } = safeLocale(social);
  const sessionId = social.session?.accountId ?? "";
  const sessionKey = sessionId ? `${sessionId}:${locale}` : "";
  const [state, setState] = useState<StripState>(() =>
    sessionKey && !sessionEmptyCache.has(sessionKey) ? { status: "loading" } : { status: "idle" },
  );
  const loggedRequestId = useRef<string | null>(null);

  useEffect(() => {
    if (!sessionKey) {
      return;
    }

    let alive = true;
    const controller =
      typeof AbortController === "function" ? new AbortController() : null;
    const timeoutId = setTimeout(() => {
      controller?.abort();
    }, FAIL_SOFT_TIMEOUT_MS);

    void Promise.resolve()
      .then(() => {
        if (alive && !sessionEmptyCache.has(sessionKey)) {
          setState(prev => (prev.status === "ready" ? prev : { status: "loading" }));
        }
        return getRecommendations({
          locale,
          limit: STRIP_LIMIT,
          signal: controller?.signal,
        });
      })
      .then((result) => {
        if (!alive) return;
        if (!result.items.length) {
          sessionEmptyCache.add(sessionKey);
          setState(prev =>
            prev.status === "loading" || prev.status === "ready"
              ? { status: "collapsing" }
              : { status: "hidden" },
          );
          return;
        }
        sessionEmptyCache.delete(sessionKey);
        setState({ status: "ready", result });
      })
      .catch(() => {
        if (!alive) return;
        sessionEmptyCache.add(sessionKey);
        setState(prev =>
          prev.status === "loading" || prev.status === "ready"
            ? { status: "collapsing" }
            : { status: "hidden" },
        );
      })
      .finally(() => {
        clearTimeout(timeoutId);
      });

    return () => {
      alive = false;
      clearTimeout(timeoutId);
      controller?.abort();
    };
  }, [locale, sessionKey]);

  useEffect(() => {
    if (state.status !== "collapsing") return;
    const timer = setTimeout(() => {
      setState(prev => (prev.status === "collapsing" ? { status: "hidden" } : prev));
    }, COLLAPSE_DURATION_MS);
    return () => clearTimeout(timer);
  }, [state.status]);

  useEffect(() => {
    if (state.status !== "ready") return;
    const { result } = state;
    const key = `${result.modelVersion}:${result.requestId ?? "strip"}`;
    if (loggedRequestId.current === key) return;
    loggedRequestId.current = key;
    const events = result.items.slice(0, STRIP_LIMIT).map((item, idx) => ({
      placeId: item.placeId,
      type: "impression" as const,
      position: idx + 1,
    }));
    void logRecommendationEvents(
      result.modelVersion,
      events,
      result.requestId,
    ).catch(() => {});
  }, [state]);

  if (!sessionId || state.status === "idle" || state.status === "hidden") {
    return null;
  }

  const heading = t("feed.forYou");
  const isEn = locale === "en";
  const collapsing = state.status === "collapsing";

  if (state.status === "loading" || collapsing) {
    return (
      <div
        data-testid={collapsing ? "feed-for-you-collapsing" : undefined}
        aria-hidden={collapsing || undefined}
        onTransitionEnd={() => {
          if (collapsing) {
            setState(prev => (prev.status === "collapsing" ? { status: "hidden" } : prev));
          }
        }}
        className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
          collapsing ? "grid-rows-[0fr] opacity-0 pointer-events-none" : "grid-rows-[1fr] opacity-100"
        }`}
      >
        <div className="min-h-0 overflow-hidden">
          <section
            aria-label={heading}
            role={collapsing ? undefined : "status"}
            aria-busy={collapsing ? undefined : "true"}
            data-testid={collapsing ? undefined : "feed-for-you-skeleton"}
            className="flex flex-col gap-2.5 min-w-0"
          >
            {!collapsing && (
              <span className="sr-only">
                {isEn ? "Loading place picks…" : "Đang tải gợi ý địa điểm…"}
              </span>
            )}
            <div className="flex items-center justify-between gap-3 min-h-[28px]" aria-hidden="true">
              <div className="flex items-center gap-2">
                <div
                  className="w-6 h-6 rounded-lg animate-pulse motion-reduce:animate-none"
                  style={{ backgroundColor: "var(--accent-soft)" }}
                />
                <div
                  className="h-4 w-32 rounded-full animate-pulse motion-reduce:animate-none"
                  style={{ backgroundColor: "var(--surface-tray)" }}
                />
              </div>
              <div
                className="h-4 w-16 rounded-full animate-pulse motion-reduce:animate-none"
                style={{ backgroundColor: "var(--surface-subtle)" }}
              />
            </div>
            <div
              className="flex gap-3 overflow-x-auto no-scrollbar pb-1"
              aria-hidden="true"
            >
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  data-testid={collapsing ? undefined : "feed-for-you-skeleton-card"}
                  className="min-w-[232px] sm:min-w-[248px] max-w-[260px] min-h-[168px] shrink-0 rounded-2xl border p-3.5 flex flex-col justify-between gap-2.5"
                  style={{
                    backgroundColor: "var(--surface-card)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <div
                          className="w-7 h-7 rounded-xl animate-pulse motion-reduce:animate-none"
                          style={{ backgroundColor: "var(--accent-soft)" }}
                        />
                        <div
                          className="h-3 w-20 rounded-full animate-pulse motion-reduce:animate-none"
                          style={{ backgroundColor: "var(--surface-subtle)" }}
                        />
                      </div>
                      <div
                        className="h-5 w-11 rounded-full animate-pulse motion-reduce:animate-none"
                        style={{ backgroundColor: "var(--surface-subtle)" }}
                      />
                    </div>
                    <div
                      className="h-4 w-4/5 rounded-full animate-pulse motion-reduce:animate-none"
                      style={{ backgroundColor: "var(--surface-tray)" }}
                    />
                    <div className="flex flex-col gap-1.5 min-h-[38px]">
                      <div
                        className="h-3 w-full rounded-full animate-pulse motion-reduce:animate-none"
                        style={{ backgroundColor: "var(--surface-subtle)" }}
                      />
                      <div
                        className="h-3 w-2/3 rounded-full animate-pulse motion-reduce:animate-none"
                        style={{ backgroundColor: "var(--surface-subtle)" }}
                      />
                    </div>
                  </div>
                  <div
                    className="flex items-center justify-between gap-2 pt-2 border-t"
                    style={{ borderColor: "var(--border-subtle)" }}
                  >
                    <div
                      className="h-3 w-24 rounded-full animate-pulse motion-reduce:animate-none"
                      style={{ backgroundColor: "var(--surface-subtle)" }}
                    />
                    <div
                      className="w-6 h-6 rounded-full animate-pulse motion-reduce:animate-none"
                      style={{ backgroundColor: "var(--surface-subtle)" }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    );
  }

  const { result } = state;
  const items = result.items.slice(0, STRIP_LIMIT);
  const numbers = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });

  function trackClick(placeId: string, position: number) {
    void logRecommendationEvents(
      result.modelVersion,
      [{ placeId, type: "click", position }],
      result.requestId,
    ).catch(() => {});
  }

  return (
    <div className="grid grid-rows-[1fr] opacity-100 transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none">
      <div className="min-h-0 overflow-hidden">
        <section
          aria-labelledby="feed-for-you-heading"
          data-testid="feed-for-you-strip"
          className="flex flex-col gap-2.5 min-w-0"
        >
          <div className="flex items-center gap-2 min-w-0 min-h-[28px]">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="w-6 h-6 rounded-lg inline-flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: "var(--accent-soft)",
                  color: "var(--accent-ink)",
                }}
                aria-hidden="true"
              >
                <Compass size={14} strokeWidth={2} />
              </span>
              <h2
                id="feed-for-you-heading"
                className="font-editorial text-[15px] font-semibold tracking-[-0.015em] m-0 truncate"
                style={{ color: "var(--text-main)" }}
              >
                {heading}
              </h2>
            </div>

          </div>

          <div className="flex gap-3 overflow-x-auto no-scrollbar snap-x snap-mandatory pb-1">
            {items.map((item, idx) => {
              const categoryText = categoryDisplayName(
                item.categoryId,
                locale,
                item.categoryName,
              );
              const signalText = resolveCardSignal(item, locale, numbers);
              const position = idx + 1;
              const secondaryChip =
                item.friendPraise || item.shortReason.trim()
                  ? item.aspectChips[0]?.label
                  : null;

              return (
                <Link
                  key={item.placeId}
                  href={`/places/${encodeURIComponent(item.placeId)}`}
                  data-testid="feed-for-you-card"
                  onClick={() => trackClick(item.placeId, position)}
                  onAuxClick={(event) => {
                    if (event.button === 1) trackClick(item.placeId, position);
                  }}
                  className="group min-w-[232px] sm:min-w-[248px] max-w-[260px] min-h-[168px] shrink-0 snap-start rounded-2xl border p-3.5 flex flex-col justify-between gap-2.5 no-underline transition-[transform,border-color,background-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:border-[var(--border-accent)] active:scale-[0.985] focus-visible:outline-2 focus-visible:outline-[var(--accent)] focus-visible:outline-offset-2"
                  style={{
                    backgroundColor: "var(--surface-card)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  <div className="flex flex-col gap-2 min-w-0">
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-7 h-7 rounded-xl inline-flex items-center justify-center shrink-0"
                          style={{
                            backgroundColor: "var(--accent-soft)",
                            color: "var(--accent-ink)",
                          }}
                        >
                          <CategoryGlyph categoryId={item.categoryId} />
                        </span>
                        <span
                          className="text-xs font-medium truncate"
                          style={{ color: "var(--text-sub)" }}
                        >
                          {categoryText}
                        </span>
                      </div>

                      {item.rating !== null && (
                        <span
                          className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-semibold tabular-nums shrink-0"
                          style={{
                            backgroundColor: "var(--score-amber-soft)",
                            color: "var(--score-amber)",
                          }}
                        >
                          <Star
                            size={11}
                            fill="currentColor"
                            strokeWidth={1.8}
                            aria-hidden="true"
                          />
                          <span>{numbers.format(item.rating)}</span>
                        </span>
                      )}
                    </div>

                    <h3
                      className="font-editorial text-[14.5px] font-semibold leading-snug tracking-[-0.01em] m-0 line-clamp-1"
                      style={{ color: "var(--text-main)" }}
                    >
                      {item.name}
                    </h3>

                    <p
                      className="m-0 text-xs leading-relaxed line-clamp-2 flex items-start gap-1.5 min-h-[38px]"
                      style={{ color: "var(--text-sub)" }}
                    >
                      {item.friendPraise && (
                        <Users
                          size={13}
                          className="shrink-0 mt-0.5"
                          style={{ color: "var(--accent-ink)" }}
                          aria-hidden="true"
                        />
                      )}
                      <span className="min-w-0">{signalText}</span>
                    </p>
                  </div>

                  <div
                    className="flex items-center justify-between gap-2 pt-2 border-t"
                    style={{ borderColor: "var(--border-subtle)" }}
                  >
                    <span
                      className="text-[11.5px] font-medium truncate tabular-nums"
                      style={{ color: "var(--text-sub)" }}
                    >
                      {secondaryChip
                        ? secondaryChip
                        : isEn
                          ? `${numbers.format(item.reviewCount)} reviews`
                          : `${numbers.format(item.reviewCount)} đánh giá`}
                    </span>
                    <span
                      className="w-6 h-6 rounded-full inline-flex items-center justify-center shrink-0 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                      style={{
                        backgroundColor: "var(--surface-subtle)",
                        color: "var(--accent-ink)",
                      }}
                      aria-hidden="true"
                    >
                      <ArrowUpRight size={13} strokeWidth={2} />
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
