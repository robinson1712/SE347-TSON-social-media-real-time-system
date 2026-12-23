"use client";

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { motion } from "motion/react";
import {
  ChevronDown,
  FileText,
  Globe,
  ImagePlus,
  MapPin,
  Minus,
  Smile,
  Star,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useSocial } from "@/components/social-provider";
import type { ApiError } from "@/lib/api-client";
import { PlaceTargetPicker } from "@/components/place-target-picker";
import { DeepReviewSection } from "@/components/deep-review-section";
import { ReviewAiAssist } from "@/components/review-ai-assist";
import { emojiGroups, normalize } from "@/lib/data";
import { DEFAULT_LOCALE, resolveLocaleTools, translate, type CopyKey, type Locale } from "@/lib/i18n";
import { userSafeError } from "@/lib/ui-error";
import type { Attachment } from "@/lib/types";
import { assetUrl } from "@/lib/adapters";
import { isPlaceInteractionClosed } from "@/lib/place-contract";
import {
  AUDIENCE_OPTIONS,
  buildCreateTypedPostBody,
  createIdempotencyKey,
  mapTypedPostError,
  normalizeAudiencePreference,
  targetCategoryId,
  validateTypedPostDraft,
  type DeepReviewDraftRow,
  type PlaceTarget,
  type PostType,
  type TypedPostValidationErrors,
} from "@/lib/place-post-contract";

const MAX_ATTACHMENTS = 20;
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const ACCEPTED_FILE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "video/mp4",
  "video/webm",
  "video/quicktime",
];
const POST_TYPE_LABELS: Record<PostType, string> = { SHARE: "Chia sẻ", REVIEW: "Đánh giá" };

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

const emojis = emojiGroups.flatMap(([id, , group, records]) =>
  records.split("|").map((record) => {
    const [emoji, ...words] = record.split(" ");
    return { id, group, emoji, name: words.join(" ") };
  }),
);

