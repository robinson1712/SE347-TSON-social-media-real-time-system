"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AlertTriangle, BadgeCheck, Bookmark, Building2, ExternalLink, Flag, Lock, MapPin, Star } from "lucide-react";
import { api, ApiError, SessionChangedError } from "@/lib/api-client";
import { useSocial } from "@/components/social-provider";
import { PlaceMap } from "@/components/place-map";
import type { MapStatus } from "@/lib/place-map";
import { SecureImage, SecureVideo } from "@/components/secure-media";
import { PlaceAttributesSummary } from "@/components/place-attributes-summary";
import { ReviewCommunityRating } from "@/components/review-community-rating";
import {
  FanpageRepliesList,
  FanpageReplyComposer,
  mergeFanpageReply,
} from "@/components/fanpage-review-replies";
import { PlaceOfficialFanpageSection } from "@/components/place-official-fanpage";
import { PlaceOfficialPromotionsSection } from "@/components/place-official-promotions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PlaceDetailSkeleton, PostCardSkeleton, Skeleton } from "@/components/ui/skeleton";
import { DEFAULT_LOCALE, resolveLocaleTools, translate, type CopyKey, type Locale } from "@/lib/i18n";
import { sanitizeUiError } from "@/lib/ui-error";
import { getPlaceFanpageProfile, isManagedFanpage } from "@/lib/fanpage-api";
import type { FanpagePlaceProfileDto } from "@/lib/fanpage-contract";
import {
  buildGoogleMapsDirectionsUrl,
  businessStatusLabel,
  categoryDisplayName,
  formatCoordinate,
  isPlaceInteractionClosed,
  parsePlaceDetail,
  parsePlacePostPage,
  parsePlaceRating,
  priceLevelLabel,
  resolveVisiblePlaceCoverImageUrl,
  type FanpageReviewReply,
  type PlaceDetail as PlaceDetailData,
  type PlacePostPage,
  type PlacePostRead,
  type PlaceRating,
  type ReviewRatingSummary,
} from "@/lib/place-contract";
import { areaDisplayName } from "@/lib/place-filter-contract";
import { canPostToTarget } from "@/lib/place-post-contract";
import { canSavePost, mapSavedError } from "@/lib/saved-contract";

type PrimaryState =
  | { key: string; status: "loading" }
  | { key: string; status: "not_found" }
  | { key: string; status: "error"; message?: string; cause?: unknown }
  | { key: string; status: "ready"; data: PlaceDetailData };

type SubSectionState<T> =
  | { key: string; status: "loading" }
  | { key: string; status: "unavailable" }
  | { key: string; status: "error"; message?: string; cause?: unknown }
  | { key: string; status: "ready"; data: T };

type OfficialFanpageLoadState =
  | { key: string; status: "loading" }
  | { key: string; status: "ready"; profile: FanpagePlaceProfileDto | null; isManager: boolean };

function formatPublishedAt(value?: string, locale: Locale = "vi"): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(locale === "en" ? "en-US" : "vi-VN");
}

