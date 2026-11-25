"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { MapPin } from "lucide-react";
import { api, ApiError } from "@/lib/api-client";
import { resolvePlacePoint, type PlaceLocation } from "@/lib/google-maps";
import { PlaceLocationMap } from "./place-location-map";
import { useSocial } from "./social-provider";
import { Button } from "./ui/button";

type Place = { name: string; location?: PlaceLocation | null };
type PlacePost = {
  id?: string;
  postId?: string;
  content?: string | null;
  accessMode?: "FULL" | "ANONYMOUS_READ_ONLY";
  author?: { id?: string; displayName?: string } | null;
  authorDisplay?: string;
  permissions?: {
    canViewAuthor?: boolean;
    canReact?: boolean;
    canComment?: boolean;
    canRate?: boolean;
  };
};
type PlaceRating = { rating: number | null; nReview: number };
type ReviewPage = { content: PlacePost[]; page: number; last: boolean };

export function PlaceDetail({ id }: { id: string }) {
  const { session } = useSocial();
  return <PlaceContent key={id + ":" + (session?.accountId ?? "")} id={id} guest={!session} />;
}

function PlaceContent({ id, guest }: { id: string; guest: boolean }) {
  const [place, setPlace] = useState<Place | null>(null);
  const [placeError, setPlaceError] = useState("");
  const [reviews, setReviews] = useState<ReviewPage | null>(null);
  const [requestedPage, setRequestedPage] = useState(0);
  const [reviewsError, setReviewsError] = useState(false);
  const [rating, setRating] = useState<PlaceRating | null | undefined>(undefined);
  const [ratingError, setRatingError] = useState(false);
  const path = `/api/places/${encodeURIComponent(id)}`;

  useEffect(() => {
    const controller = new AbortController();
    const options = { anonymous: guest, signal: controller.signal, retryRateLimit: true };
    void api.request<Place>(path, options).then(value => {
      if (!controller.signal.aborted) setPlace(value);
    }).catch(error => {
      if (controller.signal.aborted) return;
      setPlaceError(error instanceof ApiError && error.status === 404
        ? "Không tìm thấy địa điểm." : "Không tải được địa điểm. Hãy thử tải lại trang.");
    });
    void api.request<PlaceRating>(path + "/rating", options).then(value => {
      if (!controller.signal.aborted) setRating(value);
    }).catch(() => { if (!controller.signal.aborted) setRatingError(true); });
    return () => controller.abort();
  }, [path, guest]);

  useEffect(() => {
    const controller = new AbortController();
    const options = { anonymous: guest, signal: controller.signal, retryRateLimit: true };
    void api.request<ReviewPage>(`${path}/posts?postType=REVIEW&size=20&page=${requestedPage}`, options).then(value => {
      if (controller.signal.aborted) return;
      setReviews(previous => ({
        ...value,
        content: requestedPage === 0 ? value.content : [...(previous?.content ?? []), ...value.content],
      }));
    }).catch(() => { if (!controller.signal.aborted) setReviewsError(true); });
    return () => controller.abort();
  }, [path, guest, requestedPage]);

  if (placeError) return <p lang="vi" role="alert">{placeError}</p>;
  if (!place) return <p lang="vi" role="status">Đang tải địa điểm…</p>;
  const score = rating?.rating;
  const address = place.location?.address?.trim() ?? "";
  const point = resolvePlacePoint(place.location);
  return (
    <section lang="vi" className="mx-auto grid w-full max-w-2xl gap-6">
      <header className="grid gap-3 border-b border-border pb-5">
        <h1 id="place-name" className="text-2xl font-semibold leading-tight md:text-3xl">{place.name}</h1>
        {address && (
          <p id="place-address" className="flex items-start gap-2 text-muted-foreground">
            <MapPin className="mt-0.5 shrink-0" size={16} aria-hidden="true" /> {address}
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
      <section aria-labelledby="place-reviews-title" className="grid gap-3">
        <h2 id="place-reviews-title" className="text-lg font-semibold">Đánh giá địa điểm</h2>
        {reviewsError && <p role="status">Chưa tải được đánh giá. Hãy thử tải lại trang.</p>}
        {!reviews && !reviewsError && <p role="status">Đang tải đánh giá…</p>}
        {reviews?.last && reviews.content.length === 0 && <p className="text-muted-foreground">Chưa có đánh giá.</p>}
        {!!reviews?.content.length && (
          <ul className="grid gap-3" id="place-reviews">
            {reviews.content.map((post, index) => {
              const anonymous = post.accessMode === "ANONYMOUS_READ_ONLY"
                || post.permissions?.canViewAuthor === false
                || post.author === null;
              const mode = post.accessMode ?? (anonymous ? "ANONYMOUS_READ_ONLY" : "FULL");
              return (
                <li
                  key={post.postId ?? post.id ?? index}
                  data-access-mode={mode}
                  className="grid gap-1 rounded-md border border-border p-3"
                >
                  {anonymous ? (
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <p className="font-medium">{post.authorDisplay || "Người dùng ẩn danh"}</p>
                      <span className="text-xs text-muted-foreground">Chỉ đọc</span>
                    </div>
                  ) : post.author?.id ? (
                    <Link className="w-fit font-medium underline-offset-4 hover:underline" href={`/profile/${encodeURIComponent(post.author.id)}`}>
                      {post.authorDisplay || post.author.displayName || post.author.id}
                    </Link>
                  ) : (post.authorDisplay || post.author?.displayName) ? (
                    <p className="font-medium">{post.authorDisplay || post.author?.displayName}</p>
                  ) : null}
                  <p className="whitespace-pre-wrap break-words">{post.content?.trim() || "Đánh giá có ảnh."}</p>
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
