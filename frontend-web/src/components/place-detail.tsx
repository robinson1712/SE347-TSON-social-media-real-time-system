"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { MapPin, ThumbsDown, ThumbsUp } from "lucide-react";
import { api, ApiError } from "@/lib/api-client";
import type { PlaceAttributesDto } from "@/lib/backend";
import { resolvePlacePoint, type PlaceLocation } from "@/lib/google-maps";
import {
  DEFAULT_ADVANTAGE_LIMIT,
  DEFAULT_DISADVANTAGE_LIMIT,
  formatAttributeAverage,
  formatAttributeRatio,
  formatAttributeRespondents,
  normalizePlaceAttributes,
  placeAttributesApiPath,
  type NormalizedPlaceAttribute,
  type NormalizedPlaceAttributes,
  type PlaceAttributeGroup,
} from "@/lib/place-attributes";
import { businessStatusLabel, resolveVisiblePlaceCoverImageUrl } from "@/lib/place-search";
import { dedupeById } from "@/lib/ui-guards";
import { PlaceLocationMap } from "./place-location-map";
import { ReviewCommunityRating } from "./review-community-rating";
import { SecureImage } from "./secure-media";
import { useSocial } from "./social-provider";
import { Button } from "./ui/button";

type Place = { name: string; businessStatus?: string; recordStatus?: string; location?: PlaceLocation | null; coverImageUrl?: string | null };
type PlacePost = {
  id?: string;
  postId?: string;
  content?: string | null;
  accessMode?: "FULL" | "ANONYMOUS_READ_ONLY";
  author?: { id?: string; displayName?: string } | null;
  authorDisplay?: string;
  review?: { authorScore?: number };
  permissions?: {
    canViewAuthor?: boolean;
    canReact?: boolean;
    canComment?: boolean;
    canRate?: boolean;
  };
};
type PlaceRating = { rating: number | null; nReview: number };
type ReviewPage = { content: PlacePost[]; page: number; last: boolean };
type AttributesResult = { key: string; expanded: boolean; data: NormalizedPlaceAttributes };
type AttributesFailure = { key: string; expanded: boolean };

export function PlaceDetail({ id }: { id: string }) {
  const { session } = useSocial();
  return <PlaceContent key={id + ":" + (session?.accountId ?? "")} id={id} guest={!session} currentAccountId={session?.accountId ?? ""} />;
}

