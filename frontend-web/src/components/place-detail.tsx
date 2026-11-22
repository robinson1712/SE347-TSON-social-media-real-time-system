"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { MapPin } from "lucide-react";
import { api, ApiError } from "@/lib/api-client";
import { useSocial } from "./social-provider";

type Place = { name: string; location: { address: string } };
type PlacePost = {
  id?: string;
  postId?: string;
  postType?: string;
  content?: string | null;
  author?: { displayName?: string } | null;
  authorDisplay?: string;
};
type PlaceRating = { rating: number | null; nReview: number };

export function PlaceDetail({ id }: { id: string }) {
  const { session } = useSocial();
  return <PlaceContent key={id + ":" + (session?.accountId ?? "")} id={id} guest={!session} />;
}

function PlaceContent({ id, guest }: { id: string; guest: boolean }) {
  const [place, setPlace] = useState<Place | null>(null);
  const [placeError, setPlaceError] = useState("");
  const [posts, setPosts] = useState<PlacePost[] | null>(null);
  const [postsError, setPostsError] = useState(false);
  const [rating, setRating] = useState<PlaceRating | null | undefined>(undefined);
  const [ratingError, setRatingError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const options = { anonymous: guest, signal: controller.signal, retryRateLimit: true };
    const path = `/api/places/${encodeURIComponent(id)}`;
    void api.request<Place>(path, options).then(value => {
      if (!controller.signal.aborted) setPlace(value);
    }).catch(error => {
      if (controller.signal.aborted) return;
      setPlaceError(error instanceof ApiError && error.status === 404
        ? "Không tìm thấy địa điểm." : "Không tải được địa điểm. Hãy thử tải lại trang.");
    });
    void api.request<{ content: PlacePost[] }>(path + "/posts?size=20", options).then(value => {
      if (!controller.signal.aborted) setPosts(value.content.filter(post => post.postType === "REVIEW"));
    }).catch(() => { if (!controller.signal.aborted) setPostsError(true); });
    void api.request<PlaceRating>(path + "/rating", options).then(value => {
      if (!controller.signal.aborted) setRating(value);
    }).catch(error => {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 404) setRating(null);
      else setRatingError(true);
    });
    return () => controller.abort();
  }, [id, guest]);

  if (placeError) return <p lang="vi" role="alert">{placeError}</p>;
  if (!place) return <p lang="vi" role="status">Đang tải địa điểm…</p>;
  const score = rating?.rating;
  return (
    <section lang="vi" className="mx-auto grid w-full max-w-2xl gap-6">
      <header className="grid gap-3 border-b border-border pb-5">
        <h1 id="place-name" className="text-2xl font-semibold leading-tight md:text-3xl">{place.name}</h1>
        <p id="place-address" className="flex items-start gap-2 text-muted-foreground">
          <MapPin className="mt-0.5 shrink-0" size={16} aria-hidden="true" /> {place.location.address}
        </p>
        <div aria-label="Điểm cộng đồng" id="place-rating" className="text-sm">
          {ratingError ? "Chưa tải được điểm cộng đồng."
            : rating === undefined ? "Đang tải điểm cộng đồng…"
              : typeof score === "number" && Number.isFinite(score)
                ? `Điểm cộng đồng: ${score.toLocaleString("vi-VN", { maximumFractionDigits: 2 })}/5`
                : "Chưa có điểm cộng đồng."}
        </div>
      </header>
      <section aria-labelledby="place-reviews-title" className="grid gap-3">
        <h2 id="place-reviews-title" className="text-lg font-semibold">Đánh giá địa điểm</h2>
        {postsError ? <p role="status">Chưa tải được đánh giá. Hãy thử tải lại trang.</p>
          : posts === null ? <p role="status">Đang tải đánh giá…</p>
            : posts.length === 0 ? <p className="text-muted-foreground">Chưa có đánh giá.</p>
              : <ul className="grid gap-3" id="place-reviews">
                  {posts.map((post, index) => (
                    <li key={post.postId ?? post.id ?? index} className="grid gap-1 rounded-md border border-border p-3">
                      {(post.authorDisplay || post.author?.displayName) && <p className="font-medium">{post.authorDisplay || post.author?.displayName}</p>}
                      <p className="whitespace-pre-wrap break-words">{post.content?.trim() || "Đánh giá có ảnh."}</p>
                    </li>
                  ))}
                </ul>}
      </section>
      <Link className="w-fit text-sm font-medium underline underline-offset-4" href={guest ? "/login" : "/place-proposals/new"}>
        {guest ? "Đăng nhập để đề xuất địa điểm" : "Đề xuất địa điểm"}
      </Link>
    </section>
  );
}
