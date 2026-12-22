"use client";
import Link from "next/link";
import { memo, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Bookmark, Heart, ImagePlus, Lock, MapPin, MessageCircle, MoreHorizontal, Send, Share2, Star, X } from "lucide-react";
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
import type { ApiError } from "@/lib/api-client";
import { assetUrl } from "@/lib/adapters";

const useSafeMemo: typeof useMemo =
  typeof useMemo === "function" ? useMemo : ((factory) => factory());
import { DEFAULT_LOCALE, resolveLocaleTools, translate, type CopyKey, type Locale } from "@/lib/i18n";
import { userSafeError } from "@/lib/ui-error";
import { SecureImage, SecureVideo } from "./secure-media";
import { ReviewCommunityRating } from "./review-community-rating";
import { FanpageRepliesList } from "./fanpage-review-replies";
import { DeepReviewSection } from "./deep-review-section";
import { ExpandableText, PlacePhotoFallback, PostEngagement } from "./post-card-engagement";
import { isPlaceInteractionClosed } from "@/lib/place-contract";
import {
  MAX_POST_MEDIA,
  MAX_TYPED_POST_EDITS,
  buildReviewPatchBody,
  buildSharePatchBody,
  canLegacyEditPost,
  canUpgradeVisibility,
  createIdempotencyKey,
  extractMediaIdFromUrl,
  getTypedEditEligibility,
  mapTypedPostError,
  type DeepReviewDraftRow,
  type ReviewAttributeAnswer,
} from "@/lib/place-post-contract";
import { mapRelationshipError, type RelationshipActionContext } from "@/lib/social-relationship-contract";
import { canSavePost, mapSavedError } from "@/lib/saved-contract";

type EditableMediaItem = {
  id: string;
  url: string;
  name: string;
  type: "image" | "video" | "document";
  mediaId: string | null;
  file?: File;
};

const reactions = [
  ["like", "👍", "Like"],
  ["love", "❤️", "Love"],
  ["haha", "😂", "Haha"],
  ["sad", "😢", "Sad"],
  ["wow", "😮", "Wow"],
  ["angry", "😡", "Angry"],
];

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

