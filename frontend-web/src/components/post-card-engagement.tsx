"use client";
// Self-contained pieces of the feed/profile/detail post card: expandable text, place-photo fallback,
// lazy reaction summary and lazy comment preview. Kept out of post-card.tsx on purpose.
import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { MapPin, MessageCircle, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SecureImage } from "./secure-media";
import { useSocial } from "./social-provider";
import { api } from "@/lib/api-client";
import { translate, type Locale } from "@/lib/i18n";
import { resolveVisiblePlaceCoverImageUrl } from "@/lib/place-contract";
import type { Post, PostComment } from "@/lib/types";

const REACTION_EMOJI: Record<string, string> = {
  LIKE: "👍",
  LOVE: "❤️",
  HAHA: "😂",
  WOW: "😮",
  SAD: "😢",
  ANGRY: "😡",
};
const PREVIEW_COMMENTS = 2;

/** True once the element has come near the viewport (sticky). Falls back to true without IntersectionObserver. */
export function useNearViewport(ref: { current: Element | null }): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (near) return;
    const node = ref.current;
    if (!node || typeof IntersectionObserver !== "function") {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) setNear(true);
      },
      { rootMargin: "300px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [near, ref]);
  return near;
}

// Small shared limiter so a long feed never fires dozens of lazy requests at once.
const MAX_CONCURRENT = 3;
let activeTasks = 0;
const waiting: Array<() => void> = [];
export function runLimited<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      activeTasks += 1;
      task().then(resolve, reject).finally(() => {
        activeTasks -= 1;
        waiting.shift()?.();
      });
    };
    if (activeTasks < MAX_CONCURRENT) start();
    else waiting.push(start);
  });
}

/** Caption/comment text clamped to `lines`; the toggle only appears when the text really overflows. */
export function ExpandableText({
  text,
  lines = 5,
  locale,
  className,
  textProps,
}: {
  text: string;
  lines?: number;
  locale: Locale;
  className?: string;
  textProps?: Record<string, unknown>;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node || expanded) return;
    const measure = () => setOverflowing(node.scrollHeight > node.clientHeight + 1);
    measure();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [text, expanded, lines]);
  const clamp: CSSProperties | undefined = expanded
    ? undefined
    : { display: "-webkit-box", WebkitLineClamp: lines, WebkitBoxOrient: "vertical", overflow: "hidden" };
  return (
    <div className="min-w-0">
      <p ref={ref} className={className} style={{ color: "var(--text-main)", ...clamp }} {...textProps}>
        {text}
      </p>
      {(overflowing || expanded) && (
        <button
          type="button"
          className="post-text-toggle"
          data-testid="post-text-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded(value => !value)}
        >
          {translate(locale, expanded ? "post.seeLess" : "post.seeMore")}
        </button>
      )}
    </div>
  );
}

/** Shown when the author attached no photo/video: the permitted place cover (labelled), else a neutral default. */
export function PlacePhotoFallback({
  placeName,
  coverImageUrl,
  authenticated,
  locale,
}: {
  placeName?: string;
  coverImageUrl?: string | null;
  authenticated: boolean;
  locale: Locale;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const cover = resolveVisiblePlaceCoverImageUrl(coverImageUrl, authenticated);
  const showCover = Boolean(cover && failed !== cover);
  if (!showCover || !cover) {
    return (
      <div className="post-place-visual post-place-visual-default" data-testid="post-place-default-visual" aria-hidden="true">
        <MapPin size={26} />
      </div>
    );
  }
  return (
    <figure className="post-place-visual m-0" data-testid="post-place-cover">
      {cover.startsWith("/api/media/") ? (
        <SecureImage src={cover} alt={placeName ?? ""} allowAnonymous className="post-place-visual-img" />
      ) : (
        <img
          src={cover}
          alt={placeName ?? ""}
          loading="lazy"
          className="post-place-visual-img"
          onError={() => setFailed(cover)}
        />
      )}
      <figcaption className="post-place-visual-label">
        <MapPin size={11} aria-hidden="true" />
        <span>{translate(locale, "post.placePhotoLabel")}</span>
      </figcaption>
    </figure>
  );
}

type SummaryState = {
  postId: string;
  counts: Record<string, number>;
  total: number;
  base?: string;
  baseLikes: number;
};

function reactionSummary(state: SummaryState | null, postId: string, current?: string) {
  if (!state || state.postId !== postId) return null;
  const counts = { ...state.counts };
  const bump = (type: string | undefined, delta: number) => {
    if (!type) return;
    const key = type.toUpperCase();
    counts[key] = Math.max(0, (counts[key] ?? 0) + delta);
  };
  // The summary was read with the viewer's reaction at `base`; a later change (or its rollback) only shifts that one type.
  if ((state.base ?? undefined) !== current) {
    bump(state.base, -1);
    bump(current, 1);
  }
  const delta = (current ? 1 : 0) - (state.base ? 1 : 0);
  const top = Object.entries(counts)
    .filter(([type, n]) => n > 0 && REACTION_EMOJI[type])
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([type]) => type);
  return { top, total: Math.max(0, state.total + delta) };
}