function EmojiPicker({
  rememberSelection,
  onInsert,
  restoreSelection,
}: {
  rememberSelection: () => void;
  onInsert: (emoji: string) => void;
  restoreSelection: () => void;
}) {
  const [open, setOpen] = useState(false);
  const social = useSocial();
  const isEn = social.locale === "en";
  const [group, setGroup] = useState("faces");
  const [search, setSearch] = useState("");
  const inserted = useRef(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const query = normalize(search.trim());
  const matches = emojis.filter((item) =>
    query
      ? normalize(`${item.name} ${item.group} ${item.emoji}`).includes(query)
      : item.id === group,
  );

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) rememberSelection();
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id="emojiPickerBtn"
          type="button"
          variant="ghost"
          size="icon"
          className="emoji-picker-btn h-7 w-7 shrink-0"
          aria-label={isEn ? "Add Emoji" : "Thêm biểu tượng cảm xúc"}
          aria-controls="emojiMenu"
          aria-expanded={open}
        >
          <Smile aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        id="emojiMenu"
        className="emoji-menu z-[90] overflow-y-auto"
        side="top"
        align="end"
        sideOffset={12}
        collisionPadding={16}
        style={{
          position: "relative",
          bottom: "auto",
          right: "auto",
          width: "min(360px, calc(100vw - 32px))",
          maxHeight: "var(--radix-popover-content-available-height)",
        }}
        aria-label={isEn ? "Emoji picker" : "Bảng chọn biểu tượng"}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          searchInput.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          if (inserted.current) {
            event.preventDefault();
            inserted.current = false;
            restoreSelection();
          }
        }}
      >
        <div className="emoji-heading">
          <strong>{isEn ? "Emoji" : "Biểu tượng"}</strong>
          <span>{isEn ? `${emojis.length} to choose from` : `${emojis.length} lựa chọn`}</span>
        </div>
        <Input
          ref={searchInput}
          type="search"
          className="emoji-search"
          aria-label={isEn ? "Search emoji" : "Tìm biểu tượng"}
          placeholder={isEn ? "Search emoji…" : "Tìm biểu tượng…"}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          autoComplete="off"
        />
        <nav
          className="emoji-categories"
          aria-label={isEn ? "Emoji categories" : "Nhóm biểu tượng"}
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(9, minmax(0, 1fr))",
          }}
        >
          {emojiGroups.map(([id, icon, name]) => (
            <Button
              key={id}
              type="button"
              variant="ghost"
              size="icon"
              data-action="emoji-group"
              data-value={id}
              aria-label={name}
              title={name}
              aria-pressed={group === id}
              style={{ width: "100%", minWidth: 0 }}
              onClick={() => {
                setSearch("");
                setGroup(id);
              }}
            >
              {icon}
            </Button>
          ))}
        </nav>
        <p className="emoji-group-label" role="status">
          {query
            ? isEn
              ? `${matches.length} results`
              : `${matches.length} kết quả`
            : emojiGroups.find((item) => item[0] === group)?.[2]}
        </p>
        <div className="emoji-grid">
          {matches.map(({ id, emoji, name }, index) => (
            <Button
              key={`${id}-${index}`}
              type="button"
              variant="ghost"
              className="emoji-option"
              data-action="emoji"
              data-value={emoji}
              aria-label={name}
              title={name}
              onClick={() => {
                inserted.current = true;
                onInsert(emoji);
                setOpen(false);
              }}
            >
              {emoji}
            </Button>
          ))}
          {!matches.length && (
            <p className="emoji-empty">
              {isEn ? "No emoji found." : "Không tìm thấy biểu tượng phù hợp."}
            </p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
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

function targetLabel(target: PlaceTarget | null, locale: Locale): string | null {
  if (!target) return null;
  if (target.kind === "place") return target.place.name;
  return locale === "en" ? `${target.proposal.name} (pending)` : `${target.proposal.name} (chờ duyệt)`;
}

export function Composer({
  visible,
  initialExpanded = false,
  modal = false,
  onPublished,
}: {
  visible: boolean;
  initialExpanded?: boolean;
  modal?: boolean;
  onPublished?: () => void;
}) {
  const social = useSocial();
  const { locale, t } = safeLocale(social);
  const {
    self,
    session,
    createTypedPost,
    uploadMedia,
    preferences,
    preview,
    setPreview,
    trackObjectURL,
    releaseObjectURL,
    setToast,
    composerDraft,
    setComposerDraft,
    composerSignal,
  } = social;
  const [expanded, setExpanded] = useState(initialExpanded || modal);
  const [publishing, setPublishing] = useState(false);
  const [deepReviewExpanded, setDeepReviewExpanded] = useState(false);
  const [reviewAiUnavailable, setReviewAiUnavailable] = useState(false);
  const publishingRef = useRef(false);
  const { text: draftText, attachments, audience: selectedAudience } = composerDraft;
  const [localText, setLocalText] = useState(draftText ?? "");
  const lastSyncedTextRef = useRef(draftText ?? "");
  const localTextRef = useRef(localText);
  const draftSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const postType: PostType = composerDraft.postType ?? "SHARE";
  const target = composerDraft.target ?? null;
  const authorScore = composerDraft.authorScore ?? null;
  const attributes = useMemo<DeepReviewDraftRow[]>(
    () => composerDraft.attributes ?? [],
    [composerDraft.attributes],
  );
  const syncTextNow = (next: string) => {
    if (draftSyncTimerRef.current && typeof clearTimeout === "function") {
      clearTimeout(draftSyncTimerRef.current);
      draftSyncTimerRef.current = null;
    }
    localTextRef.current = next;
    lastSyncedTextRef.current = next;
    setComposerDraft((draft) => (draft.text === next ? draft : { ...draft, text: next }));
  };
  const setText = (next: string) => {
    setLocalText(next);
    localTextRef.current = next;
    if (typeof setTimeout !== "function") {
      syncTextNow(next);
      return;
    }
    if (draftSyncTimerRef.current && typeof clearTimeout === "function") {
      clearTimeout(draftSyncTimerRef.current);
    }
    draftSyncTimerRef.current = setTimeout(() => {
      draftSyncTimerRef.current = null;
      lastSyncedTextRef.current = next;
      setComposerDraft((draft) => (draft.text === next ? draft : { ...draft, text: next }));
    }, 300);
  };
  useEffect(() => {
    localTextRef.current = localText;
  }, [localText]);
  useEffect(() => {
    const incoming = draftText ?? "";
    if (incoming !== lastSyncedTextRef.current) {
      if (draftSyncTimerRef.current) {
        clearTimeout(draftSyncTimerRef.current);
        draftSyncTimerRef.current = null;
      }
      lastSyncedTextRef.current = incoming;
      setLocalText(incoming);
    }
  }, [draftText]);
  useEffect(() => {
    return () => {
      if (draftSyncTimerRef.current) {
        clearTimeout(draftSyncTimerRef.current);
        draftSyncTimerRef.current = null;
        const latest = localTextRef.current;
        if (latest !== lastSyncedTextRef.current) {
          lastSyncedTextRef.current = latest;
          setComposerDraft((draft) => (draft.text === latest ? draft : { ...draft, text: latest }));
        }
      }
    };
  }, [setComposerDraft]);
  const text = localText;
  const setAttachments = (next: Attachment[]) => setComposerDraft((draft) => ({ ...draft, attachments: next }));
  const setSelectedAudience = (next: string | null) => setComposerDraft((draft) => ({ ...draft, audience: next }));
  const setPostType = (next: PostType) => setComposerDraft((draft) => ({ ...draft, postType: next }));
  const setAuthorScore = (next: number | null) => setComposerDraft((draft) => ({ ...draft, authorScore: next }));
  const setAttributes = (next: DeepReviewDraftRow[]) => setComposerDraft((draft) => ({ ...draft, attributes: next }));
  const setTarget = (next: PlaceTarget) =>
    setComposerDraft((draft) => {
      const sameCategory = targetCategoryId(next) === targetCategoryId(draft.target ?? null);
      const isTempClosed =
        next.kind === "place" &&
        !isPlaceInteractionClosed(next.place) &&
        next.place.businessStatus === "TEMPORARILY_CLOSED";
      const forceShare = isTempClosed && (draft.postType ?? "SHARE") === "REVIEW";
      return {
        ...draft,
        target: next,
        postType: forceShare ? "SHARE" : draft.postType,
        authorScore: forceShare || !sameCategory ? null : draft.authorScore,
        // A target from another category cannot keep deep-review attributes (422 INVALID_ATTRIBUTE).
        attributes: forceShare || !sameCategory ? [] : draft.attributes ?? [],
      };
    });
  const targetPlace = target?.kind === "place" ? target.place : null;
  const reviewCategoryId = targetCategoryId(target);
  // The section used to reset when it unmounted, including when the draft is cleared.
  if (deepReviewExpanded && (!visible || !expanded || postType !== "REVIEW" || !reviewCategoryId)) {
    setDeepReviewExpanded(false);
  }
  const targetClosedHard = isPlaceInteractionClosed(targetPlace);
  const targetTempClosed = Boolean(targetPlace && !targetClosedHard && targetPlace.businessStatus === "TEMPORARILY_CLOSED");
  const reviewTabBlocked = targetTempClosed || targetClosedHard;
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<TypedPostValidationErrors | null>(null);
  const [submitError, setSubmitError] = useState("");
  const [notice, setNotice] = useState("");
  const audience = normalizeAudiencePreference(selectedAudience ?? preferences.audience);
  const input = useRef<HTMLTextAreaElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const mediaInput = useRef<HTMLInputElement>(null);
  const selection = useRef({ start: 0, end: 0 });
  const focusTarget = useRef<"input" | "toggle" | null>(null);
  const retiredURLs = useRef(new Set<string>());
  const idempotency = useRef<{ fingerprint: string; key: string } | null>(null);
  const lastHandledSignal = useRef(0);

  useLayoutEffect(() => {
    if (!visible || !focusTarget.current) return;
    const { start, end } = selection.current;
    const targetElement = focusTarget.current === "input" ? input.current : toggle.current;
    targetElement?.focus({ preventScroll: true });
    if (focusTarget.current === "input")
      input.current?.setSelectionRange(start, end);
    focusTarget.current = null;
  }, [expanded, visible]);

  // `/places/[id]` and `SpatialMapRail` open the inline studio dock with scroll & focus.
  useEffect(() => {
    if (!visible || !composerSignal || composerSignal === lastHandledSignal.current) return;
    const timer = setTimeout(() => {
      lastHandledSignal.current = composerSignal;
      setNotice("");
      if (input.current) {
        input.current.focus({ preventScroll: true });
      } else {
        focusTarget.current = "input";
      }
      setExpanded(true);
      if (typeof document !== "undefined" && !modal) {
        const reducedMotion =
          typeof window !== "undefined" &&
          typeof window.matchMedia === "function" &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        document
          .getElementById("shareDock")
          ?.scrollIntoView?.({ behavior: reducedMotion ? "auto" : "smooth", block: "center" });
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [visible, composerSignal, modal]);

  useEffect(() => {
    // A replaced attachment remains valid for as long as the viewer uses it.
    for (const url of retiredURLs.current) {
      if (preview?.url !== url) {
        releaseObjectURL(url);
        retiredURLs.current.delete(url);
      }
    }
  }, [preview, releaseObjectURL]);

  function rememberSelection() {
    if (input.current)
      selection.current = {
        start: input.current.selectionStart,
        end: input.current.selectionEnd,
      };
  }

  function insertEmoji(emoji: string) {
    const { start, end } = selection.current;
    setText(text.slice(0, start) + emoji + text.slice(end));
    selection.current = {
      start: start + emoji.length,
      end: start + emoji.length,
    };
  }

  function restoreSelection() {
    const { start, end } = selection.current;
    input.current?.focus({ preventScroll: true });
    input.current?.setSelectionRange(start, end);
  }

  function retireAttachment(attachment: Attachment) {
    if (preview?.url === attachment.url) retiredURLs.current.add(attachment.url);
    else releaseObjectURL(attachment.url);
  }

  function attachFiles(files: FileList | null) {
    if (!files?.length) return;
    const room = MAX_ATTACHMENTS - attachments.length;
    if (room <= 0) {
      setToast(
        locale === "en"
          ? `Each post can attach up to ${MAX_ATTACHMENTS} files.`
          : `Mỗi bài viết chỉ đính kèm tối đa ${MAX_ATTACHMENTS} tệp.`,
        true,
      );
      return;
    }
    const next: Attachment[] = [];
    for (const file of Array.from(files).slice(0, room)) {
      if (!ACCEPTED_FILE_TYPES.includes(file.type) || file.size >= MAX_FILE_BYTES) {
        setToast(
          locale === "en"
            ? "Choose a JPEG, PNG, GIF, WebP, MP4, WebM, or MOV file under 50 MB."
            : "Chọn tệp JPEG, PNG, GIF, WebP, MP4, WebM hoặc MOV dưới 50 MB.",
          true,
        );
        continue;
      }
      try {
        const url = URL.createObjectURL(file);
        trackObjectURL(url, file);
        next.push({
          type: file.type.startsWith("image/") ? "image" : file.type.startsWith("video/") ? "video" : "document",
          url,
          name: file.name,
          file,
        });
      } catch {
        setToast(
          locale === "en"
            ? "Could not read this file. Please choose another."
            : "Không đọc được tệp này. Chọn tệp khác.",
          true,
        );
      }
    }
    if (next.length) setAttachments([...attachments, ...next]);
  }

  function removeAttachment(attachment: Attachment) {
    retireAttachment(attachment);
    if (preview?.url === attachment.url) setPreview(null);
    setAttachments(attachments.filter(item => item.url !== attachment.url));
    input.current?.focus({ preventScroll: true });
  }

  function clearDraft() {
    for (const attachment of attachments) retireAttachment(attachment);
    setLocalText("");
    localTextRef.current = "";
    syncTextNow("");
    setAttachments([]);
    setPostType("SHARE");
    setAuthorScore(null);
    setAttributes([]);
    setReviewAiUnavailable(false);
    setComposerDraft((draft) => ({ ...draft, text: "", target: null }));
    selection.current = { start: 0, end: 0 };
  }

  async function resolveMediaIds(): Promise<string[]> {
    const ids: string[] = [];
    for (const attachment of attachments) {
      if (attachment.mediaId) ids.push(attachment.mediaId);
      else if (attachment.file) {
        const uploaded = await uploadMedia(attachment.file, "POST");
        if (!uploaded.mediaId) {
          throw new Error(
            locale === "en"
              ? "Upload did not complete. Please try again."
              : "Tải tệp lên chưa hoàn tất. Vui lòng thử lại.",
          );
        }
        ids.push(uploaded.mediaId);
      } else if (attachment.url.startsWith("blob:")) {
        throw new Error(
          locale === "en"
            ? "Attachment is not uploaded yet. Please re-attach and try again."
            : "Tệp chưa được tải lên. Vui lòng chọn lại tệp và thử lại.",
        );
      }
    }
    return [...new Set(ids)];
  }

  async function publish() {
    if (publishingRef.current) return;
    syncTextNow(localTextRef.current);
    const draft = {
      postType,
      target,
      visibility: audience === "Friends" ? "FRIENDS" : "PUBLIC",
      content: localTextRef.current,
      mediaIds: attachments.map(attachment => attachment.mediaId).filter((id): id is string => !!id),
      authorScore,
      attributes,
    };
    // Files that are not uploaded yet still satisfy the content-or-media rule.
    const pendingMedia = draft.mediaIds.length === 0 && attachments.length > 0;
    const errors = validateTypedPostDraft(pendingMedia ? { ...draft, mediaIds: ["pending-upload"] } : draft);
    if (errors) {
      setFieldErrors(errors);
      setSubmitError("");
      setNotice("");
      setToast(
        locale === "en"
          ? "Please review the post details before publishing."
          : "Kiểm tra lại thông tin bài viết trước khi gửi.",
        true,
      );
      if (errors.contentOrMedia) input.current?.focus({ preventScroll: true });
      return;
    }
    publishingRef.current = true;
    setPublishing(true);
    setFieldErrors(null);
    setSubmitError("");
    setNotice("");
    try {
      const mediaIds = await resolveMediaIds();
      const body = buildCreateTypedPostBody({ ...draft, mediaIds });
      // Retrying the same payload must reuse the same key; editing rotates it (409 IDEMPOTENCY_KEY_REUSED).
      const fingerprint = JSON.stringify(body);
      if (idempotency.current?.fingerprint !== fingerprint) {
        idempotency.current = { fingerprint, key: createIdempotencyKey() };
      }
      const created = await createTypedPost(body, idempotency.current.key);
      idempotency.current = null;
      const skippedAttributes = postType === "REVIEW" ? attributes.filter(row => row.score === null).length : 0;
      const skippedSuffix =
        skippedAttributes > 0
          ? locale === "en"
            ? ` (skipped ${skippedAttributes} unrated attribute${skippedAttributes > 1 ? "s" : ""})`
            : ` (đã bỏ qua ${skippedAttributes} thuộc tính chưa chấm sao)`
          : "";
      if (created.publishStatus === "PENDING_PLACE") {
        clearDraft();
        setNotice(
          locale === "en"
            ? `Post saved and awaiting place approval.${skippedSuffix}`
            : `Bài viết đã được lưu ở trạng thái chờ duyệt địa điểm.${skippedSuffix}`,
        );
        setToast(
          locale === "en"
            ? `Post is awaiting place approval.${skippedSuffix}`
            : `Bài viết đang chờ duyệt địa điểm.${skippedSuffix}`,
        );
        onPublished?.();
      } else {
        clearDraft();
        setToast(
          locale === "en"
            ? `Post published to the feed.${skippedSuffix}`
            : `Bài viết đã được đăng lên bảng tin.${skippedSuffix}`,
        );
        onPublished?.();
      }
      input.current?.focus({ preventScroll: true });
    } catch (cause) {
      // Keep the draft and the idempotency key: the user retries the same payload.
      if ((cause as ApiError).code === "IDEMPOTENCY_KEY_REUSED") {
        // The server saw this key with a different payload; replaying it would deadlock the retry.
        idempotency.current = null;
      }
      const rawError = mapTypedPostError(cause, "create", locale);
      const localizedError =
        typeof userSafeError === "function"
          ? userSafeError(
              rawError,
              locale === "en" ? "Could not publish post. Please try again." : "Không thể đăng bài viết. Vui lòng thử lại.",
              locale,
            )
          : rawError;
      setSubmitError(localizedError);
    } finally {
      publishingRef.current = false;
      setPublishing(false);
    }
  }

  const targetText = targetLabel(target, locale);
  const postTypeLabels: Record<PostType, string> = {
    SHARE: locale === "en" ? "Share" : "Chia sẻ",
    REVIEW: locale === "en" ? "Review" : "Đánh giá",
  };
  const selfDisplayName = self.name?.trim() || "User";
  const selfAvatarSrc = resolveAvatarSrc(self.avatar, selfDisplayName);

  return (
    <motion.div
      id={modal ? "shareDockModal" : "shareDock"}
      role="region"
      aria-label={t("composer.title")}
      hidden={!visible}
      className={modal ? "w-full" : `bento-shell w-full ${expanded ? "is-active" : ""}`}
      initial={false}
      onPointerDownCapture={() => setKeyboardFocus(false)}
      onKeyDownCapture={(event) => {
        if (event.key === "Tab") setKeyboardFocus(true);
      }}
    >
      <div className={modal ? "p-0" : "bento-core p-4"}>
        {!modal && (
        <div hidden={expanded} style={{ display: expanded ? "none" : "flex" }} className="flex-col gap-3">
          <Button
            ref={toggle}
            id="composerToggle"
            type="button"
            variant="ghost"
            className="w-full h-auto justify-start gap-3 rounded-2xl px-3.5 py-3 text-left transition-colors hover:brightness-105"
            aria-label={t("composer.toggleOpen")}
            aria-expanded={expanded}
            aria-controls="composerPanel"
            style={{
              backgroundColor: "var(--surface-subtle)",
              color: "var(--text-main)",
            }}
            onClick={(event) => {
              setKeyboardFocus(event.detail === 0);
              focusTarget.current = "input";
              setExpanded(true);
            }}
          >
            <span className="vibe-avatar-ring inline-flex shrink-0">
              <img
                className="w-10 h-10 rounded-full object-cover shrink-0 block"
                src={selfAvatarSrc}
                alt=""
                onError={(event) => {
                  const fallback = monogramDataUrl(selfDisplayName);
                  if (event.currentTarget.src !== fallback) event.currentTarget.src = fallback;
                }}
              />
            </span>
            <span className="text-[13px] sm:text-sm font-medium truncate flex-1" style={{ color: "var(--text-sub)" }}>
              {locale === "en" ? "Where did you chill? Drop a review…" : "Hôm nay chill đâu? Review liền…"}
            </span>
          </Button>

          <div
            className="grid grid-cols-3 gap-1.5 sm:gap-2 pt-2.5 border-t"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={() => {
                setPostType("SHARE");
                setExpanded(true);
                setTimeout(() => mediaInput.current?.click(), 50);
              }}
              className="inline-flex items-center justify-center gap-1.5 sm:gap-2 rounded-xl min-h-[38px] px-2 text-[11.5px] sm:text-xs font-semibold border-0 bg-transparent hover:bg-[var(--surface-subtle)] cursor-pointer transition-colors whitespace-nowrap"
              style={{ color: "var(--text-main)" }}
            >
              <span
                className="w-6 h-6 rounded-lg inline-flex items-center justify-center shrink-0"
                style={{ backgroundColor: "rgba(56, 189, 248, 0.14)", color: "var(--status-open)" }}
                aria-hidden="true"
              >
                <ImagePlus size={14} />
              </span>
              <span>{locale === "en" ? "Photo" : "Ảnh / Video"}</span>
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={() => {
                setPostType("REVIEW");
                setExpanded(true);
              }}
              className="inline-flex items-center justify-center gap-1.5 sm:gap-2 rounded-xl min-h-[38px] px-2 text-[11.5px] sm:text-xs font-semibold border-0 bg-transparent hover:bg-[var(--surface-subtle)] cursor-pointer transition-colors whitespace-nowrap"
              style={{ color: "var(--text-main)" }}
            >
              <span
                className="w-6 h-6 rounded-lg inline-flex items-center justify-center shrink-0"
                style={{ backgroundColor: "rgba(251, 191, 36, 0.14)", color: "var(--score-amber)" }}
                aria-hidden="true"
              >
                <Star size={14} />
              </span>
              <span>{locale === "en" ? "Review" : "Đánh giá"}</span>
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={() => {
                setExpanded(true);
                setPickerOpen(true);
              }}
              className="inline-flex items-center justify-center gap-1.5 sm:gap-2 rounded-xl min-h-[38px] px-2 text-[11.5px] sm:text-xs font-semibold border-0 bg-transparent hover:bg-[var(--surface-subtle)] cursor-pointer transition-colors whitespace-nowrap"
              style={{ color: "var(--text-main)" }}
            >
              <span
                className="w-6 h-6 rounded-lg inline-flex items-center justify-center shrink-0"
                style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-ink)" }}
                aria-hidden="true"
              >
                <MapPin size={14} />
              </span>
              <span>{locale === "en" ? "Place" : "Địa điểm"}</span>
            </motion.button>
          </div>
        </div>
        )}

        <div id="composerPanel" className="composer-panel flex flex-col gap-3" hidden={!expanded}>
          {visible && expanded && (
            <>
              <fieldset disabled={publishing} style={{ display: "contents" }} aria-busy={publishing}>
                <div
                  className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 pb-2.5 border-b"
                  style={{ borderColor: "var(--border-subtle)" }}
                >
                  {!modal && (
                    <span
                      className="order-1 flex-1 sm:flex-initial text-sm font-bold truncate min-w-0"
                      style={{ color: "var(--text-main)" }}
                    >
                      {t("composer.title")}
                    </span>
                  )}
                  <div
                    role="tablist"
                    aria-label={t("composer.title")}
                    className={`${modal ? "flex w-full sm:inline-flex sm:w-auto" : "order-3 sm:order-2 flex w-full sm:inline-flex sm:w-auto sm:mr-auto"} items-center rounded-full p-0.5 border shrink-0`}
                    style={{
                      backgroundColor: "var(--surface-subtle)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    {(["SHARE", "REVIEW"] as PostType[]).map(value => (
                      <Button
                        key={value}
                        type="button"
                        role="tab"
                        id={`postTypeTab${value}`}
                        aria-selected={postType === value}
                        variant="ghost"
                        size="sm"
                        className="flex-1 sm:flex-initial h-7 rounded-full px-3 text-xs font-semibold whitespace-nowrap"
                        style={{
                          backgroundColor: postType === value ? "var(--accent)" : "transparent",
                          color: postType === value ? "var(--accent-fg)" : "var(--text-sub)",
                        }}
                        disabled={publishing || (value === "REVIEW" && reviewTabBlocked)}
                        onClick={() => {
                          if (value === "REVIEW" && reviewTabBlocked) return;
                          setPostType(value);
                          setFieldErrors(null);
                          if (value === "SHARE") setAttributes([]);
                        }}
                      >
                        {postTypeLabels[value] ?? POST_TYPE_LABELS[value]}
                      </Button>
                    ))}
                  </div>
                  {!modal && (
                    <Button
                      id="minimizeComposer"
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="order-2 sm:order-3 minimize-composer h-8 w-8 rounded-full shrink-0"
                      aria-label={t("composer.toggleClose")}
                      onClick={() => {
                        rememberSelection();
                        focusTarget.current = "toggle";
                        setExpanded(false);
                      }}
                    >
                      <Minus aria-hidden="true" size={16} />
                    </Button>
                  )}
                </div>

                <div
                  className={`share-input-capsule rounded-2xl px-3 py-2 border flex items-start gap-2.5 ${keyboardFocus ? "ring-2" : ""}`}
                  style={{
                    height: "auto",
                    minHeight: 56,
                    backgroundColor: "var(--surface-subtle)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  <div className="flex items-start pt-1 shrink-0 self-start">
                    <img
                      className="share-avatar-mini w-8 h-8 rounded-full object-cover shrink-0 border"
                      style={{ borderColor: "var(--border-subtle)" }}
                      src={selfAvatarSrc}
                      alt=""
                      onError={(event) => {
                        const fallback = monogramDataUrl(selfDisplayName);
                        if (event.currentTarget.src !== fallback) event.currentTarget.src = fallback;
                      }}
                    />
                  </div>
                  <Textarea
                    ref={input}
                    id="shareTextInput"
                    className="share-text-input flex-1 min-w-0 bg-transparent text-sm resize-none"
                    aria-label={t("composer.title")}
                    placeholder={postType === "REVIEW" ? t("composer.placeholderReview") : t("composer.placeholderShare")}
                    autoComplete="off"
                    rows={Math.max(2, Math.min(6, text.split("\n").length))}
                    value={text}
                    disabled={publishing}
                    style={{
                      minHeight: 44,
                      resize: "none",
                      outline: "none",
                      boxShadow: "none",
                      border: 0,
                      borderRadius: 0,
                      padding: "4px 0",
                      lineHeight: "20px",
                      color: "var(--text-main)",
                    }}
                    onChange={(event) => {
                      setText(event.target.value);
                      rememberSelection();
                    }}
                    onSelect={rememberSelection}
                    onBlur={rememberSelection}
                    onKeyDown={(event) => {
                      const composing = Boolean(event.nativeEvent?.isComposing) || event.nativeEvent?.keyCode === 229;
                      if (
                        event.key === "Enter" &&
                        (event.ctrlKey || event.metaKey) &&
                        !composing
                      ) {
                        event.preventDefault();
                        void publish();
                      }
                    }}
                  />
                  <EmojiPicker
                    rememberSelection={rememberSelection}
                    onInsert={insertEmoji}
                    restoreSelection={restoreSelection}
                  />
                </div>

                <div id="attachmentPreviewBar" className={`attachment-preview-bar ${attachments.length || targetText ? "has-items" : ""}`}>
                  {attachments.map((attachment) => (
                    <div key={attachment.url} className="preview-pill" data-type={attachment.type === "document" ? "file" : "image"}>
                      {attachment.type === "document" ? (
                        <a
                          className="preview-open-btn"
                          href={attachment.url}
                          download={attachment.name}
                          aria-label={locale === "en" ? `Download ${attachment.name}` : `Tải xuống ${attachment.name}`}
                        >
                          <FileText aria-hidden="true" size={14} />
                          <span className="truncate">{attachment.name}</span>
                        </a>
                      ) : (
                        <motion.button
                          type="button"
                          className="preview-open-btn"
                          transition={{ duration: 0.2 }}
                          aria-label={locale === "en" ? `Preview ${attachment.name}` : `Xem trước ${attachment.name}`}
                          onClick={() => setPreview({ ...attachment })}
                        >
                          {attachment.type === "video" ? (
                            <video src={attachment.url} muted playsInline preload="metadata" aria-hidden="true" />
                          ) : (
                            <img src={attachment.url} alt="" />
                          )}
                          <span className="truncate">{attachment.name}</span>
                        </motion.button>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="preview-remove-btn h-6 w-6 shrink-0"
                        aria-label={`${t("composer.removeAttachment")} ${attachment.name}`}
                        disabled={publishing}
                        onClick={() => removeAttachment(attachment)}
                      >
                        <X aria-hidden="true" size={12} />
                      </Button>
                    </div>
                  ))}
                  {targetText && (
                    <div className="preview-pill" data-type="location">
                      <Button
                        type="button"
                        variant="ghost"
                        className="preview-open-btn h-auto"
                        aria-label={`${t("composer.changePlacePrefix")}: ${targetText}`}
                        onClick={() => setPickerOpen(true)}
                      >
                        <MapPin aria-hidden="true" size={14} />
                        <span className="truncate">{targetText}</span>
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="preview-remove-btn h-6 w-6 shrink-0"
                        aria-label={t("composer.removeAttachment")}
                        disabled={publishing}
                        onClick={() => {
                          setComposerDraft((draft) => ({ ...draft, target: null, attributes: [] }));
                          input.current?.focus({ preventScroll: true });
                        }}
                      >
                        <X aria-hidden="true" size={12} />
                      </Button>
                    </div>
                  )}
                </div>

                {postType === "REVIEW" && (
                  <div
                    className="flex flex-wrap items-center gap-1.5 rounded-2xl px-3 py-2 border"
                    role="group"
                    aria-label={t("composer.starScoreLabel")}
                    style={{
                      backgroundColor: "var(--surface-subtle)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    <span className="text-xs font-semibold mr-1" style={{ color: "var(--text-main)" }}>
                      {t("composer.starScoreLabel")}
                    </span>
                    <div className="inline-flex items-center gap-1 shrink-0">
                      {[1, 2, 3, 4, 5].map(score => (
                        <Button
                          key={score}
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 rounded-full"
                          data-author-score={score}
                          aria-label={t("composer.starAria", { score })}
                          aria-pressed={authorScore === score}
                          disabled={publishing}
                          style={{ color: authorScore !== null && score <= authorScore ? "var(--score-amber)" : "var(--text-sub)" }}
                          onClick={() => setAuthorScore(authorScore === score ? null : score)}
                        >
                          <Star size={16} aria-hidden="true" fill={authorScore !== null && score <= authorScore ? "currentColor" : "none"} />
                        </Button>
                      ))}
                    </div>
                    {authorScore !== null && (
                      <span className="ml-auto text-xs font-bold tabular-nums" style={{ color: "var(--score-amber)" }}>
                        {authorScore}.0 / 5
                      </span>
                    )}
                    {fieldErrors?.authorScore && (
                      <p id="composerAuthorScoreError" role="alert" className="w-full text-xs text-destructive m-0">
                        {fieldErrors.authorScore}
                      </p>
                    )}
                  </div>
                )}

                {postType === "REVIEW" ? (
                  reviewCategoryId ? (
                    <DeepReviewSection
                      categoryId={reviewCategoryId}
                      rows={attributes}
                      onChange={setAttributes}
                      expanded={deepReviewExpanded}
                      onExpandedChange={setDeepReviewExpanded}
                      disabled={publishing}
                      locale={locale}
                    />
                  ) : (
                    <p id="composerReviewHint" role="status" className="text-xs m-0" style={{ color: "var(--text-sub)" }}>
                      {locale === "en"
                        ? "Select a place first to view category-specific review criteria."
                        : "Chọn địa điểm trước để xem các thuộc tính đánh giá."}
                    </p>
                  )
                ) : (
                  <p className="text-xs m-0" style={{ color: "var(--text-sub)" }}>
                    {t("composer.shareModeNote")}
                  </p>
                )}

                {postType === "REVIEW" && (
                  <ReviewAiAssist
                    key={JSON.stringify([targetPlace?.id, reviewCategoryId, localText, audience])}
                    placeId={targetPlace?.id ?? null}
                    categoryId={reviewCategoryId}
                    content={localText}
                    friends={audience === "Friends"}
                    rows={attributes}
                    onChange={setAttributes}
                    onApplied={() => setDeepReviewExpanded(true)}
                    unavailable={reviewAiUnavailable}
                    onUnavailable={() => setReviewAiUnavailable(true)}
                    disabled={publishing || reviewTabBlocked}
                    locale={locale}
                  />
                )}

                {targetTempClosed && (
                  <p
                    data-testid="composer-closure-notice"
                    role="status"
                    className="rounded-xl border px-3 py-2 text-xs font-medium m-0"
                    style={{
                      backgroundColor: "var(--score-amber-soft)",
                      borderColor: "color-mix(in srgb, var(--score-amber) 45%, var(--border-subtle))",
                      color: "var(--text-main)",
                    }}
                  >
                    {t("composer.closureTempNotice")}
                  </p>
                )}
                {targetClosedHard && (
                  <p
                    data-testid="composer-closure-notice"
                    role="alert"
                    className="rounded-xl border px-3 py-2 text-xs font-medium m-0"
                    style={{
                      backgroundColor: "color-mix(in srgb, var(--danger) 10%, var(--surface-subtle))",
                      borderColor: "color-mix(in srgb, var(--danger) 35%, var(--border-subtle))",
                      color: "var(--danger)",
                    }}
                  >
                    {targetPlace?.businessStatus === "RELOCATED"
                      ? t("composer.closureRelocatedNotice")
                      : t("composer.closurePermNotice")}
                  </p>
                )}
                {fieldErrors?.target && (
                  <p id="composerTargetError" role="alert" className="text-xs text-destructive m-0">
                    {fieldErrors.target}
                  </p>
                )}
                {fieldErrors?.contentOrMedia && (
                  <p id="composerContentError" role="alert" className="text-xs text-destructive m-0">
                    {fieldErrors.contentOrMedia}
                  </p>
                )}
                {fieldErrors?.mediaIds && (
                  <p id="composerMediaError" role="alert" className="text-xs text-destructive m-0">
                    {fieldErrors.mediaIds}
                  </p>
                )}
                {fieldErrors?.attributes && (
                  <p id="composerAttributesError" role="alert" className="text-xs text-destructive m-0">
                    {fieldErrors.attributes}
                  </p>
                )}
                {submitError && (
                  <p id="composerSubmitError" role="alert" className="text-xs text-destructive m-0">
                    {submitError}
                  </p>
                )}
                {notice && (
                  <p id="composerNotice" role="status" className="text-xs font-medium m-0" style={{ color: "var(--status-open)" }}>
                    {notice}
                  </p>
                )}

                <div className="share-actions-bar flex flex-wrap items-center justify-between gap-2 pt-2 border-t" style={{ height: "auto", minHeight: 34, borderColor: "var(--border-subtle)" }}>
                  <div className="share-tools-group flex flex-wrap items-center gap-2">
                    <Input
                      ref={mediaInput}
                      id="imageAttachmentInput"
                      type="file"
                      accept={ACCEPTED_FILE_TYPES.join(",")}
                      multiple
                      disabled={publishing}
                      hidden
                      aria-label={t("composer.addMedia")}
                      onChange={(event) => {
                        attachFiles(event.target.files);
                        event.target.value = "";
                      }}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      className="tool-btn h-8 rounded-full px-2.5 text-xs font-semibold"
                      title={t("composer.addMedia")}
                      disabled={publishing || attachments.length >= MAX_ATTACHMENTS}
                      onClick={() => mediaInput.current?.click()}
                    >
                      <ImagePlus aria-hidden="true" size={15} />
                      <span>{locale === "en" ? "Media" : "Ảnh/Video"}</span>
                    </Button>
                    <Button
                      id="placeTargetBtn"
                      type="button"
                      variant="ghost"
                      className="tool-btn h-8 rounded-full px-2.5 text-xs font-semibold"
                      title={t("composer.selectPlace")}
                      aria-label={targetText ? `${t("composer.selectPlace")}: ${targetText}` : t("composer.selectPlace")}
                      disabled={publishing}
                      onClick={() => setPickerOpen(true)}
                    >
                      <MapPin aria-hidden="true" size={15} />
                      <span>{t("composer.selectPlace")}</span>
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          id="privacySelectBtn"
                          type="button"
                          variant="ghost"
                          className="tool-btn privacy-select-btn h-8 rounded-full px-2.5 text-xs font-semibold"
                          title={t("composer.privacyLabel")}
                          aria-label={`${t("composer.privacyLabel")}: ${audience}`}
                        >
                          <Globe aria-hidden="true" size={15} />
                          <span id="privacyLabel">
                            {audience === "Friends" ? t("composer.privacyFriends") : t("composer.privacyPublic")}
                          </span>
                          <ChevronDown className="chevron-svg" aria-hidden="true" size={14} />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        id="privacyMenu"
                        className="privacy-menu show"
                        side="top"
                        align="start"
                        collisionPadding={16}
                        style={{ position: "relative", bottom: "auto", left: "auto" }}
                      >
                        <DropdownMenuRadioGroup
                          value={audience}
                          onValueChange={(value) => {
                            setSelectedAudience(value);
                            setToast(
                              locale === "en"
                                ? `Audience set to: ${value}`
                                : `Quyền riêng tư: ${value === "Friends" ? "Bạn bè" : "Công khai"}`,
                            );
                          }}
                        >
                          {AUDIENCE_OPTIONS.map((value) => (
                            <DropdownMenuRadioItem
                              key={value}
                              value={value}
                              className={`privacy-opt ${audience === value ? "active" : ""}`}
                              style={{ paddingLeft: 28 }}
                            >
                              {value === "Friends" ? t("composer.privacyFriends") : t("composer.privacyPublic")}
                            </DropdownMenuRadioItem>
                          ))}
                        </DropdownMenuRadioGroup>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>

                  <div className="flex items-center gap-2.5 ml-auto">
                    <span className="hidden sm:inline text-[11px]" style={{ color: "var(--text-sub)" }}>
                      {t("composer.ctrlEnterHint")}
                    </span>
                    <Button
                      id="sendPostBtn"
                      type="button"
                      className="send-post-btn rounded-full px-4 h-8 text-xs font-semibold"
                      style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}
                      onClick={() => void publish()}
                      disabled={publishing || targetClosedHard}
                    >
                      {publishing ? t("composer.publishing") : t("composer.publish")}
                    </Button>
                  </div>
                </div>
              </fieldset>
              <PlaceTargetPicker
                open={pickerOpen}
                onOpenChange={setPickerOpen}
                postType={postType}
                selected={target}
                accountId={session?.accountId}
                onSelect={setTarget}
                locale={locale}
              />
            </>
          )}
        </div>
      </div>
    </motion.div>
  );
}
