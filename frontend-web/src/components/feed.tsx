"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { motion, useAnimationControls } from "motion/react";
import { Segmented, Tag } from "antd";
import { Coffee, Compass, MapPin, Plus, ShoppingBag, Users, UtensilsCrossed } from "lucide-react";
import { Button } from "./ui/button";
import { PostCardSkeleton } from "./ui/skeleton";
import { FeedForYouStrip } from "./feed-for-you-strip";
import { PostCard } from "./post-card";
import { useSocial } from "./social-provider";
import { useSpatialFocus } from "./app-shell";
import { DEFAULT_LOCALE, resolveLocaleTools, translate, type CopyKey, type Locale } from "@/lib/i18n";
import { sanitizeUiError } from "@/lib/ui-error";
import { LoadError } from "./load-error";
import type { Post } from "@/lib/types";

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

export type CategoryFilter = "all" | "cafe" | "restaurant-food" | "fashion-store";

export function matchesCategory(
  post: Post,
  category: CategoryFilter,
  placesById?: Record<string, { primaryCategoryId?: string }>,
): boolean {
  if (category === "all") return true;
  const resolvedCategory = post.placeId ? placesById?.[post.placeId]?.primaryCategoryId : undefined;
  if (resolvedCategory) return resolvedCategory === category;
  const haystack = `${post.location ?? ""} ${post.text ?? ""}`.toLowerCase();
  if (category === "cafe") return /cà phê|cafe|coffee|trà|latte|matcha/.test(haystack);
  if (category === "restaurant-food") return /cơm|bún|phở|cháo|quán ăn|nhà hàng|food|restaurant|bánh|lẩu/.test(haystack);
  if (category === "fashion-store") {
    return /studio|lụa|thời trang|fashion|shop|boutique|(?:^|[\s,.;:!?()\-/"'])(?:áo|váy|quần|giày)(?=$|[\s,.;:!?()\-/"'])/.test(haystack);
  }
  return true;
}

function hasVisualMedia(post: Post): boolean {
  return Boolean(post.media?.some((m) => m.type === "image" || m.type === "video"));
}

function isFeaturedPost(post: Post, index: number): boolean {
  const media = hasVisualMedia(post);
  const longReview = post.postType === "REVIEW" && (post.text?.trim().length ?? 0) >= 90;
  const leadHighlight = index === 0 && (post.postType === "REVIEW" || media);
  return media || longReview || leadHighlight;
}

export function computeBentoSpans(posts: readonly Post[]): string[] {
  const spans: string[] = [];
  let i = 0;
  let pairIndex = 0;
  while (i < posts.length) {
    const cur = posts[i];
    if (isFeaturedPost(cur, i)) {
      spans.push("xl:col-span-12");
      i += 1;
      continue;
    }
    const next = posts[i + 1];
    if (!next || isFeaturedPost(next, i + 1)) {
      spans.push("xl:col-span-12");
      i += 1;
      continue;
    }
    const curHeavier =
      cur.postType === "REVIEW" && next.postType !== "REVIEW"
        ? true
        : next.postType === "REVIEW" && cur.postType !== "REVIEW"
          ? false
          : (cur.text?.length ?? 0) !== (next.text?.length ?? 0)
            ? (cur.text?.length ?? 0) > (next.text?.length ?? 0)
            : pairIndex % 2 === 0;
    if (curHeavier) {
      spans.push("xl:col-span-6 2xl:col-span-7", "xl:col-span-6 2xl:col-span-5");
    } else {
      spans.push("xl:col-span-6 2xl:col-span-5", "xl:col-span-6 2xl:col-span-7");
    }
    pairIndex += 1;
    i += 2;
  }
  return spans;
}

export function Feed() {
  const social = useSocial();
  const { locale, t } = safeLocale(social);
  const { feedPosts: posts, friends = [], placesById = {}, loading, hasMoreFeed, loadMoreFeed, setToast, markFeedSeen, loadStates, retryRegion } = social;
  const feedStatus = social.regionStatus?.("feed") ?? "ready";
  const { activePlaceId, setActivePlaceId } = useSpatialFocus();
  const [loadingMore, setLoadingMore] = useState(false);
  const loadingMoreRef = useRef(false);
  const [filter, setFilter] = useState<"recents" | "friends" | "popular">("recents");
  const [category, setCategory] = useState<CategoryFilter>("all");
  const contentMotion = useAnimationControls();
  const previousFilter = useRef(filter);
  const feedContainerRef = useRef<HTMLDivElement>(null);
  const seenPostIdsRef = useRef(new Set<string>());

  async function loadMore() {
    if (loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      await loadMoreFeed();
    } catch (cause) {
      const raw = cause instanceof Error ? cause.message : t("shell.loadFailed");
      const safe = typeof sanitizeUiError === "function" ? sanitizeUiError(raw, t("shell.loadFailed"), locale) : raw;
      setToast(safe, true);
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }

  useEffect(() => {
    if (previousFilter.current === filter) return;
    previousFilter.current = filter;
    void contentMotion.start({
      opacity: [0.96, 1],
      y: [4, 0],
      transition: { duration: 0.24, ease: [0.32, 0.72, 0, 1] },
    });
  }, [contentMotion, filter]);

  const byCategory = posts.filter((post) => matchesCategory(post, category, placesById));
  const list =
    filter === "popular"
      ? [...byCategory].sort((a, b) => b.likes - a.likes)
      : filter === "friends"
        ? byCategory.filter((post) => friends.includes(post.authorId || ""))
        : byCategory;

  const displayList = list;
  const displayIdsKey = displayList.map((post) => post.id).join(",");

  useEffect(() => {
    if (typeof markFeedSeen !== "function" || typeof IntersectionObserver === "undefined") return;
    const container = feedContainerRef.current;
    if (!container) return;
    const targets = Array.from(container.querySelectorAll<HTMLElement>("[data-feed-post-id]"));
    if (!targets.length) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const newlySeen: string[] = [];
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const postId = (entry.target as HTMLElement).dataset.feedPostId;
          if (postId && !seenPostIdsRef.current.has(postId)) {
            seenPostIdsRef.current.add(postId);
            newlySeen.push(postId);
          }
        }
        if (newlySeen.length) markFeedSeen(newlySeen);
      },
      { threshold: 0.45 },
    );
    for (const el of targets) observer.observe(el);
    return () => observer.disconnect();
  }, [displayIdsKey, markFeedSeen]);

  const filterTabs: readonly (readonly ["recents" | "friends" | "popular", CopyKey])[] = [
    ["recents", "feed.filterRecents"],
    ["friends", "feed.filterFriends"],
    ["popular", "feed.filterPopular"],
  ];

  const categoryTabs: readonly (readonly [CategoryFilter, CopyKey, typeof Compass])[] = [
    ["all", "feed.catAll", Compass],
    ["cafe", "feed.catCafe", Coffee],
    ["restaurant-food", "feed.catFood", UtensilsCrossed],
    ["fashion-store", "feed.catFashion", ShoppingBag],
  ];

  return (
    <section className="flex flex-col gap-4 min-w-0">
      <header className="flex flex-wrap items-center justify-between gap-3 min-w-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <h1 className="feed-title font-editorial text-2xl sm:text-[26px] font-semibold tracking-[-0.02em] m-0" style={{ color: "var(--text-main)" }}>
            {t("feed.title")}
          </h1>
          <Tag
            variant="filled"
            style={{
              margin: 0,
              borderRadius: 999,
              fontSize: 11,
              fontWeight: 600,
              color: "var(--accent-ink)",
              backgroundColor: "var(--accent-soft)",
            }}
          >
            {t("feed.countSummary", { shown: displayList.length, total: posts.length })}
          </Tag>
        </div>

        <nav className="feed-filter-tabs" aria-label={locale === "en" ? "Feed filters" : "Bộ lọc bảng tin"}>
          <Segmented<"recents" | "friends" | "popular">
            shape="round"
            value={filter}
            onChange={(value) => setFilter(value)}
            options={filterTabs.map(([value, labelKey]) => ({
              value,
              label: <span data-filter={value}>{t(labelKey)}</span>,
            }))}
          />
        </nav>
      </header>

      {/* Category Filter via Ant Design Segmented */}
      <div className="w-full max-w-full overflow-x-auto no-scrollbar pb-0.5 pr-2">
        <div className="inline-flex min-w-max">
          <Segmented<CategoryFilter>
            shape="round"
            value={category}
            onChange={(value) => setCategory(value)}
            options={categoryTabs.map(([value, labelKey, CatIcon]) => ({
              value,
              label: (
                <span data-category={value} className="inline-flex items-center gap-1 sm:gap-1.5 py-0.5 text-xs sm:text-[13px] whitespace-nowrap">
                  <CatIcon size={13} className="shrink-0" aria-hidden="true" />
                  <span>{t(labelKey)}</span>
                </span>
              ),
            }))}
          />
        </div>
      </div>

      <FeedForYouStrip />

      <div id="feedStream" className="w-full min-w-0 flex flex-col gap-5">
        {feedStatus === "error" && (
          <LoadError
            testId="feed-load-error"
            message={t("load.failed.feed")}
            hint={posts.length ? t("load.keptOld") : undefined}
            retryLabel={t("shell.retry")}
            retryingLabel={t("load.retrying")}
            retrying={Boolean(loadStates?.feed?.retrying)}
            onRetry={() => void retryRegion?.("feed")}
          />
        )}
        <motion.div
          ref={feedContainerRef}
          id="dynamicPostsFeed"
          className="flex flex-col gap-5 min-w-0"
          animate={contentMotion}
        >
          {displayList.length ? (
            displayList.map((post, idx) => (
              <motion.div
                key={post.id}
                data-feed-post-id={post.id}
                className="min-w-0 w-full"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.28, delay: Math.min(idx * 0.04, 0.2), ease: [0.22, 1, 0.36, 1] }}
              >
                <PostCard
                  post={post}
                  inFeed
                  isActive={Boolean(post.placeId && post.placeId === activePlaceId)}
                  onFocusPlace={setActivePlaceId}
                />
              </motion.div>
            ))
          ) : feedStatus === "error" ? null : loading || feedStatus === "loading" ? (
            <div
              role="status"
              aria-busy="true"
              data-testid="feed-loading-skeleton"
              className="flex flex-col gap-5 min-w-0"
            >
              <span className="sr-only">{t("feed.loading")}</span>
              <PostCardSkeleton count={3} />
            </div>
          ) : (
            <div className="bento-shell" data-feed-empty role="status">
              <div className="bento-core p-8 text-center flex flex-col items-center gap-3">
                <span
                  className="w-12 h-12 rounded-2xl inline-flex items-center justify-center"
                  style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-ink)" }}
                  aria-hidden="true"
                >
                  <MapPin size={22} />
                </span>
                <div className="space-y-1 max-w-md">
                  <h2 className="text-base font-bold m-0" style={{ color: "var(--text-main)" }}>
                    {t("feed.empty")}
                  </h2>
                  <p className="text-xs leading-relaxed m-0" style={{ color: "var(--text-sub)" }}>
                    {locale === "en"
                      ? "Explore cafés, restaurants, and shops around you, or share your first experience with friends."
                      : "Khám phá những quán cà phê, quán ăn hay cửa hàng quanh bạn, hoặc chia sẻ trải nghiệm đầu tiên cho bạn bè."}
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  {(category !== "all" || filter !== "recents") ? (
                    <Button
                      type="button"
                      variant="outline"
                      className="rounded-xl h-10"
                      onClick={() => {
                        setCategory("all");
                        setFilter("recents");
                      }}
                    >
                      {t("feed.catAll")}
                    </Button>
                  ) : (
                    <>
                      <Link
                        href="/places"
                        className="inline-flex items-center gap-1.5 rounded-xl px-4 h-10 text-xs font-semibold no-underline"
                        style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}
                      >
                        <Compass size={14} aria-hidden="true" />
                        <span>{t("places.discoverCta")}</span>
                      </Link>
                      <Link
                        href="/proposals"
                        className="inline-flex items-center gap-1.5 rounded-xl px-4 h-10 text-xs font-semibold border no-underline"
                        style={{
                          backgroundColor: "var(--surface-card)",
                          borderColor: "var(--border-strong)",
                          color: "var(--text-main)",
                        }}
                      >
                        <Plus size={14} aria-hidden="true" />
                        <span>{locale === "en" ? "Propose a place" : "Đề xuất địa điểm"}</span>
                      </Link>
                      <Link
                        href="/friends/suggestions"
                        className="inline-flex items-center gap-1.5 rounded-xl px-4 h-10 text-xs font-semibold border no-underline"
                        style={{
                          backgroundColor: "var(--surface-card)",
                          borderColor: "var(--border-strong)",
                          color: "var(--text-main)",
                        }}
                      >
                        <Users size={14} aria-hidden="true" />
                        <span>{locale === "en" ? "Find friends" : "Tìm bạn bè"}</span>
                      </Link>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}
        </motion.div>

        {hasMoreFeed && (
          <Button
            variant="outline"
            className="self-center rounded-full px-5"
            disabled={loadingMore || loading}
            onClick={loadMore}
          >
            {loadingMore ? t("feed.loading") : t("feed.loadMore")}
          </Button>
        )}
      </div>
    </section>
  );
}