function AttributeGroupCard({
  group,
  title,
  items,
  emptyLabel,
}: {
  group: PlaceAttributeGroup;
  title: string;
  items: NormalizedPlaceAttribute[];
  emptyLabel: string;
}) {
  const isAdvantage = group === "advantage";
  const listId = isAdvantage ? "place-advantages" : "place-disadvantages";
  const groupId = isAdvantage ? "place-advantages-group" : "place-disadvantages-group";
  const headingId = isAdvantage ? "place-advantages-heading" : "place-disadvantages-heading";
  return (
    <div
      id={groupId}
      data-testid={groupId}
      data-attribute-group={group}
      className={
        isAdvantage
          ? "grid min-w-0 content-start gap-2.5 rounded-md border border-emerald-500/30 bg-emerald-500/5 p-3.5"
          : "grid min-w-0 content-start gap-2.5 rounded-md border border-destructive/30 bg-destructive/5 p-3.5"
      }
    >
      <h3 id={headingId} className="flex items-center gap-2 text-sm font-semibold text-foreground">
        {isAdvantage ? (
          <ThumbsUp size={15} className="shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
        ) : (
          <ThumbsDown size={15} className="shrink-0 text-destructive" aria-hidden="true" />
        )}
        <span>{title}</span>
        {items.length > 0 && (
          <span className="text-xs font-normal text-muted-foreground" data-attribute-count={items.length}>
            ({items.length})
          </span>
        )}
      </h3>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{emptyLabel}</p>
      ) : (
        <ul id={listId} data-testid={listId} aria-labelledby={headingId} className="grid min-w-0 gap-2">
          {items.map(item => {
            const ratioLabel = formatAttributeRatio(item.ratio, group);
            return (
              <li
                key={item.attributeId}
                data-attribute-id={item.attributeId}
                data-attribute-group={group}
                data-average-score={String(item.averageScore)}
                data-respondents={String(item.respondents)}
                {...(item.ratio !== undefined ? { "data-ratio": String(item.ratio) } : {})}
                className="grid min-w-0 gap-1 rounded-md border border-border bg-card p-2.5"
              >
                <div className="flex min-w-0 items-baseline justify-between gap-2">
                  <span className="min-w-0 text-sm font-medium text-foreground [overflow-wrap:anywhere]">{item.name}</span>
                  <span className="shrink-0 text-sm font-semibold text-foreground" data-attribute-average>
                    {formatAttributeAverage(item.averageScore)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                  <span data-attribute-respondents>{formatAttributeRespondents(item.respondents)}</span>
                  {ratioLabel && <span data-attribute-ratio>{ratioLabel}</span>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function PlaceContent({ id, guest, currentAccountId }: { id: string; guest: boolean; currentAccountId: string }) {
  const [place, setPlace] = useState<Place | null>(null);
  const [placeError, setPlaceError] = useState<{ message: string; retryable: boolean } | null>(null);
  const [placeAttempt, setPlaceAttempt] = useState(0);
  const [ratingAttempt, setRatingAttempt] = useState(0);
  const [reviews, setReviews] = useState<ReviewPage | null>(null);
  const [requestedPage, setRequestedPage] = useState(0);
  const [reviewsError, setReviewsError] = useState(false);
  const [rating, setRating] = useState<PlaceRating | null | undefined>(undefined);
  const [ratingError, setRatingError] = useState(false);
  const [requestedExpanded, setRequestedExpanded] = useState(false);
  const [attributesAttempt, setAttributesAttempt] = useState(0);
  const [attributesResult, setAttributesResult] = useState<AttributesResult | null>(null);
  const [attributesFailure, setAttributesFailure] = useState<AttributesFailure | null>(null);
  const path = `/api/places/${encodeURIComponent(id)}`;
  const attributesRequestKey = `${id}\u0000${requestedExpanded ? "expanded" : "collapsed"}\u0000${attributesAttempt}`;

  useEffect(() => {
    const controller = new AbortController();
    const options = { anonymous: guest, signal: controller.signal, retryRateLimit: true };
    void api.request<Place>(path, options).then(value => {
      if (!controller.signal.aborted) {
        setPlace(value);
        setPlaceError(null);
      }
    }).catch(error => {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 404) {
        setPlaceError({ message: "Không tìm thấy địa điểm.", retryable: false });
      } else if (error instanceof ApiError && error.status === 403) {
        setPlaceError({ message: "Bạn không có quyền xem địa điểm này.", retryable: false });
      } else {
        setPlaceError({ message: "Không tải được địa điểm. Hãy thử tải lại trang.", retryable: true });
      }
    });
    void api.request<PlaceRating>(path + "/rating", options).then(value => {
      if (!controller.signal.aborted) { setRating(value); setRatingError(false); }
    }).catch(() => { if (!controller.signal.aborted) setRatingError(true); });
    return () => controller.abort();
  }, [path, guest, placeAttempt, ratingAttempt]);

  useEffect(() => {
    const controller = new AbortController();
    const options = { anonymous: guest, signal: controller.signal, retryRateLimit: true };
    void api.request<PlaceAttributesDto>(placeAttributesApiPath(id, requestedExpanded), options).then(value => {
      if (controller.signal.aborted) return;
      setAttributesResult({
        key: attributesRequestKey,
        expanded: requestedExpanded,
        data: normalizePlaceAttributes(value, requestedExpanded),
      });
      setAttributesFailure(null);
    }).catch(() => {
      if (controller.signal.aborted) return;
      setAttributesFailure({ key: attributesRequestKey, expanded: requestedExpanded });
    });
    return () => controller.abort();
  }, [id, guest, requestedExpanded, attributesRequestKey]);

  useEffect(() => {
    const controller = new AbortController();
    const options = { anonymous: guest, signal: controller.signal, retryRateLimit: true };
    void api.request<ReviewPage>(`${path}/posts?postType=REVIEW&size=20&page=${requestedPage}`, options).then(value => {
      if (controller.signal.aborted) return;
      setReviews(previous => ({
        ...value,
        content: dedupeById(
          requestedPage === 0 ? value.content : [...(previous?.content ?? []), ...value.content],
          post => post.postId ?? post.id,
        ),
      }));
    }).catch(() => { if (!controller.signal.aborted) setReviewsError(true); });
    return () => controller.abort();
  }, [path, guest, requestedPage]);

  if (placeError) {
    return (
      <div lang="vi" className="mx-auto grid w-full max-w-2xl justify-items-start gap-3">
        <p role="alert">{placeError.message}</p>
        <div className="flex flex-wrap gap-2">
          {placeError.retryable && (
            <Button type="button" variant="outline" onClick={() => { setPlaceError(null); setPlaceAttempt(v => v + 1); }}>
              Thử lại
            </Button>
          )}
          <Link className="text-sm font-medium underline underline-offset-4" href="/places">
            Về tìm kiếm địa điểm
          </Link>
        </div>
      </div>
    );
  }
  if (!place) return <p lang="vi" role="status">Đang tải địa điểm…</p>;
  const score = rating?.rating;
  const address = place.location?.address?.trim() ?? "";
  const statusLabel = businessStatusLabel(place.businessStatus);
  const permanentlyClosed = place.businessStatus === "PERMANENTLY_CLOSED" || place.businessStatus === "RELOCATED";
  const coverUrl = resolveVisiblePlaceCoverImageUrl(place.coverImageUrl, !guest);
  const point = resolvePlacePoint(place.location);
  const attributes = attributesResult?.data ?? null;
  const isAttributesExpanded = attributesResult?.expanded ?? false;
  const isInitialAttributesLoading = !attributes && attributesFailure?.key !== attributesRequestKey;
  const isInitialAttributesError = !attributes && attributesFailure?.key === attributesRequestKey;
  const isAttributesUpdating = attributes !== null
    && attributesResult?.key !== attributesRequestKey
    && attributesFailure?.key !== attributesRequestKey;
  const isAttributesUpdateError = attributes !== null && attributesFailure?.key === attributesRequestKey;
  const hasAnyClassifiedAttribute = Boolean(
    attributes && (attributes.advantages.length > 0 || attributes.disadvantages.length > 0),
  );
  const canCollapseAttributes = Boolean(
    attributes
    && isAttributesExpanded
    && (attributes.advantages.length > DEFAULT_ADVANTAGE_LIMIT
      || attributes.disadvantages.length > DEFAULT_DISADVANTAGE_LIMIT),
  );

  return (
    <section lang="vi" className="mx-auto grid w-full min-w-0 max-w-2xl gap-6">
      <header className="grid min-w-0 gap-3 border-b border-border pb-5">
        {coverUrl && (
          <div
            data-testid="place-detail-cover"
            className="relative h-52 sm:h-64 w-full overflow-hidden rounded-xl border border-border bg-muted/40"
          >
            {coverUrl.startsWith("/api/media/") ? (
              <SecureImage src={coverUrl} alt={place.name} className="h-full w-full object-cover" />
            ) : (
              <img src={coverUrl} alt={place.name} className="h-full w-full object-cover" />
            )}
          </div>
        )}
        <h1 id="place-name" className="min-w-0 text-2xl font-semibold leading-tight [overflow-wrap:anywhere] md:text-3xl">{place.name}</h1>
        {statusLabel && (
          <div
            id="place-business-status"
            data-testid="place-business-status"
            data-business-status={place.businessStatus || ""}
            role="status"
            className="grid gap-1 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
          >
            <strong>{statusLabel}</strong>
            {permanentlyClosed && (
              <span className="text-xs text-muted-foreground">
                Địa điểm đã ngừng hoạt động — chỉ xem nội dung cũ, không nhận bài viết hay tương tác mới.
              </span>
            )}
            {place.businessStatus === "TEMPORARILY_CLOSED" && (
              <span className="text-xs text-muted-foreground">
                Địa điểm đang tạm đóng cửa — tạm khóa bài Đánh giá mới; bài Chia sẻ và nội dung cũ vẫn khả dụng.
              </span>
            )}
          </div>
        )}
        {address && (
          <p id="place-address" className="flex min-w-0 items-start gap-2 text-muted-foreground">
            <MapPin className="mt-0.5 shrink-0" size={16} aria-hidden="true" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{address}</span>
          </p>
        )}
        <div aria-label="Điểm cộng đồng" id="place-rating" className="text-sm">
          {ratingError ? "Chưa tải được điểm cộng đồng."
            : rating === undefined ? "Đang tải điểm cộng đồng…"
              : typeof score === "number" && Number.isFinite(score)
                ? `Điểm cộng đồng: ${score.toLocaleString("vi-VN", { maximumFractionDigits: 2 })}/5`
                : "Chưa có điểm cộng đồng."}
        </div>
      </header>
      <PlaceLocationMap placeName={place.name} address={address} point={point} />
      <section
        id="place-attributes"
        data-testid="place-attributes"
        data-expanded={isAttributesExpanded ? "true" : "false"}
        aria-labelledby="place-attributes-title"
        className="grid min-w-0 gap-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="place-attributes-title" className="text-lg font-semibold">Ưu điểm &amp; Nhược điểm</h2>
          {attributes && !isAttributesExpanded && attributes.hasMore && (
            <Button
              id="place-attributes-expand"
              data-testid="place-attributes-expand"
              type="button"
              variant="outline"
              size="sm"
              disabled={isAttributesUpdating}
              aria-expanded={false}
              aria-label="Mở rộng toàn bộ ưu điểm và nhược điểm"
              onClick={() => {
                setRequestedExpanded(true);
                setAttributesAttempt(value => value + 1);
              }}
            >
              {isAttributesUpdating ? "Đang tải thêm…" : "+ Xem thêm"}
            </Button>
          )}
          {canCollapseAttributes && (
            <Button
              id="place-attributes-collapse"
              data-testid="place-attributes-collapse"
              type="button"
              variant="outline"
              size="sm"
              disabled={isAttributesUpdating}
              aria-expanded={true}
              aria-label="Thu gọn ưu điểm và nhược điểm"
              onClick={() => {
                setRequestedExpanded(false);
                setAttributesAttempt(value => value + 1);
              }}
            >
              {isAttributesUpdating ? "Đang thu gọn…" : "Thu gọn"}
            </Button>
          )}
        </div>
        {isInitialAttributesLoading && (
          <p id="place-attributes-loading" role="status" className="text-sm text-muted-foreground">
            Đang tải ưu và nhược điểm…
          </p>
        )}
        {isInitialAttributesError && (
          <div
            id="place-attributes-error"
            role="status"
            className="grid justify-items-start gap-2 rounded-md border border-border bg-muted/40 p-3 text-sm text-muted-foreground"
          >
            <p>Chưa tải được ưu và nhược điểm. Hãy thử lại.</p>
            <Button
              id="place-attributes-retry"
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setAttributesAttempt(value => value + 1)}
            >
              Thử lại
            </Button>
          </div>
        )}
        {isAttributesUpdateError && (
          <p id="place-attributes-expand-error" role="status" className="text-sm text-muted-foreground">
            Chưa tải được toàn bộ ưu và nhược điểm. Hãy bấm lại để thử.
          </p>
        )}
        {attributes && !hasAnyClassifiedAttribute && (
          <p
            id="place-attributes-empty"
            data-testid="place-attributes-empty"
            role="status"
            className="rounded-md border border-border bg-muted/40 p-3 text-sm text-muted-foreground"
          >
            Chưa có thuộc tính nào đủ ngưỡng phân loại ưu hoặc nhược điểm.
          </p>
        )}
        {attributes && hasAnyClassifiedAttribute && (
          <div className="grid gap-3 md:grid-cols-2">
            <AttributeGroupCard
              group="advantage"
              title="Ưu điểm"
              items={attributes.advantages}
              emptyLabel="Chưa có ưu điểm nổi bật."
            />
            <AttributeGroupCard
              group="disadvantage"
              title="Nhược điểm"
              items={attributes.disadvantages}
              emptyLabel="Chưa có nhược điểm nổi bật."
            />
          </div>
        )}
      </section>
      <section aria-labelledby="place-reviews-title" className="grid min-w-0 gap-3">
        <h2 id="place-reviews-title" className="text-lg font-semibold">Đánh giá địa điểm</h2>
        {reviewsError && <p role="status">Chưa tải được đánh giá. Hãy thử tải lại trang.</p>}
        {!reviews && !reviewsError && <p role="status">Đang tải đánh giá…</p>}
        {reviews?.last && reviews.content.length === 0 && <p className="text-muted-foreground">Chưa có đánh giá.</p>}
        {!!reviews?.content.length && (
          <ul className="grid min-w-0 gap-3" id="place-reviews">
            {reviews.content.map((post, index) => {
              const anonymous = post.accessMode === "ANONYMOUS_READ_ONLY"
                || post.permissions?.canViewAuthor === false
                || post.author === null;
              const mode = post.accessMode ?? (anonymous ? "ANONYMOUS_READ_ONLY" : "FULL");
              const readOnlyInteraction = anonymous
                || permanentlyClosed
                || (post.permissions?.canReact === false && post.permissions?.canComment === false);
              return (
                <li
                  key={post.postId ?? post.id ?? index}
                  data-access-mode={mode}
                  data-can-react={String(!anonymous && !permanentlyClosed && post.permissions?.canReact !== false)}
                  data-can-comment={String(!anonymous && !permanentlyClosed && post.permissions?.canComment !== false)}
                  className="grid min-w-0 gap-1 rounded-md border border-border p-3"
                >
                  {anonymous ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <p className="min-w-0 font-medium [overflow-wrap:anywhere]">{post.authorDisplay || "Người dùng ẩn danh"}</p>
                      <span className="shrink-0 text-xs text-muted-foreground">Chỉ đọc</span>
                    </div>
                  ) : post.author?.id ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      {guest ? (
                        <span className="min-w-0 font-medium [overflow-wrap:anywhere]">
                          {post.authorDisplay || post.author.displayName || post.author.id}
                        </span>
                      ) : (
                        <Link className="w-fit min-w-0 font-medium underline-offset-4 [overflow-wrap:anywhere] hover:underline" href={`/profile/${encodeURIComponent(post.author.id)}`}>
                          {post.authorDisplay || post.author.displayName || post.author.id}
                        </Link>
                      )}
                      {readOnlyInteraction && <span className="shrink-0 text-xs text-muted-foreground">Chỉ đọc</span>}
                    </div>
                  ) : (post.authorDisplay || post.author?.displayName) ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <p className="min-w-0 font-medium [overflow-wrap:anywhere]">{post.authorDisplay || post.author?.displayName}</p>
                      {readOnlyInteraction && <span className="shrink-0 text-xs text-muted-foreground">Chỉ đọc</span>}
                    </div>
                  ) : null}
                  <p className="min-w-0 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{post.content?.trim() || "Đánh giá có ảnh."}</p>
                  {(post.postId ?? post.id) && (
                    <ReviewCommunityRating
                      reviewId={(post.postId ?? post.id)!}
                      authorScore={post.review?.authorScore}
                      placeId={id}
                      placeName={place.name}
                      placeScore={rating ? rating.rating : null}
                      placeReviewCount={rating?.nReview}
                      showPlaceScore={Boolean(rating)}
                      own={Boolean(currentAccountId && post.author?.id === currentAccountId)}
                      authenticated={!guest}
                      canRate={!anonymous && !permanentlyClosed && post.permissions?.canRate !== false}
                      placeClosed={permanentlyClosed}
                      onRated={() => setRatingAttempt(value => value + 1)}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {reviews && !reviews.last && !reviewsError && (
          <Button id="place-load-more-reviews" type="button" variant="outline" className="w-fit"
            disabled={requestedPage !== reviews.page} onClick={() => setRequestedPage(reviews.page + 1)}>
            {requestedPage === reviews.page ? "Xem thêm đánh giá" : "Đang tải đánh giá…"}
          </Button>
        )}
      </section>
      <Link className="w-fit text-sm font-medium underline underline-offset-4" href={guest ? "/login" : "/place-proposals/new"}>
        {guest ? "Đăng nhập để đề xuất địa điểm" : "Đề xuất địa điểm"}
      </Link>
    </section>
  );
}
