"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Bookmark, Heart, MessageCircle, MoreHorizontal, Send, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { useSocial } from "./social-provider";
import type { Post, PostComment, Attachment } from "@/lib/types";
import { assetUrl } from "@/lib/adapters";
import { ApiError } from "@/lib/api-client";
import { visibilityLabel, type PostVisibility } from "@/lib/place-post";
import { resolvePostPermissions } from "@/lib/ui-guards";
import { userSafeError } from "@/lib/ui-error";
import { SecureImage, SecureVideo } from "./secure-media";
import { ReviewCommunityRating } from "./review-community-rating";
import { ExpandableText, PlacePhotoFallback, PostEngagement } from "./post-card-engagement";
const reactions = [
  ["like", "👍", "Like"],
  ["love", "❤️", "Love"],
  ["haha", "😂", "Haha"],
  ["sad", "😢", "Sad"],
  ["wow", "😮", "Wow"],
  ["angry", "😡", "Angry"],
];
function PostVideo({
  media,
  layoutId,
}: {
  media: Attachment;
  layoutId: string;
}) {
  const { setPreview } = useSocial();
  const videoRef = useRef<HTMLVideoElement>(null),
    [failed, setFailed] = useState(false);
  useEffect(() => {
    const video = videoRef.current;
    return () => video?.pause();
  }, []);
  return (
    <motion.div layoutId={layoutId} className="post-media post-video">
      <SecureVideo
        ref={videoRef}
        src={media.url}
        controls
        playsInline
        preload="metadata"
        aria-label={media.name}
        onError={() => setFailed(true)}
      />
      <Button
        variant="ghost"
        onClick={() => setPreview({ ...media, layoutId })}
        aria-label={`Open ${media.name}`}
      >
        Open video preview
      </Button>
      {failed && (
        <p className="media-error">
          This video format cannot be played in this browser. Try MP4 or WebM.
        </p>
      )}
    </motion.div>
  );
}
export function PostCard({
  post,
  inFeed = true,
}: { post: Post; inFeed?: boolean }) {
  const social = useSocial();
  const {
    people = [],
    self,
    session,
    placesById = {},
    reactToPost,
    setPreview,
    saved = [],
    toggleSave,
    setToast,
    deletePost,
    friends = [],
    sharePost,
    editPost,
    updatePostVisibility,
    editComment,
    deleteComment,
    reportPost,
    addComment,
    loadComments,
  } = social;
  const access = resolvePostPermissions(post);
  const own = !access.anonymousReadOnly && (post.own === true || (!!self?.id && post.authorId === self.id));
  const person = access.canViewAuthor ? (own ? self : people.find((p) => p.id === post.authorId)) : undefined;
  const place = post.placeId ? placesById[post.placeId] : undefined;
  const isAuthenticated = Boolean(session || self?.id);
  const isPlaceClosed = post.placeBusinessStatus === "PERMANENTLY_CLOSED" || post.placeBusinessStatus === "RELOCATED";
  const feedReasonLabel = !inFeed ? null
    : post.feedReason === "FRIEND_RATED"
      ? typeof post.score === "number" ? `Bạn bè đánh giá ${post.score}★` : "Bạn bè đánh giá"
      : post.feedReason === "FRIEND_LIKED"
        ? "Bạn bè đã thích"
        : post.feedReason === "DISCOVER"
          ? "Từ cộng đồng"
          : null;
  const [pending, setPending] = useState("");
  const pendingRef = useRef(false);
  const [actionError, setActionError] = useState("");
  const [actionErrorCode, setActionErrorCode] = useState("");
  const dialogRef = useRef<"report" | "copy" | "delete" | "comments" | "edit" | "visibility" | null>(null);
  async function runAction(key: string, action: () => Promise<unknown>): Promise<boolean> {
    if (pendingRef.current) return false;
    pendingRef.current = true; setPending(key); setActionError(""); setActionErrorCode("");
    try { return (await action()) !== false; }
    catch (cause) {
      const message = userSafeError(cause, "Thao tác thất bại. Vui lòng thử lại.");
      setActionError(message);
      setActionErrorCode(cause instanceof ApiError && cause.code ? cause.code : "");
      if (dialogRef.current === null) setToast?.(message, true);
      return false;
    }
    finally { pendingRef.current = false; setPending(""); }
  }
  const moreRef = useRef<HTMLButtonElement>(null),
    commentTriggerRef = useRef<HTMLButtonElement>(null),
    shareSubmitRef = useRef<HTMLButtonElement>(null),
    closingDialog = useRef<"comments" | "copy" | "delete" | "report" | "edit" | "visibility" | null>(null),
    deleting = useRef(false);
  const [comment, setComment] = useState("");
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [editingComment, setEditingComment] = useState<string | null>(null);
  const [deletingComment, setDeletingComment] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [visibilityChoice, setVisibilityChoice] = useState<PostVisibility>(
    post.audience === "Public" ? "PUBLIC" : "FRIENDS",
  );
  const commentInputRef = useRef<HTMLInputElement>(null);
  const commentDeleteTrigger = useRef<HTMLButtonElement>(null);
  const replyTarget = post.comments.find((item) => item.id === replyTo);
  const [commentSort, setCommentSort] = useState<"newest" | "oldest">("newest");
  type CommentBranch = { open: boolean; loading: boolean; error: boolean; loaded: boolean; next: number; last: boolean };
  const [branches, setBranches] = useState<Record<string, CommentBranch>>({});
  const branchesRef = useRef<Record<string, CommentBranch>>({});
  const sendingRef = useRef(false);
  const [failedSend, setFailedSend] = useState<{ text: string; editId: string | null; parentId?: string } | null>(null);
  function updateBranch(key: string, patch: Partial<CommentBranch>) {
    const base: CommentBranch = { open: false, loading: false, error: false, loaded: false, next: 0, last: false };
    const next = { ...branchesRef.current, [key]: { ...base, ...branchesRef.current[key], ...patch } };
    branchesRef.current = next;
    setBranches(next);
  }
  async function loadBranch(key: string, parentId?: string) {
    const current = branchesRef.current[key];
    if (current?.loading || typeof loadComments !== "function") return;
    const page = current?.next ?? 0;
    updateBranch(key, { open: true, loading: true, error: false });
    try {
      const result = await loadComments(post.id, { parentId, page });
      updateBranch(key, { loading: false, loaded: true, next: (result?.page ?? page) + 1, last: result?.last ?? true });
    } catch (cause) {
      updateBranch(key, { loading: false, error: (cause as Error)?.name !== "SessionChangedError" });
    }
  }
  const [shareOpen, setShareOpen] = useState(false);
  const [shareRecipients, setShareRecipients] = useState<string[]>([]);
  const [picker, setPicker] = useState(false),
    [dismissed, setDismissed] = useState(false);
  const [dialog, setDialogState] = useState<"report" | "copy" | "delete" | "comments" | "edit" | "visibility" | null>(null);
  function setDialog(next: "report" | "copy" | "delete" | "comments" | "edit" | "visibility" | null) {
    dialogRef.current = next;
    setDialogState(next);
  }
  const [floatKey, setFloatKey] = useState(0);
  const likeRef = useRef<HTMLButtonElement>(null),
    reactionRef = useRef<HTMLDivElement>(null);
  const selected = reactions.find((r) => r[0] === post.reaction);
  const isSaved = saved.includes(post.id);
  async function handleToggleSave() {
    const desiredSaved = !isSaved;
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending("save");
    setActionError("");
    setActionErrorCode("");
    try {
      const confirmed = await toggleSave(post.id, desiredSaved);
      setToast?.(confirmed ? "Đã lưu bài viết." : "Đã bỏ lưu bài viết.");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Không thể cập nhật trạng thái lưu. Vui lòng thử lại.";
      setActionError(message);
      setActionErrorCode(cause instanceof ApiError && cause.code ? cause.code : "");
    } finally {
      pendingRef.current = false;
      setPending("");
    }
  }
  function withPostSource(media: Attachment, layoutId: string): Attachment & {
    layoutId: string;
  } {
    return {
      ...media,
      layoutId,
      postId: post.id,
      ...(post.pageId ? { pageId: post.pageId } : (person ? { author: person } : {})),
    };
  }
  function openComments(replyToId?: string) {
    setActionError("");
    setActionErrorCode("");
    setDialog("comments");
    if (replyToId) {
      setEditingComment(null);
      setReplyTo(replyToId);
    }
    updateBranch("root", { loaded: false, error: false, next: 0, last: false });
    void loadBranch("root");
  }
  useEffect(() => {
    if (!picker) return;
    function close(event: PointerEvent) {
      if (!reactionRef.current?.contains(event.target as Node))
        setPicker(false);
    }
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [picker]);
  async function react(key: string) {
    if (!await runAction("reaction", () => reactToPost(post.id, key))) return;
    setDismissed(true);
    setPicker(false);
    setFloatKey((n) => n + 1);
    likeRef.current?.focus({ preventScroll: true });
  }
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(
        `${location.origin}/post/${encodeURIComponent(post.id)}`,
      );
      setToast("Link copied");
    } catch {
      setDialog("copy");
    }
  }
  async function sendComment(submission: { text: string; editId: string | null; parentId?: string }) {
    if (sendingRef.current) return;
    sendingRef.current = true;
    try {
      const { text, editId, parentId } = submission;
      const ok = await runAction("comment", () =>
        editId ? editComment(post.id, editId, text) : addComment(post.id, text, parentId),
      );
      if (!ok) {
        setFailedSend(submission);
        return;
      }
      setFailedSend(null);
      setComment("");
      if (editId) {
        setEditingComment(null);
      } else {
        setReplyTo(null);
        if (parentId) {
          updateBranch(parentId, { open: true });
          if (!branchesRef.current[parentId]?.loaded) void loadBranch(parentId, parentId);
        }
      }
      commentInputRef.current?.focus();
    } finally {
      sendingRef.current = false;
    }
  }
  async function submitComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!access.canComment) return;
    const text = comment.trim();
    if (!text || (replyTo && !replyTarget)) return;
    await sendComment({ text, editId: editingComment, parentId: editingComment ? undefined : replyTarget?.id });
  }
  async function submitShare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const button = shareSubmitRef.current;
    if (!button || !shareRecipients.length) return;
    const rect = button.getBoundingClientRect();
    const sent = await runAction("share", () => sharePost(post.id, shareRecipients, {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    }));
    if (sent) {
      setShareRecipients([]);
      setShareOpen(false);
    }
  }
  const replies = new Map<string, PostComment[]>();
  for (const item of post.comments) {
    if (item.parentId) replies.set(item.parentId, [...(replies.get(item.parentId) || []), item]);
  }
  const orderedComments = post.comments
    .map((commentItem, index) => ({ comment: commentItem, index }))
    .filter(({ comment: item }) => !item.parentId)
    .sort(({ comment: a, index: aIndex }, { comment: b, index: bIndex }) => {
      const newestFirst = Date.parse(b.createdAt) - Date.parse(a.createdAt);
      return (commentSort === "oldest" ? -newestFirst : newestFirst) || aIndex - bIndex;
    });
  function renderReplies(item: PostComment, children: PostComment[] | undefined, depth: number) {
    const branch = branches[item.id];
    if (!branch?.open) {
      return (
        <Button
          type="button"
          variant="ghost"
          className="comment-reply-btn"
          data-testid="comment-show-replies"
          aria-expanded={false}
          onClick={() => {
            if (branch?.loaded) updateBranch(item.id, { open: true });
            else void loadBranch(item.id, item.id);
          }}
        >
          Xem phản hồi
        </Button>
      );
    }
    return (
      <div className={`comment-replies${depth >= 2 ? " comment-replies-flat" : ""}`} data-testid="comment-replies">
        {children?.map((child) => renderComment(child, depth + 1))}
        {branch.loading && (
          <p className="m-0 text-xs text-muted-foreground" role="status">Đang tải phản hồi…</p>
        )}
        {branch.error && !branch.loading && (
          <div role="alert" className="flex flex-wrap items-center gap-1 text-xs" data-testid="comment-replies-error">
            <span>Không tải được phản hồi.</span>
            <Button type="button" variant="ghost" className="comment-reply-btn" onClick={() => void loadBranch(item.id, item.id)}>
              Thử lại
            </Button>
          </div>
        )}
        {branch.loaded && !branch.loading && !branch.error && !children?.length && (
          <p className="m-0 text-xs text-muted-foreground">Chưa có phản hồi nào.</p>
        )}
        {branch.loaded && !branch.last && !branch.loading && !branch.error && (
          <Button type="button" variant="ghost" className="comment-reply-btn" data-testid="comment-more-replies" onClick={() => void loadBranch(item.id, item.id)}>
            Xem thêm phản hồi
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          className="comment-reply-btn"
          aria-expanded={true}
          onClick={() => updateBranch(item.id, { open: false })}
        >
          Ẩn phản hồi
        </Button>
      </div>
    );
  }
  function renderComment(item: PostComment, depth = 0) {
    const children = replies.get(item.id);
    return (
      <article className="comment-thread" key={item.id}
        data-testid="comment-item" data-comment-id={item.id}
        data-comment-author={item.author} data-parent-id={item.parentId}
        aria-label={`Comment by ${item.author}`}>
        <div className="comment-bubble">
          <strong className="comment-author">{item.author}</strong>
          <p className="comment-text" data-testid="comment-text">{item.text}</p>
          {access.canComment && (
            <Button disabled={!!pending} type="button" variant="ghost" className="comment-reply-btn"
              aria-label={`Reply to ${item.author}`}
              onClick={() => { setEditingComment(null); setReplyTo(item.id); commentInputRef.current?.focus(); }}>
              <MessageCircle aria-hidden="true" />Reply
            </Button>
          )}
          {access.canComment && item.authorId === self?.id && <Button disabled={!!pending} type="button" variant="ghost" className="comment-reply-btn"
            data-action="edit-comment" aria-label={`Edit comment by ${item.author}`}
            onClick={() => { setReplyTo(null); setEditingComment(item.id); setComment(item.text); commentInputRef.current?.focus(); }}>Edit</Button>}
          {access.canComment && item.authorId === self?.id && <Button disabled={!!pending} type="button" variant="ghost" className="comment-reply-btn"
            data-action="delete-comment" aria-label={`Delete comment by ${item.author}`}
            onClick={(event) => { commentDeleteTrigger.current = event.currentTarget; setDeletingComment(item.id); }}>Delete</Button>}
          {deletingComment === item.id && <div role="group" aria-label="Confirm comment deletion">
            <p>Delete this comment?</p>
            <Button disabled={!!pending} type="button" variant="outline" data-testid="cancel-comment-delete"
              onClick={() => { setDeletingComment(null); commentDeleteTrigger.current?.focus(); }}>Cancel</Button>{" "}
            <Button disabled={!!pending} type="button" variant="destructive" data-testid="confirm-comment-delete" onClick={async () => {
              if (!await runAction("delete-comment", () => deleteComment(post.id, item.id))) return;
              setDeletingComment(null);
              setEditingComment(null); setReplyTo(null); setComment(""); commentInputRef.current?.focus();
            }}>Delete</Button>
          </div>}
        </div>
        {renderReplies(item, children, depth)}
      </article>
    );
  }
  return (
    <article
      id={`post${post.id}`}
      data-access-mode={post.accessMode || "FULL"}
      data-place-status={post.placeBusinessStatus || undefined}
      className={`feed-card post-card post-theme-${post.theme}${own ? " new-post" : ""}`}
    >
      <div className="card-author-row">
        {access.canViewAuthor ? (
          <Link
            href={`/profile/${encodeURIComponent(post.authorId || "")}`}
            aria-label={`View ${access.displayAuthor} profile`}
          >
            <img
              className="author-avatar"
              src={assetUrl(person?.avatar)}
              alt={access.displayAuthor}
            />
          </Link>
        ) : (
          <img
            className="author-avatar"
            src={assetUrl(undefined)}
            alt={access.displayAuthor}
          />
        )}
        <div className="author-meta">
          {access.canViewAuthor ? (
            <Link
              className="author-name"
              href={`/profile/${encodeURIComponent(post.authorId || "")}`}
            >
              {own ? self.name : access.displayAuthor}
            </Link>
          ) : (
            <span className="author-name">{access.displayAuthor}</span>
          )}
          <Link
            className="post-time"
            href={`/post/${post.id}`}
            data-post-visibility={
              post.audience === "Public"
                ? "PUBLIC"
                : post.audience === "Friends"
                  ? "FRIENDS"
                  : post.audience === "Only Me"
                    ? "PRIVATE"
                    : post.audience === "Custom"
                      ? "CUSTOM"
                      : undefined
            }
          >
            {post.time}
            {post.audience ? ` · ${visibilityLabel(post.audience)}` : ""}
          </Link>
          {feedReasonLabel && (
            <span className="block text-xs font-medium text-[var(--accent-ink)]" data-testid="feed-reason">
              {feedReasonLabel}
            </span>
          )}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              ref={moreRef}
              variant="ghost"
              size="icon"
              className="card-more-btn"
              aria-label="More options"
              data-post-id={post.id}
              disabled={!!pending}
            >
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={copyLink}>Copy Link</DropdownMenuItem>
            {access.canSave && (
              <DropdownMenuItem
                disabled={!!pending}
                onSelect={() => {
                  void handleToggleSave();
                }}
              >
                {isSaved ? "Unsave Post" : "Save Post"}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => setDialog("report")}>
              Report
            </DropdownMenuItem>
            {own && post.postType !== "PROMOTION" && (
              <>
                {/* Place-linked Posts reject legacy PUT (USE_TYPED_PATCH); SHARE/REVIEW use PATCH /api/shares|reviews/{id} (PB-53, PB-22). */}
                {access.canEdit && (
                  <DropdownMenuItem onSelect={() => { setEditText(post.text); setActionError(""); setActionErrorCode(""); setDialog("edit"); }}>Edit Post</DropdownMenuItem>
                )}
                {post.postType && access.canChangeVisibility && (
                  <DropdownMenuItem
                    onSelect={() => {
                      setVisibilityChoice(post.audience === "Public" ? "PUBLIC" : "FRIENDS");
                      setActionError("");
                      setActionErrorCode("");
                      setDialog("visibility");
                    }}
                  >
                    Đổi quyền hiển thị
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => { setActionError(""); setActionErrorCode(""); setDialog("delete"); }}>Delete Post</DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {access.readOnlyReason && (
        <p
          role="status"
          data-testid="post-readonly-notice"
          className="mt-2 rounded-md border border-border bg-background/70 px-2.5 py-1.5 text-xs text-muted-foreground"
        >
          {access.readOnlyReason}
        </p>
      )}
      {post.text && (
        <div className="post-text-content">
          <ExpandableText
            text={post.text}
            lines={6}
            className="m-0 break-words [overflow-wrap:anywhere] whitespace-pre-wrap"
            textProps={{ "data-post-text": true }}
          />
        </div>
      )}
      {post.sharedPostId && (
        <div className="post-text-content">
          <Link className="underline" href={`/post/${encodeURIComponent(post.sharedPostId)}`}>
            Xem bài viết gốc
          </Link>
        </div>
      )}
      {post.media?.some((media) => media.type === "image") && (
        <div className="post-photo-row" role="group" aria-label="Post photos">
          {post.media.map((media, i) => media.type === "image" ? (
            <motion.button
              layoutId={`post-${post.id}-${i}`}
              className="post-media post-photo-thumbnail"
              key={media.url}
              aria-label={`Open ${media.name}`}
              onClick={() => setPreview(withPostSource(media, `post-${post.id}-${i}`))}
            >
              <SecureImage src={media.url} alt={media.name} />
            </motion.button>
          ) : null)}
        </div>
      )}
      {post.media?.map((media, i) =>
          media.type === "image" ? null : media.type === "document" ? (
            <a
              className="post-file"
              key={media.url}
              href={media.url}
              download={media.name}
            >
              📎 {media.name}
            </a>
          ) : (
            <PostVideo
              key={media.url}
              media={withPostSource(media, `post-${post.id}-${i}`)}
              layoutId={`post-${post.id}-${i}`}
            />
          ),
        )}
      {post.placeId && !post.media?.some((media) => media.type === "image" || media.type === "video") && (
        <div className="mt-2">
          <PlacePhotoFallback
            placeName={place?.name || post.location}
            coverImageUrl={place?.coverImageUrl ?? post.placeCoverImageUrl}
            authenticated={isAuthenticated}
          />
        </div>
      )}
      {(post.location || post.postType) && (
        <p className="post-location" data-post-type={post.postType}>
          {post.postType === "REVIEW" ? "Đánh giá" : post.postType === "SHARE" ? "Chia sẻ"
            // PB-48 AC2: a Fanpage promotion is labelled as advertising so it is never read as a customer review.
            // PB-48 AC3: an ended promotion says so instead of looking like a running offer.
            : post.postType === "PROMOTION" ? `Quảng bá của Fanpage${post.promotion?.status === "EXPIRED" ? " · Đã kết thúc" : post.promotion?.status === "SCHEDULED" ? " · Sắp diễn ra" : ""}` : ""}
          {post.postType === "REVIEW" && post.score ? ` ${"★".repeat(post.score)}${"☆".repeat(5 - post.score)}` : ""}
          {post.location && (post.placeId
            ? <> · 📍 <Link className="underline" href={`/places/${encodeURIComponent(post.placeId)}`}>{post.location}</Link></>
            : <> · 📍 {post.location}</>)}
        </p>
      )}
      {post.postType === "REVIEW" && (
        <ReviewCommunityRating
          reviewId={post.id}
          authorScore={post.score}
          placeId={post.placeId}
          placeName={place?.name || post.location}
          placeScore={typeof place?.rating === "number" ? place.rating : null}
          placeReviewCount={place?.reviewCount}
          own={own}
          authenticated={isAuthenticated}
          canRate={access.canRate}
          placeClosed={isPlaceClosed}
        />
      )}
      <PostEngagement
        post={post}
        canComment={access.canComment}
        authenticated={isAuthenticated}
        onOpenComments={openComments}
        onSubmitComment={(text) => runAction("comment", () => addComment(post.id, text))}
      />
      <div className="post-actions-footer">
        <div
          ref={reactionRef}
          className={`post-reaction-control ${access.canReact && picker && !dismissed ? "touch-open" : ""} ${dismissed || !access.canReact ? "picker-dismissed" : ""}`}
          onPointerEnter={(e) => {
            if (!access.canReact) return;
            if (e.pointerType !== "touch") {
              setDismissed(false);
              setPicker(true);
            }
          }}
          onPointerLeave={(e) => {
            if (e.pointerType !== "touch") setPicker(false);
          }}
          onFocus={(e) => {
            if (!access.canReact) return;
            if (!e.currentTarget.contains(e.relatedTarget)) {
              setDismissed(false);
              setPicker(true);
            }
          }}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setPicker(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setDismissed(true);
              setPicker(false);
              likeRef.current?.focus();
            }
          }}
        >
          <Button
            ref={likeRef}
            variant="ghost"
            className={`action-btn like-btn ${selected ? "liked" : ""}`}
            data-testid="post-react"
            id={`likeBtn${post.id}`}
            data-reaction={post.reaction || ""}
            data-likes={post.likes}
            disabled={!!pending || !access.canReact}
            aria-pressed={!!selected}
            aria-expanded={access.canReact && picker && !dismissed}
            aria-label={
              !access.canReact
                ? "Reactions disabled for this post"
                : selected
                  ? `${selected[2]} reaction selected. Click to remove`
                  : "React to post. Focus or hover for reactions"
            }
            onClick={(e) => {
              if (!access.canReact) return;
              if ((e.nativeEvent as PointerEvent).pointerType === "touch") {
                setDismissed(false);
                setPicker(true);
                return;
              }
              react(post.reaction || "love");
            }}
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={selected?.[0] || "none"}
                className="selected-reaction"
                initial={{ scale: 0.4 }}
                animate={{ scale: 1 }}
                exit={{ scale: 0.4 }}
                transition={{ type: "spring", stiffness: 500, damping: 18 }}
              >
                {selected?.[1] || <Heart className="action-svg heart-svg" />}
              </motion.span>
            </AnimatePresence>
            <span className="btn-text">React</span>
          </Button>
          <AnimatePresence>
            {access.canReact && picker && !dismissed && (
              <motion.div
                role="group"
                aria-label={`React to ${access.displayAuthor}'s post`}
                className="post-reaction-picker motion-picker"
                initial={{ opacity: 0, y: 8, scale: 0.94 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 6 }}
                transition={{ duration: 0.14 }}
              >
                {reactions.map(([key, emoji, label], i) => (
                  <motion.div
                    key={key}
                    initial={{ y: 6, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    transition={{ delay: i * 0.025 }}
                  >
                    <Button
                      variant="ghost"
                      className="reaction-option"
                      aria-label={label}
                      data-reaction={key}
                      disabled={!!pending}
                      aria-pressed={post.reaction === key}
                      onClick={() => react(key)}
                    >
                      {emoji}
                    </Button>
                  </motion.div>
                ))}
              </motion.div>
            )}
          </AnimatePresence>
          <AnimatePresence>
            {selected && floatKey > 0 && (
              <motion.span
                key={floatKey}
                aria-hidden
                className="reaction-floater"
                initial={{ opacity: 1, y: 0, scale: 0.7 }}
                animate={{ opacity: 0, y: -65, scale: 1.3 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.65 }}
              >
                {selected[1]}
              </motion.span>
            )}
          </AnimatePresence>
        </div>
        <Button
          ref={commentTriggerRef}
          variant="ghost"
          className="action-btn comment-btn"
          data-testid="post-comment-trigger"
          aria-expanded={dialog === "comments"}
          aria-label="Comment"
          disabled={!!pending || access.ownerState}
          onClick={() => openComments()}
        >
          <MessageCircle className="action-svg" />
          <span className="btn-text">
            Comment{(post.commentCount ?? post.comments.length) ? ` (${post.commentCount ?? post.comments.length})` : ""}
          </span>
        </Button>
        <Popover
          open={shareOpen}
          onOpenChange={(open) => {
            if (pendingRef.current || !access.canShare) return;
            setShareOpen(open);
            if (!open) setShareRecipients([]);
          }}
        >
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              className="action-btn share-post-trigger"
              data-testid="share-post-trigger"
              aria-label="Share"
              disabled={!!pending || !access.canShare}
            >
              <Share2 className="action-svg" aria-hidden="true" />
              <span className="btn-text">Share</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent
            className="share-post-popover"
            aria-label="Share post"
            align="end"
          >
            <div className="share-post-heading">
              <strong>Share this post</strong>
              <p>Choose one or more friends.</p>
            </div>
            {friends.length ? (
              <form className="share-post-form" onSubmit={submitShare}>
                <div className="share-recipient-list">
                  {friends.map((friend) => (
                    <label className="share-recipient" key={friend}>
                      <input
                        type="checkbox"
                        data-share-recipient={friend}
                        aria-label={`Share with ${people.find((person) => person.id === friend)?.name || friend}`}
                        disabled={!!pending}
                        checked={shareRecipients.includes(friend)}
                        onChange={(event) =>
                          setShareRecipients((current) =>
                            event.target.checked
                              ? [...current, friend]
                              : current.filter((name) => name !== friend),
                          )
                        }
                      />
                      <span>{people.find((person) => person.id === friend)?.name || friend}</span>
                    </label>
                  ))}
                </div>
                <div className="share-post-actions">
                  <Button
                    type="button"
                    variant="ghost"
                    data-testid="share-post-cancel"
                    disabled={!!pending}
                    onClick={() => {
                      setShareRecipients([]);
                      setShareOpen(false);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    ref={shareSubmitRef}
                    type="submit"
                    data-testid="share-post-submit"
                    disabled={!!pending || !shareRecipients.length}
                  >
                    <Send aria-hidden="true" />
                    Share
                  </Button>
                </div>
              </form>
            ) : (
              <p className="share-recipient-empty">No friends to share with yet.</p>
            )}
          </PopoverContent>
        </Popover>
        <Button
          type="button"
          variant="ghost"
          className={`action-btn save-btn${isSaved ? " saved" : ""}`}
          data-testid="post-save-btn"
          data-saved={isSaved ? "true" : "false"}
          aria-pressed={isSaved}
          aria-label={isSaved ? "Bỏ lưu bài viết" : "Lưu bài viết"}
          disabled={!!pending || !access.canSave}
          onClick={() => void handleToggleSave()}
        >
          <Bookmark className="action-svg" aria-hidden="true" fill={isSaved ? "currentColor" : "none"} />
          <span className="btn-text">
            {pending === "save"
              ? isSaved ? "Đang bỏ lưu…" : "Đang lưu…"
              : isSaved ? "Đã lưu" : "Lưu"}
          </span>
        </Button>
      </div>
      {actionError && dialog === null && (
        <p
          role="alert"
          className="post-action-error mt-2 text-sm text-destructive"
          data-testid="post-action-error"
          data-error-code={actionErrorCode || undefined}
        >
          {actionError}
        </p>
      )}
      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (pendingRef.current) return;
          if (!open) {
            closingDialog.current = dialog;
            setDialog(null);
          }
        }}
      >
        <DialogContent
          className={`platform-dialog${dialog === "comments" ? " comments-dialog" : ""}`}
          data-testid={dialog === "comments" ? "comment-dialog" : undefined}
          style={
            dialog === "comments"
              ? {
                  width: "min(560px, calc(100vw - 32px))",
                  maxHeight: "calc(100dvh - 32px)",
                  overflow: "hidden",
                  display: "flex",
                  flexDirection: "column",
                }
              : undefined
          }
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const closing = closingDialog.current;
            closingDialog.current = null;
            if (closing === "comments" && commentTriggerRef.current?.isConnected) {
              commentTriggerRef.current.focus({ preventScroll: true });
            } else if (deleting.current) {
              deleting.current = false;
              requestAnimationFrame(() =>
                document.getElementById("mainContent")?.focus({
                  preventScroll: true,
                }),
              );
            } else if (moreRef.current?.isConnected) {
              moreRef.current.focus({ preventScroll: true });
            } else {
              document.getElementById("mainContent")?.focus({
                preventScroll: true,
              });
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {dialog === "comments"
                ? "Comments"
                : dialog === "copy"
                ? "Copy post link"
                : dialog === "delete"
                  ? "Delete post?"
                  : dialog === "edit"
                    ? "Edit post"
                    : dialog === "visibility"
                      ? "Đổi quyền hiển thị"
                      : "Report post"}
            </DialogTitle>
            <DialogDescription className="sr-only">
              {dialog === "comments"
                ? `Comments on ${post.author}'s post.`
                : dialog === "visibility"
                  ? "Cập nhật quyền hiển thị một chiều từ Bạn bè sang Công khai."
                  : "Review this post action before submitting."}
            </DialogDescription>
          </DialogHeader>
          {actionError && (
            <div role="alert" data-error-code={actionErrorCode || undefined} className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
              <p>{actionError}</p>
              {dialog === "comments" && failedSend && actionErrorCode !== "COMMENT_OUTCOME_UNKNOWN" && failedSend.editId === editingComment && failedSend.parentId === (editingComment ? undefined : replyTarget?.id) && (
                <Button disabled={!!pending} onClick={() => void sendComment(failedSend)}>Thử lại</Button>
              )}
            </div>
          )}
          {dialog === "comments" ? (
            <>
              {branches.root?.loading && <p role="status">Đang tải bình luận…</p>}
              <label className="comment-sort-label">
                Sắp xếp bình luận
                <select
                  className="comment-sort"
                  data-testid="comment-sort"
                  aria-label="Sort comments"
                  value={commentSort}
                  onChange={(event) =>
                    setCommentSort(
                      event.target.value as "newest" | "oldest",
                    )
                  }
                >
                  <option value="newest">Mới nhất</option>
                  <option value="oldest">Cũ nhất</option>
                </select>
              </label>
              {branches.root && !branches.root.last && (
                <p className="m-0 text-xs text-muted-foreground">Chỉ sắp xếp các bình luận đã tải.</p>
              )}
              <div
                className="comments-list"
                data-testid="comment-list"
                style={{ overflowY: "auto", flex: "1 1 auto", minHeight: 0 }}
              >
                {branches.root?.loaded && !branches.root.error && !branches.root.loading && orderedComments.length === 0 && (
                  <p className="comment-empty">Chưa có bình luận nào. Hãy mở lời trước!</p>
                )}
                {orderedComments.map(({ comment: item }) => renderComment(item))}
                {branches.root?.error && !branches.root.loading && (
                  <div role="alert" className="flex flex-wrap items-center gap-2 text-sm" data-testid="comment-list-error">
                    <span>Không tải được bình luận. Các bình luận đã tải vẫn được giữ.</span>
                    <Button type="button" onClick={() => void loadBranch("root")}>Thử lại</Button>
                  </div>
                )}
                {branches.root?.loaded && !branches.root.last && !branches.root.loading && !branches.root.error && (
                  <Button type="button" variant="ghost" data-testid="comment-load-more" onClick={() => void loadBranch("root")}>
                    Xem thêm bình luận
                  </Button>
                )}
              </div>
              {replyTarget && <div className="comment-reply-context" id={`reply-context-${post.id}`} aria-live="polite">
                <span>Replying to <strong>{replyTarget.author}</strong></span>
                <Button disabled={!!pending} type="button" variant="ghost" aria-label="Cancel reply"
                  onClick={() => { setReplyTo(null); commentInputRef.current?.focus(); }}>Cancel</Button>
              </div>}
              {editingComment && <div className="comment-reply-context" aria-live="polite">
                <span>Editing your comment</span>
                <Button disabled={!!pending} type="button" variant="ghost" onClick={() => { setEditingComment(null); setComment(""); commentInputRef.current?.focus(); }}>Cancel edit</Button>
              </div>}
              {!access.canComment && (
                <p role="status" data-testid="comment-readonly-notice" className="text-xs text-muted-foreground">
                  {access.readOnlyReason || "Không thể gửi bình luận mới cho bài viết này."}
                </p>
              )}
              <form
                className="comment-input-wrap"
                onSubmit={(event) => {
                  if (!access.canComment) { event.preventDefault(); return; }
                  void submitComment(event);
                }}
              >
                <Input
                  ref={commentInputRef}
                  className="comment-input"
                  aria-label={editingComment ? "Edit comment" : replyTarget ? `Reply to ${replyTarget.author}` : "Write a comment"}
                  aria-describedby={replyTarget ? `reply-context-${post.id}` : undefined}
                  placeholder={!access.canComment ? "Bình luận đã bị khóa (chỉ đọc)" : replyTarget ? `Reply to ${replyTarget.author}...` : "Write a comment..."}
                  maxLength={2000}
                  value={comment}
                  disabled={!!pending || !access.canComment}
                  onChange={(event) => {
                    setComment(event.target.value);
                    setFailedSend(null);
                  }}
                />
                <Button
                  className="comment-send-btn"
                  type="submit"
                  disabled={!!pending || !access.canComment || !comment.trim()}
                >
                  {editingComment ? "Save" : "Post"}
                </Button>
              </form>
            </>
          ) : dialog === "edit" ? (
            <form className="grid gap-4" onSubmit={async (event) => {
              event.preventDefault();
              if (await runAction("edit", () => editPost(post.id, editText, { postType: post.postType, version: post.version }))) { setDialog(null); setToast("Post updated"); }
            }}>
              <Textarea disabled={!!pending} aria-label="Edit post text" value={editText} maxLength={10000}
                onChange={(event) => setEditText(event.target.value)} autoFocus />
              <div className="flex justify-end gap-2">
                <Button disabled={!!pending} type="button" variant="outline" onClick={() => setDialog(null)}>Cancel</Button>
                <Button type="submit" data-testid="save-post-edit" disabled={!!pending || (post.postType ? !editText.trim() : (!editText.trim() && !post.media?.length))}>Save changes</Button>
              </div>
            </form>
          ) : dialog === "visibility" ? (
            <form
              className="grid gap-4"
              onSubmit={async (event) => {
                event.preventDefault();
                if (await runAction("visibility", () => updatePostVisibility(post.id, visibilityChoice, post.version))) {
                  setDialog(null);
                  setToast(`Đã cập nhật quyền hiển thị: ${visibilityLabel(visibilityChoice)}.`, true);
                }
              }}
            >
              <p className="text-sm text-muted-foreground">
                Quyền hiện tại: <strong>{visibilityLabel(post.audience)}</strong>. Sau khi xuất bản chỉ hỗ trợ mở rộng từ Bạn bè sang Công khai; không thể chuyển từ Công khai về Bạn bè.
              </p>
              <div role="radiogroup" aria-label="Chọn quyền hiển thị" data-testid="visibility-options" className="grid gap-2">
                {([
                  ["PUBLIC", "Công khai", "Mọi người đều có thể xem bài viết này."],
                  ["FRIENDS", "Bạn bè", "Chỉ bạn bè và tác giả có thể xem đầy đủ bài viết này."],
                ] as const).map(([value, label, description]) => (
                  <label
                    key={value}
                    className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border p-2.5 text-sm"
                  >
                    <input
                      type="radio"
                      name="post-visibility"
                      value={value}
                      data-visibility-option={value}
                      disabled={!!pending}
                      checked={visibilityChoice === value}
                      onChange={() => setVisibilityChoice(value)}
                      className="mt-1"
                    />
                    <span className="grid gap-0.5">
                      <strong>{label}</strong>
                      <span className="text-xs text-muted-foreground">{description}</span>
                    </span>
                  </label>
                ))}
              </div>
              <div className="flex justify-end gap-2">
                <Button disabled={!!pending} type="button" variant="outline" onClick={() => setDialog(null)}>
                  Hủy
                </Button>
                <Button type="submit" data-testid="save-visibility" disabled={!!pending}>
                  {pending === "visibility" ? "Đang lưu…" : "Lưu quyền hiển thị"}
                </Button>
              </div>
            </form>
          ) : dialog === "delete" ? (
            <div className="grid gap-4">
              <p>This post and its attached media will be removed.</p>
              <div className="flex justify-end gap-2">
                <Button disabled={!!pending} variant="outline" onClick={() => setDialog(null)}>
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  data-testid="delete-post-confirm"
                  disabled={!!pending}
                  onClick={async () => {
                    if (!await runAction("delete", () => deletePost(post.id))) return;
                    deleting.current = true;
                    setDialog(null);
                    setToast("Post deleted");
                    requestAnimationFrame(() =>
                      document.getElementById("mainContent")?.focus({
                        preventScroll: true,
                      }),
                    );
                  }}
                >
                  Delete Post
                </Button>
              </div>
            </div>
          ) : dialog === "copy" ? (
            <>
              <p>Copy this link to open the post directly.</p>
              <Input
                aria-label="Post link"
                readOnly
                value={
                  typeof location === "undefined"
                    ? ""
                    : `${location.origin}/post/${post.id}`
                }
              />
            </>
          ) : (
            <form
              className="grid gap-4"
              onSubmit={async (e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                const reason = String(data.get("reason"));
                if (!reason) return;
                if (!await runAction("report", () => reportPost(post.id, reason, String(data.get("details") ?? "").trim().slice(0, 500)))) return;
                setDialog(null);
                setToast?.("Đã gửi báo cáo. Cảm ơn bạn.", true);
              }}
            >
              <p>
                Send this report to the moderation team.
              </p>
              <label>
                Reason
                <select name="reason" required disabled={!!pending}>
                  <option value="">Select a reason</option>
                  <option value="SPAM">Spam</option>
                  <option value="HARASSMENT">Harassment</option>
                  <option value="HATE_SPEECH">Hate speech</option>
                  <option value="NUDITY">Nudity</option>
                  <option value="VIOLENCE">Violence</option>
                  <option value="MISINFORMATION">Misinformation</option>
                  <option value="OTHER">Other</option>
                </select>
              </label>
              <label>
                More details
                <textarea
                  name="details"
                  maxLength={500}
                  disabled={!!pending}
                  placeholder="Optional context"
                />
              </label>
              <Button type="submit" disabled={!!pending} className="primary-btn">
                Submit report
              </Button>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </article>
  );
}