const VIDEO_MEDIA_PATTERN = /\.(mp4|webm|mov)(?:[?#]|$)/i;

function isVideoMediaUrl(url: string): boolean {
  return VIDEO_MEDIA_PATTERN.test(url);
}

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

function authorMonogram(label: string, anonymous: boolean): string {
  if (anonymous) return "?";
  const parts = label.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function ReviewAuthorAvatar({ label, anonymous }: { label: string; anonymous: boolean }) {
  const initials = authorMonogram(label, anonymous);
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border text-[11px] font-bold text-white select-none"
      style={{
        backgroundColor: anonymous ? "#26272e" : "#2e2b26",
      }}
    >
      {initials}
    </span>
  );
}

function renderPlacePostCard(
  post: PlacePostRead,
  options: {
    authenticated: boolean;
    activeFanpageId?: string | null;
    currentAccountId?: string;
    authorNames?: ReadonlyMap<string, string>;
    placeClosed: boolean;
    locale: Locale;
    t: (key: CopyKey, params?: Record<string, string | number>) => string;
    savedIds: readonly string[];
    savingPostId: string | null;
    failedImageUrls?: ReadonlySet<string>;
    onImageError?: (url: string) => void;
    onToggleSave?: (postId: string) => void;
    onReportPost?: (postId: string) => void;
    submitRating?: (
      reviewId: string,
      score: number,
      idempotencyKey: string,
      placeId?: string,
    ) => Promise<ReviewRatingSummary>;
    onRated: () => void;
    placeName?: string;
    placeScore?: number | null;
    placeReviewCount?: number;
    showPlaceScore?: boolean;
    onReplyCreated?: (reviewId: string, reply: FanpageReviewReply) => void;
    onPlaceClosed?: () => void;
  },
) {
  const {
    authenticated,
    activeFanpageId,
    currentAccountId,
    authorNames,
    placeClosed,
    locale,
    t,
    savedIds,
    savingPostId,
    failedImageUrls,
    onImageError,
    onToggleSave,
    onReportPost,
    submitRating,
    onRated,
    placeName,
    placeScore,
    placeReviewCount,
    showPlaceScore,
    onReplyCreated,
    onPlaceClosed,
  } = options;
  const isEn = locale === "en";
  const isFanpageMode = Boolean(activeFanpageId);
  if (post.accessMode === "ANONYMOUS_READ_ONLY") {
    const anonLabel = isEn ? "Anonymous user" : post.authorDisplay;
    return (
      <article key={post.postId} className="bento-shell">
        <div className="bento-core space-y-2 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ReviewAuthorAvatar label={anonLabel} anonymous />
              <span className="font-semibold text-foreground">{anonLabel}</span>
            </div>
            <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs text-muted-foreground">
              {isEn ? "Read-only · Friends" : "Chỉ đọc · Bạn bè"}
            </span>
          </div>
          {post.content && <p className="whitespace-pre-wrap text-sm text-foreground break-words">{post.content}</p>}
          {post.postType === "REVIEW" && post.fanpageReplies && post.fanpageReplies.length > 0 && (
            <FanpageRepliesList replies={post.fanpageReplies} locale={locale} authenticated={authenticated} />
          )}
        </div>
      </article>
    );
  }

  const canViewAuthor = post.permissions.canViewAuthor;
  const rawAuthorFallback = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(post.author.id)
    ? (isEn ? "Community member" : "Thành viên cộng đồng")
    : post.author.id;
  const resolvedAuthorName =
    post.author.displayName?.trim() ||
    authorNames?.get(post.author.id)?.trim() ||
    rawAuthorFallback;
  const authorLabel = canViewAuthor
    ? resolvedAuthorName
    : isEn ? "Anonymous user" : "Người dùng ẩn danh";
  const publishedLabel = formatPublishedAt(post.publishedAt, locale);
  const visibleMedia = (post.mediaUrls ?? []).filter(url =>
    url.startsWith("/api/media/") ? authenticated : /^https?:\/\//.test(url),
  );

  return (
    <article key={post.postId} className="bento-shell">
      <div className="bento-core space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <ReviewAuthorAvatar label={authorLabel} anonymous={!canViewAuthor} />
            {authenticated && canViewAuthor ? (
              <Link
                href={`/profile/${encodeURIComponent(post.author.id)}`}
                className="font-semibold text-foreground hover:underline"
              >
                {authorLabel}
              </Link>
            ) : (
              <span className="font-semibold text-foreground">{authorLabel}</span>
            )}
            <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-semibold text-foreground">
              {post.postType === "REVIEW" ? (isEn ? "Review" : "Đánh giá") : (isEn ? "Share" : "Chia sẻ")}
            </span>
            {post.postType === "REVIEW" && post.review && (
              <span
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums"
                style={{ backgroundColor: "var(--score-amber-soft)", color: "var(--score-amber)" }}
              >
                <Star size={12} fill="currentColor" aria-hidden="true" />
                {post.review.authorScore}/5
              </span>
            )}
            <span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">
              {post.visibility === "PUBLIC" ? (isEn ? "Public" : "Công khai") : (isEn ? "Friends" : "Bạn bè")}
            </span>
          </div>
          {publishedLabel && (
            <time dateTime={post.publishedAt} className="text-xs text-muted-foreground tabular-nums">
              {publishedLabel}
            </time>
          )}
        </div>

        {post.content && <p className="whitespace-pre-wrap text-sm text-foreground break-words">{post.content}</p>}

        {visibleMedia.length > 0 && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {visibleMedia.map((url, index) => {
              const mediaKey = `${post.postId}-media-${index}`;
              if (isVideoMediaUrl(url)) {
                const videoLabel = isEn
                  ? `Video in post by ${authorLabel}`
                  : `Video trong bài viết của ${authorLabel}`;
                return url.startsWith("/api/media/") ? (
                  <SecureVideo
                    key={mediaKey}
                    src={url}
                    controls
                    playsInline
                    preload="metadata"
                    aria-label={videoLabel}
                    className="h-36 w-full rounded-xl border border-border object-cover bg-black/80"
                  />
                ) : (
                  <video
                    key={mediaKey}
                    src={url}
                    controls
                    playsInline
                    preload="metadata"
                    aria-label={videoLabel}
                    className="h-36 w-full rounded-xl border border-border object-cover bg-black/80"
                  />
                );
              }
              const photoAlt = isEn
                ? `Photo in post by ${authorLabel}`
                : `Ảnh bài viết của ${authorLabel}`;
              return url.startsWith("/api/media/") ? (
                <SecureImage
                  key={mediaKey}
                  src={url}
                  alt={photoAlt}
                  className="h-36 w-full rounded-xl border border-border object-cover"
                />
              ) : failedImageUrls?.has(url) ? (
                <div
                  key={mediaKey}
                  data-testid="place-post-media-fallback"
                  role="img"
                  aria-label={isEn ? "Image unavailable" : "Không hiển thị được ảnh"}
                  className="flex h-36 w-full items-center justify-center rounded-xl border border-border px-3 text-center text-xs text-muted-foreground"
                  style={{ backgroundColor: "var(--surface-subtle)" }}
                >
                  {isEn ? "Image unavailable" : "Không hiển thị được ảnh"}
                </div>
              ) : (
                <img
                  key={mediaKey}
                  src={url}
                  alt={photoAlt}
                  className="h-36 w-full rounded-xl border border-border object-cover"
                  onError={() => onImageError?.(url)}
                />
              );
            })}
          </div>
        )}

        {post.postType === "REVIEW" && post.review && (
          <ReviewCommunityRating
            reviewId={post.postId}
            authorScore={post.review.authorScore}
            placeId={post.placeId}
            placeName={placeName}
            placeScore={placeScore}
            placeReviewCount={placeReviewCount}
            showPlaceScore={showPlaceScore}
            own={Boolean(currentAccountId && post.author.id === currentAccountId)}
            authenticated={authenticated}
            canRate={isFanpageMode ? false : post.permissions.canRate}
            placeClosed={placeClosed}
            actingFanpageId={activeFanpageId}
            fanpageModeHint={isFanpageMode ? t("rating.fanpageModeDisabled") : undefined}
            locale={locale}
            submitRating={submitRating}
            onRated={onRated}
          />
        )}

        {post.postType === "REVIEW" && post.fanpageReplies && post.fanpageReplies.length > 0 && (
          <FanpageRepliesList replies={post.fanpageReplies} locale={locale} authenticated={authenticated} />
        )}

        {isFanpageMode &&
          activeFanpageId &&
          post.postType === "REVIEW" &&
          post.permissions.canFanpageReply === true && (
            <FanpageReplyComposer
              reviewId={post.postId}
              fanpageId={activeFanpageId}
              locale={locale}
              placeClosed={placeClosed}
              onReplyCreated={reply => onReplyCreated?.(post.postId, reply)}
              onPlaceClosed={onPlaceClosed}
            />
          )}

        {authenticated && (() => {
          const showPostLink = !(
            isFanpageMode &&
            post.visibility === "FRIENDS" &&
            post.author.id !== currentAccountId
          );
          const showSaveButton = !isFanpageMode && Boolean(onToggleSave);
          const showReportButton = !isFanpageMode && Boolean(onReportPost) && post.author.id !== currentAccountId;
          if (!showPostLink && !showSaveButton && !showReportButton) return null;
          return (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              {showPostLink ? (
                <Link
                  href={`/post/${encodeURIComponent(post.postId)}`}
                  className="text-xs font-semibold hover:underline"
                  style={{ color: "var(--accent-ink)" }}
                >
                  {isEn ? "View details" : "Xem chi tiết"}
                </Link>
              ) : (
                <span />
              )}
              <div className="flex flex-wrap items-center gap-1.5">
              {showReportButton && onReportPost && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-testid="place-post-report-btn"
                  data-post-id={post.postId}
                  onClick={() => onReportPost(post.postId)}
                  className="h-7 rounded-full px-2.5 gap-1.5 text-xs font-semibold"
                  style={{ color: "var(--text-sub)" }}
                >
                  <Flag size={13} aria-hidden="true" />
                  <span>{isEn ? "Report" : "Báo cáo"}</span>
                </Button>
              )}
              {showSaveButton && onToggleSave && (() => {
                const isSaved = savedIds.includes(post.postId);
                const saveEligibility = canSavePost({
                  authenticated,
                  isSaved,
                  placeClosed,
                });
                return (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    data-testid="place-post-save-btn"
                    data-post-id={post.postId}
                    data-saved={isSaved ? "true" : "false"}
                    aria-pressed={isSaved}
                    aria-label={isSaved ? t("post.unsave") : t("post.save")}
                    title={
                      saveEligibility.reasonCode === "PLACE_CLOSED"
                        ? t("saved.closedPlaceDisabled")
                        : isSaved
                          ? t("post.unsave")
                          : t("post.save")
                    }
                    disabled={savingPostId === post.postId || !saveEligibility.allowed}
                    onClick={() => onToggleSave(post.postId)}
                    className="h-7 rounded-full px-2.5 gap-1.5 text-xs font-semibold"
                    style={isSaved ? { backgroundColor: "var(--accent-soft)", color: "var(--accent-ink)" } : undefined}
                  >
                    <Bookmark
                      size={14}
                      fill={isSaved ? "currentColor" : "none"}
                      aria-hidden="true"
                    />
                    <span>{isSaved ? t("saved.buttonSaved") : t("saved.buttonSave")}</span>
                  </Button>
                );
              })()}
              </div>
            </div>
          );
        })()}
      </div>
    </article>
  );
}

