"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { motion } from "motion/react";
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Star,
  FileText,
  Globe,
  ImagePlus,
  MapPin,
  Minus,
  Plus,
  Smile,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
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
import { emojiGroups, normalize } from "@/lib/data";
import type { Attachment } from "@/lib/types";
import { assetUrl } from "@/lib/adapters";
import { api, ApiError } from "@/lib/api-client";
import type { AttributeDto, PageDto, PlaceDto, ProposalDto } from "@/lib/backend";
import {
  audienceToVisibility,
  composerAudiences,
  mapPostFieldErrors,
  parseScoreInput,
  placeAudience,
  placeWriteBlockedReason,
  postKinds,
  validatePlaceLinkedDraft,
  visibilityLabel,
  type ComposerFieldErrors,
  type PlaceTarget,
  type ReviewAttributeDraft,
} from "@/lib/place-post";
import { businessStatusLabel } from "@/lib/place-search";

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
          aria-label="Add Emoji"
          aria-controls="emojiMenu"
          aria-expanded={open}
        >
          <Smile aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        id="emojiMenu"
        className="emoji-menu z-[70] overflow-y-auto"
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
        aria-label="Emoji picker"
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
          <strong>Emoji</strong>
          <span>{emojis.length} to choose from</span>
        </div>
        <Input
          ref={searchInput}
          type="search"
          className="emoji-search"
          aria-label="Search emoji"
          placeholder="Search emoji…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          autoComplete="off"
        />
        <nav
          className="emoji-categories"
          aria-label="Emoji categories"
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
            ? `${matches.length} results`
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
          {!matches.length && <p className="emoji-empty">No emoji found.</p>}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** PB-16 / PB-17: pick the Place (or one of the author's pending Proposals) the Post is linked to. */
function LocationDialog({
  selected,
  onSelect,
  children,
}: {
  selected?: PlaceTarget;
  onSelect: (target: PlaceTarget) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [places, setPlaces] = useState<PlaceDto[]>([]);
  const [proposals, setProposals] = useState<ProposalDto[]>([]);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const request = useRef(0);
  const input = useRef<HTMLInputElement>(null);

  function clearTimer() {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  async function loadPlaces(value: string) {
    const current = ++request.current;
    setPending(true);
    setFailed(false);
    try {
      const params = new URLSearchParams({ page: "0", size: "20", ...(value.trim() ? { q: value.trim() } : {}) });
      const page = await api.request<PageDto<PlaceDto>>(`/api/places?${params}`);
      if (current === request.current) setPlaces(page.content);
    } catch {
      if (current === request.current) { setPlaces([]); setFailed(true); }
    } finally {
      if (current === request.current) setPending(false);
    }
  }

  function changeOpen(next: boolean) {
    clearTimer();
    if (next) {
      setSearch("");
      void loadPlaces("");
      // Only the author's own PENDING Proposals may be targeted (AC1/AC3).
      api.request<ProposalDto[]>("/api/place-proposals/mine").then(setProposals, () => setProposals([]));
    } else request.current++;
    setOpen(next);
  }

  function searchLocations(value: string) {
    setSearch(value);
    setPending(true);
    clearTimer();
    timer.current = setTimeout(() => {
      timer.current = null;
      void loadPlaces(value);
    }, 300);
  }

  const query = normalize(search.trim());
  const pendingMatches = proposals.filter((proposal) => !query || normalize(`${proposal.name} ${proposal.address || ""}`).includes(query));
  const choose = (target: PlaceTarget) => { onSelect(target); changeOpen(false); };

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      {children}
      <DialogContent
        className="platform-dialog location-dialog"
        style={{
          width: "min(480px, calc(100vw - 32px))",
          maxHeight: "calc(100dvh - 32px)",
          overflowY: "auto",
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          input.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Chọn địa điểm</DialogTitle>
          <DialogDescription>
            Mỗi bài viết phải gắn với một địa điểm hoặc một đề xuất địa điểm đang chờ duyệt của bạn.
          </DialogDescription>
        </DialogHeader>
        <Input
          ref={input}
          id="locationSearch"
          type="search"
          aria-label="Tìm địa điểm"
          placeholder="Tìm tên địa điểm…"
          autoComplete="off"
          value={search}
          onChange={(event) => searchLocations(event.target.value)}
        />
        <p id="locationStatus" className="location-status" role="status">
          {pending
            ? "Đang tìm địa điểm…"
            : failed
              ? "Không tải được danh sách địa điểm. Hãy thử lại."
              : places.length || pendingMatches.length
                ? `${places.length} địa điểm${pendingMatches.length ? ` · ${pendingMatches.length} đề xuất chờ duyệt` : ""}`
                : "Không tìm thấy địa điểm. Bạn có thể đề xuất địa điểm mới."}
        </p>
        <div
          id="locationResults"
          className="location-results"
          aria-busy={pending}
        >
          {places.map((place) => {
            const active = selected?.kind === "place" && selected.id === place.id;
            const statusLabel = businessStatusLabel(place.businessStatus);
            return (
              <Button
                key={`place-${place.id}`}
                type="button"
                variant="ghost"
                className="location-option h-auto whitespace-normal"
                data-place-id={place.id}
                data-business-status={place.businessStatus || "ACTIVE"}
                aria-pressed={active}
                onClick={() => choose({
                  kind: "place",
                  id: place.id,
                  name: place.name,
                  detail: place.location?.address || undefined,
                  primaryCategoryId: place.primaryCategoryId,
                  businessStatus: place.businessStatus,
                })}
              >
                <span className="location-pin shrink-0" aria-hidden="true">
                  <MapPin />
                </span>
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <strong>{place.name}</strong>
                  {place.location?.address && <small className="block">{place.location.address}</small>}
                  {statusLabel && <small className="block font-medium text-destructive">{statusLabel}</small>}
                </span>
                {active && <span aria-label="Đã chọn">✓</span>}
              </Button>
            );
          })}
          {pendingMatches.length > 0 && (
            <p className="location-status" id="pendingProposalHeading">Đề xuất của bạn đang chờ duyệt</p>
          )}
          {pendingMatches.map((proposal) => {
            const active = selected?.kind === "proposal" && selected.id === proposal.id;
            return (
              <Button
                key={`proposal-${proposal.id}`}
                type="button"
                variant="ghost"
                className="location-option h-auto whitespace-normal"
                data-proposal-id={proposal.id}
                aria-pressed={active}
                onClick={() => choose({
                  kind: "proposal",
                  id: proposal.id,
                  name: proposal.name,
                  detail: proposal.address || undefined,
                  primaryCategoryId: proposal.primaryCategoryId,
                })}
              >
                <span className="location-pin" aria-hidden="true">
                  <Clock />
                </span>
                <span>
                  <strong>{proposal.name}</strong>
                  <small>Chờ duyệt · bài viết chỉ hiển thị sau khi đề xuất được duyệt</small>
                </span>
                {active && <span aria-label="Đã chọn">✓</span>}
              </Button>
            );
          })}
        </div>
        <Link className="location-status underline" href="/place-proposals/new" onClick={() => changeOpen(false)}>
          Không thấy địa điểm? Đề xuất địa điểm mới
        </Link>
      </DialogContent>
    </Dialog>
  );
}

export function Composer({ visible }: { visible: boolean }) {
  const {
    self,
    createPost,
    preferences,
    preview,
    setPreview,
    trackObjectURL,
    releaseObjectURL,
    setToast,
    composerDraft,
    setComposerDraft,
  } = useSocial();
  const [expanded, setExpanded] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const publishingRef = useRef(false);
  const [fieldErrors, setFieldErrors] = useState<ComposerFieldErrors>({});
  const [submitError, setSubmitError] = useState<{ message: string; code?: string; status?: number } | null>(null);
  const [submitStatus, setSubmitStatus] = useState<{ message: string; publishStatus: string } | null>(null);
  const [attributeCatalogs, setAttributeCatalogs] = useState<Record<string, AttributeDto[]>>({});
  const [attributesLoadingCategory, setAttributesLoadingCategory] = useState<string | null>(null);
  const [attributesLoadError, setAttributesLoadError] = useState("");
  const seededCategoryRef = useRef<string | null>(null);

  const {
    text,
    attachment,
    target,
    postType = "SHARE",
    score,
    scoreInput,
    attributes = [],
    attributesOpen = false,
    audience: selectedAudience,
  } = composerDraft;
  const displayedScoreInput = scoreInput ?? (score !== undefined ? String(score) : "");
  const categoryId = target?.primaryCategoryId;
  const closedBlockReason = target?.kind === "place" ? placeWriteBlockedReason(target.businessStatus, postType) : null;
  const categoryAttributes = categoryId ? (attributeCatalogs[categoryId] ?? []) : [];
  const activeAttributeIds = new Set(attributes.map((item) => item.attributeId));
  const remainingAttributes = categoryAttributes.filter((item) => !activeAttributeIds.has(item.id));
  const nextSuggestedAttribute = remainingAttributes[0];
  const loadingAttributes = Boolean(categoryId && attributesLoadingCategory === categoryId);

  const setText = (next: string) => {
    setComposerDraft((draft) => ({ ...draft, text: next }));
    setFieldErrors((prev) => (prev.content ? { ...prev, content: undefined } : prev));
    setSubmitError(null);
    setSubmitStatus(null);
  };
  const setAttachment = (next: Attachment | null) => {
    setComposerDraft((draft) => ({ ...draft, attachment: next }));
    setFieldErrors((prev) => (prev.content ? { ...prev, content: undefined } : prev));
    setSubmitError(null);
    setSubmitStatus(null);
  };
  const setTarget = (next: PlaceTarget | undefined) => {
    const nextCategory = next?.primaryCategoryId;
    const categoryChanged = nextCategory !== target?.primaryCategoryId;
    if (categoryChanged) seededCategoryRef.current = null;
    setComposerDraft((draft) => {
      if (!categoryChanged) return { ...draft, target: next };
      const cached = nextCategory ? attributeCatalogs[nextCategory] : undefined;
      if (draft.attributesOpen && nextCategory && cached) {
        seededCategoryRef.current = nextCategory;
        return {
          ...draft,
          target: next,
          attributes: cached.length ? [{ attributeId: cached[0].id, score: null }] : [],
        };
      }
      return { ...draft, target: next, attributes: [] };
    });
    setFieldErrors((prev) => (prev.target || prev.attributes ? { ...prev, target: undefined, attributes: undefined } : prev));
    setSubmitError(null);
    setSubmitStatus(null);
    setAttributesLoadError("");
  };
  const setPostType = (next: "SHARE" | "REVIEW") => {
    setComposerDraft((draft) => ({ ...draft, postType: next }));
    setFieldErrors((prev) => (next === "SHARE" ? { ...prev, score: undefined, attributes: undefined } : prev));
    setSubmitError(null);
    setSubmitStatus(null);
  };
  const setStarScore = (value: number) => {
    setComposerDraft((draft) => ({ ...draft, score: value, scoreInput: String(value) }));
    setFieldErrors((prev) => (prev.score ? { ...prev, score: undefined } : prev));
    setSubmitError(null);
    setSubmitStatus(null);
  };
  const handleScoreInputChange = (raw: string) => {
    const parsed = parseScoreInput(raw);
    setComposerDraft((draft) => ({
      ...draft,
      scoreInput: raw,
      score: typeof parsed === "number" && Number.isInteger(parsed) && parsed >= 1 && parsed <= 5 ? parsed : undefined,
    }));
    setFieldErrors((prev) => (prev.score ? { ...prev, score: undefined } : prev));
    setSubmitError(null);
    setSubmitStatus(null);
  };
  const setSelectedAudience = (next: string | null) => {
    setComposerDraft((draft) => ({ ...draft, audience: next }));
    setSubmitError(null);
  };
  const toggleReviewAttributes = () => {
    const nextOpen = !attributesOpen;
    setAttributesLoadError("");
    setComposerDraft((draft) => {
      if (nextOpen && categoryId && attributeCatalogs[categoryId] && seededCategoryRef.current !== categoryId) {
        seededCategoryRef.current = categoryId;
        const catalog = attributeCatalogs[categoryId];
        return {
          ...draft,
          attributesOpen: true,
          attributes: draft.attributes?.length ? draft.attributes : catalog.length ? [{ attributeId: catalog[0].id, score: null }] : [],
        };
      }
      return { ...draft, attributesOpen: nextOpen };
    });
  };
  const setAttributeScore = (attributeId: string, value: number) => {
    setComposerDraft((draft) => ({
      ...draft,
      attributes: (draft.attributes ?? []).map((item) =>
        item.attributeId === attributeId ? { ...item, score: value } : item,
      ),
    }));
    setFieldErrors((prev) => (prev.attributes ? { ...prev, attributes: undefined } : prev));
    setSubmitError(null);
  };
  const removeAttribute = (attributeId: string) => {
    setComposerDraft((draft) => ({
      ...draft,
      attributes: (draft.attributes ?? []).filter((item) => item.attributeId !== attributeId),
    }));
    setFieldErrors((prev) => (prev.attributes ? { ...prev, attributes: undefined } : prev));
    setSubmitError(null);
  };
  const addNextAttribute = (attributeId?: string) => {
    const candidate = attributeId
      ? remainingAttributes.find((item) => item.id === attributeId)
      : nextSuggestedAttribute;
    if (!candidate) return;
    setComposerDraft((draft) => {
      const current: ReviewAttributeDraft[] = draft.attributes ?? [];
      if (current.some((item) => item.attributeId === candidate.id)) return draft;
      return { ...draft, attributes: [...current, { attributeId: candidate.id, score: null }] };
    });
    setFieldErrors((prev) => (prev.attributes ? { ...prev, attributes: undefined } : prev));
    setSubmitError(null);
  };

  const [keyboardFocus, setKeyboardFocus] = useState(false);
  // Place-linked Posts support Public/Friends only; narrower defaults fall back to Friends.
  const audience = placeAudience(selectedAudience ?? preferences.audience);
  const input = useRef<HTMLTextAreaElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const mediaInput = useRef<HTMLInputElement>(null);
  const selection = useRef({ start: 0, end: 0 });
  const focusTarget = useRef<"input" | "toggle" | null>(null);
  const retiredURLs = useRef(new Set<string>());
  const layoutId = attachment ? `composer-media-${attachment.url}` : undefined;

  useLayoutEffect(() => {
    if (!visible || !focusTarget.current) return;
    const { start, end } = selection.current;
    const targetEl =
      focusTarget.current === "input" ? input.current : toggle.current;
    targetEl?.focus({ preventScroll: true });
    if (focusTarget.current === "input")
      input.current?.setSelectionRange(start, end);
    focusTarget.current = null;
  }, [expanded, visible]);

  useEffect(() => {
    // A replaced attachment remains valid for as long as the viewer uses it.
    for (const url of retiredURLs.current) {
      if (preview?.url !== url) {
        releaseObjectURL(url);
        retiredURLs.current.delete(url);
      }
    }
  }, [preview, releaseObjectURL]);

  useEffect(() => {
    if (!visible || !expanded || postType !== "REVIEW" || !attributesOpen || !categoryId) return;
    if (attributeCatalogs[categoryId]) return;
    const controller = new AbortController();
    void Promise.resolve()
      .then(() => {
        if (!controller.signal.aborted) {
          setAttributesLoadingCategory(categoryId);
          setAttributesLoadError("");
        }
        return api.request<AttributeDto[]>(
          `/api/categories/${encodeURIComponent(categoryId)}/attributes`,
          { signal: controller.signal, retryRateLimit: true },
        );
      })
      .then((items) => {
        if (controller.signal.aborted) return;
        setAttributeCatalogs((prev) => ({ ...prev, [categoryId]: items }));
        setAttributesLoadingCategory((current) => (current === categoryId ? null : current));
        if (seededCategoryRef.current !== categoryId) {
          seededCategoryRef.current = categoryId;
          setComposerDraft((draft) => {
            if (draft.target?.primaryCategoryId !== categoryId) return draft;
            if (draft.attributes && draft.attributes.length > 0) return draft;
            return {
              ...draft,
              attributes: items.length ? [{ attributeId: items[0].id, score: null }] : [],
            };
          });
        }
      })
      .catch((cause) => {
        if (controller.signal.aborted) return;
        setAttributesLoadingCategory((current) => (current === categoryId ? null : current));
        setAttributesLoadError(
          cause instanceof Error ? cause.message : "Không tải được danh sách thuộc tính chuyên sâu.",
        );
      });
    return () => controller.abort();
  }, [visible, expanded, postType, attributesOpen, categoryId, attributeCatalogs, setComposerDraft]);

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

  function retireAttachment() {
    if (!attachment) return;
    if (preview?.url === attachment.url)
      retiredURLs.current.add(attachment.url);
    else releaseObjectURL(attachment.url);
  }

  function attachFile(file: File) {
    const type: Attachment["type"] = file.type.startsWith("image/")
      ? "image"
      : file.type.startsWith("video/")
        ? "video"
        : "document";
    if (
      !["image/jpeg", "image/png", "image/gif", "image/webp", "video/mp4", "video/webm", "video/quicktime"].includes(file.type) ||
      file.size >= 50 * 1024 * 1024
    ) {
      setToast("Choose a JPEG, PNG, GIF, WebP, MP4, WebM or MOV file under 50 MB", true);
      return;
    }
    let url: string | undefined;
    try {
      url = URL.createObjectURL(file);
      trackObjectURL(url, file);
    } catch {
      if (url) URL.revokeObjectURL(url);
      setToast("Could not read this file. Choose another file.", true);
      return;
    }
    retireAttachment();
    setAttachment({ type, url, name: file.name, file });
  }

  function removeAttachment() {
    retireAttachment();
    if (preview?.url === attachment?.url) setPreview(null);
    setAttachment(null);
    input.current?.focus({ preventScroll: true });
  }

  async function publish() {
    if (publishingRef.current) return;
    if (closedBlockReason) {
      setFieldErrors((prev) => ({ ...prev, target: closedBlockReason }));
      setSubmitError({ message: closedBlockReason, code: "PLACE_CLOSED" });
      setSubmitStatus(null);
      setToast(closedBlockReason, true);
      return;
    }
    const trimmed = text.trim();
    const effectiveScore = displayedScoreInput.trim() ? parseScoreInput(displayedScoreInput) : score;
    const errors = validatePlaceLinkedDraft({
      postType,
      target,
      text: trimmed,
      hasAttachment: Boolean(attachment),
      score: effectiveScore,
      attributes: postType === "REVIEW" ? attributes : undefined,
    });
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setSubmitError(null);
      setSubmitStatus(null);
      const firstError = errors.content || errors.target || errors.score || errors.attributes;
      if (firstError) setToast(firstError, true);
      if (errors.content) input.current?.focus({ preventScroll: true });
      return;
    }
    setFieldErrors({});
    setSubmitError(null);
    setSubmitStatus(null);
    publishingRef.current = true;
    setPublishing(true);
    try {
      const result = await createPost({
        text: trimmed,
        attachment,
        audience,
        postType,
        target,
        score: postType === "REVIEW" ? effectiveScore : undefined,
        attributes: postType === "REVIEW" ? attributes : undefined,
      });
      retireAttachment();
      seededCategoryRef.current = null;
      const targetName = target!.name;
      setComposerDraft((draft) => ({
        ...draft,
        text: "",
        attachment: null,
        target: undefined,
        score: undefined,
        scoreInput: "",
        attributes: [],
        attributesOpen: false,
      }));
      selection.current = { start: 0, end: 0 };
      input.current?.focus({ preventScroll: true });
      if (result.pending) {
        const pendingNotice = `Đã lưu bài ở trạng thái chờ duyệt (${result.publishStatus}). Bài sẽ chỉ hiển thị sau khi đề xuất “${targetName}” được duyệt và chưa xuất hiện trên feed công khai.`;
        setSubmitStatus({ message: pendingNotice, publishStatus: result.publishStatus });
        setToast(pendingNotice, true);
      } else if ("syncWarning" in result && result.syncWarning) {
        setToast(`Đã đăng bài tại ${targetName}. Đang đồng bộ lại bảng tin.`, true);
      } else {
        setToast(`🎉 Đã đăng bài tại ${targetName}!`, true);
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Không thể gửi bài viết. Nội dung đã nhập vẫn được giữ lại.";
      const code = cause instanceof ApiError ? cause.code : undefined;
      const status = cause instanceof ApiError ? cause.status : undefined;
      if (cause instanceof ApiError && cause.fieldErrors) {
        const mapped = mapPostFieldErrors(cause.fieldErrors);
        if (Object.keys(mapped).length > 0) setFieldErrors(mapped);
      }
      setSubmitError({ message, code, status });
      setToast(message, true);
    } finally {
      publishingRef.current = false;
      setPublishing(false);
    }
  }

  return (
    <motion.div
      id="shareDock"
      role="region"
      aria-label="New post"
      hidden={!visible}
      className={`floating-share-dock ${expanded ? "" : "collapsed"}`}
      layout
      initial={false}
      transition={{
        layout: { duration: 0.24, ease: [0.2, 0.8, 0.2, 1] },
      }}
      style={{
        x: "-50%",
        borderRadius: expanded ? 16 : 30,
        transition: "none",
      }}
      onPointerDownCapture={() => setKeyboardFocus(false)}
      onKeyDownCapture={(event) => {
        if (event.key === "Tab") setKeyboardFocus(true);
      }}
    >
      <Button
        ref={toggle}
        id="composerToggle"
        type="button"
        variant="ghost"
        size="icon"
        className="composer-toggle"
        hidden={expanded}
        aria-label="Create a post"
        aria-expanded={expanded}
        aria-controls="composerPanel"
        onClick={(event) => {
          setKeyboardFocus(event.detail === 0);
          focusTarget.current = "input";
          setExpanded(true);
        }}
      >
        <Plus aria-hidden="true" style={{ width: 32, height: 32 }} />
      </Button>
      <div
        id="composerPanel"
        className="composer-panel"
        hidden={!expanded}
        style={{ animation: "none" }}
      >
        {visible && expanded && (
          <LocationDialog
            selected={target}
            onSelect={(next) => {
              setTarget(next);
              input.current?.focus({ preventScroll: true });
            }}
          >
            <fieldset disabled={publishing} style={{ display: "contents" }} aria-busy={publishing}>
              <div className="composer-heading">
                <span>Tạo bài viết mới</span>
                <Button
                  id="minimizeComposer"
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="minimize-composer"
                  aria-label="Minimize new post"
                  onClick={() => {
                    rememberSelection();
                    focusTarget.current = "toggle";
                    setExpanded(false);
                  }}
                >
                  <Minus aria-hidden="true" />
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" id="composerPostType">
                <div role="radiogroup" aria-label="Loại bài viết" className="flex gap-1">
                  {postKinds.map(([kind, label]) => (
                    <Button
                      key={kind}
                      id={`postType${kind}`}
                      type="button"
                      role="radio"
                      variant={postType === kind ? "default" : "ghost"}
                      size="sm"
                      className="h-7 px-3"
                      aria-checked={postType === kind}
                      onClick={() => setPostType(kind)}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
                {postType === "REVIEW" && (
                  <div className="flex flex-wrap items-center gap-2">
                    <div
                      role="radiogroup"
                      aria-label="Điểm đánh giá"
                      aria-invalid={Boolean(fieldErrors.score)}
                      aria-describedby={fieldErrors.score ? "composerScoreError" : undefined}
                      id="reviewScore"
                      className="flex items-center"
                    >
                      {[1, 2, 3, 4, 5].map((value) => (
                        <Button
                          key={value}
                          type="button"
                          role="radio"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          data-score={value}
                          aria-checked={score === value}
                          aria-label={`${value} sao`}
                          onClick={() => setStarScore(value)}
                        >
                          <Star aria-hidden="true" size={16} fill={score && value <= score ? "currentColor" : "none"} />
                        </Button>
                      ))}
                    </div>
                    <Input
                      id="reviewScoreInput"
                      type="number"
                      inputMode="numeric"
                      aria-label="Điểm đánh giá (1 đến 5)"
                      aria-invalid={Boolean(fieldErrors.score)}
                      aria-describedby={fieldErrors.score ? "composerScoreError" : undefined}
                      placeholder="1–5"
                      value={displayedScoreInput}
                      disabled={publishing}
                      className="h-7 w-16 px-2 text-center text-xs"
                      onChange={(event) => handleScoreInputChange(event.target.value)}
                    />
                  </div>
                )}
              </div>
              {postType === "REVIEW" && fieldErrors.score && (
                <p id="composerScoreError" role="alert" className="text-xs text-red-600 dark:text-red-400">
                  {fieldErrors.score}
                </p>
              )}
              <div
                className={`share-input-capsule ${keyboardFocus ? "focus-within:outline-2 focus-within:outline-offset-4 focus-within:outline-violet-500" : ""}`}
                style={{ height: "auto", minHeight: 32 }}
              >
                <img
                  className="share-avatar-mini"
                  src={assetUrl(self.avatar)}
                  alt=""
                />
                <Textarea
                  ref={input}
                  id="shareTextInput"
                  className="share-text-input"
                  aria-label="Share something"
                  aria-invalid={Boolean(fieldErrors.content)}
                  aria-describedby={fieldErrors.content ? "composerContentError" : undefined}
                  placeholder={postType === "REVIEW" ? "Chia sẻ đánh giá trải nghiệm tại địa điểm…" : "Share something"}
                  autoComplete="off"
                  rows={Math.min(4, text.split("\n").length)}
                  value={text}
                  disabled={publishing}
                  style={{
                    minHeight: 32,
                    resize: "none",
                    outline: "none",
                    boxShadow: "none",
                    border: 0,
                    borderRadius: 0,
                    padding: "6px 0",
                    lineHeight: "20px",
                  }}
                  onChange={(event) => {
                    setText(event.target.value);
                    rememberSelection();
                  }}
                  onSelect={rememberSelection}
                  onBlur={rememberSelection}
                  onKeyDown={(event) => {
                    if (
                      event.key === "Enter" &&
                      !event.shiftKey &&
                      !event.nativeEvent.isComposing &&
                      event.nativeEvent.keyCode !== 229
                    ) {
                      event.preventDefault();
                      publish();
                    }
                  }}
                />
                <EmojiPicker
                  rememberSelection={rememberSelection}
                  onInsert={insertEmoji}
                  restoreSelection={restoreSelection}
                />
              </div>
              {fieldErrors.content && (
                <p id="composerContentError" role="alert" className="text-xs text-red-600 dark:text-red-400">
                  {fieldErrors.content}
                </p>
              )}
              <div
                id="attachmentPreviewBar"
                className={`attachment-preview-bar ${attachment || target ? "has-items" : ""}`}
              >
                {attachment && (
                  <div
                    className="preview-pill"
                    data-type={attachment.type === "document" ? "file" : "image"}
                  >
                    {attachment.type === "document" ? (
                      <a
                        className="preview-open-btn"
                        href={attachment.url}
                        download={attachment.name}
                        aria-label={`Download ${attachment.name}`}
                      >
                        <FileText aria-hidden="true" size={14} />
                        <span className="truncate">{attachment.name}</span>
                      </a>
                    ) : (
                      <motion.button
                        type="button"
                        className="preview-open-btn"
                        layoutId={layoutId}
                        transition={{ duration: 0.2 }}
                        aria-label={`Preview ${attachment.name}`}
                        onClick={() => setPreview({ ...attachment, layoutId })}
                      >
                        {attachment.type === "video" ? (
                          <video
                            src={attachment.url}
                            muted
                            playsInline
                            preload="metadata"
                            aria-hidden="true"
                          />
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
                      aria-label="Remove attachment"
                      disabled={publishing}
                      onClick={removeAttachment}
                    >
                      <X aria-hidden="true" size={12} />
                    </Button>
                  </div>
                )}
                {target && (
                  <div
                    className="preview-pill"
                    data-type="location"
                    id="composerPlace"
                    data-target-kind={target.kind}
                    data-category-id={target.primaryCategoryId || ""}
                  >
                    <DialogTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        className="preview-open-btn h-auto"
                        aria-label={`Đổi địa điểm: ${target.name}`}
                      >
                        {target.kind === "proposal" ? <Clock aria-hidden="true" size={14} /> : <MapPin aria-hidden="true" size={14} />}
                        <span className="truncate">{target.name}{target.kind === "proposal" ? " (chờ duyệt)" : ""}</span>
                      </Button>
                    </DialogTrigger>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="preview-remove-btn h-6 w-6 shrink-0"
                      aria-label="Bỏ địa điểm"
                      onClick={() => {
                        setTarget(undefined);
                        input.current?.focus({ preventScroll: true });
                      }}
                    >
                      <X aria-hidden="true" size={12} />
                    </Button>
                  </div>
                )}
              </div>
              {fieldErrors.target && (
                <p id="composerPlaceError" role="alert" className="text-xs text-red-600 dark:text-red-400">
                  {fieldErrors.target}
                </p>
              )}
              {target?.kind === "proposal" && (
                <p id="composerPendingNotice" role="status" className="rounded-md bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                  Đề xuất địa điểm đang chờ duyệt: bài viết sẽ được lưu ở trạng thái chờ duyệt và chưa xuất hiện trên feed công khai cho đến khi được duyệt.
                </p>
              )}
              {closedBlockReason && (
                <p
                  id="composerPlaceClosedNotice"
                  role="status"
                  data-business-status={target?.businessStatus || ""}
                  className="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                >
                  {closedBlockReason}
                </p>
              )}
              {postType === "REVIEW" && (
                <div id="reviewAttributesSection" className="rounded-lg border border-border/70 px-2.5 py-2 text-xs">
                  <Button
                    id="toggleReviewAttributes"
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-auto w-full justify-between px-1 py-0.5 text-xs font-medium"
                    aria-expanded={attributesOpen}
                    aria-controls="reviewAttributesPanel"
                    onClick={toggleReviewAttributes}
                  >
                    <span>Đánh giá thuộc tính chuyên sâu (tùy chọn)</span>
                    {attributesOpen ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                  </Button>
                  {attributesOpen && (
                    <div id="reviewAttributesPanel" className="mt-2 grid gap-2">
                      {!target ? (
                        <p id="reviewAttributesHint" className="text-muted-foreground">
                          Hãy chọn địa điểm hoặc đề xuất trước để tải thuộc tính chuyên sâu theo lĩnh vực.
                        </p>
                      ) : !categoryId ? (
                        <p id="reviewAttributesHint" className="text-muted-foreground">
                          Địa điểm chưa có danh mục chính để gợi ý thuộc tính chuyên sâu.
                        </p>
                      ) : loadingAttributes ? (
                        <p role="status" className="text-muted-foreground">Đang tải thuộc tính theo lĩnh vực…</p>
                      ) : attributesLoadError ? (
                        <p role="alert" className="text-red-600 dark:text-red-400">{attributesLoadError}</p>
                      ) : (
                        <>
                          {attributes.length === 0 ? (
                            <p id="reviewAttributesEmpty" className="text-muted-foreground">
                              Không chọn thuộc tính chuyên sâu nào (các thuộc tính bỏ qua sẽ không tự gán điểm 3).
                            </p>
                          ) : (
                            <div id="reviewAttributesList" className="grid gap-1.5">
                              {attributes.map((entry) => {
                                const def = categoryAttributes.find((item) => item.id === entry.attributeId);
                                const label = def?.name || entry.attributeId;
                                return (
                                  <div
                                    key={entry.attributeId}
                                    data-attribute-id={entry.attributeId}
                                    className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/40 px-2 py-1"
                                  >
                                    <span className="font-medium">{label}</span>
                                    <div className="flex items-center gap-1">
                                      <div role="radiogroup" aria-label={`Điểm thuộc tính ${label}`} className="flex items-center">
                                        {[1, 2, 3, 4, 5].map((value) => (
                                          <Button
                                            key={value}
                                            type="button"
                                            role="radio"
                                            variant="ghost"
                                            size="icon"
                                            className="h-6 w-6"
                                            data-attribute-score={value}
                                            aria-checked={entry.score === value}
                                            aria-label={`${label}: ${value} sao`}
                                            onClick={() => setAttributeScore(entry.attributeId, value)}
                                          >
                                            <Star
                                              aria-hidden="true"
                                              size={13}
                                              fill={entry.score && value <= entry.score ? "currentColor" : "none"}
                                            />
                                          </Button>
                                        ))}
                                      </div>
                                      <span className="min-w-[4.5rem] text-right text-[11px] text-muted-foreground">
                                        {entry.score ? `${entry.score}/5 sao` : "Chưa chấm"}
                                      </span>
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        className="h-6 w-6"
                                        data-remove-attribute={entry.attributeId}
                                        aria-label={`Bỏ thuộc tính ${label}`}
                                        onClick={() => removeAttribute(entry.attributeId)}
                                      >
                                        <X aria-hidden="true" size={12} />
                                      </Button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                          {nextSuggestedAttribute && (
                            <Button
                              id="addReviewAttributeBtn"
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-7 w-fit px-2 text-xs"
                              data-add-attribute={nextSuggestedAttribute.id}
                              onClick={() => addNextAttribute(nextSuggestedAttribute.id)}
                            >
                              + Thêm thuộc tính: {nextSuggestedAttribute.name}
                            </Button>
                          )}
                          <p className="text-[11px] text-muted-foreground">
                            Tùy chọn: thuộc tính chưa chấm hoặc đã bỏ sẽ không gửi lên và không tự gán điểm 3.
                          </p>
                        </>
                      )}
                      {fieldErrors.attributes && (
                        <p id="composerAttributesError" role="alert" className="text-red-600 dark:text-red-400">
                          {fieldErrors.attributes}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
              {submitError && (
                <div
                  id="composerSubmitError"
                  role="alert"
                  data-error-code={submitError.code || ""}
                  data-error-status={submitError.status ?? ""}
                  className="rounded-md border border-red-300 bg-red-50 px-2.5 py-1.5 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
                >
                  {submitError.message}
                </div>
              )}
              {submitStatus && (
                <div
                  id="composerSubmitStatus"
                  role="status"
                  data-publish-status={submitStatus.publishStatus}
                  className="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                >
                  {submitStatus.message}
                </div>
              )}
              <div
                className="share-actions-bar"
                style={{ height: "auto", minHeight: 30, flexWrap: "wrap" }}
              >
                <div
                  className="share-tools-group"
                  style={{
                    flexWrap: "wrap",
                    columnGap: "clamp(5px, 2vw, 16px)",
                    rowGap: 4,
                  }}
                >
                  <Input
                    ref={mediaInput}
                    id="imageAttachmentInput"
                    type="file"
                    accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/webm,video/quicktime"
                    disabled={publishing}
                    hidden
                    aria-label="Attach image or video"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      if (file) attachFile(file);
                    }}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    className="tool-btn h-auto p-0"
                    title="Attach Image or Video"
                    disabled={publishing}
                    onClick={() => mediaInput.current?.click()}
                  >
                    <ImagePlus aria-hidden="true" />
                    <span>Media</span>
                  </Button>
                  <DialogTrigger asChild>
                    <Button
                      id="locationToolBtn"
                      type="button"
                      variant="ghost"
                      className="tool-btn h-auto p-0"
                      title="Chọn địa điểm (bắt buộc)"
                      aria-invalid={Boolean(fieldErrors.target)}
                      aria-describedby={fieldErrors.target ? "composerPlaceError" : undefined}
                    >
                      <MapPin aria-hidden="true" />
                      <span>Địa điểm</span>
                    </Button>
                  </DialogTrigger>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        id="privacySelectBtn"
                        type="button"
                        variant="ghost"
                        className="tool-btn privacy-select-btn h-auto p-0"
                        title="Quyền hiển thị"
                        data-visibility={audienceToVisibility(audience)}
                        aria-label={`Quyền hiển thị: ${visibilityLabel(audience)}`}
                      >
                        <Globe aria-hidden="true" />
                        <span id="privacyLabel">{visibilityLabel(audience)}</span>
                        <ChevronDown className="chevron-svg" aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      id="privacyMenu"
                      className="privacy-menu show"
                      side="top"
                      align="start"
                      collisionPadding={16}
                      style={{
                        position: "relative",
                        bottom: "auto",
                        left: "auto",
                      }}
                    >
                      <DropdownMenuRadioGroup
                        value={audience}
                        onValueChange={(value) => {
                          setSelectedAudience(value);
                          setToast(`Quyền hiển thị: ${visibilityLabel(value)}`);
                        }}
                      >
                        {composerAudiences.map((value) => (
                          <DropdownMenuRadioItem
                            key={value}
                            value={value}
                            data-audience={value}
                            data-visibility={audienceToVisibility(value)}
                            className={`privacy-opt ${audience === value ? "active" : ""}`}
                            style={{ paddingLeft: 28 }}
                          >
                            {visibilityLabel(value)} ({value})
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                <Button
                  id="sendPostBtn"
                  type="button"
                  className="send-post-btn ml-auto"
                  onClick={publish}
                  disabled={publishing || Boolean(closedBlockReason)}
                >
                  {publishing ? "Đang gửi…" : "Đăng"}
                </Button>
              </div>
            </fieldset>
          </LocationDialog>
        )}
      </div>
    </motion.div>
  );
}