const AVATAR_TONES = ["#4F4685", "#383D5B", "#274B6E", "#646982"] as const;

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function monogramDataUrl(name: string): string {
  const safeName = name.trim() || "?";
  const initials = initialsOf(safeName).replace(/[<>&"']/g, "") || "?";
  let hash = 0;
  for (let i = 0; i < safeName.length; i++) {
    hash = (hash * 31 + safeName.charCodeAt(i)) >>> 0;
  }
  const bg = AVATAR_TONES[hash % AVATAR_TONES.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" rx="40" fill="${bg}"/><text x="50%" y="52%" dominant-baseline="central" text-anchor="middle" fill="#ffffff" font-family="system-ui,-apple-system,sans-serif" font-size="30" font-weight="700">${initials}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function isBlankPlaceholderAvatar(raw?: string | null): boolean {
  const value = raw?.trim() ?? "";
  return (
    !value ||
    value.includes("share_avatar_circle.png") ||
    value.startsWith("http://fixture/") ||
    /\/media\/avatar\.png(?:$|[?#])/i.test(value)
  );
}

function resolveAvatarSrc(rawAvatar: string | undefined | null, displayName: string): string {
  if (isBlankPlaceholderAvatar(rawAvatar)) return monogramDataUrl(displayName);
  const resolved = typeof assetUrl === "function" ? assetUrl(rawAvatar ?? undefined) : rawAvatar ?? "";
  return isBlankPlaceholderAvatar(resolved) ? monogramDataUrl(displayName) : resolved;
}

function PostVideo({
  media,
  layoutId,
}: {
  media: Attachment;
  layoutId: string;
}) {
  const social = useSocial();
  const { locale } = safeLocale(social);
  const { setPreview } = social;
  const videoRef = useRef<HTMLVideoElement>(null),
    [failed, setFailed] = useState(false);
  useEffect(() => {
    const video = videoRef.current;
    return () => video?.pause();
  }, []);
  return (
    <motion.div layoutId={layoutId} className="post-media post-video rounded-2xl overflow-hidden">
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
        aria-label={locale === "en" ? `Open ${media.name}` : `Mở ${media.name}`}
      >
        {locale === "en" ? "Open video preview" : "Mở xem trước video"}
      </Button>
      {failed && (
        <p className="media-error">
          {locale === "en"
            ? "This video format cannot be played in this browser. Try MP4 or WebM."
            : "Trình duyệt không phát được định dạng video này. Hãy thử MP4 hoặc WebM."}
        </p>
      )}
    </motion.div>
  );
}

function PostCardImpl({
  post,
  inFeed = false,
  isActive = false,
  onFocusPlace,
}: {
  post: Post;
  inFeed?: boolean;
  isActive?: boolean;
  onFocusPlace?: (placeId: string | null) => void;
}) {
  const social = useSocial();
  const { locale, t } = safeLocale(social);
  const {
    people,
    self,
    reactToPost,
    setPreview,
    saved,
    toggleSave,
    setToast,
    deletePost,
    friends,
    sharePost,
    editPost,
    editComment,
    deleteComment,
    reportPost,
    reportTarget,
    addComment,
    loadComments,
    upgradePostVisibility,
    fanpageProfiles,
    ensureFanpageProfile,
  } = social;

  const own = !!self.id && post.authorId === self.id;
  const fanpageId = post.pageId || undefined;
  const fanpageProfile = fanpageId ? fanpageProfiles?.[fanpageId] : undefined;
  useEffect(() => {
    if (fanpageId && !fanpageProfile && typeof ensureFanpageProfile === "function") {
      void ensureFanpageProfile(fanpageId).catch(() => null);
    }
  }, [fanpageId, fanpageProfile, ensureFanpageProfile]);
  const person = own ? self : people.find((p) => p.id === post.authorId);
  const isReview = post.postType === "REVIEW";
  const isTypedPost = post.postType === "SHARE" || post.postType === "REVIEW";
  const variant = isReview ? "REVIEW" : "SHARE";
  const place = post.placeId ? social.placesById?.[post.placeId] : undefined;
  const placeInteractionClosed = isPlaceInteractionClosed(place);
  // AC2: Backend `permissions` are authoritative — a denied capability is never offered.
  const canViewAuthor = post.permissions?.canViewAuthor !== false;
  const canReact = !placeInteractionClosed && post.permissions?.canReact !== false;
  const canComment = !placeInteractionClosed && post.permissions?.canComment !== false;
  const canRate = !placeInteractionClosed && post.permissions?.canRate !== false;
  const isAuthenticated = Boolean(social.session || social.self?.id);
  const savedList = Array.isArray(saved) ? saved : [];
  const isSaved = savedList.includes(post.id);
  const saveEligibility = canSavePost({
    authenticated: isAuthenticated,
    isSaved,
    placeClosed: placeInteractionClosed,
  });
  const [busyActions, setBusyActions] = useState<Record<string, boolean>>({});
  const busyRef = useRef<Record<string, boolean>>({});
  const isBusy = (key: string) => Boolean(busyActions[key]);
  const setActionBusy = (key: string, value: boolean) => {
    if (value) busyRef.current[key] = true;
    else delete busyRef.current[key];
    setBusyActions((current) => {
      if (Boolean(current[key]) === value) return current;
      const next = { ...current };
      if (value) next[key] = true;
      else delete next[key];
      return next;
    });
  };
  const [actionError, setActionError] = useState("");
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    };
  }, []);

  const defaultActionFallback =
    locale === "en"
      ? "Could not complete this action. Please try again."
      : "Thao tác không thực hiện được. Vui lòng thử lại.";

  async function runAction(
    key: string,
    action: () => Promise<unknown>,
    context?: RelationshipActionContext,
  ): Promise<boolean> {
    if (busyRef.current[key]) return false;
    setActionBusy(key, true);
    setActionError("");
    try {
      return (await action()) !== false;
    } catch (cause) {
      if (key === "save") {
        if ((cause as ApiError)?.code === "PLACE_CLOSED" && post.placeId && typeof social.refreshPlaceSummary === "function") {
          void social.refreshPlaceSummary(post.placeId).catch(() => null);
        }
        const saveMsg = mapSavedError(cause, locale);
        setToast(saveMsg, true);
        return false;
      }
      if ((cause as ApiError)?.code === "PLACE_CLOSED") {
        const closedMsg = mapTypedPostError(cause, context === "interact" ? "interact" : "edit", locale);
        if (post.placeId && typeof social.refreshPlaceSummary === "function") {
          void social.refreshPlaceSummary(post.placeId).catch(() => null);
        }
        setActionError(closedMsg);
        if (!dialogOpen) setToast(closedMsg, true);
        return false;
      }
      const rawMessage = context
        ? mapRelationshipError(cause, context, locale)
        : cause instanceof Error && cause.message.trim()
          ? cause.message
          : defaultActionFallback;
      const message =
        typeof userSafeError === "function"
          ? userSafeError(context ? rawMessage : cause, defaultActionFallback, locale)
          : rawMessage;
      setActionError(message);
      // The open dialog shows the error itself; a toast on top would repeat it and cover its buttons.
      if (!dialogOpen) setToast(message, true);
      return false;
    } finally {
      setActionBusy(key, false);
    }
  }

  async function handleToggleSave() {
    if (!saveEligibility.allowed || typeof toggleSave !== "function") return;
    const wasSaved = savedList.includes(post.id);
    let nextSaved = !wasSaved;
    const ok = await runAction("save", async () => {
      const res = await toggleSave(post.id);
      if (res && typeof res === "object" && "saved" in res && typeof (res as { saved?: unknown }).saved === "boolean") {
        nextSaved = (res as { saved: boolean }).saved;
      }
      return true;
    });
    if (!ok) return;
    setToast(nextSaved ? t("saved.toastAdded") : t("saved.toastRemoved"));
  }

  const upgradeKey = useRef<{ scope: string; key: string } | null>(null);
  const canUpgrade = own && !placeInteractionClosed && canUpgradeVisibility(post, place?.businessStatus ?? null);
  const canEdit = own && canLegacyEditPost(post);
  const typedEditEligibility = isTypedPost
    ? getTypedEditEligibility(post, place?.businessStatus ?? null, place?.recordStatus ?? null)
    : null;
  const showTypedEdit = Boolean(
    own && isTypedPost && (!post.publishStatus || post.publishStatus === "PUBLISHED"),
  );

  async function upgradeVisibility() {
    if (busyRef.current.visibility) return;
    if (typeof post.version !== "number" || !Number.isSafeInteger(post.version) || post.version < 1) return;
    const expectedVersion = post.version;
    const scope = `${post.id}:${expectedVersion}`;
    if (upgradeKey.current?.scope !== scope) upgradeKey.current = { scope, key: createIdempotencyKey() };
    setActionBusy("visibility", true);
    try {
      await upgradePostVisibility(post.id, expectedVersion, upgradeKey.current.key);
      upgradeKey.current = null;
      setToast(
        locale === "en"
          ? "Post visibility upgraded to Public."
          : "Bài viết đã được chuyển sang Công khai.",
      );
    } catch (cause) {
      if ((cause as ApiError).code === "IDEMPOTENCY_KEY_REUSED") upgradeKey.current = null;
      if ((cause as ApiError).code === "PLACE_CLOSED" && post.placeId && typeof social.refreshPlaceSummary === "function") {
        void social.refreshPlaceSummary(post.placeId).catch(() => null);
      }
      setToast(mapTypedPostError(cause, "visibility", locale), true);
    } finally {
      setActionBusy("visibility", false);
    }
  }

  const moreRef = useRef<HTMLButtonElement>(null),
    commentTriggerRef = useRef<HTMLButtonElement>(null),
    shareSubmitRef = useRef<HTMLButtonElement>(null),
    closingDialog = useRef<"comments" | "copy" | "delete" | "report" | "report-comment" | "edit" | null>(null),
    deleting = useRef(false);
  const [comment, setComment] = useState("");
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [editingComment, setEditingComment] = useState<string | null>(null);
  const [deletingComment, setDeletingComment] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [editHydrating, setEditHydrating] = useState(false);
  const [editInitialText, setEditInitialText] = useState("");
  const [editInitialMediaIds, setEditInitialMediaIds] = useState<string[]>([]);
  const [editInitialExternalUrls, setEditInitialExternalUrls] = useState<string[]>([]);
  const [editMedia, setEditMedia] = useState<EditableMediaItem[]>([]);
  const [editInitialScore, setEditInitialScore] = useState(5);
  const [editScore, setEditScore] = useState<number | null>(5);
  const [editInitialAttributes, setEditInitialAttributes] = useState<ReviewAttributeAnswer[]>([]);
  const [editAttributes, setEditAttributes] = useState<DeepReviewDraftRow[]>([]);
  const [editCategoryId, setEditCategoryId] = useState<string | null>(null);
  const [editExpectedVersion, setEditExpectedVersion] = useState(1);
  const [editCountSnapshot, setEditCountSnapshot] = useState(0);
  const [editError, setEditError] = useState("");
  const editIdemRef = useRef<{ signature: string; key: string } | null>(null);
  const editMediaSeqRef = useRef(0);
  const editMediaInputRef = useRef<HTMLInputElement>(null);

  function seedEditDraft(source: Post, categoryId: string | null) {
    setEditText(source.text || "");
    setEditInitialText(source.text || "");
    setEditExpectedVersion(typeof source.version === "number" && source.version >= 1 ? source.version : 1);
    setEditCountSnapshot(typeof source.editCount === "number" && source.editCount >= 0 ? source.editCount : 0);
    setEditCategoryId(categoryId);
    const items: EditableMediaItem[] = (source.media ?? []).map((media, idx) => ({
      id: `existing-${idx}-${media.url}`,
      url: media.url,
      name: media.name,
      type: media.type,
      mediaId: media.mediaId ?? extractMediaIdFromUrl(media.url),
    }));
    setEditMedia(items);
    setEditInitialMediaIds(items.map(item => item.mediaId).filter((id): id is string => Boolean(id)));
    setEditInitialExternalUrls(items.filter(item => !item.mediaId).map(item => item.url));
    const score = typeof source.authorScore === "number" ? source.authorScore : 5;
    setEditInitialScore(score);
    setEditScore(score);
    const attrs = Array.isArray(source.reviewAttributes)
      ? source.reviewAttributes.map(item => ({ attributeId: item.attributeId, score: item.score }))
      : [];
    setEditInitialAttributes(attrs);
    setEditAttributes(attrs.map(item => ({ attributeId: item.attributeId, score: item.score })));
  }

  async function openEditDialog() {
    setActionError("");
    setEditError("");
    editIdemRef.current = null;
    if (!isTypedPost) {
      setEditText(post.text);
      openDialog("edit");
      return;
    }
    seedEditDraft(post, place?.primaryCategoryId ?? null);
    openDialog("edit");
    const needsPostHydration =
      post.publishStatus === undefined ||
      post.editCount === undefined ||
      post.version === undefined ||
      (isReview && post.reviewAttributes === undefined);
    const needsPlaceHydration = Boolean(isReview && post.placeId && !place?.primaryCategoryId);
    const canHydratePost = needsPostHydration && typeof social.loadPost === "function";
    const canHydratePlace = needsPlaceHydration && typeof social.refreshPlaceSummary === "function";
    if (!canHydratePost && !canHydratePlace) return;
    setEditHydrating(true);
    try {
      const [hydratedPost, hydratedPlace] = await Promise.all([
        canHydratePost ? social.loadPost(post.id).catch(() => null) : Promise.resolve(null),
        canHydratePlace && post.placeId ? social.refreshPlaceSummary!(post.placeId).catch(() => null) : Promise.resolve(null),
      ]);
      const resolvedPost = hydratedPost ?? post;
      if (resolvedPost.publishStatus !== undefined && resolvedPost.publishStatus !== "PUBLISHED") {
        setDialogOpen(false);
        setDialogKind(null);
        setToast(mapTypedPostError(new Error(""), "edit", locale), true);
        return;
      }
      seedEditDraft(resolvedPost, hydratedPlace?.primaryCategoryId ?? place?.primaryCategoryId ?? null);
    } finally {
      setEditHydrating(false);
    }
  }

  async function submitTypedEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busyRef.current.edit || editHydrating) return;
    setEditError("");
    setActionBusy("edit", true);
    try {
      if (post.postType === "SHARE") {
        const previewMediaIds = editMedia
          .map((item, idx) => item.mediaId ?? (item.file ? `__pending_${idx}__` : null))
          .filter((id): id is string => Boolean(id));
        const previewExternalUrls = editMedia.filter((item) => !item.mediaId && !item.file).map((item) => item.url);
        const precheck = buildSharePatchBody({
          expectedVersion: editExpectedVersion,
          initialContent: editInitialText,
          nextContent: editText,
          initialMediaIds: editInitialMediaIds,
          nextMediaIds: previewMediaIds,
          initialExternalUrls: editInitialExternalUrls,
          nextExternalUrls: previewExternalUrls,
        });
        if (precheck.error) {
          setEditError(precheck.error);
          return;
        }
        if (!precheck.body) {
          closeDialog();
          setToast(t("post.editNoChanges"));
          return;
        }

        const resolvedMedia: EditableMediaItem[] = [];
        for (const item of editMedia) {
          if (item.file && !item.mediaId && typeof social.uploadMedia === "function") {
            const uploaded = await social.uploadMedia(item.file, "POST");
            resolvedMedia.push({
              ...item,
              url: uploaded.url,
              mediaId: uploaded.mediaId ?? extractMediaIdFromUrl(uploaded.url),
              file: undefined,
            });
          } else {
            resolvedMedia.push(item);
          }
        }
        setEditMedia(resolvedMedia);
        const nextMediaIds = resolvedMedia.map(item => item.mediaId).filter((id): id is string => Boolean(id));
        const nextExternalUrls = resolvedMedia.filter(item => !item.mediaId).map(item => item.url);
        const built = buildSharePatchBody({
          expectedVersion: editExpectedVersion,
          initialContent: editInitialText,
          nextContent: editText,
          initialMediaIds: editInitialMediaIds,
          nextMediaIds,
          initialExternalUrls: editInitialExternalUrls,
          nextExternalUrls,
        });
        if (built.error) {
          setEditError(built.error);
          return;
        }
        if (!built.body) {
          closeDialog();
          setToast(t("post.editNoChanges"));
          return;
        }
        const signature = JSON.stringify(built.body);
        if (editIdemRef.current?.signature !== signature) {
          editIdemRef.current = { signature, key: createIdempotencyKey() };
        }
        await social.editSharePost?.(post.id, built.body, editIdemRef.current.key);
        editIdemRef.current = null;
        closeDialog();
        setToast(t("post.editUpdatedToast"));
        return;
      }

      const built = buildReviewPatchBody({
        expectedVersion: editExpectedVersion,
        initialContent: editInitialText,
        nextContent: editText,
        initialAuthorScore: editInitialScore,
        nextAuthorScore: editScore,
        initialAttributes: editInitialAttributes,
        nextAttributes: editAttributes,
        categoryId: editCategoryId,
      });
      if (built.error) {
        setEditError(built.error);
        return;
      }
      if (!built.body) {
        closeDialog();
        setToast(t("post.editNoChanges"));
        return;
      }
      const signature = JSON.stringify(built.body);
      if (editIdemRef.current?.signature !== signature) {
        editIdemRef.current = { signature, key: createIdempotencyKey() };
      }
      await social.editReviewPost?.(post.id, built.body, editIdemRef.current.key);
      editIdemRef.current = null;
      closeDialog();
      setToast(t("post.editUpdatedToast"));
    } catch (cause) {
      const apiErr = cause as ApiError;
      if (apiErr?.code === "IDEMPOTENCY_KEY_REUSED") editIdemRef.current = null;
      if (typeof apiErr?.details?.currentVersion === "number") {
        setEditExpectedVersion(apiErr.details.currentVersion);
      }
      if (typeof apiErr?.details?.editCount === "number") {
        setEditCountSnapshot(apiErr.details.editCount);
      }
      setEditError(mapTypedPostError(cause, "edit", locale));
    } finally {
      setActionBusy("edit", false);
    }
  }
  const commentInputRef = useRef<HTMLInputElement>(null);
  const commentDeleteTrigger = useRef<HTMLButtonElement>(null);
  const replyTarget = post.comments.find((item) => item.id === replyTo);
  const [commentSort, setCommentSort] = useState<"newest" | "oldest">("newest");
  // Per-branch paging state. "root" is the top-level list; other keys are comment ids (replies are loaded only when opened).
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
    if (current?.loading) return;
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
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogKind, setDialogKind] = useState<
    "report" | "report-comment" | "copy" | "delete" | "comments" | "edit" | null
  >(null);
  const [reportingCommentId, setReportingCommentId] = useState<string | null>(null);
  function openDialog(kind: "report" | "report-comment" | "copy" | "delete" | "comments" | "edit") {
    setActionError("");
    setDialogKind(kind);
    setDialogOpen(true);
  }
  function closeDialog() {
    setDialogOpen(false);
  }
  const [floatKey, setFloatKey] = useState(0);
  const likeRef = useRef<HTMLButtonElement>(null),
    reactionRef = useRef<HTMLDivElement>(null);
  const selected = reactions.find((r) => r[0] === post.reaction);

  function withPostSource(media: Attachment, layoutId: string): Attachment & { layoutId: string } {
    return {
      ...media,
      layoutId,
      postId: post.id,
      ...(fanpageId ? { pageId: fanpageId } : (person ? { author: person } : {})),
    };
  }

  useEffect(() => {
    if (!picker) return;
    function close(event: PointerEvent) {
      if (!reactionRef.current?.contains(event.target as Node)) setPicker(false);
    }
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [picker]);

  function openComments(replyToId?: string) {
    openDialog("comments");
    if (replyToId) {
      setEditingComment(null);
      setReplyTo(replyToId);
    }
    // Reopening restarts paging from page 0; comments already loaded stay in the list (merged by id).
    updateBranch("root", { loaded: false, error: false, next: 0, last: false });
    void loadBranch("root");
  }

  async function react(key: string) {
    if (!canReact) return;
    if (!(await runAction("reaction", () => reactToPost(post.id, key), "interact"))) return;
    setDismissed(true);
    setPicker(false);
    setFloatKey((n) => n + 1);
    likeRef.current?.focus({ preventScroll: true });
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(`${location.origin}/post/${encodeURIComponent(post.id)}`);
      setToast(t("post.linkCopied"));
    } catch {
      openDialog("copy");
    }
  }

  async function sendComment(submission: { text: string; editId: string | null; parentId?: string }) {
    // The ref blocks a second submission in the same tick, before React re-renders the disabled state.
    if (sendingRef.current) return;
    sendingRef.current = true;
    try {
      const { text, editId, parentId } = submission;
      const ok = await runAction(
        "comment",
        () => (editId ? editComment(post.id, editId, text) : addComment(post.id, text, parentId)),
        "interact",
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
    if (!canComment) return;
    const text = comment.trim();
    if (!text || (replyTo && !replyTarget)) return;
    await sendComment({ text, editId: editingComment, parentId: editingComment ? undefined : replyTarget?.id });
  }

  async function submitShare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const button = shareSubmitRef.current;
    if (!button || !shareRecipients.length) return;
    const rect = button.getBoundingClientRect();
    const sent = await runAction(
      "share",
      () =>
        sharePost(post.id, shareRecipients, {
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        }),
      "message",
    );
    if (sent) {
      setShareRecipients([]);
      setShareOpen(false);
    }
  }

  const { replies, orderedComments } = useSafeMemo(() => {
    if (!dialogOpen || dialogKind !== "comments") {
      return {
        replies: new Map<string, PostComment[]>(),
        orderedComments: [] as { comment: PostComment; index: number }[],
      };
    }
    const nextReplies = new Map<string, PostComment[]>();
    for (const item of post.comments) {
      if (item.parentId) nextReplies.set(item.parentId, [...(nextReplies.get(item.parentId) || []), item]);
    }
    const ordered = post.comments
      .map((commentItem, index) => ({ comment: commentItem, index }))
      .filter(({ comment: item }) => !item.parentId)
      .sort(({ comment: a, index: aIndex }, { comment: b, index: bIndex }) => {
        const newestFirst = Date.parse(b.createdAt) - Date.parse(a.createdAt);
        return (commentSort === "oldest" ? -newestFirst : newestFirst) || aIndex - bIndex;
      });
    return { replies: nextReplies, orderedComments: ordered };
  }, [dialogOpen, dialogKind, post.comments, commentSort]);

  const commentActionBusy = isBusy("comment") || isBusy("delete-comment");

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
          {t("comments.showReplies")}
        </Button>
      );
    }
    return (
      <div className={`comment-replies${depth >= 2 ? " comment-replies-flat" : ""}`} data-testid="comment-replies">
        {children?.map((child) => renderComment(child, depth + 1))}
        {branch.loading && (
          <p className="m-0 text-xs" role="status" style={{ color: "var(--text-sub)" }}>{t("comments.repliesLoading")}</p>
        )}
        {branch.error && !branch.loading && (
          <div role="alert" className="flex flex-wrap items-center gap-1 text-xs" data-testid="comment-replies-error">
            <span>{t("comments.repliesFailed")}</span>
            <Button type="button" variant="ghost" className="comment-reply-btn" onClick={() => void loadBranch(item.id, item.id)}>
              {t("shell.retry")}
            </Button>
          </div>
        )}
        {branch.loaded && !branch.loading && !branch.error && !children?.length && (
          <p className="m-0 text-xs" style={{ color: "var(--text-sub)" }}>{t("comments.noReplies")}</p>
        )}
        {branch.loaded && !branch.last && !branch.loading && !branch.error && (
          <Button type="button" variant="ghost" className="comment-reply-btn" data-testid="comment-more-replies" onClick={() => void loadBranch(item.id, item.id)}>
            {t("comments.moreReplies")}
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          className="comment-reply-btn"
          aria-expanded={true}
          onClick={() => updateBranch(item.id, { open: false })}
        >
          {t("comments.hideReplies")}
        </Button>
      </div>
    );
  }

  function renderComment(item: PostComment, depth = 0) {
    const children = replies.get(item.id);
    const isPostAuthor = Boolean(!fanpageId && item.authorId && item.authorId === post.authorId);
    const commenter =
      item.authorId && item.authorId === self.id
        ? self
        : people.find((p) => p.id === item.authorId);
    const commenterName = item.author?.trim() || commenter?.name || (locale === "en" ? "User" : "Người dùng");
    const commentAvatarSrc = resolveAvatarSrc(commenter?.avatar, commenterName);
    return (
      <article
        className="comment-thread"
        key={item.id}
        data-testid="comment-item"
        data-comment-id={item.id}
        data-comment-author={item.author}
        data-parent-id={item.parentId}
        aria-label={locale === "en" ? `Comment by ${commenterName}` : `Bình luận của ${commenterName}`}
      >
        <div className="comment-bubble rounded-2xl p-3" style={{ backgroundColor: "var(--surface-subtle)" }}>
          <div className="flex items-center gap-2 min-w-0">
            <img
              src={commentAvatarSrc}
              alt=""
              className="w-6 h-6 rounded-full object-cover shrink-0 border"
              style={{ borderColor: "var(--border-subtle)" }}
              onError={(event) => {
                const fallback = monogramDataUrl(commenterName);
                if (event.currentTarget.src !== fallback) event.currentTarget.src = fallback;
              }}
            />
            <strong className="comment-author truncate" style={{ color: "var(--text-main)" }}>
              {item.author}
            </strong>
            {isPostAuthor && (
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-semibold shrink-0"
                style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-ink)" }}
              >
                {t("comments.authorBadge")}
              </span>
            )}
          </div>
          <p className="comment-text break-words" data-testid="comment-text">
            {item.text}
          </p>
          <div className="flex flex-wrap items-center gap-1 mt-1">
            {canComment && (
              <Button
                disabled={commentActionBusy}
                type="button"
                variant="ghost"
                className="comment-reply-btn"
                aria-label={locale === "en" ? `Reply to ${commenterName}` : `Trả lời ${commenterName}`}
                onClick={() => {
                  setEditingComment(null);
                  setReplyTo(item.id);
                  commentInputRef.current?.focus();
                }}
              >
                <MessageCircle aria-hidden="true" />
                {t("comments.reply")}
              </Button>
            )}
            {canComment && item.authorId === self.id && (
              <Button
                disabled={commentActionBusy}
                type="button"
                variant="ghost"
                className="comment-reply-btn"
                data-action="edit-comment"
                aria-label={locale === "en" ? `Edit comment by ${commenterName}` : `Sửa bình luận của ${commenterName}`}
                onClick={() => {
                  setReplyTo(null);
                  setEditingComment(item.id);
                  setComment(item.text);
                  commentInputRef.current?.focus();
                }}
              >
                {t("comments.edit")}
              </Button>
            )}
            {item.authorId === self.id && (
              <Button
                disabled={commentActionBusy}
                type="button"
                variant="ghost"
                className="comment-reply-btn"
                data-action="delete-comment"
                aria-label={locale === "en" ? `Delete comment by ${commenterName}` : `Xóa bình luận của ${commenterName}`}
                onClick={(event) => {
                  commentDeleteTrigger.current = event.currentTarget;
                  setDeletingComment(item.id);
                }}
              >
                {t("comments.delete")}
              </Button>
            )}
            {isAuthenticated && item.authorId !== self.id && typeof reportTarget === "function" && (
              <Button
                disabled={commentActionBusy}
                type="button"
                variant="ghost"
                className="comment-reply-btn"
                data-action="report-comment"
                aria-label={locale === "en" ? `Report comment by ${commenterName}` : `Báo cáo bình luận của ${commenterName}`}
                onClick={() => {
                  setReportingCommentId(item.id);
                  openDialog("report-comment");
                }}
              >
                {t("post.report")}
              </Button>
            )}
          </div>
          {deletingComment === item.id && (
            <div
              role="group"
              aria-label={locale === "en" ? "Confirm comment deletion" : "Xác nhận xóa bình luận"}
              className="mt-2 flex flex-wrap items-center gap-2"
            >
              <p className="m-0 text-xs">{locale === "en" ? "Delete this comment?" : "Xóa bình luận này?"}</p>
              <Button
                disabled={commentActionBusy}
                type="button"
                variant="outline"
                size="sm"
                data-testid="cancel-comment-delete"
                onClick={() => {
                  setDeletingComment(null);
                  commentDeleteTrigger.current?.focus();
                }}
              >
                {t("post.cancel")}
              </Button>
              <Button
                disabled={commentActionBusy}
                type="button"
                variant="destructive"
                size="sm"
                data-testid="confirm-comment-delete"
                onClick={async () => {
                  if (!(await runAction("delete-comment", () => deleteComment(post.id, item.id), "interact"))) return;
                  setDeletingComment(null);
                  setEditingComment(null);
                  setReplyTo(null);
                  setComment("");
                  commentInputRef.current?.focus();
                }}
              >
                {t("comments.delete")}
              </Button>
            </div>
          )}
        </div>
        {renderReplies(item, children, depth)}
      </article>
    );
  }

  const imageMedia = (post.media ?? [])
    .map((media, index) => ({ media, index }))
    .filter(({ media }) => media.type === "image");
  const visibleImages = imageMedia.slice(0, 4);
  const extraImageCount = Math.max(0, imageMedia.length - 4);
  const audienceLabel =
    post.audience === "Friends"
      ? t("post.visibilityFriends")
      : post.audience === "Public"
        ? t("post.visibilityPublic")
        : post.audience;

  const isFanpagePost = Boolean(fanpageId);
  const authorName = own ? self.name : post.author;
  const authorDisplayName = isFanpagePost
    ? fanpageProfile?.name || "Fanpage"
    : (authorName !== post.authorId && authorName)
      || (person?.name !== post.authorId && person?.name)
      || t("post.unknownAuthor");
  const feedReasonLabel = !inFeed ? null
    : post.feedReason === "FRIEND_RATED" && typeof post.authorScore === "number"
      ? t("feed.reasonFriendRated", { score: post.authorScore })
      : post.feedReason === "FRIEND_LIKED" ? t("feed.reasonFriendLiked")
        : post.feedReason === "DISCOVER" ? t("feed.reasonDiscover")
          : null;
  const authorAvatarSrc = isFanpagePost
    ? resolveAvatarSrc(fanpageProfile?.avatarUrl, authorDisplayName)
    : resolveAvatarSrc(person?.avatar ?? (post as { avatar?: string }).avatar, authorDisplayName);
  const authorHref = isFanpagePost
    ? `/pages/${encodeURIComponent(fanpageId!)}`
    : `/profile/${encodeURIComponent(post.authorId || "")}`;
  const authorAvatarImg = (
    <img
      className="author-avatar w-10 h-10 rounded-full object-cover block shrink-0 border"
      style={{ borderColor: "var(--border-subtle)" }}
      src={authorAvatarSrc}
      alt={authorDisplayName}
      onError={(event) => {
        const fallback = monogramDataUrl(authorDisplayName);
        if (event.currentTarget.src !== fallback) event.currentTarget.src = fallback;
      }}
    />
  );

  return (
    <article
      id={`post${post.id}`}
      data-post-variant={variant}
      onMouseEnter={() => {
        if (!post.placeId || !onFocusPlace) return;
        if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
        hoverTimerRef.current = setTimeout(() => {
          hoverTimerRef.current = null;
          onFocusPlace(post.placeId!);
        }, 150);
      }}
      onMouseLeave={() => {
        if (hoverTimerRef.current) {
          clearTimeout(hoverTimerRef.current);
          hoverTimerRef.current = null;
        }
      }}
      onFocus={() => {
        if (post.placeId) onFocusPlace?.(post.placeId);
      }}
      className={`feed-card post-card bento-shell w-full flex flex-col ${isActive ? "is-active" : ""}`}
    >
      <div className="bento-core p-5 sm:p-6 flex-1 flex flex-col gap-3.5 min-w-0">
        {/* Card Header: Author + Variant Pill + Score Ring (REVIEW) + Menu */}
        <div className="flex items-start justify-between gap-2.5 min-w-0">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            {canViewAuthor || isFanpagePost ? (
              <Link
                href={authorHref}
                aria-label={
                  isFanpagePost
                    ? locale === "en"
                      ? `View ${authorDisplayName} page`
                      : `Xem trang ${authorDisplayName}`
                    : locale === "en"
                      ? `View ${authorDisplayName} profile`
                      : `Xem trang cá nhân ${authorDisplayName}`
                }
                className={`shrink-0 ${isReview ? "vibe-avatar-ring inline-flex" : ""}`}
              >
                {authorAvatarImg}
              </Link>
            ) : (
              <span className={isReview ? "vibe-avatar-ring inline-flex shrink-0" : "inline-flex shrink-0"}>
                {authorAvatarImg}
              </span>
            )}

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                {canViewAuthor || isFanpagePost ? (
                  <Link
                    className="author-name text-sm font-bold truncate max-w-full"
                    href={authorHref}
                  >
                    {authorDisplayName}
                  </Link>
                ) : (
                  <span className="author-name text-sm font-bold truncate max-w-full">
                    {authorDisplayName}
                  </span>
                )}
                {isFanpagePost && (
                  <span
                    className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold uppercase shrink-0"
                    style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-ink)" }}
                  >
                    Official
                  </span>
                )}
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wide uppercase shrink-0"
                  style={{
                    backgroundColor: isReview ? "var(--score-amber-soft)" : "var(--accent-soft)",
                    color: isReview ? "var(--score-amber)" : "var(--accent-ink)",
                  }}
                >
                  {isReview ? t("post.badgeReview") : t("post.badgeShare")}
                </span>
              </div>
              <Link className="post-time block text-xs truncate" href={`/post/${post.id}`}>
                {post.time}
                {audienceLabel ? ` · ${audienceLabel}` : ""}
              </Link>
              {feedReasonLabel && (
                <span className="block text-xs font-medium" data-testid="feed-reason">
                  {feedReasonLabel}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  ref={moreRef}
                  variant="ghost"
                  size="icon"
                  className="card-more-btn h-8 w-8 rounded-full"
                  aria-label={t("post.moreActions")}
                  data-post-id={post.id}
                  disabled={isBusy("delete") || isBusy("visibility") || isBusy("edit")}
                >
                  <MoreHorizontal size={16} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem data-menu-action="copy" onSelect={copyLink}>
                  {t("post.copyLink")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  data-menu-action="save"
                  disabled={isBusy("save") || !saveEligibility.allowed}
                  title={saveEligibility.reasonCode === "PLACE_CLOSED" ? t("saved.closedPlaceDisabled") : undefined}
                  onSelect={() => void handleToggleSave()}
                >
                  {isSaved ? t("post.unsave") : t("post.save")}
                </DropdownMenuItem>
                {!own && (
                  <DropdownMenuItem data-menu-action="report" onSelect={() => openDialog("report")}>
                    {t("post.report")}
                  </DropdownMenuItem>
                )}
                {own && (
                  <>
                    {canUpgrade && (
                      <DropdownMenuItem
                        data-menu-action="upgrade"
                        data-testid="post-upgrade-visibility"
                        disabled={isBusy("visibility")}
                        onSelect={() => void upgradeVisibility()}
                      >
                        {t("post.upgradeVisibility")}
                      </DropdownMenuItem>
                    )}
                    {canEdit && (
                      <DropdownMenuItem
                        data-menu-action="edit"
                        onSelect={() => void openEditDialog()}
                      >
                        {t("post.edit")}
                      </DropdownMenuItem>
                    )}
                    {showTypedEdit && typedEditEligibility && (
                      <DropdownMenuItem
                        data-menu-action="edit"
                        disabled={!typedEditEligibility.allowed || isBusy("edit")}
                        onSelect={() => {
                          if (typedEditEligibility.allowed) void openEditDialog();
                        }}
                      >
                        {typedEditEligibility.allowed
                          ? `${t("post.edit")} (${t("post.editRemaining", { remaining: typedEditEligibility.remainingEdits })})`
                          : typedEditEligibility.reasonCode === "EDIT_LIMIT_REACHED"
                            ? `${t("post.edit")} (${t("post.editLimitReached")})`
                            : typedEditEligibility.reasonCode === "PLACE_CLOSED"
                              ? `${t("post.edit")} (${t("post.editClosedDisabled")})`
                              : t("post.edit")}
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem data-menu-action="delete" onSelect={() => openDialog("delete")}>
                      {t("post.delete")}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {/* Read-Only Closure Archive Banner */}
        {placeInteractionClosed && (
          <div
            role="status"
            data-testid="post-closure-banner"
            data-closure-status={place?.businessStatus ?? place?.recordStatus ?? "CLOSED"}
            className="flex items-start gap-2 rounded-2xl border px-3 py-2 text-xs font-medium"
            style={{
              backgroundColor: "color-mix(in srgb, var(--danger) 10%, var(--surface-subtle))",
              borderColor: "color-mix(in srgb, var(--danger) 35%, var(--border-subtle))",
              color: "var(--text-main)",
            }}
          >
            <Lock size={14} className="mt-0.5 shrink-0" style={{ color: "var(--danger)" }} aria-hidden="true" />
            <span>
              {place?.businessStatus === "RELOCATED"
                ? t("post.closureRelocatedBanner")
                : t("post.closurePermBanner")}
            </span>
          </div>
        )}

        {/* Body Copy */}
        {post.text && (
          <ExpandableText
            text={post.text}
            lines={6}
            locale={locale}
            className="m-0 text-[15.5px] leading-[1.68] break-words [overflow-wrap:anywhere] whitespace-pre-wrap"
            textProps={{ "data-post-text": true }}
          />
        )}

        {post.sharedPostId && (
          <div>
            <Link
              className="text-xs font-semibold underline"
              style={{ color: "var(--accent-ink)" }}
              href={`/post/${encodeURIComponent(post.sharedPostId)}`}
            >
              {locale === "en" ? "View original post" : "Xem bài viết gốc"}
            </Link>
          </div>
        )}

        {/* Edge-to-Edge Object-Cover Bento Photo Gallery */}
        {imageMedia.length > 0 && (
          <div
            className="post-photo-row bento-media-grid relative"
            data-count={imageMedia.length >= 4 ? 2 : Math.min(3, imageMedia.length)}
            role="group"
            aria-label={locale === "en" ? "Post photos" : "Ảnh bài viết"}
          >
            {visibleImages.map(({ media, index }, visibleIdx) => (
              <motion.button
                layoutId={`post-${post.id}-${index}`}
                className="post-media post-photo-thumbnail bento-media-item"
                key={media.url}
                aria-label={locale === "en" ? `Open ${media.name}` : `Mở ${media.name}`}
                onClick={() => setPreview(withPostSource(media, `post-${post.id}-${index}`))}
              >
                <SecureImage src={media.url} alt={media.name} />
                {visibleIdx === 3 && extraImageCount > 0 && (
                  <span
                    data-testid="post-photo-overflow-badge"
                    aria-label={
                      locale === "en"
                        ? `${extraImageCount} more photo${extraImageCount > 1 ? "s" : ""}`
                        : `Còn ${extraImageCount} ảnh khác`
                    }
                    className="absolute inset-0 flex items-center justify-center bg-black/55 text-white font-bold text-xl tabular-nums"
                  >
                    +{extraImageCount}
                  </span>
                )}
              </motion.button>
            ))}
            {!isReview && post.location?.trim() && (
              <span
                className="inspector-glass pointer-events-none absolute left-2.5 bottom-2.5 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold max-w-[85%] truncate"
                style={{ color: "var(--text-main)" }}
              >
                <MapPin size={11} style={{ color: "var(--accent)" }} aria-hidden="true" />
                <span className="truncate">{post.location.trim()}</span>
              </span>
            )}
          </div>
        )}

        {/* Documents & Videos */}
        {post.media?.map((media, i) =>
          media.type === "image" ? null : media.type === "document" ? (
            <a
              className="post-file text-xs font-medium underline"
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

        {post.placeId && imageMedia.length === 0 && !post.media?.some((media) => media.type === "video") && (
          <PlacePhotoFallback
            placeName={place?.name}
            coverImageUrl={place?.coverImageUrl}
            authenticated={isAuthenticated}
            locale={locale}
          />
        )}

        {/* Bound Place Location Check-in Strip */}
        {post.placeId && (
          <Link
            className="group flex items-center gap-2.5 rounded-2xl px-3.5 py-2.5 no-underline border backdrop-blur-md transition-[border-color,background-color] duration-200 min-w-0 hover:border-[var(--border-accent)] hover:bg-[var(--surface-tray)]"
            style={{
              backgroundColor: "var(--surface-translucent)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-main)",
            }}
            data-testid="post-place-link"
            href={`/places/${encodeURIComponent(post.placeId)}`}
          >
            <span
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[var(--border-subtle)]"
              style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-warm, var(--accent))" }}
              aria-hidden="true"
            >
              <MapPin size={14} />
            </span>
            <span className="min-w-0 flex-1 flex flex-col">
              <span className="truncate text-[13.5px] font-semibold leading-tight group-hover:underline">
                {post.location?.trim() || place?.name || (locale === "en" ? "View place" : "Xem địa điểm")}
              </span>
              {place?.location?.address && (
                <span className="truncate text-[11.5px] leading-tight mt-0.5" style={{ color: "var(--text-sub)" }}>
                  {place.location.address}
                </span>
              )}
            </span>
            <span
              className="shrink-0 text-[11px] font-semibold opacity-80 group-hover:opacity-100 group-hover:translate-x-0.5 transition-[opacity,transform] duration-150"
              style={{ color: "var(--accent-ink)" }}
              aria-hidden="true"
            >
              {locale === "en" ? "View →" : "Xem →"}
            </span>
          </Link>
        )}

        {post.location?.trim() && !post.placeId && (
          <p className="post-location text-xs m-0" style={{ color: "var(--text-sub)" }}>
            📍 {post.location.trim()}
          </p>
        )}

        {/* Community Rating Summary & Interactive Star Widget (published REVIEW only) */}
        {isReview && (!post.publishStatus || post.publishStatus === "PUBLISHED") && (
          <ReviewCommunityRating
            reviewId={post.id}
            authorScore={post.authorScore}
            placeId={post.placeId}
            placeName={place?.name || post.location?.trim() || undefined}
            own={own}
            placeScore={typeof place?.rating === "number" ? place.rating : null}
            placeReviewCount={place?.reviewCount}
            authenticated={Boolean(social.session || social.self?.id)}
            canRate={canRate}
            placeClosed={placeInteractionClosed}
            locale={locale}
            refreshRevision={social.reviewRatingRevisions?.[post.id] ?? 0}
            submitRating={social.submitCommunityRating}
          />
        )}

        {isReview &&
          (!post.publishStatus || post.publishStatus === "PUBLISHED") &&
          post.fanpageReplies &&
          post.fanpageReplies.length > 0 && (
            <FanpageRepliesList replies={post.fanpageReplies} locale={locale} />
          )}

        <PostEngagement
          post={post}
          locale={locale}
          canComment={canComment}
          authenticated={isAuthenticated}
          onOpenComments={openComments}
          onSubmitComment={(text) => runAction("comment", () => addComment(post.id, text), "interact")}
        />

        {/* Footer Actions */}
        <div
          className="post-actions-footer mt-auto pt-2.5 border-t flex items-center justify-between sm:justify-start gap-1 sm:gap-2 flex-wrap"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <div
            ref={reactionRef}
            className={`post-reaction-control shrink-0 ${picker && !dismissed ? "touch-open" : ""} ${dismissed ? "picker-dismissed" : ""}`}
            onPointerEnter={(e) => {
              if (canReact && e.pointerType !== "touch") {
                setDismissed(false);
                setPicker(true);
              }
            }}
            onPointerLeave={(e) => {
              if (e.pointerType !== "touch") setPicker(false);
            }}
            onFocus={(e) => {
              if (canReact && !e.currentTarget.contains(e.relatedTarget)) {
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
              className={`action-btn like-btn rounded-full h-8 px-2 sm:px-2.5 gap-1 sm:gap-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${selected ? "liked" : ""}`}
              data-testid="post-react"
              id={`likeBtn${post.id}`}
              data-reaction={post.reaction || ""}
              data-likes={post.likes}
              disabled={isBusy("reaction") || !canReact}
              aria-pressed={!!selected}
              aria-expanded={picker && !dismissed}
              aria-label={
                selected
                  ? locale === "en"
                    ? `${selected[2]} reaction selected. Click to remove`
                    : `Đã thả cảm xúc ${selected[2]}. Nhấn để bỏ`
                  : locale === "en"
                    ? "React to post. Focus or hover for reactions"
                    : "Thả cảm xúc cho bài viết"
              }
              onClick={(e) => {
                if (!canReact) return;
                if ((e.nativeEvent as PointerEvent).pointerType === "touch" && !selected) {
                  setDismissed(false);
                  setPicker(true);
                  return;
                }
                void react(post.reaction || "love");
              }}
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={selected?.[0] || "none"}
                  className="selected-reaction shrink-0"
                  initial={{ scale: 0.4 }}
                  animate={{ scale: 1 }}
                  exit={{ scale: 0.4 }}
                  transition={{ type: "spring", stiffness: 500, damping: 18 }}
                >
                  {selected?.[1] || <Heart className="action-svg heart-svg shrink-0" size={15} />}
                </motion.span>
              </AnimatePresence>
              <span className="btn-text">{t("post.react")}</span>
            </Button>
            <AnimatePresence>
              {canReact && picker && !dismissed && (
                <motion.div
                  role="group"
                  aria-label={
                    locale === "en"
                      ? `React to ${authorDisplayName}'s post`
                      : `Thả cảm xúc bài viết của ${authorDisplayName}`
                  }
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
                        disabled={isBusy("reaction") || !canReact}
                        aria-pressed={post.reaction === key}
                        onClick={() => void react(key)}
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
            className="action-btn comment-btn rounded-full h-8 px-2 sm:px-2.5 gap-1 sm:gap-1.5 text-xs font-semibold whitespace-nowrap shrink-0"
            data-testid="post-comment-trigger"
            aria-expanded={dialogOpen && dialogKind === "comments"}
            aria-label={t("post.comment")}
            onClick={() => openComments()}
          >
            <MessageCircle className="action-svg shrink-0" size={15} />
            <span className="btn-text">{t("post.comment")}</span>
          </Button>

          <Popover
            open={shareOpen}
            onOpenChange={(open) => {
              if (busyRef.current.share) return;
              setShareOpen(open);
              if (!open) setShareRecipients([]);
            }}
          >
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                className="action-btn share-post-trigger rounded-full h-8 px-2 sm:px-2.5 gap-1 sm:gap-1.5 text-xs font-semibold whitespace-nowrap shrink-0"
                data-testid="share-post-trigger"
                aria-label={t("post.share")}
                disabled={isBusy("share")}
              >
                <Share2 className="action-svg shrink-0" size={15} aria-hidden="true" />
                <span className="btn-text">{t("post.share")}</span>
              </Button>
            </PopoverTrigger>
            <PopoverContent className="share-post-popover" aria-label={t("post.shareDialogTitle")} align="end">
              <div className="share-post-heading">
                <strong>{t("post.shareDialogTitle")}</strong>
                <p>{locale === "en" ? "Choose one or more friends." : "Chọn một hoặc nhiều bạn bè."}</p>
              </div>
              {friends.length ? (
                <form className="share-post-form" onSubmit={submitShare}>
                  <div className="share-recipient-list">
                    {friends.map((friend) => {
                      const friendName =
                        people.find((personItem) => personItem.id === friend)?.name ||
                        (locale === "en" ? "Friend" : "Bạn bè");
                      return (
                      <label className="share-recipient" key={friend}>
                        <input
                          type="checkbox"
                          data-share-recipient={friend}
                          aria-label={
                            locale === "en" ? `Share with ${friendName}` : `Chia sẻ cho ${friendName}`
                          }
                          disabled={isBusy("share")}
                          checked={shareRecipients.includes(friend)}
                          onChange={(event) =>
                            setShareRecipients((current) =>
                              event.target.checked
                                ? [...current, friend]
                                : current.filter((name) => name !== friend),
                            )
                          }
                        />
                        <span>{friendName}</span>
                      </label>
                      );
                    })}
                  </div>
                  <div className="share-post-actions">
                    <Button
                      type="button"
                      variant="ghost"
                      data-testid="share-post-cancel"
                      disabled={isBusy("share")}
                      onClick={() => {
                        setShareRecipients([]);
                        setShareOpen(false);
                      }}
                    >
                      {t("post.cancel")}
                    </Button>
                    <Button
                      ref={shareSubmitRef}
                      type="submit"
                      data-testid="share-post-submit"
                      disabled={isBusy("share") || !shareRecipients.length}
                    >
                      <Send aria-hidden="true" />
                      {t("post.shareSend")}
                    </Button>
                  </div>
                </form>
              ) : (
                <p className="share-recipient-empty">
                  {locale === "en" ? "No friends to share with yet." : "Chưa có bạn bè để chia sẻ."}
                </p>
              )}
            </PopoverContent>
          </Popover>

          {isAuthenticated && (
            <Button
              type="button"
              variant="ghost"
              data-testid="post-save-btn"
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
              disabled={isBusy("save") || !saveEligibility.allowed}
              onClick={() => void handleToggleSave()}
              className={`action-btn save-btn sm:ml-auto rounded-full h-8 px-2 sm:px-2.5 gap-1 sm:gap-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${isSaved ? "saved" : ""}`}
              style={isSaved ? { backgroundColor: "var(--accent-soft)", color: "var(--accent-ink)" } : undefined}
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={isSaved ? "saved" : "unsaved"}
                  className="inline-flex items-center shrink-0"
                  initial={{ scale: 0.6 }}
                  animate={{ scale: 1 }}
                  exit={{ scale: 0.7 }}
                  transition={{ type: "spring", stiffness: 520, damping: 18 }}
                >
                  <Bookmark
                    className="action-svg shrink-0"
                    size={15}
                    fill={isSaved ? "currentColor" : "none"}
                    aria-hidden="true"
                  />
                </motion.span>
              </AnimatePresence>
              <span className="btn-text hidden sm:inline">
                {isSaved ? t("saved.buttonSaved") : t("saved.buttonSave")}
              </span>
            </Button>
          )}
        </div>
      </div>

      {/* Contextual Side-Sheet Comments & Post Action Dialogs */}
      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (busyRef.current.edit || busyRef.current.delete || busyRef.current.report) return;
          if (!open) {
            closingDialog.current = dialogKind;
            closeDialog();
          }
        }}
      >
        <DialogContent
          className={
            dialogKind === "comments"
              ? "platform-dialog comments-dialog comment-side-sheet top-auto right-0 bottom-0 left-0 md:top-0 md:right-0 md:bottom-0 md:left-auto translate-x-0 translate-y-0 max-w-full sm:max-w-[460px]"
              : "platform-dialog"
          }
          data-testid={dialogKind === "comments" ? "comment-dialog" : undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const closing = closingDialog.current;
            closingDialog.current = null;
            if (closing === "comments" && commentTriggerRef.current?.isConnected) {
              commentTriggerRef.current.focus({ preventScroll: true });
            } else if (deleting.current) {
              deleting.current = false;
              requestAnimationFrame(() =>
                document.getElementById("mainContent")?.focus({ preventScroll: true }),
              );
            } else if (moreRef.current?.isConnected) {
              moreRef.current.focus({ preventScroll: true });
            } else {
              document.getElementById("mainContent")?.focus({ preventScroll: true });
            }
          }}
        >
          <DialogHeader className={dialogKind === "comments" ? "pr-11" : undefined}>
            <DialogTitle>
              {dialogKind === "comments"
                ? t("comments.title")
                : dialogKind === "copy"
                  ? t("post.copyLink")
                  : dialogKind === "delete"
                    ? t("post.deleteDialogTitle")
                    : dialogKind === "edit"
                      ? t("post.editDialogTitle")
                      : dialogKind === "report-comment"
                        ? locale === "en"
                          ? "Report comment"
                          : "Báo cáo bình luận"
                        : dialogKind === "report"
                          ? t("post.reportDialogTitle")
                          : ""}
            </DialogTitle>
            <DialogDescription className="sr-only">
              {dialogKind === "comments"
                ? locale === "en"
                  ? `Comments on ${authorDisplayName}'s post.`
                  : `Bình luận trên bài viết của ${authorDisplayName}.`
                : locale === "en"
                  ? "Review this post action before submitting."
                  : "Xem lại thao tác trước khi xác nhận."}
            </DialogDescription>
          </DialogHeader>

          {actionError && (
            <div role="alert">
              <p>{actionError}</p>
              {dialogKind === "comments" && failedSend && failedSend.editId === editingComment && failedSend.parentId === (editingComment ? undefined : replyTarget?.id) && (
                <Button disabled={commentActionBusy} onClick={() => void sendComment(failedSend)}>
                  {t("shell.retry")}
                </Button>
              )}
            </div>
          )}

          {dialogKind === "comments" ? (
            <>
              {branches.root?.loading && (
                <div role="status" className="space-y-2 py-2" aria-busy="true">
                  <p className="m-0 text-xs" style={{ color: "var(--text-sub)" }}>
                    {t("comments.loading")}
                  </p>
                  <div className="space-y-2 animate-pulse" aria-hidden="true">
                    <div className="h-12 rounded-2xl" style={{ backgroundColor: "var(--surface-subtle)" }} />
                    <div className="h-12 rounded-2xl w-5/6" style={{ backgroundColor: "var(--surface-subtle)" }} />
                  </div>
                </div>
              )}
              <label className="comment-sort-label pr-11 text-xs font-semibold flex items-center justify-between gap-2">
                <span>{t("comments.sortLabel")}</span>
                <select
                  className="comment-sort rounded-full px-2.5 py-1 text-xs border"
                  style={{ backgroundColor: "var(--surface-subtle)", borderColor: "var(--border-subtle)" }}
                  data-testid="comment-sort"
                  aria-label={t("comments.sortLabel")}
                  value={commentSort}
                  onChange={(event) =>
                    setCommentSort(event.target.value as "newest" | "oldest")
                  }
                >
                  <option value="newest">{t("comments.sortNewest")}</option>
                  <option value="oldest">{t("comments.sortOldest")}</option>
                </select>
              </label>
              {branches.root && !branches.root.last && (
                <p className="m-0 text-xs" style={{ color: "var(--text-sub)" }}>{t("comments.sortPartial")}</p>
              )}
              <div
                className="comments-list flex flex-col gap-2.5"
                data-testid="comment-list"
                style={{ overflowY: "auto", flex: "1 1 auto", minHeight: 0 }}
              >
                {branches.root?.loaded && !branches.root.error && !branches.root.loading && orderedComments.length === 0 && (
                  <p className="comment-empty text-sm" style={{ color: "var(--text-sub)" }}>
                    {t("comments.empty")}
                  </p>
                )}
                {orderedComments.map(({ comment: item }) => renderComment(item))}
                {branches.root?.error && !branches.root.loading && (
                  <div role="alert" className="flex flex-wrap items-center gap-2 text-sm" data-testid="comment-list-error">
                    <span>{t("comments.loadFailed")}</span>
                    <Button type="button" onClick={() => void loadBranch("root")}>{t("shell.retry")}</Button>
                  </div>
                )}
                {branches.root?.loaded && !branches.root.last && !branches.root.loading && !branches.root.error && (
                  <Button type="button" variant="ghost" data-testid="comment-load-more" onClick={() => void loadBranch("root")}>
                    {t("comments.loadMore")}
                  </Button>
                )}
              </div>
              {canComment ? (
                <>
                  {replyTarget && (
                    <div className="comment-reply-context" id={`reply-context-${post.id}`} aria-live="polite">
                      <span>
                        {t("comments.replyingTo", { name: replyTarget.author })}
                      </span>
                      <Button
                        disabled={commentActionBusy}
                        type="button"
                        variant="ghost"
                        aria-label={t("comments.cancelReply")}
                        onClick={() => {
                          setReplyTo(null);
                          commentInputRef.current?.focus();
                        }}
                      >
                        {t("post.cancel")}
                      </Button>
                    </div>
                  )}
                  {editingComment && (
                    <div className="comment-reply-context" aria-live="polite">
                      <span>{locale === "en" ? "Editing your comment" : "Đang sửa bình luận"}</span>
                      <Button
                        disabled={commentActionBusy}
                        type="button"
                        variant="ghost"
                        onClick={() => {
                          setEditingComment(null);
                          setComment("");
                          commentInputRef.current?.focus();
                        }}
                      >
                        {t("post.cancel")}
                      </Button>
                    </div>
                  )}
                  <form className="comment-input-wrap" onSubmit={submitComment}>
                    <Input
                      ref={commentInputRef}
                      className="comment-input"
                      aria-label={
                        editingComment
                          ? t("comments.edit")
                          : replyTarget
                            ? t("comments.replyingTo", { name: replyTarget.author })
                            : t("comments.placeholder")
                      }
                      aria-describedby={replyTarget ? `reply-context-${post.id}` : undefined}
                      placeholder={
                        replyTarget
                          ? `${t("comments.replyingTo", { name: replyTarget.author })}…`
                          : t("comments.placeholder")
                      }
                      maxLength={2000}
                      value={comment}
                      disabled={commentActionBusy}
                      onChange={(event) => {
                        setComment(event.target.value);
                        setFailedSend(null);
                      }}
                    />
                    <Button
                      className="comment-send-btn"
                      type="submit"
                      disabled={commentActionBusy || !comment.trim()}
                    >
                      {editingComment ? t("comments.save") : t("comments.send")}
                    </Button>
                  </form>
                </>
              ) : (
                <div className="relationship-notice" role="status" style={{ marginBottom: 0 }}>
                  <p>
                    {locale === "en"
                      ? "New comments are disabled on this post. Earlier comments remain visible."
                      : "Không thể bình luận mới trên bài viết này. Bình luận trước đó vẫn được giữ lại để xem."}
                  </p>
                </div>
              )}
            </>
          ) : dialogKind === "edit" ? (
            canEdit ? (
              <form
                className="grid gap-4"
                onSubmit={async (event) => {
                  event.preventDefault();
                  if (!canEdit) return;
                  if (await runAction("edit", () => editPost(post.id, editText))) {
                    closeDialog();
                    setToast(locale === "en" ? "Post updated" : "Đã cập nhật bài viết");
                  }
                }}
              >
                <Textarea
                  disabled={isBusy("edit")}
                  data-testid="edit-post-textarea"
                  aria-label={t("post.editTextareaLabel")}
                  value={editText}
                  maxLength={10000}
                  onChange={(event) => setEditText(event.target.value)}
                  autoFocus
                />
                <div className="flex justify-end gap-2">
                  <Button disabled={isBusy("edit")} type="button" variant="outline" onClick={closeDialog}>
                    {t("post.cancel")}
                  </Button>
                  <Button
                    type="submit"
                    data-testid="save-post-edit"
                    disabled={isBusy("edit") || (!editText.trim() && !post.media?.length)}
                  >
                    {t("post.editSave")}
                  </Button>
                </div>
              </form>
            ) : showTypedEdit ? (
              <div className="grid gap-3" data-testid="typed-edit-dialog">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span
                    data-testid="edit-remaining-badge"
                    className="inline-flex items-center rounded-full px-2.5 py-0.5 font-semibold tabular-nums"
                    style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-ink)" }}
                  >
                    {Math.max(0, MAX_TYPED_POST_EDITS - editCountSnapshot) > 0
                      ? t("post.editRemaining", {
                          remaining: Math.max(0, MAX_TYPED_POST_EDITS - editCountSnapshot),
                        })
                      : t("post.editLimitReached")}
                  </span>
                  <span className="text-[var(--text-sub)] tabular-nums">v{editExpectedVersion}</span>
                </div>

                {editHydrating && (
                  <p role="status" className="m-0 text-xs text-[var(--text-sub)]">
                    {t("post.editLoading")}
                  </p>
                )}

                {editError && (
                  <p role="alert" className="m-0 rounded-xl border border-[var(--danger)] px-3 py-2 text-xs font-medium text-[var(--danger)]">
                    {editError}
                  </p>
                )}

                <form
                  className="grid gap-3"
                  data-testid="typed-edit-form"
                  onSubmit={(event) => void submitTypedEdit(event)}
                >
                  <Textarea
                    disabled={isBusy("edit") || editHydrating}
                    data-testid="edit-post-textarea"
                    aria-label={t("post.editTextareaLabel")}
                    value={editText}
                    maxLength={10000}
                    onChange={(event) => setEditText(event.target.value)}
                    autoFocus
                  />

                  {post.postType === "SHARE" ? (
                    <div className="grid gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[var(--text-main)]">
                          {t("post.editMediaLabel")} ({editMedia.length}/{MAX_POST_MEDIA})
                        </span>
                        <input
                          ref={editMediaInputRef}
                          type="file"
                          accept="image/*,video/*"
                          multiple
                          className="sr-only"
                          data-testid="edit-media-input"
                          aria-label={t("post.editAddMedia")}
                          disabled={isBusy("edit") || editHydrating || editMedia.length >= MAX_POST_MEDIA}
                          onChange={(event) => {
                            const files = Array.from(event.target.files ?? []);
                            if (!files.length) return;
                            setEditMedia((current) => {
                              const room = Math.max(0, MAX_POST_MEDIA - current.length);
                              const added: EditableMediaItem[] = files.slice(0, room).map((file) => ({
                                id: `new-${++editMediaSeqRef.current}-${file.name}`,
                                url: "",
                                name: file.name,
                                type: file.type.startsWith("video/") ? "video" : "image",
                                mediaId: null,
                                file,
                              }));
                              return [...current, ...added];
                            });
                            event.target.value = "";
                          }}
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isBusy("edit") || editHydrating || editMedia.length >= MAX_POST_MEDIA}
                          onClick={() => editMediaInputRef.current?.click()}
                        >
                          <ImagePlus size={14} aria-hidden="true" />
                          <span>{t("post.editAddMedia")}</span>
                        </Button>
                      </div>
                      {editMedia.length > 0 && (
                        <ul className="m-0 grid list-none gap-1.5 p-0">
                          {editMedia.map((item, idx) => (
                            <li
                              key={item.id}
                              className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-2.5 py-1.5 text-xs"
                            >
                              <span className="truncate">{item.name}</span>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                data-remove-edit-media={idx}
                                aria-label={t("composer.removeAttachment")}
                                disabled={isBusy("edit") || editHydrating}
                                onClick={() => setEditMedia((current) => current.filter((_, i) => i !== idx))}
                              >
                                <X size={14} aria-hidden="true" />
                              </Button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ) : (
                    <div className="grid gap-3">
                      <div className="grid gap-1.5">
                        <span className="text-xs font-semibold text-[var(--text-main)]">
                          {t("post.editScoreLabel")}
                        </span>
                        <div className="flex flex-wrap items-center gap-1" role="group" aria-label={t("post.editScoreLabel")}>
                          {[1, 2, 3, 4, 5].map((star) => (
                            <Button
                              key={star}
                              type="button"
                              size="sm"
                              variant={editScore === star ? "default" : "outline"}
                              data-edit-author-score={star}
                              aria-pressed={editScore === star}
                              disabled={isBusy("edit") || editHydrating}
                              className="h-8 rounded-full px-2.5 text-xs tabular-nums"
                              onClick={() => setEditScore(star)}
                            >
                              <Star size={12} aria-hidden="true" className={editScore !== null && star <= editScore ? "fill-current" : ""} />
                              {star}
                            </Button>
                          ))}
                        </div>
                      </div>

                      <DeepReviewSection
                        categoryId={editCategoryId}
                        rows={editAttributes}
                        onChange={setEditAttributes}
                        disabled={isBusy("edit") || editHydrating}
                        locale={locale}
                      />

                      <p className="m-0 text-xs text-[var(--text-sub)]" data-testid="edit-review-media-locked">
                        {t("post.editReviewMediaLocked")}
                      </p>
                    </div>
                  )}

                  <div className="flex justify-end gap-2">
                    <Button disabled={isBusy("edit")} type="button" variant="outline" onClick={closeDialog}>
                      {t("post.cancel")}
                    </Button>
                    <Button
                      type="submit"
                      data-testid="save-post-edit"
                      disabled={isBusy("edit") || editHydrating}
                    >
                      {t("post.editSave")}
                    </Button>
                  </div>
                </form>
              </div>
            ) : null
          ) : dialogKind === "delete" ? (
            <div className="grid gap-4">
              <p>{t("post.deleteDialogBody")}</p>
              <div className="flex justify-end gap-2">
                <Button disabled={isBusy("delete")} variant="outline" onClick={closeDialog}>
                  {t("post.cancel")}
                </Button>
                <Button
                  variant="destructive"
                  data-testid="delete-post-confirm"
                  disabled={isBusy("delete")}
                  onClick={async () => {
                    if (!(await runAction("delete", () => deletePost(post.id)))) return;
                    deleting.current = true;
                    closeDialog();
                    setToast(locale === "en" ? "Post deleted" : "Đã xóa bài viết");
                    requestAnimationFrame(() =>
                      document.getElementById("mainContent")?.focus({ preventScroll: true }),
                    );
                  }}
                >
                  {t("post.deleteConfirm")}
                </Button>
              </div>
            </div>
          ) : dialogKind === "copy" ? (
            <>
              <p>{locale === "en" ? "Copy this link to open the post directly." : "Sao chép liên kết bên dưới để mở trực tiếp bài viết."}</p>
              <Input
                aria-label={locale === "en" ? "Post link" : "Liên kết bài viết"}
                readOnly
                value={typeof location === "undefined" ? "" : `${location.origin}/post/${post.id}`}
              />
            </>
          ) : dialogKind === "report" || dialogKind === "report-comment" ? (
            <form
              className="grid gap-4"
              onSubmit={async (e) => {
                e.preventDefault();
                const formData = new FormData(e.currentTarget);
                const reason = String(formData.get("reason"));
                const details = String(formData.get("details") ?? "").trim().slice(0, 500);
                if (!reason) return;
                if (dialogKind === "report-comment" && reportingCommentId && typeof reportTarget === "function") {
                  if (
                    !(await runAction("report", () =>
                      reportTarget("COMMENT", reportingCommentId, reason, details),
                    ))
                  )
                    return;
                  setReportingCommentId(null);
                  closeDialog();
                  setToast(locale === "en" ? "Report submitted" : "Đã gửi báo cáo");
                  return;
                }
                if (
                  !(await runAction("report", () =>
                    reportPost(post.id, reason, details),
                  ))
                )
                  return;
                closeDialog();
                setToast(locale === "en" ? "Report submitted" : "Đã gửi báo cáo");
              }}
            >
              <p>{locale === "en" ? "Send this report to the moderation team." : "Gửi báo cáo này đến đội ngũ kiểm duyệt."}</p>
              <label>
                {locale === "en" ? "Reason" : "Lý do"}
                <select name="reason" required disabled={isBusy("report")}>
                  <option value="">{locale === "en" ? "Select a reason" : "Chọn lý do"}</option>
                  <option value="SPAM">Spam</option>
                  <option value="HARASSMENT">{locale === "en" ? "Harassment" : "Quấy rối"}</option>
                  <option value="HATE_SPEECH">{locale === "en" ? "Hate speech" : "Ngôn từ thù ghét"}</option>
                  <option value="NUDITY">{locale === "en" ? "Nudity" : "Nội dung nhạy cảm"}</option>
                  <option value="VIOLENCE">{locale === "en" ? "Violence" : "Bạo lực"}</option>
                  <option value="MISINFORMATION">{locale === "en" ? "Misinformation" : "Thông tin sai lệch"}</option>
                  <option value="OTHER">{locale === "en" ? "Other" : "Khác"}</option>
                </select>
              </label>
              <label>
                {locale === "en" ? "More details" : "Chi tiết thêm"}
                <textarea
                  name="details"
                  maxLength={500}
                  disabled={isBusy("report")}
                  placeholder={locale === "en" ? "Optional context" : "Thông tin bổ sung (tùy chọn)"}
                />
              </label>
              <Button type="submit" disabled={isBusy("report")} className="primary-btn">
                {t("post.reportSubmit")}
              </Button>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </article>
  );
}

export const PostCard = typeof memo === "function" ? memo(PostCardImpl) : PostCardImpl;