const subscribeVersion = (listener: () => void) => api.subscribe(listener);
const getVersionSnapshot = () => api.getVersion();
const getServerVersionSnapshot = () => -1;

export function PlaceDetail({
  id,
  initialActingFanpageId,
}: {
  id: string;
  initialActingFanpageId?: string;
}) {
  const social = useSocial();
  const { locale, t } = safeLocale(social);
  const isEn = locale === "en";
  const { session, openComposerForPlace } = social;
  const authenticated = Boolean(session);
  const version = useSyncExternalStore(
    subscribeVersion,
    getVersionSnapshot,
    getServerVersionSnapshot,
  );
  const sessionKey = `${session?.accountId ?? "guest"}:${version}`;
  const scopeKey = `${id}:${sessionKey}`;
  const normalizedInitialFanpageId = initialActingFanpageId?.trim() || null;
  const initialScopedKey = normalizedInitialFanpageId
    ? `${scopeKey}:${normalizedInitialFanpageId}`
    : null;
  const requestSeq = useRef(0);
  const ratingSeq = useRef(0);
  const postsSeq = useRef(0);
  const fanpageSeq = useRef(0);
  const autoEnteredKeyRef = useRef<string | null>(null);
  const dismissedInitialKeyRef = useRef<string | null>(null);
  const unauthProbeRef = useRef<string | null>(null);

  const [primaryReload, setPrimaryReload] = useState(0);
  const [ratingReload, setRatingReload] = useState(0);
  const [postsReload, setPostsReload] = useState(0);
  const [savingPostId, setSavingPostId] = useState<string | null>(null);
  const [reportingPostId, setReportingPostId] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState("SPAM");
  const [reportDetails, setReportDetails] = useState("");
  const [reportError, setReportError] = useState("");
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [failedImageUrls, setFailedImageUrls] = useState<ReadonlySet<string>>(() => new Set());
  const markImageFailed = (url: string) => {
    setFailedImageUrls(prev => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  };
  const [rawFanpageState, setFanpageState] = useState<OfficialFanpageLoadState | null>(null);
  const [rawFanpageMode, setFanpageMode] = useState<{
    scopeKey: string;
    activeFanpageId: string | null;
  } | null>(null);
  const [rawFanpageModeError, setFanpageModeError] = useState<{
    scopeKey: string;
    kind: "unauthorized";
  } | null>(null);
  const savedIds = Array.isArray(social.saved) ? social.saved : [];
  const canToggleSave = typeof social.toggleSave === "function";
  const placeRevision = social.placeRevisions?.[id] ?? 0;
  const [rawMapPhase, setRawMapPhase] = useState<{ id: string; phase: "loading" | "ready" | "unconfigured" | "error" }>({
    id,
    phase: "loading",
  });
  const mapPhase = rawMapPhase.id === id ? rawMapPhase.phase : "loading";

  const fanpageState: OfficialFanpageLoadState =
    rawFanpageState && rawFanpageState.key === scopeKey
      ? rawFanpageState
      : { key: scopeKey, status: "loading" };
  const waitForInitialFanpage = Boolean(
    authenticated && normalizedInitialFanpageId && fanpageState.status === "loading",
  );
  const fanpageProfile = fanpageState.status === "ready" ? fanpageState.profile : null;
  const isOfficialManager = fanpageState.status === "ready" && fanpageState.isManager;
  const activeFanpageId =
    authenticated && rawFanpageMode && rawFanpageMode.scopeKey === scopeKey
      ? rawFanpageMode.activeFanpageId
      : null;
  const isFanpageMode = Boolean(activeFanpageId);
  const fanpageModeGuestHint = !authenticated && normalizedInitialFanpageId
    ? t("place.fanpageModeGuestHint")
    : "";
  const fanpageModeUnauthorizedError =
    rawFanpageModeError && rawFanpageModeError.scopeKey === scopeKey
      ? t("place.fanpageModeUnauthorized")
      : "";

  const primaryKey = `${id}:${sessionKey}:${primaryReload}`;
  const ratingKey = `${id}:${sessionKey}:${ratingReload}:${placeRevision}`;
  const postsKey = `${id}:${sessionKey}:${activeFanpageId ?? "personal"}:${postsReload}:${placeRevision}`;

  const [rawPlaceState, setPlaceState] = useState<PrimaryState | null>(null);
  const [rawRatingState, setRatingState] = useState<SubSectionState<PlaceRating> | null>(null);
  const [rawPostsState, setPostsState] = useState<SubSectionState<PlacePostPage> | null>(null);
  const [rawLoadMoreState, setRawLoadMoreState] = useState<{
    key: string;
    loading: boolean;
    error: string;
  } | null>(null);
  const loadingMoreRef = useRef(false);

  const placeState: PrimaryState =
    rawPlaceState && rawPlaceState.key === primaryKey
      ? rawPlaceState
      : { key: primaryKey, status: "loading" };
  const ratingState: SubSectionState<PlaceRating> =
    rawRatingState && rawRatingState.key === ratingKey
      ? rawRatingState
      : { key: ratingKey, status: "loading" };
  const postsState: SubSectionState<PlacePostPage> =
    rawPostsState && rawPostsState.key === postsKey
      ? rawPostsState
      : { key: postsKey, status: "loading" };

  useEffect(() => {
    let active = true;
    const seq = ++requestSeq.current;
    const epoch = api.getVersion();
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const encodedId = encodeURIComponent(id);

    void api
      .request<unknown>(
        `/api/places/${encodedId}`,
        controller
          ? { signal: controller.signal, anonymous: !authenticated }
          : { anonymous: !authenticated },
      )
      .then(raw => {
        if (!active || seq !== requestSeq.current || epoch !== api.getVersion()) return;
        const parsed = parsePlaceDetail(raw);
        if (!parsed || parsed.id !== id) {
          setPlaceState({ key: primaryKey, status: "error", message: "Dữ liệu địa điểm từ máy chủ không hợp lệ." });
          return;
        }
        setPlaceState({ key: primaryKey, status: "ready", data: parsed });
      })
      .catch(error => {
        if (!active || seq !== requestSeq.current || epoch !== api.getVersion()) return;
        if (error instanceof SessionChangedError || isAbortError(error)) return;
        if (error instanceof ApiError && error.status === 404) {
          setPlaceState({ key: primaryKey, status: "not_found" });
          return;
        }
        setPlaceState({
          key: primaryKey,
          status: "error",
          cause: error,
        });
      });

    return () => {
      active = false;
      controller?.abort();
    };
  }, [id, primaryKey, authenticated]);

  useEffect(() => {
    let active = true;
    const seq = ++ratingSeq.current;
    const epoch = api.getVersion();
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const encodedId = encodeURIComponent(id);

    void api
      .request<unknown>(
        `/api/places/${encodedId}/rating`,
        controller
          ? { signal: controller.signal, anonymous: !authenticated }
          : { anonymous: !authenticated },
      )
      .then(raw => {
        if (!active || seq !== ratingSeq.current || epoch !== api.getVersion()) return;
        const parsed = parsePlaceRating(raw);
        if (!parsed || parsed.placeId !== id) {
          setRatingState({ key: ratingKey, status: "error", message: "Dữ liệu điểm đánh giá không hợp lệ." });
          return;
        }
        setRatingState({ key: ratingKey, status: "ready", data: parsed });
      })
      .catch(error => {
        if (!active || seq !== ratingSeq.current || epoch !== api.getVersion()) return;
        if (error instanceof SessionChangedError || isAbortError(error)) return;
        if (
          error instanceof ApiError &&
          (error.status === 404 || error.status === 501 || (!authenticated && error.status === 401))
        ) {
          setRatingState({ key: ratingKey, status: "unavailable" });
          return;
        }
        setRatingState({
          key: ratingKey,
          status: "error",
          cause: error,
        });
      });

    return () => {
      active = false;
      controller?.abort();
    };
  }, [id, ratingKey, authenticated]);

  useEffect(() => {
    if (waitForInitialFanpage) {
      return;
    }
    let active = true;
    const seq = ++postsSeq.current;
    const epoch = api.getVersion();
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const encodedId = encodeURIComponent(id);
    const targetFanpageId = activeFanpageId;
    const fanpageQuery = targetFanpageId
      ? `&actingFanpageId=${encodeURIComponent(targetFanpageId)}`
      : "";

    void api
      .request<unknown>(
        `/api/places/${encodedId}/posts?page=0&size=20${fanpageQuery}`,
        controller
          ? { signal: controller.signal, anonymous: !authenticated && !targetFanpageId }
          : { anonymous: !authenticated && !targetFanpageId },
      )
      .then(raw => {
        if (!active || seq !== postsSeq.current || epoch !== api.getVersion()) return;
        const parsed = parsePlacePostPage(raw);
        if (!parsed || parsed.content.some(item => item.placeId !== id)) {
          setPostsState({ key: postsKey, status: "error", message: "Dữ liệu bài viết tại địa điểm không hợp lệ." });
          return;
        }
        setPostsState({ key: postsKey, status: "ready", data: parsed });
      })
      .catch(error => {
        if (!active || seq !== postsSeq.current || epoch !== api.getVersion()) return;
        if (error instanceof SessionChangedError || isAbortError(error)) return;
        if (error instanceof ApiError && error.status === 403 && targetFanpageId) {
          if (initialScopedKey && targetFanpageId === normalizedInitialFanpageId) {
            dismissedInitialKeyRef.current = initialScopedKey;
          }
          setFanpageMode({ scopeKey, activeFanpageId: null });
          setFanpageModeError({ scopeKey, kind: "unauthorized" });
          return;
        }
        if (
          error instanceof ApiError &&
          (error.status === 404 || error.status === 501 || (!authenticated && error.status === 401))
        ) {
          setPostsState({ key: postsKey, status: "unavailable" });
          return;
        }
        setPostsState({
          key: postsKey,
          status: "error",
          cause: error,
        });
      });

    return () => {
      active = false;
      controller?.abort();
    };
  }, [
    id,
    postsKey,
    authenticated,
    activeFanpageId,
    scopeKey,
    normalizedInitialFanpageId,
    initialScopedKey,
    waitForInitialFanpage,
  ]);

  useEffect(() => {
    let active = true;
    const seq = ++fanpageSeq.current;
    const epoch = api.getVersion();
    const controller = typeof AbortController === "function" ? new AbortController() : null;

    const loadOfficial = async () => {
      let profile: FanpagePlaceProfileDto | null = null;
      let isManager = false;
      try {
        if (typeof getPlaceFanpageProfile === "function") {
          profile = await getPlaceFanpageProfile(
            id,
            controller
              ? { anonymous: !authenticated, signal: controller.signal }
              : { anonymous: !authenticated },
          );
        }
      } catch (cause) {
        if (!active || seq !== fanpageSeq.current || epoch !== api.getVersion()) return;
        if (cause instanceof SessionChangedError || isAbortError(cause)) return;
        profile = null;
      }

      if (!active || seq !== fanpageSeq.current || epoch !== api.getVersion()) return;

      if (authenticated && profile?.officialVerified && profile.fanpageId) {
        try {
          if (typeof isManagedFanpage === "function") {
            isManager = await isManagedFanpage(profile.fanpageId);
          }
        } catch (cause) {
          if (!active || seq !== fanpageSeq.current || epoch !== api.getVersion()) return;
          if (cause instanceof SessionChangedError || isAbortError(cause)) return;
          isManager = false;
        }
      }

      if (!active || seq !== fanpageSeq.current || epoch !== api.getVersion()) return;

      setFanpageState({ key: scopeKey, status: "ready", profile, isManager });

      if (authenticated && initialScopedKey && normalizedInitialFanpageId) {
        const isAuthorizedInitial =
          Boolean(profile?.officialVerified) &&
          profile?.fanpageId === normalizedInitialFanpageId &&
          isManager;

        if (isAuthorizedInitial) {
          if (
            autoEnteredKeyRef.current !== initialScopedKey &&
            dismissedInitialKeyRef.current !== initialScopedKey
          ) {
            autoEnteredKeyRef.current = initialScopedKey;
            setFanpageMode({ scopeKey, activeFanpageId: normalizedInitialFanpageId });
            setFanpageModeError(null);
          }
        } else if (unauthProbeRef.current !== initialScopedKey) {
          try {
            await api.request<unknown>(
              `/api/places/${encodeURIComponent(id)}/posts?page=0&size=1&actingFanpageId=${encodeURIComponent(normalizedInitialFanpageId)}`,
              controller
                ? { signal: controller.signal, anonymous: false }
                : { anonymous: false },
            );
            if (!active || seq !== fanpageSeq.current || epoch !== api.getVersion()) return;
            unauthProbeRef.current = initialScopedKey;
            if (profile?.officialVerified && profile.fanpageId === normalizedInitialFanpageId) {
              setFanpageState({ key: scopeKey, status: "ready", profile, isManager: true });
            }
            if (dismissedInitialKeyRef.current !== initialScopedKey) {
              autoEnteredKeyRef.current = initialScopedKey;
              setFanpageMode({ scopeKey, activeFanpageId: normalizedInitialFanpageId });
              setFanpageModeError(null);
            }
          } catch (probeError) {
            if (!active || seq !== fanpageSeq.current || epoch !== api.getVersion()) return;
            if (probeError instanceof SessionChangedError || isAbortError(probeError)) return;
            unauthProbeRef.current = initialScopedKey;
            if (
              probeError instanceof ApiError &&
              (probeError.status === 403 || probeError.status === 400)
            ) {
              setFanpageModeError({ scopeKey, kind: "unauthorized" });
            }
          }
        }
      }
    };

    void loadOfficial();

    return () => {
      active = false;
      controller?.abort();
    };
  }, [id, scopeKey, authenticated, initialScopedKey, normalizedInitialFanpageId, primaryReload]);

  const mapPlace = placeState.status === "ready" ? placeState.data : null;
  const hasCoords = Boolean(
    mapPlace && mapPlace.location.latitude !== null && mapPlace.location.longitude !== null,
  );

  const loadingMorePosts = Boolean(
    rawLoadMoreState && rawLoadMoreState.key === postsKey && rawLoadMoreState.loading,
  );
  const loadMorePostsError =
    rawLoadMoreState && rawLoadMoreState.key === postsKey ? rawLoadMoreState.error : "";

  async function handleLoadMorePosts() {
    if (loadingMoreRef.current) return;
    if (postsState.status !== "ready" || postsState.data.last) return;
    loadingMoreRef.current = true;
    const expectedKey = postsKey;
    const expectedSeq = postsSeq.current;
    const expectedEpoch = api.getVersion();
    const nextPage = postsState.data.page + 1;
    const pageSize = postsState.data.size || 20;
    const encodedId = encodeURIComponent(id);
    const targetFanpageId = activeFanpageId;
    const fanpageQuery = targetFanpageId
      ? `&actingFanpageId=${encodeURIComponent(targetFanpageId)}`
      : "";
    setRawLoadMoreState({ key: expectedKey, loading: true, error: "" });
    try {
      const raw = await api.request<unknown>(
        `/api/places/${encodedId}/posts?page=${nextPage}&size=${pageSize}${fanpageQuery}`,
        { anonymous: !authenticated && !targetFanpageId },
      );
      if (expectedSeq !== postsSeq.current || expectedEpoch !== api.getVersion()) return;
      const parsed = parsePlacePostPage(raw);
      if (!parsed || parsed.content.some(item => item.placeId !== id)) {
        setRawLoadMoreState({
          key: expectedKey,
          loading: false,
          error: isEn
            ? "Could not load more posts at this place."
            : "Không thể tải thêm bài viết tại địa điểm.",
        });
        return;
      }
      setPostsState(prev => {
        if (!prev || prev.key !== expectedKey || prev.status !== "ready") return prev;
        const existingIds = new Set(prev.data.content.map(item => item.postId));
        const appended = parsed.content.filter(item => !existingIds.has(item.postId));
        return {
          ...prev,
          data: {
            ...parsed,
            content: [...prev.data.content, ...appended],
          },
        };
      });
      setRawLoadMoreState({ key: expectedKey, loading: false, error: "" });
    } catch (cause) {
      if (expectedSeq !== postsSeq.current || expectedEpoch !== api.getVersion()) return;
      if (cause instanceof SessionChangedError || isAbortError(cause)) return;
      setRawLoadMoreState({
        key: expectedKey,
        loading: false,
        error: sanitizeUiError(
          cause,
          isEn
            ? "Could not load more posts at this place."
            : "Không thể tải thêm bài viết tại địa điểm.",
          locale,
        ),
      });
    } finally {
      loadingMoreRef.current = false;
    }
  }

  function handleMapStatusChange(status: MapStatus) {
    const nextPhase: "loading" | "ready" | "unconfigured" | "error" =
      status.phase === "ready"
        ? "ready"
        : status.phase === "error"
          ? status.message.includes("chưa được cấu hình") || status.message.includes("not configured")
            ? "unconfigured"
            : "error"
          : "loading";
    setRawMapPhase(prev => (prev.id === id && prev.phase === nextPhase ? prev : { id, phase: nextPhase }));
  }

  if (placeState.status === "loading") {
    return (
      <section role="status" aria-label={t("places.loading")}>
        <PlaceDetailSkeleton />
      </section>
    );
  }

  if (placeState.status === "not_found") {
    return (
      <section className="bento-shell" role="status">
        <div className="bento-core empty-state p-6">
          <p>{isEn ? "Place not found." : "Không tìm thấy địa điểm."}</p>
        </div>
      </section>
    );
  }

  if (placeState.status === "error") {
    const primaryErrorText =
      placeState.message ??
      sanitizeUiError(
        placeState.cause,
        isEn ? "Could not load place details." : "Không thể tải thông tin địa điểm.",
        locale,
      );
    return (
      <section className="bento-shell" role="alert">
        <div className="bento-core empty-state space-y-3 p-6">
          <p>{primaryErrorText}</p>
          <Button
            type="button"
            variant="outline"
            className="rounded-full"
            onClick={() => {
              setPrimaryReload(c => c + 1);
              if (ratingState.status === "error") setRatingReload(c => c + 1);
              if (postsState.status === "error") setPostsReload(c => c + 1);
            }}
          >
            {isEn ? "Retry" : "Thử tải lại"}
          </Button>
        </div>
      </section>
    );
  }

  const place = placeState.data;
  const mapPoint = hasCoords
    ? { latitude: place.location.latitude as number, longitude: place.location.longitude as number }
    : null;
  const directionsUrl = buildGoogleMapsDirectionsUrl(place.location.latitude, place.location.longitude);
  const placeClosed = isPlaceInteractionClosed(place);
  const isTempClosed = !placeClosed && place.businessStatus === "TEMPORARILY_CLOSED";
  const showClosureBanner = place.businessStatus !== "ACTIVE" || place.recordStatus !== "ACTIVE";
  const canWriteHere = !placeClosed && canPostToTarget({ kind: "place", place }, "SHARE").allowed;
  const coverUrl = resolveVisiblePlaceCoverImageUrl(place.coverImageUrl, authenticated);

  return (
    <div className="space-y-5 pb-8 min-w-0">
      <section className="bento-shell" aria-label={isEn ? "Place overview" : "Thông tin địa điểm"}>
        <div className="bento-core relative overflow-hidden">
          {coverUrl && !failedImageUrls.has(coverUrl) && (
            <div
              data-testid="place-detail-cover"
              className="relative h-52 sm:h-64 w-full overflow-hidden border-b"
              style={{ backgroundColor: "var(--surface-subtle)", borderColor: "var(--border-subtle)" }}
            >
              {coverUrl.startsWith("/api/media/") ? (
                <SecureImage
                  src={coverUrl}
                  alt={place.name}
                  allowAnonymous
                  className="h-full w-full object-cover"
                />
              ) : (
                <img
                  src={coverUrl}
                  alt={place.name}
                  className="h-full w-full object-cover"
                  onError={() => markImageFailed(coverUrl)}
                />
              )}
            </div>
          )}
          <div className="relative space-y-4 p-6">
          <div className="relative flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 sm:gap-4">
            <div className="flex flex-col gap-3 min-w-0 flex-1">
              <h1 className="font-editorial text-2xl sm:text-[34px] font-semibold tracking-[-0.025em] leading-[1.28] text-foreground break-words m-0">{place.name}</h1>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="rounded-full border px-3 py-0.5 text-xs font-medium backdrop-blur-md"
                  style={{
                    backgroundColor: "var(--accent-soft)",
                    borderColor: "var(--border-accent)",
                    color: "var(--accent-ink)",
                  }}
                >
                  {categoryDisplayName(place.primaryCategoryId, locale, place.primaryCategory?.name)}
                </span>
                {place.secondaryCategoryIds.map(categoryId => {
                  const serverName = place.secondaryCategories?.find(cat => cat.id === categoryId)?.name;
                  return (
                    <span
                      key={categoryId}
                      className="rounded-full border border-[var(--border-subtle)] bg-[var(--surface-translucent)] backdrop-blur-md px-3 py-0.5 text-xs text-muted-foreground"
                    >
                      {categoryDisplayName(categoryId, locale, serverName)}
                    </span>
                  );
                })}
                <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--surface-translucent)] backdrop-blur-md px-3 py-0.5 text-xs font-medium text-foreground whitespace-nowrap">
                  {businessStatusLabel(place.businessStatus, locale)}
                </span>
                {place.priceLevel && (
                  <span
                    data-testid="place-detail-price"
                    className="rounded-full border border-[var(--border-subtle)] bg-[var(--surface-translucent)] backdrop-blur-md px-3 py-0.5 text-xs font-medium text-foreground break-words"
                  >
                    {priceLevelLabel(place.priceLevel, locale)}
                  </span>
                )}
                {place.area && (
                  <span
                    data-testid="place-detail-area"
                    className="rounded-full border border-[var(--border-subtle)] bg-[var(--surface-translucent)] backdrop-blur-md px-3 py-0.5 text-xs font-medium text-foreground break-words"
                  >
                    {areaDisplayName(place.area, locale)}
                  </span>
                )}
                {fanpageProfile?.officialVerified && (
                  authenticated ? (
                    <Link
                      href={`/pages/${encodeURIComponent(fanpageProfile.fanpageId)}`}
                      data-testid="place-official-fanpage-pill"
                      className="inline-flex items-center gap-1 rounded-full border px-3 py-0.5 text-xs font-medium no-underline hover:underline backdrop-blur-md"
                      style={{
                        borderColor: "var(--border-accent)",
                        backgroundColor: "var(--accent-soft)",
                        color: "var(--accent-ink)",
                      }}
                    >
                      <BadgeCheck size={12} aria-hidden="true" />
                      <span>{fanpageProfile.fanpageName ?? t("fanpage.officialFallbackName")}</span>
                    </Link>
                  ) : (
                    <span
                      data-testid="place-official-fanpage-pill"
                      className="inline-flex items-center gap-1 rounded-full border px-3 py-0.5 text-xs font-medium backdrop-blur-md"
                      style={{
                        borderColor: "var(--border-accent)",
                        backgroundColor: "var(--accent-soft)",
                        color: "var(--accent-ink)",
                      }}
                    >
                      <BadgeCheck size={12} aria-hidden="true" />
                      <span>{fanpageProfile.fanpageName ?? t("fanpage.officialFallbackName")}</span>
                    </span>
                  )
                )}
              </div>
            </div>

            <div
              className="rounded-2xl border px-4 py-3 text-sm shrink-0 self-start sm:self-auto backdrop-blur-xl"
              style={{
                backgroundColor: "var(--surface-translucent)",
                borderColor: "var(--border-subtle)",
                boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.06)",
              }}
            >
              {ratingState.status === "ready" && (
                <p className="inline-flex items-baseline gap-1.5 font-semibold tabular-nums m-0" style={{ color: "var(--score-amber)" }}>
                  <Star size={15} className="self-center" fill="currentColor" aria-hidden="true" />
                  {ratingState.data.rating !== null ? (
                    <span className="font-editorial text-sm sm:text-[15px] font-semibold">
                      {`${ratingState.data.rating.toFixed(1)} / 5 (${t("places.reviewsCount", { count: ratingState.data.nReview })})`}
                    </span>
                  ) : (
                    <span>{t("places.noReviews")}</span>
                  )}
                </p>
              )}
              {ratingState.status === "loading" && (
                <div
                  role="status"
                  aria-label={isEn ? "Loading rating…" : "Đang tải điểm đánh giá…"}
                  className="flex items-center"
                >
                  <Skeleton className="h-4 w-28 rounded-full" />
                </div>
              )}
              {ratingState.status === "unavailable" && (
                <p className="text-muted-foreground m-0">{isEn ? "No rating data yet" : "Chưa có dữ liệu điểm đánh giá"}</p>
              )}
              {ratingState.status === "error" && (
                <div role="alert" className="space-y-1.5">
                  <p className="text-destructive m-0">
                    {ratingState.message ??
                      sanitizeUiError(
                        ratingState.cause,
                        isEn ? "Could not load rating." : "Không thể tải điểm đánh giá.",
                        locale,
                      )}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setRatingReload(c => c + 1)}
                  >
                    {isEn ? "Retry" : "Thử tải lại"}
                  </Button>
                </div>
              )}
            </div>
          </div>

          {showClosureBanner && (
            <div
              role="status"
              data-testid="place-closure-banner"
              data-closure-status={place.businessStatus}
              className="flex items-start gap-2.5 rounded-2xl border px-3.5 py-2.5 text-xs font-medium"
              style={
                isTempClosed
                  ? {
                      backgroundColor: "var(--score-amber-soft)",
                      borderColor: "color-mix(in srgb, var(--score-amber) 45%, var(--border-subtle))",
                      color: "var(--text-main)",
                    }
                  : {
                      backgroundColor: "color-mix(in srgb, var(--danger) 10%, var(--surface-subtle))",
                      borderColor: "color-mix(in srgb, var(--danger) 35%, var(--border-subtle))",
                      color: "var(--text-main)",
                    }
              }
            >
              {isTempClosed ? (
                <AlertTriangle size={15} className="mt-0.5 shrink-0" style={{ color: "var(--score-amber)" }} aria-hidden="true" />
              ) : (
                <Lock size={15} className="mt-0.5 shrink-0" style={{ color: "var(--danger)" }} aria-hidden="true" />
              )}
              <span>
                {isTempClosed
                  ? t("place.closureTempBanner")
                  : place.businessStatus === "RELOCATED"
                    ? t("place.closureRelocatedBanner")
                    : t("place.closurePermBanner")}
              </span>
            </div>
          )}
          </div>
        </div>
      </section>

      {fanpageModeGuestHint && !fanpageModeUnauthorizedError && (
        <p
          role="status"
          className="rounded-2xl border px-3.5 py-2.5 text-xs font-medium m-0"
          style={{
            backgroundColor: "var(--surface-subtle)",
            borderColor: "var(--border-subtle)",
            color: "var(--text-sub)",
          }}
        >
          {fanpageModeGuestHint}
        </p>
      )}

      {fanpageModeUnauthorizedError && (
        <div
          role="alert"
          data-testid="place-fanpage-mode-error"
          className="rounded-2xl border px-3.5 py-2.5 text-xs font-medium"
          style={{
            backgroundColor: "color-mix(in srgb, var(--danger) 10%, var(--surface-subtle))",
            borderColor: "color-mix(in srgb, var(--danger) 35%, var(--border-subtle))",
            color: "var(--text-main)",
          }}
        >
          {fanpageModeUnauthorizedError}
        </div>
      )}

      {authenticated && isFanpageMode && (
        <div data-testid="place-fanpage-mode-banner" className="bento-shell">
          <div
            className="bento-core p-3.5 flex flex-wrap items-center justify-between gap-3"
            style={{
              backgroundColor: "var(--accent-soft)",
              borderColor: "var(--border-accent)",
            }}
          >
            <div className="flex flex-col gap-0.5 min-w-0">
              <span
                className="inline-flex items-center gap-1.5 text-xs font-bold"
                style={{ color: "var(--accent-ink)" }}
              >
                <Building2 size={14} aria-hidden="true" />
                {t("place.fanpageModeBannerTitle", {
                  name: fanpageProfile?.fanpageName ?? t("fanpage.officialFallbackName"),
                })}
              </span>
              <span className="text-xs" style={{ color: "var(--text-main)" }}>
                {t("place.fanpageModeBannerScope")}
              </span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="place-identity-switch-to-personal"
              className="rounded-full text-xs shrink-0"
              onClick={() => {
                if (initialScopedKey) {
                  dismissedInitialKeyRef.current = initialScopedKey;
                }
                setFanpageMode({ scopeKey, activeFanpageId: null });
                setFanpageModeError(null);
              }}
            >
              {t("place.identitySwitchToPersonal")}
            </Button>
          </div>
        </div>
      )}

      {authenticated && !isFanpageMode && fanpageProfile?.officialVerified && isOfficialManager && (
        <div data-testid="place-identity-switcher" className="flex justify-end">
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="place-identity-switch-to-fanpage"
            className="rounded-full text-xs gap-1.5"
            style={{
              borderColor: "var(--border-accent)",
              backgroundColor: "var(--accent-soft)",
              color: "var(--accent-ink)",
            }}
            onClick={() => {
              setFanpageMode({ scopeKey, activeFanpageId: fanpageProfile.fanpageId });
              setFanpageModeError(null);
            }}
          >
            <Building2 size={13} aria-hidden="true" />
            <span>
              {t("place.identitySwitchToFanpage", {
                name: fanpageProfile.fanpageName ?? t("fanpage.officialFallbackName"),
              })}
            </span>
          </Button>
        </div>
      )}

      {fanpageProfile && (
        <PlaceOfficialFanpageSection
          profile={fanpageProfile}
          authenticated={authenticated}
          locale={locale}
        />
      )}

      <PlaceOfficialPromotionsSection
        placeId={place.id}
        placeBusinessStatus={place.businessStatus}
        authenticated={authenticated}
        locale={locale}
      />

      <PlaceAttributesSummary
        placeId={place.id}
        authenticated={authenticated}
        revision={placeRevision + ratingReload}
        locale={locale}
      />

      <section className="bento-shell" aria-label={isEn ? "Location and directions" : "Vị trí và chỉ đường"}>
        <div className="bento-core space-y-4 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1 min-w-0 flex-1">
              <h2 className="text-base font-bold text-foreground m-0">{isEn ? "Location" : "Vị trí"}</h2>
              <p className="flex items-start gap-2 text-sm text-foreground break-words m-0">
                <MapPin size={16} className="mt-0.5 shrink-0" style={{ color: "var(--accent-ink)" }} aria-hidden="true" />
                <span>{place.location.address}</span>
              </p>
              {hasCoords && (
                <p className="text-xs text-muted-foreground tabular-nums m-0">
                  {t("places.coordinatesLabel")}: {formatCoordinate(place.location.latitude as number)},{" "}
                  {formatCoordinate(place.location.longitude as number)}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {authenticated && !isFanpageMode && canWriteHere && (
                <Button
                  type="button"
                  id="placeWritePostBtn"
                  variant="default"
                  size="sm"
                  className="h-auto rounded-full px-4 py-2 text-xs font-semibold disabled:opacity-45"
                  onClick={() => openComposerForPlace(place)}
                >
                  {isTempClosed
                    ? t("place.writeShareOnly")
                    : isEn
                      ? "Write a post here"
                      : "Viết bài tại địa điểm này"}
                </Button>
              )}
              {directionsUrl && (
                <a
                  href={directionsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="place-directions-link"
                  className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold no-underline border border-[var(--border-strong)] bg-[var(--surface-translucent)] backdrop-blur-xl text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] hover:bg-[var(--surface-tray)] hover:border-white/25 hover:-translate-y-[0.5px] transition-[transform,background-color,border-color] duration-200"
                >
                  <span>{t("places.directions")}</span>
                  <ExternalLink size={13} aria-hidden="true" />
                </a>
              )}
            </div>
          </div>

          <div
            data-map-status={hasCoords ? mapPhase : "no-coordinates"}
            className="space-y-3"
          >
            <PlaceMap key={place.id} point={mapPoint} placeName={place.name} locale={locale} onStatusChange={handleMapStatusChange} />
          </div>
        </div>
      </section>

      <section className="space-y-3" aria-label={t("places.reviewsHeading")}>
        <h2 className="text-base font-bold text-foreground">{t("places.reviewsHeading")}</h2>
        {postsState.status === "loading" && (
          <div role="status" aria-label={isEn ? "Loading posts…" : "Đang tải bài viết…"}>
            <PostCardSkeleton count={2} />
          </div>
        )}
        {postsState.status === "unavailable" && (
          <p className="text-sm text-muted-foreground">
            {isEn ? "No posts at this place yet." : "Chưa có bài viết nào tại địa điểm này."}
          </p>
        )}
        {postsState.status === "error" && (
          <div role="alert" className="bento-shell">
            <div className="bento-core space-y-2 p-4">
              <p className="text-sm text-destructive m-0">
                {postsState.message ??
                  sanitizeUiError(
                    postsState.cause,
                    isEn ? "Could not load posts at this place." : "Không thể tải bài viết tại địa điểm.",
                    locale,
                  )}
              </p>
              <Button type="button" variant="outline" size="sm" onClick={() => setPostsReload(c => c + 1)}>
                {isEn ? "Retry" : "Thử tải lại"}
              </Button>
            </div>
          </div>
        )}
        {postsState.status === "ready" && postsState.data.content.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {isEn ? "No posts at this place yet." : "Chưa có bài viết nào tại địa điểm này."}
          </p>
        )}
        {postsState.status === "ready" && postsState.data.content.length > 0 && (() => {
          const authorNames = new Map<string, string>();
          if (social.self?.id && social.self?.name) authorNames.set(social.self.id, social.self.name);
          for (const person of social.people ?? []) {
            if (person?.id && person?.name) authorNames.set(person.id, person.name);
          }
          return (
          <div className="space-y-3">
            {postsState.data.content.map(post =>
              renderPlacePostCard(post, {
                authenticated,
                activeFanpageId,
                currentAccountId: session?.accountId,
                authorNames,
                placeClosed,
                locale,
                t,
                savedIds,
                savingPostId,
                failedImageUrls,
                onImageError: markImageFailed,
                onToggleSave:
                  authenticated && !isFanpageMode && canToggleSave
                    ? (postId: string) => {
                        if (savingPostId === postId) return;
                        const wasSaved = savedIds.includes(postId);
                        const eligibility = canSavePost({
                          authenticated,
                          isSaved: wasSaved,
                          placeClosed,
                        });
                        if (!eligibility.allowed) return;
                        setSavingPostId(postId);
                        void Promise.resolve(social.toggleSave(postId))
                          .then(res => {
                            const nextSaved =
                              res &&
                              typeof res === "object" &&
                              "saved" in res &&
                              typeof (res as { saved?: unknown }).saved === "boolean"
                                ? (res as { saved: boolean }).saved
                                : !wasSaved;
                            if (typeof social.setToast === "function") {
                              social.setToast(nextSaved ? t("saved.toastAdded") : t("saved.toastRemoved"));
                            }
                          })
                          .catch(cause => {
                            if ((cause as ApiError)?.code === "PLACE_CLOSED") {
                              setPrimaryReload(c => c + 1);
                            }
                            if (typeof social.setToast === "function") {
                              social.setToast(mapSavedError(cause, locale), true);
                            }
                          })
                          .finally(() => {
                            setSavingPostId(current => (current === postId ? null : current));
                          });
                      }
                    : undefined,
                onReportPost:
                  authenticated && !isFanpageMode && typeof social.reportPost === "function"
                    ? (postId: string) => {
                        setReportingPostId(postId);
                        setReportReason("SPAM");
                        setReportDetails("");
                        setReportError("");
                      }
                    : undefined,
                submitRating: social.submitCommunityRating,
                onRated: () => setRatingReload(c => c + 1),
                placeName: place.name,
                placeScore: ratingState.status === "ready" ? ratingState.data.rating : undefined,
                placeReviewCount: ratingState.status === "ready" ? ratingState.data.nReview : undefined,
                showPlaceScore: ratingState.status === "ready",
                onReplyCreated: (reviewId: string, reply: FanpageReviewReply) => {
                  setPostsState(prev => {
                    if (!prev || prev.key !== postsKey || prev.status !== "ready") return prev;
                    return {
                      ...prev,
                      data: {
                        ...prev.data,
                        content: prev.data.content.map(item =>
                          item.postId === reviewId
                            ? { ...item, fanpageReplies: mergeFanpageReply(item.fanpageReplies ?? [], reply) }
                            : item,
                        ),
                      },
                    };
                  });
                },
                onPlaceClosed: () => setPrimaryReload(c => c + 1),
              }),
            )}
            {loadMorePostsError && (
              <p
                role="alert"
                data-testid="place-posts-load-more-error"
                className="m-0 rounded-xl border border-destructive/25 bg-destructive/10 px-3.5 py-2 text-xs text-destructive"
              >
                {loadMorePostsError}
              </p>
            )}
            {!postsState.data.last && (
              <div className="flex justify-center pt-1">
                <Button
                  type="button"
                  variant="outline"
                  data-testid="place-posts-load-more"
                  disabled={loadingMorePosts}
                  onClick={() => void handleLoadMorePosts()}
                  className="rounded-full px-5 text-xs font-semibold"
                >
                  {loadingMorePosts
                    ? isEn ? "Loading more posts…" : "Đang tải thêm bài viết…"
                    : isEn ? "Load more posts" : "Tải thêm bài viết"}
                </Button>
              </div>
            )}
          </div>
          );
        })()}
      </section>

      {reportingPostId && typeof social.reportPost === "function" && (
        <Dialog
          open={Boolean(reportingPostId)}
          onOpenChange={(open) => {
            if (!open && !reportSubmitting) {
              setReportingPostId(null);
              setReportError("");
            }
          }}
        >
          <DialogContent className="platform-dialog" data-testid="place-post-report-dialog">
            <DialogHeader className="dialog-heading">
              <DialogTitle>{isEn ? "Report post" : "Báo cáo bài viết"}</DialogTitle>
            </DialogHeader>
            <DialogDescription>
              {isEn
                ? "Select a reason so moderators can review this post."
                : "Chọn lý do để quản trị viên kiểm tra bài viết này."}
            </DialogDescription>
            <div className="flex flex-col gap-3">
              <label className="flex flex-col gap-1 text-xs font-semibold">
                <span>{isEn ? "Reason" : "Lý do"}</span>
                <select
                  value={reportReason}
                  data-testid="place-post-report-reason"
                  disabled={reportSubmitting}
                  onChange={(event) => setReportReason(event.target.value)}
                  className="rounded-lg border px-2.5 py-2 text-xs bg-[var(--surface-solid)] text-foreground border-[var(--border-strong)]"
                >
                  <option value="SPAM">{isEn ? "Spam" : "Spam / quảng cáo"}</option>
                  <option value="HARASSMENT">{isEn ? "Harassment" : "Quấy rối"}</option>
                  <option value="HATE_SPEECH">{isEn ? "Hate speech" : "Ngôn từ thù ghét"}</option>
                  <option value="NUDITY">{isEn ? "Nudity" : "Nội dung nhạy cảm"}</option>
                  <option value="VIOLENCE">{isEn ? "Violence" : "Bạo lực"}</option>
                  <option value="MISINFORMATION">{isEn ? "Misinformation" : "Thông tin sai lệch"}</option>
                  <option value="OTHER">{isEn ? "Inappropriate content / Other" : "Nội dung không phù hợp / Lý do khác"}</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold">
                <span>{isEn ? "Details (optional)" : "Mô tả thêm (tùy chọn)"}</span>
                <textarea
                  rows={3}
                  maxLength={500}
                  value={reportDetails}
                  data-testid="place-post-report-details"
                  disabled={reportSubmitting}
                  placeholder={isEn ? "Add helpful context..." : "Thêm chi tiết để hỗ trợ kiểm duyệt..."}
                  onChange={(event) => setReportDetails(event.target.value)}
                  className="rounded-lg border px-2.5 py-2 text-xs bg-[var(--surface-solid)] text-foreground border-[var(--border-strong)]"
                />
              </label>
            </div>
            {reportError && (
              <p role="alert" className="m-0 text-xs font-medium" style={{ color: "var(--danger)" }}>
                {reportError}
              </p>
            )}
            <div className="dialog-actions">
              <Button
                type="button"
                className="secondary-btn h-auto"
                disabled={reportSubmitting}
                onClick={() => {
                  setReportingPostId(null);
                  setReportError("");
                }}
              >
                {isEn ? "Cancel" : "Hủy"}
              </Button>
              <Button
                type="button"
                className="danger-btn h-auto"
                data-testid="place-post-report-submit"
                disabled={reportSubmitting}
                onClick={() => {
                  if (!reportingPostId || reportSubmitting) return;
                  setReportSubmitting(true);
                  setReportError("");
                  void Promise.resolve(social.reportPost(reportingPostId, reportReason, reportDetails.trim()))
                    .then(() => {
                      setReportingPostId(null);
                      setReportDetails("");
                      social.setToast?.(isEn ? "Report submitted. Thank you." : "Đã gửi báo cáo. Cảm ơn bạn.");
                    })
                    .catch(cause => {
                      setReportError(
                        sanitizeUiError(
                          cause,
                          isEn ? "Could not send report. Please try again." : "Không gửi được báo cáo. Vui lòng thử lại.",
                          locale,
                        ),
                      );
                    })
                    .finally(() => setReportSubmitting(false));
                }}
              >
                {reportSubmitting ? (isEn ? "Sending…" : "Đang gửi…") : (isEn ? "Submit report" : "Gửi báo cáo")}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