/**
 * Reaction/comment/repost counts plus a lazy comment preview with a direct composer.
 * Lazy requests start only when the card is near the viewport, the count is above zero, and only once per card.
 */
export function PostEngagement({
  post,
  locale,
  canComment,
  authenticated,
  onOpenComments,
  onSubmitComment,
}: {
  post: Post;
  locale: Locale;
  canComment: boolean;
  authenticated: boolean;
  onOpenComments: (replyToId?: string) => void;
  onSubmitComment: (text: string) => Promise<boolean>;
}) {
  const t = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) => translate(locale, key, params);
  const { loadComments, people } = useSocial();
  const rootRef = useRef<HTMLDivElement>(null);
  const near = useNearViewport(rootRef);
  const published = !post.publishStatus || post.publishStatus === "PUBLISHED";
  const commentCount = post.commentCount ?? post.comments.filter(item => !item.parentId).length;
  const likeCount = post.likes || 0;
  const repostCount = post.shareCount || 0;

  const [summary, setSummary] = useState<SummaryState | null>(null);
  const reactionNow = useRef(post.reaction);
  const likesNow = useRef(likeCount);
  useEffect(() => {
    reactionNow.current = post.reaction;
    likesNow.current = likeCount;
  }, [post.reaction, likeCount]);

  const currentReaction = post.reaction?.toUpperCase();
  const activeSummary: SummaryState | null = post.reactionSummary
    ? {
        postId: post.id,
        counts: post.reactionSummary.counts,
        total: post.reactionSummary.total,
        base: post.reactionSummary.reaction?.toUpperCase(),
        baseLikes: post.reactionSummary.total,
      }
    : summary && summary.postId === post.id
      ? summary
      : null;

  const shown = reactionSummary(activeSummary, post.id, currentReaction);
  const expectedOptimisticLikes = activeSummary
    ? Math.max(0, activeSummary.baseLikes + (currentReaction ? 1 : 0) - (activeSummary.base ? 1 : 0))
    : likeCount;
  const serverLikesDiverged = Boolean(activeSummary && likeCount !== expectedOptimisticLikes);
  const reactionTotal = shown && !serverLikesDiverged ? shown.total : likeCount;

  const summaryRequested = useRef<string | null>(null);
  const summaryFetchKey = serverLikesDiverged
    ? `${post.id}:${likeCount}:${currentReaction ?? ""}`
    : post.id;
  const hasSyncedSummary = Boolean(activeSummary && !serverLikesDiverged);
  useEffect(() => {
    if (!near || !published || likeCount <= 0 || hasSyncedSummary) return;
    if (summaryRequested.current === summaryFetchKey) return;
    summaryRequested.current = summaryFetchKey;
    const postId = post.id;
    const version = api.getVersion();
    const startedWith = post.reaction;
    const startedLikes = likeCount;
    const query = `targetType=POST&targetId=${encodeURIComponent(postId)}`;
    void runLimited(() => api.request<{ counts?: Record<string, number>; total?: number }>(`/api/reactions/summary?${query}`, { anonymous: !authenticated }))
      .then(result => {
        // Stale (account switched) or the viewer/server updated meanwhile: drop stale read.
        if (version !== api.getVersion() || reactionNow.current !== startedWith || likesNow.current !== startedLikes) return;
        if (!result || typeof result !== "object" || typeof result.total !== "number" || !result.counts) return;
        setSummary({
          postId,
          counts: result.counts,
          total: result.total,
          base: startedWith?.toUpperCase(),
          baseLikes: startedLikes,
        });
      })
      .catch(() => { /* Silent: the plain total below stays. */ });
  }, [near, published, likeCount, post.id, post.reaction, authenticated, hasSyncedSummary, summaryFetchKey]);

  const previewRequested = useRef<string | null>(null);
  useEffect(() => {
    if (!near || !published || commentCount <= 0 || previewRequested.current === post.id || typeof loadComments !== "function") return;
    previewRequested.current = post.id;
    void runLimited(() => loadComments(post.id, { page: 0, size: PREVIEW_COMMENTS, silent: true }))
      .catch(() => { /* Silent: "view all" still opens the full discussion. */ });
  }, [near, published, commentCount, post.id, loadComments]);

  const preview: PostComment[] = post.comments
    .filter(item => !item.parentId)
    .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))
    .slice(0, PREVIEW_COMMENTS);

  const [draft, setDraft] = useState("");
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      if (await onSubmitComment(text)) setDraft("");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const hasStats = reactionTotal > 0 || commentCount > 0 || repostCount > 0;
  const nameOf = (item: PostComment) => item.author?.trim() || people.find(p => p.id === item.authorId)?.name || (locale === "en" ? "User" : "Người dùng");
  return (
    <div ref={rootRef} className="post-engagement flex flex-col gap-2 min-w-0" data-testid="post-engagement">
      {hasStats && (
        <div className="post-stats" data-testid="post-stats">
          {reactionTotal > 0 && (
            <span className="post-stat" data-testid="post-reaction-summary" aria-label={t("post.statReactions", { count: reactionTotal })}>
              {shown && shown.top.length > 0 && (
                <span className="post-stat-emoji" aria-hidden="true">
                  {shown.top.map(type => <span key={type}>{REACTION_EMOJI[type]}</span>)}
                </span>
              )}
              <span className="tabular-nums" aria-hidden="true">{reactionTotal}</span>
            </span>
          )}
          {commentCount > 0 && (
            <button type="button" className="post-stat post-stat-link" data-testid="post-comment-count" onClick={() => onOpenComments()}>
              {t("post.statComments", { count: commentCount })}
            </button>
          )}
          {repostCount > 0 && (
            <span className="post-stat" data-testid="post-repost-count">{t("post.statReposts", { count: repostCount })}</span>
          )}
        </div>
      )}
      {preview.length > 0 && (
        <ul className="post-comment-preview m-0 p-0 list-none flex flex-col gap-1.5" data-testid="post-comment-preview">
          {preview.map(item => (
            <li key={item.id} className="post-preview-item" data-testid="post-preview-comment" data-comment-id={item.id}>
              <div className="min-w-0 flex-1">
                <strong className="post-preview-author">{nameOf(item)}</strong>
                <ExpandableText text={item.text} lines={3} locale={locale} className="post-preview-text m-0 break-words [overflow-wrap:anywhere] whitespace-pre-wrap" />
              </div>
              {canComment && (
                <button
                  type="button"
                  className="post-preview-reply"
                  aria-label={t("post.previewReply", { name: nameOf(item) })}
                  onClick={() => onOpenComments(item.id)}
                >
                  {t("comments.reply")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {commentCount > 0 && (
        <button type="button" className="post-view-all" data-testid="post-view-all-comments" onClick={() => onOpenComments()}>
          <MessageCircle size={13} aria-hidden="true" />
          {t("post.viewAllComments", { count: commentCount })}
        </button>
      )}
      {canComment && authenticated && (
        <form className="post-preview-composer" data-testid="post-preview-composer" onSubmit={submit}>
          <Input
            value={draft}
            disabled={busy}
            placeholder={t("comments.placeholder")}
            aria-label={t("comments.placeholder")}
            onChange={event => setDraft(event.target.value)}
          />
          <Button type="submit" size="icon" variant="ghost" disabled={busy || !draft.trim()} aria-label={t("comments.send")}>
            <Send size={15} aria-hidden="true" />
          </Button>
        </form>
      )}
    </div>
  );
}
