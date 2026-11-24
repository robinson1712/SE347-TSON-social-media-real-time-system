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
import { api } from "@/lib/api-client";
import type { PageDto, PlaceDto, ProposalDto } from "@/lib/backend";
import { composerAudiences, placeAudience, postKinds, type PlaceTarget } from "@/lib/place-post";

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

/** PB-16: pick the Place (or one of the author's pending Proposals) the Post is linked to. */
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
            return (
              <Button
                key={`place-${place.id}`}
                type="button"
                variant="ghost"
                className="location-option h-auto whitespace-normal"
                data-place-id={place.id}
                aria-pressed={active}
                onClick={() => choose({ kind: "place", id: place.id, name: place.name, detail: place.location?.address || undefined })}
              >
                <span className="location-pin" aria-hidden="true">
                  <MapPin />
                </span>
                <span>
                  <strong>{place.name}</strong>
                  {place.location?.address && <small>{place.location.address}</small>}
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
                onClick={() => choose({ kind: "proposal", id: proposal.id, name: proposal.name, detail: proposal.address || undefined })}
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
  const { text, attachment, target, postType = "SHARE", score, audience: selectedAudience } = composerDraft;
  const setText = (text: string) => setComposerDraft((draft) => ({ ...draft, text }));
  const setAttachment = (attachment: Attachment | null) => setComposerDraft((draft) => ({ ...draft, attachment }));
  const setTarget = (target: PlaceTarget | undefined) => setComposerDraft((draft) => ({ ...draft, target }));
  const setPostType = (postType: "SHARE" | "REVIEW") => setComposerDraft((draft) => ({ ...draft, postType }));
  const setScore = (score: number) => setComposerDraft((draft) => ({ ...draft, score }));
  const setSelectedAudience = (audience: string | null) => setComposerDraft((draft) => ({ ...draft, audience }));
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
    const target =
      focusTarget.current === "input" ? input.current : toggle.current;
    target?.focus({ preventScroll: true });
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
    const trimmed = text.trim();
    if (!trimmed && !attachment) {
      setToast("Type something or attach a file before sending", true);
      input.current?.focus({ preventScroll: true });
      return;
    }
    if (!target) {
      setToast("Chọn địa điểm hoặc đề xuất đang chờ duyệt cho bài viết.", true);
      return;
    }
    if (postType === "REVIEW" && !score) {
      setToast("Chọn điểm đánh giá từ 1 đến 5.", true);
      return;
    }
    publishingRef.current = true; setPublishing(true);
    try {
    const result = await createPost({ text: trimmed, attachment, audience, postType, target, score });
    retireAttachment();
    setComposerDraft((draft) => ({ ...draft, text: "", attachment: null, target: undefined, score: undefined }));
    selection.current = { start: 0, end: 0 };
    input.current?.focus({ preventScroll: true });
    setToast(result.pending
      ? `Đã lưu bài. Bài sẽ hiển thị khi đề xuất “${target.name}” được duyệt.`
      : `🎉 Đã đăng bài tại ${target.name}!`, true);
    } catch (cause) { setToast(cause instanceof Error ? cause.message : "Post could not be published. Your draft is kept.", true); }
    finally { publishingRef.current = false; setPublishing(false); }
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
              <span>New post</span>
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
                <div role="radiogroup" aria-label="Điểm đánh giá" id="reviewScore" className="flex items-center">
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
                      onClick={() => setScore(value)}
                    >
                      <Star aria-hidden="true" size={16} fill={score && value <= score ? "currentColor" : "none"} />
                    </Button>
                  ))}
                </div>
              )}
            </div>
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
                placeholder="Share something"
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
                <div className="preview-pill" data-type="location" id="composerPlace" data-target-kind={target.kind}>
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
                      title="Audience"
                      aria-label={`Audience: ${audience}`}
                    >
                      <Globe aria-hidden="true" />
                      <span id="privacyLabel">{audience}</span>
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
                        setToast(`Audience set to: ${value}`);
                      }}
                    >
                      {composerAudiences.map((value) => (
                        <DropdownMenuRadioItem
                          key={value}
                          value={value}
                          className={`privacy-opt ${audience === value ? "active" : ""}`}
                          style={{ paddingLeft: 28 }}
                        >
                          {value}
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
                disabled={publishing}
              >
                {publishing ? "Sending…" : "Send"}
              </Button>
            </div>
            </fieldset>
          </LocationDialog>
        )}
      </div>
    </motion.div>
  );
}
