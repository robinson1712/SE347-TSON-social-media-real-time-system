"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import { BadgeCheck, Bell, Building2, Camera, Globe, LogOut, MapPin, Palette, RefreshCw, Send, Shield, User } from "lucide-react";
import { Button as AntButton, Card as AntCard, Segmented as AntSegmented, Switch as AntSwitch } from "antd";
import { ChangePasswordForm } from "@/components/change-password-form";
import { useSocial } from "@/components/social-provider";
import { motion, useAnimationControls } from "motion/react";
import { PostCard } from "@/components/post-card";
import { MediaGrid } from "@/components/viewers";
import {
  SecureAudio,
  SecureAttachmentLink,
  SecureImage,
  SecureVideo,
} from "@/components/secure-media";
import { ChatRequestGate } from "@/components/chat-request-gate";
import { ChatRequestInbox } from "@/components/chat-request-inbox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PostCardSkeleton, ProfileHeaderSkeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { RelationshipActions, UnfriendConfirmDialog } from "@/components/relationship-actions";
import {
  CHAT_REQUEST_NOTE_MAX_LENGTH,
  filterPersonalOutgoingRequests,
  isFanpageRevokedError,
  mapChatRequestError,
  parseFanpageConversationId,
  resolveFanpageThreadState,
  resolvePersonalThreadState,
  validateChatRequestNote,
  type ChatRequestView,
} from "@/lib/chat-request-contract";
import { listManagedOfficialFanpages } from "@/lib/chat-request-api";
import type { FanpageDto } from "@/lib/fanpage-contract";
import { isRequestAlreadyHandled, mapRelationshipError, type RelationshipActionContext } from "@/lib/social-relationship-contract";
import {
  PROFILE_GENDERS,
  buildProfileUpdatePayload,
  formatProfileDob,
  genderLabel,
  localTodayIso,
  mapProfileError,
  validateProfileImageFile,
} from "@/lib/profile-contract";
import { assetUrl } from "@/lib/adapters";
import { orderSavedPosts } from "@/lib/saved-contract";
import { getSavedPlaces, removeSavedPlace } from "@/lib/recommendation-api";
import type { LoadRegion } from "@/lib/load-state";
import { LoadError } from "./load-error";
import type { PlaceSummary } from "@/lib/recommendation-contract";
import { DEFAULT_LOCALE, normalizeLocale, resolveLocaleTools, translate, type CopyKey, type Locale } from "@/lib/i18n";
import { userSafeError } from "@/lib/ui-error";
import type { Person, Post } from "@/lib/types";

function safeLocale(social: unknown): {
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: (key: CopyKey, params?: Record<string, string | number>) => string;
} {
  if (typeof resolveLocaleTools === "function") {
    return resolveLocaleTools(social as { locale?: unknown; setLocale?: (next: Locale) => void });
  }
  return {
    locale: DEFAULT_LOCALE,
    setLocale: () => {},
    t: (key, params) => (typeof translate === "function" ? translate(DEFAULT_LOCALE, key, params) : String(key)),
  };
}

const path = (page: string, value = "") =>
  `${page === "feed" ? "" : `/${page}`}${value ? `/${encodeURIComponent(value)}` : ""}` ||
  "/";
const matches = (text: string, query: string) =>
  text.toLowerCase().includes(query.trim().toLowerCase());

/** `context` turns a Backend block rejection into the copy that belongs to that surface (AT-37). */
function useAsyncAction(
  context?: RelationshipActionContext,
  formatError?: (cause: unknown, override?: RelationshipActionContext) => string,
  locale: Locale = DEFAULT_LOCALE,
) {
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  // The request was already handled elsewhere: the list is out of date and the user can refresh it.
  const [stale, setStale] = useState(false);
  const formatErrorRef = useRef(formatError);
  const localeRef = useRef(locale);
  useEffect(() => {
    formatErrorRef.current = formatError;
    localeRef.current = locale;
  });
  // `override` covers a screen whose row mixes contexts (friend, follow, block) behind one hook.
  const run = useCallback(async (key: string, action: () => Promise<unknown>, override?: RelationshipActionContext) => {
    setPending(key);
    setError("");
    setStale(false);
    const forError = override ?? context;
    try { await action(); }
    catch (cause) {
      const activeLocale = localeRef.current;
      setStale(isRequestAlreadyHandled(cause));
      const fallback = activeLocale === "en" ? "Please try again." : "Vui lòng thử lại.";
      const formatter = formatErrorRef.current;
      // Mappers return finished copy; otherwise sanitize the error itself so its status still counts.
      const raw = formatter
        ? formatter(cause, forError)
        : forError
          ? mapRelationshipError(cause, forError, activeLocale)
          : cause;
      setError(
        typeof userSafeError === "function"
          ? userSafeError(raw, fallback, activeLocale)
          : raw instanceof Error ? raw.message || fallback : String(raw || fallback),
      );
    }
    finally { setPending(""); }
  }, [context]);
  const dismiss = useCallback(() => { setError(""); setStale(false); }, []);
  return { pending, error, stale, dismiss, run };
}

function ActionFeedback({ error, stale, isEn, onRefresh }: {
  pending: string; error: string; isEn?: boolean; stale?: boolean; onRefresh?: () => void;
}) {
  if (error) {
    return (
      <div
        role="alert"
        className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-destructive/25 bg-destructive/10 px-3 py-1.5 text-xs font-medium text-destructive"
      >
        <p className="m-0">{error}</p>
        {stale && onRefresh && (
          <Button type="button" variant="outline" size="sm" data-action="refresh-requests" onClick={onRefresh}>
            {isEn ? "Refresh list" : "Cập nhật danh sách"}
          </Button>
        )}
      </div>
    );
  }
  return null;
}

function Screen({ children }: { children: ReactNode }) {
  return <div className="screen-content min-w-0">{children}</div>;
}

const AVATAR_TONES = ["#4F4685", "#383D5B", "#274B6E", "#646982"] as const;

function monogramInitials(name?: string): string {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "VS";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function monogramDataUrl(name?: string): string {
  const safeName = (name || "").trim() || "VS";
  const initials = monogramInitials(safeName).replace(/[<>&"']/g, "");
  let hash = 0;
  for (let i = 0; i < safeName.length; i++) {
    hash = (hash * 31 + safeName.charCodeAt(i)) >>> 0;
  }
  const bg = AVATAR_TONES[hash % AVATAR_TONES.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" rx="48" fill="${bg}"/><text x="50%" y="53%" dominant-baseline="middle" text-anchor="middle" fill="#ffffff" font-family="system-ui,-apple-system,sans-serif" font-size="34" font-weight="700" letter-spacing="1">${initials}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function isPlaceholderMedia(url?: string): boolean {
  const value = url?.trim();
  return (
    !value ||
    value.includes("share_avatar_circle.png") ||
    value.startsWith("http://fixture/") ||
    /\/media\/(?:avatar|cover)\.png(?:$|[?#])/i.test(value)
  );
}

function isFallbackAvatarUrl(url?: string): boolean {
  const value = url?.trim();
  return (
    !value ||
    value.includes("share_avatar_circle.png") ||
    value.startsWith("http://fixture/") ||
    /\/media\/avatar\.png(?:$|[?#])/i.test(value)
  );
}

function Avatar({ person }: { person: Person }) {
  const fallback = monogramDataUrl(person.name);
  const src = isFallbackAvatarUrl(person.avatar) ? fallback : assetUrl(person.avatar);
  return (
    <img
      className="person-avatar"
      src={src}
      alt={person.name}
      onError={(event) => {
        if (event.currentTarget.src !== fallback) {
          event.currentTarget.src = fallback;
        }
      }}
    />
  );
}

/**
 * AC1: the public profile details as one scannable definition list. Empty fields are omitted
 * rather than rendered as blank rows, and a profile with nothing to show renders no list at all.
 */
function ProfileMeta({ person, isEn = false }: { person: Person; isEn?: boolean }) {
  const loc: Locale = isEn ? "en" : "vi";
  const entries = [
    [isEn ? "Workplace" : "Nơi làm việc", person.workplace?.trim() || ""],
    [isEn ? "Location" : "Vị trí", person.location.trim()],
    [isEn ? "Gender" : "Giới tính", genderLabel(person.gender, loc)],
    [isEn ? "Birthday" : "Ngày sinh", formatProfileDob(person.dob)],
  ].filter(([, value]) => value !== "");
  if (!entries.length) return null;
  return (
    <dl className="profile-meta-list">
      {entries.map(([term, value]) => (
        <div className="profile-meta-item" key={term}>
          <dt>{term}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Empty({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="empty-state">
      <h2>{title}</h2>
      <p>{children}</p>
    </div>
  );
}

function NoMatches({ isEn = false }: { isEn?: boolean }) {
  return (
    <div data-no-results role="status">
      <Empty title={isEn ? "No matches found" : "Không tìm thấy kết quả"}>
        {isEn ? "Try another name or keyword." : "Hãy thử tên hoặc từ khóa khác."}
      </Empty>
    </div>
  );
}

function MessageText({ text }: { text: string }) {
  let href = "";
  try {
    const url = new URL(text);
    if (
      typeof window !== "undefined" &&
      ["http:", "https:"].includes(url.protocol) &&
      url.origin === window.location.origin &&
      /^\/post\/[^/]+$/.test(url.pathname)
    ) href = url.pathname;
  } catch { /* Ordinary messages remain escaped text. */ }
  return <p>{href ? <Link className="shared-post-link" href={href}>{text}</Link> : text}</p>;
}

function Search({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="search-field">
      <span aria-hidden="true">⌕</span>
      <Input
        className="h-auto shadow-none"
        data-search
        type="search"
        aria-label={label}
        placeholder={label}
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

function Tabs({
  page,
  items,
  selected,
  ariaLabel,
}: {
  page: string;
  items: [string, string][];
  selected: string;
  ariaLabel?: string;
}) {
  return (
    <nav
      className="screen-tabs overflow-x-auto no-scrollbar flex-nowrap max-w-full"
      aria-label={ariaLabel || `${page} filters`}
    >
      {items.map(([value, label]) => (
        <Link
          key={value}
          href={path(page, value)}
          className={`tab-link shrink-0 whitespace-nowrap${value === selected ? " active" : ""}`}
          aria-current={value === selected ? "page" : undefined}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

const CHAT_REQUEST_CODES = new Set([
  "CHAT_REQUEST_REQUIRED",
  "BLOCKED",
  "FANPAGE_CHAT_NOT_ALLOWED",
  "ALREADY_FRIENDS",
  "CHAT_ALREADY_OPEN",
  "REVERSE_REQUEST_PENDING",
  "CHAT_REQUEST_REJECTED",
  "CHAT_REQUEST_ACCEPTED",
]);

// A history that could not load is shown inside the thread (loadStates), so only real access errors surface here.
async function openThreadQuietly(open: (key: string) => Promise<unknown>, key: string) {
  try { await open(key); }
  catch (failure) {
    if ((failure as { code?: unknown } | null)?.code === "BLOCKED") throw failure;
  }
}

export function MessagesScreen({
  name = "",
  initialTab = "chats",
  initialFanpageId = "",
}: {
  name?: string;
  initialTab?: "chats" | "requests";
  initialFanpageId?: string;
}) {
  const router = useRouter();
  const social = useSocial();
  const { locale, t } = safeLocale(social);
  const isEn = locale === "en";
  const {
    people,
    self,
    friends = [],
    conversations,
    openConversation,
    sendMessage,
    messageDrafts,
    setMessageDrafts,
    ensureProfiles,
    searchPeople,
    blocked,
    unblockUser,
    chatConnected = false,
    chatConnectionState,
    incomingChatRequests = [],
    outgoingChatRequests = [],
    fanpageOutgoingChatRequests = {},
    threadLocks = {},
    fanpageProfiles = {},
    fanpageConversations = {},
    refreshChatRequests,
    sendChatRequest,
    acceptChatRequest,
    rejectChatRequest,
    loadFanpageInbox,
    reconnectChat,
    ensureFanpageProfile,
    loadStates,
    retryRegion,
  } = social;

  const formatChatError = (cause: unknown, override?: RelationshipActionContext) => {
    if (override === "block") return mapRelationshipError(cause, "block", locale);
    const rec = typeof cause === "object" && cause !== null ? (cause as { code?: unknown; status?: unknown }) : {};
    const code = typeof rec.code === "string" ? rec.code.trim().toUpperCase() : "";
    const status = typeof rec.status === "number" ? rec.status : 0;
    if (isFanpageRevokedError(cause, name) || CHAT_REQUEST_CODES.has(code) || status === 503) {
      return mapChatRequestError(cause, "send_message", locale, name || null);
    }
    return mapRelationshipError(cause, override ?? "message", locale);
  };

  const action = useAsyncAction("message", formatChatError, locale);
  const { run } = action;
  const [query, setQuery] = useState("");
  const draftFromProvider = messageDrafts[name] ?? "";
  const [localMessage, setLocalMessage] = useState(draftFromProvider);
  const lastDraftKeyRef = useRef(name);
  const lastSyncedDraftRef = useRef(draftFromProvider);
  const localMessageRef = useRef(localMessage);
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncMessageDraftNow = useCallback(
    (targetName: string, text: string) => {
      if (draftTimerRef.current && typeof clearTimeout === "function") {
        clearTimeout(draftTimerRef.current);
        draftTimerRef.current = null;
      }
      localMessageRef.current = text;
      lastSyncedDraftRef.current = text;
      setMessageDrafts((drafts) => (drafts[targetName] === text ? drafts : { ...drafts, [targetName]: text }));
    },
    [setMessageDrafts],
  );
  const setMessage = (text: string) => {
    setLocalMessage(text);
    localMessageRef.current = text;
    const activeKey = name;
    if (typeof setTimeout !== "function") {
      syncMessageDraftNow(activeKey, text);
      return;
    }
    if (draftTimerRef.current && typeof clearTimeout === "function") {
      clearTimeout(draftTimerRef.current);
    }
    draftTimerRef.current = setTimeout(() => {
      draftTimerRef.current = null;
      lastSyncedDraftRef.current = text;
      setMessageDrafts((drafts) => (drafts[activeKey] === text ? drafts : { ...drafts, [activeKey]: text }));
    }, 300);
  };
  useEffect(() => {
    localMessageRef.current = localMessage;
  }, [localMessage]);
  useEffect(() => {
    if (lastDraftKeyRef.current !== name) {
      const prevKey = lastDraftKeyRef.current;
      if (draftTimerRef.current) {
        clearTimeout(draftTimerRef.current);
        draftTimerRef.current = null;
        const pendingVal = localMessageRef.current;
        setMessageDrafts((drafts) => (drafts[prevKey] === pendingVal ? drafts : { ...drafts, [prevKey]: pendingVal }));
      }
      lastDraftKeyRef.current = name;
      lastSyncedDraftRef.current = draftFromProvider;
      localMessageRef.current = draftFromProvider;
      setLocalMessage(draftFromProvider);
      return;
    }
    if (draftFromProvider !== lastSyncedDraftRef.current) {
      if (draftTimerRef.current) {
        clearTimeout(draftTimerRef.current);
        draftTimerRef.current = null;
      }
      lastSyncedDraftRef.current = draftFromProvider;
      localMessageRef.current = draftFromProvider;
      setLocalMessage(draftFromProvider);
    }
  }, [name, draftFromProvider, setMessageDrafts]);
  useEffect(() => {
    return () => {
      if (draftTimerRef.current) {
        clearTimeout(draftTimerRef.current);
        draftTimerRef.current = null;
        const targetKey = lastDraftKeyRef.current;
        const latest = localMessageRef.current;
        if (latest !== lastSyncedDraftRef.current) {
          setMessageDrafts((drafts) => (drafts[targetKey] === latest ? drafts : { ...drafts, [targetKey]: latest }));
        }
      }
    };
  }, [setMessageDrafts]);
  const message = localMessage;
  const [pickerOpen, setPickerOpenState] = useState(false);
  const [pickerEverOpened, setPickerEverOpened] = useState(false);
  const setPickerOpen = (next: boolean) => {
    if (next) setPickerEverOpened(true);
    setPickerOpenState(next);
  };
  const [pickerQuery, setPickerQuery] = useState("");
  const resolvedInitialTab: "chats" | "requests" = (() => {
    if (initialTab === "requests") return "requests";
    if (typeof window !== "undefined") {
      try {
        if (new URLSearchParams(window.location.search || "").get("tab") === "requests") return "requests";
      } catch {
        // Ignore synthetic location objects.
      }
    }
    return initialTab;
  })();
  const [tabOverride, setTabOverride] = useState<{ base: "chats" | "requests"; value: "chats" | "requests" } | null>(null);
  const sidebarTab = tabOverride && tabOverride.base === resolvedInitialTab ? tabOverride.value : resolvedInitialTab;
  const setSidebarTab = (next: "chats" | "requests") => setTabOverride({ base: resolvedInitialTab, value: next });
  const [fanpageOverride, setFanpageOverride] = useState<{ base: string; value: string } | null>(null);
  const activeFanpageId = fanpageOverride && fanpageOverride.base === initialFanpageId ? fanpageOverride.value : initialFanpageId;
  const setActiveFanpageId = (next: string) => setFanpageOverride({ base: initialFanpageId, value: next });
  const [managedOfficialPages, setManagedOfficialPages] = useState<FanpageDto[]>([]);
  const [managedPagesLoaded, setManagedPagesLoaded] = useState(false);
  const [sessionDecided, setSessionDecided] = useState<ChatRequestView[]>([]);
  const [requestPendingId, setRequestPendingId] = useState("");
  const [fanpagePickerOpen, setFanpagePickerOpenState] = useState(false);
  const [fanpagePickerEverOpened, setFanpagePickerEverOpened] = useState(false);
  const setFanpagePickerOpen = (next: boolean) => {
    if (next) setFanpagePickerEverOpened(true);
    setFanpagePickerOpenState(next);
  };
  const [fanpagePickerRecipient, setFanpagePickerRecipient] = useState("");
  const [fanpagePickerNote, setFanpagePickerNote] = useState("");
  const [fanpagePickerQuery, setFanpagePickerQuery] = useState("");
  const [fanpagePickerError, setFanpagePickerError] = useState("");
  const history = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const pickerTrigger = useRef<HTMLButtonElement>(null);
  const fanpagePickerTrigger = useRef<HTMLButtonElement>(null);

  const connectionState = chatConnectionState ?? (chatConnected ? "connected" : "disconnected");
  const fanpageTarget = parseFanpageConversationId(name);
  const effectiveFanpageId =
    activeFanpageId ||
    (fanpageTarget && fanpageTarget.recipientId !== self.id ? fanpageTarget.fanpageId : "");

  useEffect(() => {
    let alive = true;
    if (typeof listManagedOfficialFanpages !== "function") return;
    void listManagedOfficialFanpages()
      .then((list) => {
        if (!alive) return;
        setManagedOfficialPages(list);
        setManagedPagesLoaded(true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [self.id]);

  useEffect(() => {
    if (!effectiveFanpageId) return;
    void ensureFanpageProfile?.(effectiveFanpageId).catch(() => {});
    if (loadFanpageInbox) {
      void loadFanpageInbox(effectiveFanpageId).catch(() => {});
    }
  }, [effectiveFanpageId, ensureFanpageProfile, loadFanpageInbox]);

  useEffect(() => {
    if (!name || name === self.id) return;
    const targetFanpage = parseFanpageConversationId(name);
    if (targetFanpage) {
      void ensureFanpageProfile?.(targetFanpage.fanpageId).catch(() => {});
      void run("conversation", () => openThreadQuietly(openConversation, name));
      return;
    }
    void ensureProfiles?.([name]).catch(() => {});
    void run("conversation", () => openThreadQuietly(openConversation, name));
  }, [
    name,
    self.id,
    ensureProfiles,
    openConversation,
    ensureFanpageProfile,
    run,
  ]);

  useEffect(() => {
    if ((!pickerOpen || !pickerQuery.trim()) && (!fanpagePickerOpen || !fanpagePickerQuery.trim())) return;
    const term = pickerOpen ? pickerQuery : fanpagePickerQuery;
    const timer = setTimeout(() => { void searchPeople(term).catch(() => {}); }, 300);
    return () => clearTimeout(timer);
  }, [pickerOpen, pickerQuery, fanpagePickerOpen, fanpagePickerQuery, searchPeople]);

  const person = !fanpageTarget
    ? people.find((item) => item.id === name && item.id !== self.id)
    : undefined;
  const fanpageProfile = fanpageTarget ? fanpageProfiles[fanpageTarget.fanpageId] : undefined;
  const customerProfile = fanpageTarget
    ? people.find((item) => item.id === fanpageTarget.recipientId)
    : undefined;
  const viewerRole: "customer" | "manager" =
    fanpageTarget && fanpageTarget.recipientId === self.id ? "customer" : "manager";
  const chat = fanpageTarget
    ? (viewerRole === "customer"
        ? conversations[name]
        : fanpageConversations[fanpageTarget.fanpageId]?.[name])
    : (name && name !== self.id ? conversations[name] : undefined);

  const historyStatus = name ? (social.regionStatus?.(`chat:${name}`) ?? "ready") : "ready";
  const inboxRegionKey = effectiveFanpageId ? `fanpage-inbox:${effectiveFanpageId}` : "conversations";
  const conversationsStatus = social.regionStatus?.(inboxRegionKey) ?? "ready";
  const nearBottomRef = useRef(true);
  const prevThreadRef = useRef(name);
  const prevMsgCountRef = useRef(0);

  useEffect(() => {
    const el = history.current;
    const count = chat?.messages.length ?? 0;
    const switchedThread = prevThreadRef.current !== name;
    const lastMessageOwn = Boolean(chat?.messages[count - 1]?.own);
    const added = count > prevMsgCountRef.current;
    prevThreadRef.current = name;
    prevMsgCountRef.current = count;
    if (!el) return;
    if (switchedThread) {
      nearBottomRef.current = true;
      el.scrollTop = el.scrollHeight;
      return;
    }
    if (added && (nearBottomRef.current || lastMessageOwn)) {
      el.scrollTop = el.scrollHeight;
    }
  }, [name, chat?.messages]);

  const blockTargetId = fanpageTarget ? fanpageTarget.recipientId : (person?.id || name);
  const isBlocked = Boolean(blockTargetId && blocked.includes(blockTargetId));
  const personalIncoming = !fanpageTarget
    ? incomingChatRequests.find(
        (req) => req.status === "PENDING" && req.fanpageId === null && req.senderId === name,
      ) ?? null
    : null;
  const personalOutgoing = !fanpageTarget
    ? filterPersonalOutgoingRequests(outgoingChatRequests).find(
        (req) => req.status === "PENDING" && req.recipientId === name,
      ) ?? null
    : null;
  const recentRejected = !fanpageTarget
    ? sessionDecided.find(
        (req) =>
          req.status === "REJECTED" &&
          req.fanpageId === null &&
          (req.recipientId === name || req.senderId === name),
      ) ?? null
    : null;

  const threadState = fanpageTarget
    ? resolveFanpageThreadState({
        hasConversation: Boolean(chat),
        viewerRole,
        isOfficialManager: managedOfficialPages.some((p) => p.id === fanpageTarget.fanpageId),
        managerAccessKnown: managedPagesLoaded,
        lockedReason: threadLocks[name],
        isBlockedBySelf: isBlocked,
      })
    : (name && name !== self.id
        ? resolvePersonalThreadState({
            hasConversation: Boolean(chat),
            isFriend: friends.includes(name),
            isBlockedBySelf: isBlocked,
            lockedReason: threadLocks[name],
            incomingRequest: personalIncoming,
            outgoingRequest: personalOutgoing,
            recentRejected,
          })
        : ({ kind: "active" } as const));

  const hasPanelTarget = Boolean(
    fanpageTarget || person || (name && name !== self.id && (Boolean(chat) || historyStatus === "error" || threadState.kind !== "active")),
  );
  const showBlockedBar = threadState.kind === "blocked";
  const isComposerActive = threadState.kind === "active" || threadState.kind === "blocked";

  const activeFanpage =
    managedOfficialPages.find((page) => page.id === effectiveFanpageId) ??
    (effectiveFanpageId ? (fanpageProfiles[effectiveFanpageId] ?? null) : null);
  const sidebarMap = effectiveFanpageId
    ? (fanpageConversations[effectiveFanpageId] ?? {})
    : conversations;
  const visible = Object.entries(sidebarMap).filter(([id, conversation]) => {
    const fpParsed = parseFanpageConversationId(id);
    const displayName = fpParsed
      ? (effectiveFanpageId
          ? (people.find((item) => item.id === fpParsed.recipientId)?.name || (isEn ? "Customer" : "Khách hàng"))
          : (fanpageProfiles[fpParsed.fanpageId]?.name || t("fanpage.officialBadge")))
      : (people.find((item) => item.id === id)?.name || "");
    const previewText = conversation.messages.at(-1)?.text || conversation.lastMessagePreview || "";
    return matches(`${displayName} ${previewText}`, query);
  });

  // AT-37: a blocked user cannot start a new conversation; the existing one stays readable above.
  const choices = people.filter(
    (item) =>
      item.id !== self.id &&
      !blocked.includes(item.id) &&
      matches(`${item.name} ${item.location}`, pickerQuery),
  );
  const fanpageChoices = people.filter(
    (item) =>
      item.id !== self.id &&
      !blocked.includes(item.id) &&
      matches(`${item.name} ${item.location}`, fanpagePickerQuery),
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const targetKey = fanpageTarget ? name : person?.id;
    const textToSend = localMessageRef.current;
    if (!targetKey || !textToSend.trim() || threadState.kind !== "active") return;
    const optimisticClear = connectionState === "connected";
    if (optimisticClear) {
      setLocalMessage("");
      localMessageRef.current = "";
      syncMessageDraftNow(name, "");
      input.current?.focus();
    }
    void run("send", async () => {
      try {
        await sendMessage(targetKey, textToSend.slice(0, 2000));
        if (!optimisticClear) {
          setLocalMessage("");
          localMessageRef.current = "";
          syncMessageDraftNow(name, "");
          input.current?.focus();
        }
      } catch (failure) {
        if (optimisticClear && !localMessageRef.current) {
          setLocalMessage(textToSend);
          localMessageRef.current = textToSend;
          syncMessageDraftNow(name, textToSend);
        }
        throw failure;
      }
    });
  }

  async function handleAcceptRequest(req: ChatRequestView) {
    if (!acceptChatRequest || requestPendingId) return;
    setRequestPendingId(req.id);
    try {
      await run("accept-request", async () => {
        const accepted = await acceptChatRequest(req.id);
        setSessionDecided((current) => [accepted, ...current.filter((item) => item.id !== accepted.id)]);
      });
    } finally {
      setRequestPendingId("");
    }
  }

  async function handleRejectRequest(req: ChatRequestView) {
    if (!rejectChatRequest || requestPendingId) return;
    setRequestPendingId(req.id);
    try {
      await run("reject-request", async () => {
        const rejected = await rejectChatRequest(req.id);
        setSessionDecided((current) => [rejected, ...current.filter((item) => item.id !== rejected.id)]);
      });
    } finally {
      setRequestPendingId("");
    }
  }

  async function handleSendThreadRequest(note: string) {
    if (!sendChatRequest || !name || fanpageTarget) return;
    await run("send-request", async () => {
      try {
        await sendChatRequest({ recipientId: name, note: note || undefined });
      } catch (failure) {
        const code = typeof failure === "object" && failure !== null ? (failure as { code?: unknown }).code : "";
        if (code === "REVERSE_REQUEST_PENDING") {
          await refreshChatRequests?.();
          return;
        }
        if (code === "ALREADY_FRIENDS" || code === "CHAT_ALREADY_OPEN") {
          await openConversation(name);
          return;
        }
        throw failure;
      }
    });
  }

  async function handleSendFanpageRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!sendChatRequest || !effectiveFanpageId) return;
    const recipient = fanpagePickerRecipient.trim();
    if (!recipient) {
      setFanpagePickerError(isEn ? "Please choose a recipient." : "Vui lòng chọn người nhận.");
      return;
    }
    const noteErr = validateChatRequestNote(fanpagePickerNote, locale);
    if (noteErr) {
      setFanpagePickerError(noteErr);
      return;
    }
    setFanpagePickerError("");
    try {
      const created = await sendChatRequest({
        recipientId: recipient,
        fanpageId: effectiveFanpageId,
        note: fanpagePickerNote.trim() || undefined,
      });
      setFanpagePickerOpen(false);
      setFanpagePickerNote("");
      setFanpagePickerRecipient("");
      if (created.conversationId) {
        router.push(`${path("messages", created.conversationId)}?fanpage=${encodeURIComponent(effectiveFanpageId)}`);
      }
    } catch (failure) {
      const code = typeof failure === "object" && failure !== null ? (failure as { code?: unknown }).code : "";
      if (code === "CHAT_ALREADY_OPEN") {
        setFanpagePickerOpen(false);
        const convId = `dm-page:${effectiveFanpageId}:${recipient}`;
        router.push(`${path("messages", convId)}?fanpage=${encodeURIComponent(effectiveFanpageId)}`);
        return;
      }
      setFanpagePickerError(mapChatRequestError(failure, "send_request", locale));
    }
  }

  function handleInboxSelect(nextFanpageId: string) {
    setActiveFanpageId(nextFanpageId);
    if (nextFanpageId) {
      router.push(`/messages?fanpage=${encodeURIComponent(nextFanpageId)}`);
    } else if (name && fanpageTarget && fanpageTarget.recipientId !== self.id) {
      router.push("/messages");
    } else {
      router.push("/messages");
    }
  }

  const fanpageHeaderName = fanpageProfile?.name || t("fanpage.officialBadge");
  const fallbackCustomerLabel = isEn ? "Customer" : "Khách hàng";
  const fallbackConversationLabel = isEn ? "Conversation" : "Cuộc trò chuyện";
  const panelAriaLabel = fanpageTarget
    ? (viewerRole === "customer"
        ? (isEn ? `Conversation with ${fanpageHeaderName}` : `Trò chuyện với ${fanpageHeaderName}`)
        : (isEn ? `Conversation with ${customerProfile?.name || fallbackCustomerLabel}` : `Trò chuyện với ${customerProfile?.name || fallbackCustomerLabel}`))
    : (person
        ? (isEn ? `Conversation with ${person.name}` : `Trò chuyện với ${person.name}`)
        : t("messages.conversations"));
  const activeHeaderTitle = fanpageTarget
    ? (viewerRole === "customer"
        ? fanpageHeaderName
        : (customerProfile?.name || fallbackCustomerLabel))
    : (person?.name || fallbackConversationLabel);
  const requestBadgeCount = effectiveFanpageId
    ? (fanpageOutgoingChatRequests[effectiveFanpageId] ?? []).length
    : incomingChatRequests.length;
  const switcherOptions = [
    ...managedOfficialPages,
    ...(effectiveFanpageId && !managedOfficialPages.some((p) => p.id === effectiveFanpageId) && fanpageProfiles[effectiveFanpageId]
      ? [fanpageProfiles[effectiveFanpageId]]
      : []),
  ];

  return (
    <Screen>
      <div className="messages-toolbar">
        <p className="messages-toolbar-copy">
          {isEn ? "A little closer, wherever you are." : "Trò chuyện thời gian thực cùng bạn bè."}
        </p>
        <div
          className="chat-connection-pill"
          data-testid="chat-connection-status"
          data-state={connectionState}
          role="status"
        >
          <span className="chat-connection-dot" aria-hidden="true" />
          <span>
            {connectionState === "connected"
              ? t("messages.connected")
              : connectionState === "connecting"
                ? t("messages.reconnecting")
                : t("messages.disconnected")}
          </span>
          {connectionState !== "connected" && reconnectChat && (
            <button
              type="button"
              data-action="reconnect-chat"
              className="chat-reconnect-btn"
              onClick={() => void reconnectChat()}
            >
              <RefreshCw size={11} aria-hidden="true" />
              <span>{t("messages.reconnectAction")}</span>
            </button>
          )}
        </div>
      </div>
      <div className="bento-shell">
        <div className={`bento-core overflow-hidden !border-0 messenger${hasPanelTarget ? " chat-open" : ""}`}>
          <section className="conversation-list" aria-label={t("messages.conversations")}>
            {switcherOptions.length > 0 && (
              <div className="chat-inbox-switcher">
                <label className="chat-inbox-label" htmlFor="chat-inbox-select">
                  {t("messages.inboxSwitcherLabel")}
                </label>
                <select
                  id="chat-inbox-select"
                  data-testid="chat-inbox-switcher"
                  className="chat-inbox-select"
                  value={effectiveFanpageId}
                  onChange={(event) => handleInboxSelect(event.target.value)}
                >
                  <option value="">{t("messages.inboxPersonal")}</option>
                  {switcherOptions.map((page) => (
                    <option key={page.id} value={page.id}>
                      {page.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="chat-primary-tabs" role="tablist" aria-label={t("messages.title")}>
              <button
                type="button"
                role="tab"
                data-tab="chats"
                aria-selected={sidebarTab === "chats"}
                className="chat-tab-btn"
                onClick={() => setSidebarTab("chats")}
              >
                {t("messages.tabChats")}
              </button>
              <button
                type="button"
                role="tab"
                data-tab="requests"
                aria-selected={sidebarTab === "requests"}
                className="chat-tab-btn"
                onClick={() => setSidebarTab("requests")}
              >
                <span>{t("messages.tabRequests")}</span>
                {requestBadgeCount > 0 && (
                  <span className="chat-tab-count">{requestBadgeCount}</span>
                )}
              </button>
            </div>

            {sidebarTab === "requests" ? (
              <>
                <ChatRequestInbox
                  mode={effectiveFanpageId ? "fanpage" : "personal"}
                  activeFanpage={activeFanpage}
                  incoming={incomingChatRequests}
                  outgoing={
                    effectiveFanpageId
                      ? (fanpageOutgoingChatRequests[effectiveFanpageId] ?? [])
                      : outgoingChatRequests
                  }
                  sessionDecided={sessionDecided}
                  people={people}
                  fanpageProfiles={fanpageProfiles}
                  locale={locale}
                  pendingId={requestPendingId}
                  onAccept={handleAcceptRequest}
                  onReject={handleRejectRequest}
                  onOpenConversation={(convKey) => {
                    const href = effectiveFanpageId
                      ? `${path("messages", convKey)}?fanpage=${encodeURIComponent(effectiveFanpageId)}`
                      : path("messages", convKey);
                    router.push(href);
                  }}
                  onRetry={(recipientId) => {
                    if (effectiveFanpageId) {
                      setFanpagePickerRecipient(recipientId);
                      setFanpagePickerError("");
                      setFanpagePickerOpen(true);
                    } else {
                      router.push(path("messages", recipientId));
                    }
                  }}
                />
                {effectiveFanpageId && (
                  <Button
                    type="button"
                    data-action="new-fanpage-request"
                    className="primary-btn full-width h-auto rounded-full"
                    onClick={(event) => {
                      fanpagePickerTrigger.current = event.currentTarget;
                      setFanpagePickerQuery("");
                      setFanpagePickerError("");
                      setFanpagePickerOpen(true);
                    }}
                  >
                    <Building2 size={14} aria-hidden="true" />
                    <span>{t("messages.sendFromFanpage")}</span>
                  </Button>
                )}
              </>
            ) : (
              <>
                <Search
                  label={isEn ? "Search conversations" : "Tìm cuộc trò chuyện"}
                  value={query}
                  onChange={setQuery}
                />
                {visible.map(([id, conversation]) => {
                  const fpParsed = parseFanpageConversationId(id);
                  const contact = fpParsed
                    ? (effectiveFanpageId
                        ? people.find((item) => item.id === fpParsed.recipientId)
                        : undefined)
                    : people.find((item) => item.id === id);
                  const fpProfile = fpParsed ? fanpageProfiles[fpParsed.fanpageId] : undefined;
                  const rowTitle = fpParsed
                    ? (effectiveFanpageId
                        ? (contact?.name || fallbackCustomerLabel)
                        : (fpProfile?.name || t("fanpage.officialBadge")))
                    : (contact?.name || fallbackConversationLabel);
                  const isSelected = id === (fanpageTarget ? name : (person?.id || name));
                  const rowHref = effectiveFanpageId
                    ? `${path("messages", id)}?fanpage=${encodeURIComponent(effectiveFanpageId)}`
                    : path("messages", id);
                  const rowPreview =
                    conversation.messages.at(-1)?.text ||
                    conversation.lastMessagePreview ||
                    (isEn ? "Start a conversation" : "Bắt đầu cuộc trò chuyện");
                  return (
                    <Link
                      key={id}
                      data-search-item
                      className={`conversation rounded-2xl border border-transparent transition-colors hover:bg-[var(--surface-subtle)]${isSelected ? " selected" : ""}`}
                      style={isSelected ? { backgroundColor: "var(--accent-soft)", borderColor: "var(--border-accent)" } : undefined}
                      aria-current={isSelected ? "page" : undefined}
                      href={rowHref}
                    >
                      {contact && <Avatar person={contact} />}
                      <div className="row-copy">
                        <strong>{rowTitle}</strong>
                        <p>{rowPreview}</p>
                      </div>
                      {conversation.unread > 0 ? (
                        <span
                          className="count-badge tabular-nums"
                          aria-label={
                            isEn
                              ? `${conversation.unread} unread messages`
                              : `${conversation.unread} tin nhắn chưa đọc`
                          }
                        >
                          {conversation.unread}
                        </span>
                      ) : (
                        <span className="muted" aria-hidden="true">
                          ↗
                        </span>
                      )}
                    </Link>
                  );
                })}
                {conversationsStatus === "error" && (
                  <LoadError
                    testId="conversations-load-error"
                    message={t("load.failed.conversations")}
                    hint={visible.length ? t("load.keptOld") : undefined}
                    retryLabel={t("shell.retry")}
                    retryingLabel={t("load.retrying")}
                    retrying={Boolean(loadStates?.[inboxRegionKey]?.retrying)}
                    onRetry={() => {
                      if (effectiveFanpageId) {
                        if (loadFanpageInbox) void loadFanpageInbox(effectiveFanpageId).catch(() => {});
                      } else {
                        void retryRegion?.("conversations");
                      }
                    }}
                  />
                )}
                {!visible.length && conversationsStatus === "loading" && (
                  <p className="muted" role="status">{t("load.loading")}</p>
                )}
                {!visible.length && conversationsStatus === "ready" &&
                  (query.trim() ? (
                    <NoMatches isEn={isEn} />
                  ) : (
                    <Empty title={isEn ? "No conversations yet" : "Chưa có cuộc trò chuyện nào"}>
                      {isEn
                        ? "Start a conversation with a friend or open a chat request."
                        : "Bắt đầu nhắn tin với bạn bè hoặc gửi yêu cầu trò chuyện mới."}
                    </Empty>
                  ))}
                {effectiveFanpageId ? (
                  <Button
                    type="button"
                    data-action="new-fanpage-request"
                    className="primary-btn full-width h-auto rounded-full"
                    onClick={(event) => {
                      fanpagePickerTrigger.current = event.currentTarget;
                      setFanpagePickerQuery("");
                      setFanpagePickerError("");
                      setFanpagePickerOpen(true);
                    }}
                  >
                    <Building2 size={14} aria-hidden="true" />
                    <span>{t("messages.sendFromFanpage")}</span>
                  </Button>
                ) : (
                  <Button
                    type="button"
                    data-action="new-chat"
                    className="primary-btn full-width h-auto rounded-full"
                    onClick={(event) => {
                      pickerTrigger.current = event.currentTarget;
                      setPickerQuery("");
                      setPickerOpen(true);
                    }}
                  >
                    {isEn ? "+ New message" : "+ Tin nhắn mới"}
                  </Button>
                )}
              </>
            )}
          </section>
          <section className="chat-panel" aria-label={panelAriaLabel}>
            {hasPanelTarget ? (
              <>
                <header className="chat-header">
                  <Link
                    href={
                      effectiveFanpageId
                        ? `/messages?fanpage=${encodeURIComponent(effectiveFanpageId)}`
                        : "/messages"
                    }
                    className="icon-btn chat-back"
                    aria-label={isEn ? "Back to conversations" : "Quay lại danh sách"}
                  >
                    ←
                  </Link>
                  {person && <Avatar person={person} />}
                  {fanpageTarget && viewerRole === "manager" && customerProfile && (
                    <Avatar person={customerProfile} />
                  )}
                  <div>
                    <div className="chat-header-meta">
                      {fanpageTarget ? (
                        <>
                          <Link
                            className="text-link"
                            href={
                              viewerRole === "customer"
                                ? path("pages", fanpageTarget.fanpageId)
                                : path("profile", fanpageTarget.recipientId)
                            }
                          >
                            {activeHeaderTitle}
                          </Link>
                          <span className="chat-official-badge">
                            <BadgeCheck size={12} aria-hidden="true" />
                            <span>
                              {viewerRole === "manager" && fanpageProfile?.name
                                ? fanpageProfile.name
                                : t("fanpage.officialBadge")}
                            </span>
                          </span>
                        </>
                      ) : (
                        <Link
                          className="text-link"
                          href={path("profile", person?.id || name)}
                        >
                          {activeHeaderTitle}
                        </Link>
                      )}
                    </div>
                    <p className="muted">
                      {fanpageTarget
                        ? (viewerRole === "customer"
                            ? t("messages.fanpageThreadSubtitle")
                            : t("messages.customerThreadSubtitle"))
                        : (isEn ? "Personal conversation" : "Cuộc trò chuyện riêng")}
                    </p>
                  </div>
                </header>
                {(isComposerActive ||
                  threadState.kind === "fanpage_revoked" ||
                  Boolean(chat?.messages.length) ||
                  historyStatus === "error") && (
                  <div
                    ref={history}
                    className="chat-history"
                    role="log"
                    aria-label={isEn ? "Message history" : "Lịch sử tin nhắn"}
                    aria-live="polite"
                    aria-relevant="additions text"
                    onScroll={(event) => {
                      const el = event.currentTarget;
                      nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
                    }}
                  >
                    {historyStatus === "error" && (
                      <LoadError
                        testId="chat-history-error"
                        message={t("load.failed.history")}
                        hint={chat?.messages.length ? t("load.keptOld") : undefined}
                        retryLabel={t("shell.retry")}
                        retryingLabel={t("load.retrying")}
                        retrying={Boolean(loadStates?.[`chat:${name}`]?.retrying)}
                        onRetry={() => void openThreadQuietly(openConversation, name)}
                      />
                    )}
                    {chat?.messages.length ? (
                      chat.messages.map((messageItem, index) => {
                        const ownIdentityId = fanpageTarget && viewerRole !== "customer"
                          ? fanpageTarget.fanpageId
                          : self.id;
                        const isSeenByPeer = Boolean(
                          messageItem.own &&
                          !messageItem.pending &&
                          Array.isArray(messageItem.readBy) &&
                          messageItem.readBy.some((readerId) => readerId && readerId !== ownIdentityId),
                        );
                        const sentStatus = messageItem.pending
                          ? (isEn ? "sending…" : "đang gửi…")
                          : isSeenByPeer
                            ? (isEn ? "seen" : "đã xem")
                            : (isEn ? "sent" : "đã gửi");
                        const senderLabel = fanpageTarget
                          ? (viewerRole === "customer"
                              ? (messageItem.own
                                  ? `${isEn ? "You" : "Bạn"} · ${sentStatus}`
                                  : fanpageHeaderName)
                              : (messageItem.own
                                  ? `${fanpageHeaderName} · ${sentStatus}`
                                  : (customerProfile?.name || fallbackCustomerLabel)))
                          : (messageItem.own
                              ? `${isEn ? "You" : "Bạn"} · ${sentStatus}`
                              : (person?.name || fallbackConversationLabel));
                        const mediaUrl = messageItem.mediaUrl?.trim();
                        const isVideoAttachment = Boolean(mediaUrl && /\.(mp4|webm|mov|m4v)(?:$|[?#])/i.test(mediaUrl));
                        const isAudioAttachment = Boolean(mediaUrl && /\.(mp3|ogg|m4a|wav|aac|flac)(?:$|[?#])/i.test(mediaUrl));
                        const isImageAttachment = Boolean(mediaUrl && /\.(png|jpe?g|gif|webp|avif|bmp)(?:$|[?#])/i.test(mediaUrl));
                        const attachmentFileName = mediaUrl
                          ? decodeURIComponent(mediaUrl.split("/").at(-1)?.split("?")[0] || (isEn ? "Attachment" : "Tệp đính kèm"))
                          : "";
                        return (
                          <div
                            key={messageItem.id || index}
                            className={`message-bubble border border-[var(--border-subtle)]${messageItem.own ? " outgoing border-transparent" : ""}${messageItem.sharedPost ? " shared-post-message" : ""}${messageItem.pending ? " opacity-75" : ""}`}
                            data-testid={messageItem.sharedPost ? "shared-post-message" : undefined}
                            data-pending={messageItem.pending ? "true" : undefined}
                          >
                            {messageItem.text && <MessageText text={messageItem.text} />}
                            {mediaUrl && (
                              <div className="mt-1.5 overflow-hidden rounded-xl" data-testid="chat-media-attachment">
                                {isVideoAttachment ? (
                                  <SecureVideo
                                    src={mediaUrl}
                                    controls
                                    playsInline
                                    preload="metadata"
                                    className="max-h-[240px] max-w-[260px] rounded-xl"
                                    aria-label={isEn ? "Chat video attachment" : "Video đính kèm"}
                                  />
                                ) : isAudioAttachment ? (
                                  <SecureAudio
                                    src={mediaUrl}
                                    controls
                                    preload="metadata"
                                    className="max-w-[260px]"
                                    aria-label={isEn ? "Chat audio attachment" : "Âm thanh đính kèm"}
                                  />
                                ) : isImageAttachment ? (
                                  <SecureImage
                                    src={mediaUrl}
                                    alt={isEn ? "Chat attachment" : "Ảnh đính kèm"}
                                    className="max-h-[240px] max-w-[260px] rounded-xl object-cover"
                                  />
                                ) : (
                                  <SecureAttachmentLink
                                    src={mediaUrl}
                                    fileName={attachmentFileName}
                                    label={isEn ? "Download" : "Tải xuống"}
                                  />
                                )}
                              </div>
                            )}
                            {messageItem.sharedPost && (
                              <Link
                                className="shared-post-link"
                                data-testid="shared-post-link"
                                href={`/post/${encodeURIComponent(messageItem.sharedPost.id)}`}
                              >
                                <strong>{isEn ? `Post by ${messageItem.sharedPost.author}` : `Bài viết của ${messageItem.sharedPost.author}`}</strong>
                                <span>
                                  {messageItem.sharedPost.text || (isEn ? "Open the shared post" : "Mở bài viết được chia sẻ")}
                                </span>
                              </Link>
                            )}
                            <span>{senderLabel}</span>
                          </div>
                        );
                      })
                    ) : historyStatus === "error" ? null : historyStatus === "loading" ? (
                      <p className="muted" role="status">{t("load.loading")}</p>
                    ) : (
                      <Empty title={isEn ? "Say hello" : "Gửi lời chào"}>
                        {isEn ? "Your first message starts here." : "Tin nhắn đầu tiên bắt đầu tại đây."}
                      </Empty>
                    )}
                  </div>
                )}
                {showBlockedBar && (
                  <div className="chat-blocked" role="status">
                    <p>
                      {threadState.kind === "blocked" && threadState.bySelf ? (
                        isEn ? (
                          <>
                            <strong>You blocked {activeHeaderTitle}.</strong> Previous messages remain preserved and readable;
                            unblock to resume messaging.
                          </>
                        ) : (
                          <>
                            <strong>Bạn đã chặn {activeHeaderTitle}.</strong> Tin nhắn cũ vẫn được giữ lại và vẫn đọc được;
                            hãy bỏ chặn để nhắn tiếp.
                          </>
                        )
                      ) : (
                        t("messages.blockedNotice")
                      )}
                    </p>
                    {threadState.kind === "blocked" && threadState.bySelf && blockTargetId && (
                      <Button
                        type="button"
                        data-action="unblock"
                        data-value={blockTargetId}
                        className="secondary-btn h-auto rounded-full"
                        disabled={!!action.pending}
                        onClick={() => void run("unblock", () => unblockUser(blockTargetId), "block")}
                      >
                        {t("friends.unblock")}
                      </Button>
                    )}
                  </div>
                )}
                {isComposerActive ? (
                  <form
                    data-form="message"
                    className="message-form"
                    onSubmit={submit}
                  >
                    <Input
                      ref={input}
                      className="h-auto"
                      name="message"
                      disabled={!!action.pending || threadState.kind === "blocked"}
                      aria-label={t("messages.title")}
                      placeholder={
                        threadState.kind === "blocked"
                          ? (isEn ? "This user is blocked" : "Đang chặn người dùng này")
                          : t("messages.placeholder")
                      }
                      required
                      maxLength={2000}
                      autoComplete="off"
                      value={message}
                      onChange={(event) => setMessage(event.target.value)}
                    />
                    <Button
                      type="submit"
                      className="primary-btn h-auto rounded-full"
                      disabled={!message.trim() || !!action.pending || threadState.kind === "blocked"}
                    >
                      {t("messages.send")}
                    </Button>
                  </form>
                ) : (
                  <ChatRequestGate
                    state={threadState}
                    targetName={activeHeaderTitle}
                    isFanpage={Boolean(fanpageTarget)}
                    locale={locale}
                    pending={!!action.pending || !!requestPendingId}
                    error={action.error}
                    onSendRequest={handleSendThreadRequest}
                    onAccept={handleAcceptRequest}
                    onReject={handleRejectRequest}
                  />
                )}
              </>
            ) : (
              <div className="chat-placeholder">
                <Empty
                  title={name ? (isEn ? "Conversation not found" : "Không tìm thấy cuộc trò chuyện") : t("messages.conversations")}
                >
                  {t("messages.selectPrompt")}
                </Empty>
                <Button
                  type="button"
                  data-action="new-chat"
                  className="primary-btn h-auto rounded-full"
                  onClick={(event) => {
                    pickerTrigger.current = event.currentTarget;
                    setPickerQuery("");
                    setPickerOpen(true);
                  }}
                >
                  {isEn ? "Start a conversation" : "Bắt đầu cuộc trò chuyện"}
                </Button>
              </div>
            )}
          </section>
        </div>
        <ActionFeedback {...action} isEn={isEn} />
      </div>
      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent
          className="platform-dialog !m-0 overflow-y-auto"
          onCloseAutoFocus={(event) => {
            if (pickerTrigger.current?.isConnected) {
              event.preventDefault();
              pickerTrigger.current.focus();
            }
          }}
        >
          <DialogHeader className="dialog-heading">
            <DialogTitle>{isEn ? "New message" : "Tin nhắn mới"}</DialogTitle>
          </DialogHeader>
          <DialogDescription>
            {isEn ? "Choose someone to start a conversation." : "Chọn người bạn muốn bắt đầu trò chuyện."}
          </DialogDescription>
          <Search
            label={isEn ? "Search people" : "Tìm người dùng"}
            value={pickerQuery}
            onChange={setPickerQuery}
          />
          <div className="new-chat-list">
            {(pickerOpen || pickerEverOpened) && (
              <>
                {choices.map((choice) => (
                  <Link
                    key={choice.id}
                    className="person-choice"
                    href={path("messages", choice.id)}
                    onClick={(event) => {
                      event.preventDefault();
                      setPickerOpen(false);
                      router.push(path("messages", choice.id));
                    }}
                  >
                    <Avatar person={choice} />
                    <span className="min-w-0 truncate font-medium">{choice.name}</span>
                  </Link>
                ))}
                {!choices.length && <NoMatches isEn={isEn} />}
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={fanpagePickerOpen} onOpenChange={setFanpagePickerOpen}>
        <DialogContent
          className="platform-dialog chat-fanpage-picker !m-0 overflow-y-auto"
          onCloseAutoFocus={(event) => {
            if (fanpagePickerTrigger.current?.isConnected) {
              event.preventDefault();
              fanpagePickerTrigger.current.focus();
            }
          }}
        >
          <DialogHeader className="dialog-heading">
            <DialogTitle>{t("messages.fanpagePickerTitle")}</DialogTitle>
          </DialogHeader>
          <DialogDescription>
            {activeFanpage?.name || t("fanpage.officialBadge")}
          </DialogDescription>
          {(fanpagePickerOpen || fanpagePickerEverOpened) && (
            <form className="chat-gate-form" onSubmit={(e) => void handleSendFanpageRequest(e)}>
              <Search
                label={t("messages.fanpageRecipientPlaceholder")}
                value={fanpagePickerQuery}
                onChange={setFanpagePickerQuery}
              />
              <label htmlFor="fanpage-req-recipient">{t("messages.fanpageRecipientLabel")}</label>
              <select
                id="fanpage-req-recipient"
                data-testid="fanpage-request-recipient"
                className="chat-inbox-select"
                value={fanpagePickerRecipient}
                onChange={(event) => setFanpagePickerRecipient(event.target.value)}
              >
                <option value="">{t("messages.fanpageRecipientPlaceholder")}</option>
                {fanpageChoices.map((choice) => (
                  <option key={choice.id} value={choice.id}>
                    {choice.location ? `${choice.name} · ${choice.location}` : choice.name}
                  </option>
                ))}
              </select>
              <label htmlFor="fanpage-req-note">{t("messages.noteLabel")}</label>
              <Textarea
                id="fanpage-req-note"
                rows={3}
                maxLength={CHAT_REQUEST_NOTE_MAX_LENGTH}
                value={fanpagePickerNote}
                placeholder={t("messages.notePlaceholder")}
                onChange={(event) => setFanpagePickerNote(event.target.value)}
              />
              {fanpagePickerError && (
                <p role="alert" className="chat-gate-error">
                  {fanpagePickerError}
                </p>
              )}
              <div className="chat-gate-footer">
                <span className="chat-gate-counter">
                  {t("messages.noteLimit", { count: fanpagePickerNote.trim().length })}
                </span>
                <Button type="submit" data-action="submit-fanpage-request" className="primary-btn h-auto rounded-full">
                  <Send size={14} aria-hidden="true" />
                  <span>{t("messages.sendRequest")}</span>
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </Screen>
  );
}

export function FriendsScreen({ filter = "all" }: { filter?: string }) {
  const social = useSocial();
  const { locale, t } = safeLocale(social);
  const isEn = locale === "en";
  const {
    people,
    friends,
    requests,
    following,
    blocked,
    friendshipStatuses,
    self,
    acceptFriend,
    declineFriend,
    cancelFriendRequest,
    requestFriend,
    unblockUser,
    searchPeople,
    ensureProfiles,
    toggleFollow,
    loadStates,
    retryRegion,
  } = social;
  const action = useAsyncAction("friend", undefined, locale);
  const { run } = action;
  const [query, setQuery] = useState("");
  const [unfriendTarget, setUnfriendTarget] = useState<{ person: Person; trigger: HTMLElement; open: boolean } | null>(null);
  const selected = ["all", "requests", "suggestions", "following", "blocked"].includes(
    filter,
  )
    ? filter
    : "all";
  useEffect(() => {
    if (selected === "following" && following.length && typeof ensureProfiles === "function") {
      void ensureProfiles(following).catch(() => {});
    }
  }, [selected, following, ensureProfiles]);
  // AT-37: a blocked user is reachable only from its own tab, never mixed into a relationship tab.
  const list = people
    .filter((person) => person.id !== self.id)
    .filter((person) => selected === "blocked" ? blocked.includes(person.id) : !blocked.includes(person.id))
    .filter((person) =>
      selected === "requests"
        ? requests.includes(person.id)
        : selected === "following"
          ? following.includes(person.id)
          : selected === "all"
            ? friends.includes(person.id)
            : selected === "blocked"
              ? true
              : !friends.includes(person.id) && !requests.includes(person.id),
    );
  const visible = list.filter((person) =>
    matches(`${person.name} ${person.location}`, query),
  );
  // The keyword whose last search failed; a failed search must not read as "no results".
  const [searchFailure, setSearchFailure] = useState("");
  // The keyword whose search last succeeded: "no matches" is only true for it, not while a search is pending.
  const [searchedOk, setSearchedOk] = useState("");
  const [searchRetrying, setSearchRetrying] = useState(false);
  const searchSeq = useRef(0);
  const runSearch = useCallback(async (keyword: string) => {
    const seq = ++searchSeq.current;
    try {
      await searchPeople(keyword, { quiet: true });
      if (seq === searchSeq.current) { setSearchFailure(""); setSearchedOk(keyword.trim()); }
    } catch {
      if (seq === searchSeq.current) setSearchFailure(keyword.trim());
    }
  }, [searchPeople]);
  useEffect(() => {
    if (!query.trim()) return;
    const timer = setTimeout(() => { void runSearch(query); }, 300);
    return () => clearTimeout(timer);
  }, [query, runSearch]);
  const regionKey = selected === "all" ? "friends" : selected === "requests" ? "requests" : selected === "suggestions" ? "suggestions" : null;
  // A people search has its own status, so the suggestions region only matters without a keyword.
  const searching = selected === "suggestions" && !!query.trim();
  const regionState = regionKey && !searching ? (social.regionStatus?.(regionKey) ?? "ready") : "ready";
  const searchFailed = searching && searchFailure === query.trim();
  const regionFailed = regionState === "error";
  const searchPending = searching && !searchFailed && searchedOk !== query.trim();
  const listReady = regionState === "ready" && !searchFailed && !searchPending;

  return (
    <Screen>
      <p className="page-intro">
        {isEn ? "Familiar faces. New connections." : "Quản lý bạn bè, lời mời kết nối và danh sách theo dõi."}
      </p>
      <div className="bento-shell">
        <div className="bento-core p-4 sm:p-5 space-y-4">
          <Tabs
            page="friends"
            ariaLabel={isEn ? "Friends filters" : "Bộ lọc bạn bè"}
            selected={selected}
            items={[
              ["all", t("friends.tabAll")],
              ["requests", `${t("friends.tabRequests")} (${requests.length})`],
              ["suggestions", isEn ? "Suggestions" : "Gợi ý"],
              ["following", t("friends.tabFollowing")],
              ["blocked", `${t("friends.tabBlocked")} (${blocked.length})`],
            ]}
          />
          <Search label={t("friends.searchPlaceholder")} value={query} onChange={setQuery} />
          <ActionFeedback
            {...action}
            isEn={isEn}
            onRefresh={() => { action.dismiss(); void retryRegion?.("requests"); }}
          />
          {selected === "following" && (
            <p className="muted">
              {isEn ? "Following accounts" : "Tài khoản bạn đang theo dõi."}
            </p>
          )}
          <div className="person-list">
            {visible.map((person) => (
              <div key={person.id} data-search-item>
                <article className="person-row friend-row">
                  <Link
                    href={path("profile", person.id)}
                    aria-label={isEn ? `View ${person.name} profile` : `Xem trang cá nhân ${person.name}`}
                  >
                    <Avatar person={person} />
                  </Link>
                  <div className="row-copy">
                    <Link className="text-link" href={path("profile", person.id)}>
                      {person.name}
                    </Link>
                    <p>{person.location}</p>
                  </div>
                  <div className="row-actions">
                    {selected === "blocked" ? (
                      <Button
                        type="button"
                        data-action="unblock"
                        data-value={person.id}
                        className="secondary-btn h-auto rounded-full"
                        disabled={!!action.pending}
                        onClick={() => void run("unblock", () => unblockUser(person.id), "block")}
                      >
                        {t("friends.unblock")}
                      </Button>
                    ) : selected === "requests" ? (
                      <>
                        <Button
                          type="button"
                          data-action="accept"
                          data-value={person.id}
                          className="primary-btn h-auto rounded-full"
                          disabled={!!action.pending}
                          onClick={() => void run("accept", () => acceptFriend(person.id))}
                        >
                          {t("friends.accept")}
                        </Button>
                        <Button
                          type="button"
                          data-action="decline"
                          data-value={person.id}
                          className="secondary-btn h-auto rounded-full"
                          disabled={!!action.pending}
                          onClick={() => void run("decline", () => declineFriend(person.id))}
                        >
                          {t("friends.decline")}
                        </Button>
                      </>
                    ) : selected === "all" ? (
                      <>
                        <Button asChild className="secondary-btn h-auto rounded-full">
                          <Link href={path("messages", person.id)}>{t("friends.message")}</Link>
                        </Button>
                        <Button type="button" data-action="unfriend" data-value={person.id} className="secondary-btn h-auto rounded-full" disabled={!!action.pending}
                          onClick={(event) => setUnfriendTarget({ person, trigger: event.currentTarget, open: true })}>
                          {isEn ? "Unfriend" : "Hủy kết bạn"}
                        </Button>
                      </>
                    ) : (
                      <>
                        {selected === "suggestions" && (friendshipStatuses[person.id]?.status === "PENDING_SENT" ? (
                          <Button type="button" data-action="cancel-request" data-value={person.id} className="secondary-btn h-auto rounded-full"
                            disabled={!!action.pending} onClick={() => void run("cancel", () => cancelFriendRequest(person.id))}>
                            {isEn ? "Cancel request" : "Hủy lời mời"}
                          </Button>
                        ) : (
                          <Button type="button" data-action="friend-request" data-value={person.id} className="secondary-btn h-auto rounded-full"
                            disabled={!!action.pending} onClick={() => void run("request", () => requestFriend(person.id))}>
                            {isEn ? "Add friend" : "Kết bạn"}
                          </Button>
                        ))}
                        <Button
                          type="button"
                          data-action="follow"
                          data-value={person.id}
                          className={`${following.includes(person.id) ? "secondary-btn" : "primary-btn"} h-auto rounded-full`}
                          aria-pressed={following.includes(person.id)}
                          disabled={!!action.pending}
                          onClick={() => void run("follow", () => toggleFollow(person.id), "follow")}
                        >
                          {following.includes(person.id) ? t("shell.following") : t("shell.follow")}
                        </Button>
                      </>
                    )}
                  </div>
                </article>
              </div>
            ))}
            {regionFailed && regionKey && (
              <LoadError
                testId="friends-load-error"
                message={t(`load.failed.${regionKey}` as CopyKey)}
                hint={visible.length ? t("load.keptOld") : undefined}
                retryLabel={t("shell.retry")}
                retryingLabel={t("load.retrying")}
                retrying={Boolean(loadStates?.[regionKey]?.retrying)}
                onRetry={() => void retryRegion?.(regionKey as LoadRegion)}
              />
            )}
            {searchFailed && (
              <LoadError
                testId="friends-search-error"
                message={t("load.failed.search")}
                retryLabel={t("shell.retry")}
                retryingLabel={t("load.retrying")}
                retrying={searchRetrying}
                onRetry={() => {
                  setSearchRetrying(true);
                  void runSearch(query).finally(() => setSearchRetrying(false));
                }}
              />
            )}
            {!visible.length && (regionState === "loading" || (regionState === "ready" && searchPending)) && (
              <p className="muted" role="status">{t("load.loading")}</p>
            )}
            {!visible.length && listReady &&
              (list.length || query.trim() ? (
                <NoMatches isEn={isEn} />
              ) : (
                <Empty
                  title={
                    selected === "requests"
                      ? (isEn ? "All caught up" : "Không có lời mời mới")
                      : selected === "blocked"
                        ? (isEn ? "No blocked accounts" : "Không có ai bị chặn")
                        : t("friends.empty")
                  }
                >
                  {selected === "blocked"
                    ? (isEn
                      ? "Blocked users appear here so you can unblock them. Prior chat history is preserved."
                      : "Người bạn chặn sẽ xuất hiện ở đây để bỏ chặn. Lịch sử trò chuyện trước đó vẫn được giữ lại.")
                    : (isEn ? "Explore suggestions to find someone new." : "Khám phá gợi ý để kết nối thêm bạn mới.")}
                </Empty>
              ))}
          </div>
          <Link className="text-link inline-block pt-2" href={path("friends", "suggestions")}>
            {isEn ? "Discover people →" : "Khám phá thêm mọi người →"}
          </Link>
          {unfriendTarget && (
            <UnfriendConfirmDialog
              person={unfriendTarget.person}
              open={unfriendTarget.open}
              trigger={unfriendTarget.trigger}
              onClose={() => setUnfriendTarget((current) => current && { ...current, open: false })}
            />
          )}
        </div>
      </div>
    </Screen>
  );
}

export function NotificationsScreen() {
  const social = useSocial();
  const { locale, t } = safeLocale(social);
  const isEn = locale === "en";
  const { notifications, readNotifications, people, loadStates, retryRegion } = social;
  const action = useAsyncAction(undefined, undefined, locale);
  const { run } = action;
  const [unreadOnly, setUnreadOnly] = useState(false);
  const unread = notifications.filter((item) => item.unread);
  const visible = unreadOnly ? unread : notifications;
  const notificationsStatus = social.regionStatus?.("notifications") ?? "ready";
  return (
    <Screen>
      <div className="bento-shell">
        <div className="bento-core p-4 sm:p-5 space-y-4">
          <div className="notification-toolbar">
            <p className="page-intro" role="status">
              {unread.length
                ? (isEn ? `${unread.length} unread notifications` : `${unread.length} thông báo chưa đọc`)
                : notificationsStatus === "ready"
                  ? (isEn ? "You're all caught up." : "Bạn đã xem hết thông báo.")
                  : notificationsStatus === "error"
                    ? ""
                    : t("load.loading")}
            </p>
            <Button
              type="button"
              className="secondary-btn h-auto rounded-full"
              data-notifications-read-all
              disabled={!unread.length || !!action.pending}
              onClick={() => void run("read", () => readNotifications(unread.map((item) => item.id)))}
            >
              {t("notifications.markAllRead")}
            </Button>
          </div>
          <ActionFeedback {...action} isEn={isEn} />
          <nav className="screen-tabs" aria-label={isEn ? "Notification filters" : "Bộ lọc thông báo"}>
            {([false, true] as const).map((value) => (
              <Button
                key={String(value)}
                type="button"
                variant="ghost"
                className={`tab-link h-auto rounded-none${unreadOnly === value ? " active" : ""}`}
                data-notification-filter={value ? "unread" : "all"}
                aria-pressed={unreadOnly === value}
                onClick={() => setUnreadOnly(value)}
              >
                {value
                  ? `${isEn ? "Unread" : "Chưa đọc"} (${unread.length})`
                  : (isEn ? "All" : "Tất cả")}
              </Button>
            ))}
          </nav>
          <div className="person-list">
            {visible.map((item) => {
              const person = people.find((itemPerson) => itemPerson.id === item.actorId);
              const placeRecommendation = item.type === "PLACE_RECOMMENDATION";
              return (
                <Link
                  key={item.id}
                  href={item.href}
                  className="person-row notification-row"
                  data-notification={item.id}
                  data-unread={item.unread}
                  onNavigate={() => { void run("read", () => readNotifications([item.id])); }}
                >
                  {placeRecommendation
                    ? <MapPin className="shrink-0" size={20} aria-hidden="true" />
                    : person && <Avatar person={person} />}
                  <div className="row-copy">
                    <span>{!placeRecommendation && <><strong>{item.name}</strong> </>}{item.text}</span>
                    <p className="line-clamp-2">{item.detail}</p>
                  </div>
                  {item.unread && (
                    <span className="notification-dot">
                      <span className="sr-only">{isEn ? "Unread" : "Chưa đọc"}</span>
                    </span>
                  )}
                </Link>
              );
            })}
            {notificationsStatus === "error" && (
              <LoadError
                testId="notifications-load-error"
                message={t("load.failed.notifications")}
                hint={notifications.length ? t("load.keptOld") : undefined}
                retryLabel={t("shell.retry")}
                retryingLabel={t("load.retrying")}
                retrying={Boolean(loadStates?.notifications?.retrying)}
                onRetry={() => void retryRegion?.("notifications")}
              />
            )}
            {!visible.length && notificationsStatus === "loading" && (
              <p className="muted" role="status">{t("load.loading")}</p>
            )}
            {!visible.length && notificationsStatus === "ready" && (
              <Empty title={unreadOnly ? (isEn ? "All caught up" : "Đã đọc hết") : t("notifications.empty")}>
                {unreadOnly
                  ? (isEn ? "You've read all your notifications." : "Bạn đã đọc toàn bộ thông báo.")
                  : (isEn ? "Incoming messages and friend requests will appear here." : "Tin nhắn mới và lời mời kết bạn sẽ hiển thị tại đây.")}
              </Empty>
            )}
          </div>
        </div>
      </div>
    </Screen>
  );
}

export function ProfileScreen({ name = "" }: { name?: string }) {
  const social = useSocial();
  const { locale, t } = safeLocale(social);
  const isEn = locale === "en";
  const {
    people,
    self,
    posts,
    friends,
    following,
    saved,
    savedSynced,
    refreshSaved,
    blocked,
    profilePostIds,
    loadProfile,
    clearProfilePosts,
  } = social;
  const action = useAsyncAction(undefined, undefined, locale);
  const { run } = action;
  const savedAction = useAsyncAction(undefined, undefined, locale);
  const { run: runSaved } = savedAction;
  const [savedPlaces, setSavedPlaces] = useState<PlaceSummary[]>([]);
  const [savedPlacesLoading, setSavedPlacesLoading] = useState(false);
  const profileId = name || self.id;
  useEffect(() => {
    if (!profileId) return;
    void run("profile", () => loadProfile(profileId));
    return () => {
      if (profileId && profileId !== self.id) clearProfilePosts?.(profileId);
    };
  }, [profileId, self.id, loadProfile, clearProfilePosts, run]);
  const [tab, setTab] = useState(() => {
    if (!name && typeof window !== "undefined") {
      try {
        const params = new URLSearchParams(window.location.search || "");
        if (params.get("tab") === "saved") return "saved";
      } catch {
        // Ignore non-standard location objects in synthetic environments.
      }
    }
    return "posts";
  });
  const person = people.find((person) => person.id === profileId);
  const isSelf = person?.id === self.id;
  const isBlocked = !!person && blocked.includes(person.id);
  const effectiveTab = !isSelf && tab === "saved" ? "posts" : tab;
  useEffect(() => {
    if (!isSelf || effectiveTab !== "saved") return;
    if (typeof refreshSaved === "function") {
      void runSaved("saved", () => refreshSaved());
    }
    if (typeof getSavedPlaces === "function") {
      const controller = new AbortController();
      let active = true;
      void (async () => {
        await Promise.resolve();
        if (!active) return;
        setSavedPlacesLoading(true);
        try {
          const places = await getSavedPlaces(controller.signal);
          if (active) setSavedPlaces(places);
        } catch {
          // Non-blocking saved places lookup.
        } finally {
          if (active) setSavedPlacesLoading(false);
        }
      })();
      return () => {
        active = false;
        controller.abort();
      };
    }
  }, [isSelf, effectiveTab, refreshSaved, runSaved]);
  const contentMotion = useAnimationControls();
  const previousTab = useRef(effectiveTab);
  useEffect(() => {
    if (previousTab.current === effectiveTab) return;
    previousTab.current = effectiveTab;
    void contentMotion.start({
      opacity: [0.96, 1],
      y: [4, 0],
      transition: { duration: 0.24, ease: [0.2, 0.8, 0.2, 1] },
    });
  }, [contentMotion, effectiveTab]);
  // AC2: only the latest `GET /api/posts/author/{id}` answer may decide what this page renders.
  // Another user's page never falls back to the global cache — that is the leak this fixes.
  const authorizedIds = profileId ? profilePostIds[profileId] : undefined;
  const ownPosts: Post[] = !person
    ? []
    : isSelf
      ? authorizedIds === undefined
        ? posts.filter((post) => post.authorId === person.id)
        : authorizedIds.map((id) => posts.find((post) => post.id === id)).filter((post): post is Post => !!post)
      : action.pending === "profile" || !!action.error || authorizedIds === undefined
        ? []
        : authorizedIds.map((id) => posts.find((post) => post.id === id)).filter((post): post is Post => !!post);
  const savedIds = Array.isArray(saved) ? saved : [];
  const savedPosts: Post[] = isSelf ? orderSavedPosts(savedIds, posts) : [];
  const list = ownPosts;
  const photos = ownPosts
    .flatMap((post) =>
      (post.media || []).map((item) => ({
        ...item,
        postId: post.id,
        author: people.find((person) => person.id === post.authorId),
      })),
    )
    .filter((item) => item.type === "image");

  return (
    <Screen>
      {person ? (
        <div className="space-y-4">
          <div className="bento-shell">
            <div className="bento-core overflow-hidden">
              <section
                className="profile-cover"
                style={{
                  position: "relative",
                  background: "linear-gradient(135deg, var(--surface-tray), var(--accent-soft))",
                }}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 800 180"
                  preserveAspectRatio="xMidYMid slice"
                  style={{
                    position: "absolute",
                    inset: 0,
                    width: "100%",
                    height: "100%",
                    opacity: 0.32,
                    pointerEvents: "none",
                  }}
                >
                  <path
                    d="M0 132 C 160 90, 320 156, 480 108 S 680 68, 800 96"
                    fill="none"
                    stroke="var(--accent)"
                    strokeWidth="2.5"
                  />
                  <path
                    d="M0 60 H800 M0 120 H800 M160 0 V180 M360 0 V180 M580 0 V180"
                    stroke="var(--border-strong)"
                    strokeWidth="1"
                  />
                  <circle cx="580" cy="88" r="7" fill="var(--accent)" />
                  <circle cx="580" cy="88" r="18" fill="var(--accent)" opacity="0.22" />
                </svg>
                <img
                  key={person.cover || "default"}
                  src={assetUrl(person.cover || "/assets/post1_photo3.png")}
                  alt={isEn ? "Profile cover" : "Ảnh bìa trang cá nhân"}
                  style={{
                    position: "relative",
                    zIndex: 1,
                    width: "100%",
                    height: "100%",
                    objectFit: "cover",
                    opacity: !person.cover || isPlaceholderMedia(person.cover) ? 0 : 1,
                    transition: "opacity 0.25s ease",
                  }}
                  onError={(event) => {
                    event.currentTarget.style.opacity = "0";
                  }}
                  onLoad={(event) => {
                    if (!person.cover || isPlaceholderMedia(person.cover)) return;
                    event.currentTarget.style.opacity = "1";
                  }}
                />
              </section>
              <section className="profile-summary px-4 sm:px-6 pb-5">
                <Avatar person={person} />
                <div className="profile-heading">
                  <div className="min-w-0">
                    <h2 className="break-words">{person.name}</h2>
                    <span className="muted">
                      @
                      {person.name
                        .normalize("NFD")
                        .replace(/[\u0300-\u036f]/g, "")
                        .replace(/đ/gi, "d")
                        .toLowerCase()
                        .replace(/[^a-z0-9]+/g, "")}
                    </span>
                  </div>
                  <div className="row-actions">
                    {isSelf ? (
                      <Button asChild className="secondary-btn h-auto rounded-full">
                        <Link href="/profile/edit">{t("profile.editProfile")}</Link>
                      </Button>
                    ) : (
                      <RelationshipActions person={person} />
                    )}
                  </div>
                </div>
                {isBlocked ? (
                  <div className="relationship-notice" role="status">
                    <p>
                      {isEn ? (
                        <>
                          <strong>You blocked {person.name}.</strong> Friend requests, follows, reactions, comments, and
                          new messages are paused. Earlier history remains preserved.
                        </>
                      ) : (
                        <>
                          <strong>Bạn đã chặn {person.name}.</strong> Lời mời kết bạn, theo dõi, bình luận cảm xúc và tin
                          nhắn mới đang bị dừng. Lịch sử trước đó vẫn được giữ lại.
                        </>
                      )}
                    </p>
                  </div>
                ) : (
                  <>
                    {person.bio.trim() && <p className="break-words">{person.bio}</p>}
                    <ProfileMeta person={person} isEn={isEn} />
                    <div className="profile-stats tabular-nums">
                      {isSelf ? (
                        <>
                          <Link className="text-link" href={path("friends", "all")}>
                            {friends.length} {isEn ? (friends.length === 1 ? "friend" : "friends") : "bạn bè"}
                          </Link>
                          <Link
                            className="text-link"
                            href={path("friends", "following")}
                          >
                            {following.length} {isEn ? "known following" : "đang theo dõi"}
                          </Link>
                          <button
                            type="button"
                            data-action="profile-saved-stat"
                            className="text-link bg-transparent border-0 p-0 cursor-pointer"
                            onClick={() => setTab("saved")}
                          >
                            {savedPosts.length} {t("saved.statLabel").toLowerCase()}
                          </button>
                        </>
                      ) : (
                        <>
                          <span>
                            {ownPosts.length} {isEn ? (ownPosts.length === 1 ? "post" : "posts") : "bài viết"}
                          </span>
                          <span>
                            {photos.length} {isEn ? (photos.length === 1 ? "photo" : "photos") : "ảnh"}
                          </span>
                        </>
                      )}
                    </div>
                  </>
                )}
              </section>
            </div>
          </div>
          <ActionFeedback {...action} isEn={isEn} />
          {isBlocked ? (
            <div id="profilePosts" className="profile-posts-locked bento-shell">
              <div className="bento-core p-6">
                <Empty title={isEn ? "Content hidden" : "Nội dung đang bị ẩn"}>
                  {isEn ? `Unblock to view ${person.name}'s posts.` : `Bỏ chặn để xem lại bài viết của ${person.name}.`}
                </Empty>
              </div>
            </div>
          ) : (
            <>
              <nav className="screen-tabs" aria-label={isEn ? "Profile sections" : "Mục trang cá nhân"}>
                {[
                  ["posts", t("profile.postsTitle")],
                  ["photos", isEn ? "Photos" : "Ảnh"],
                  ...(isSelf ? [["saved", t("profile.savedTitle")]] : []),
                ].map(([value, label]) => (
                  <Button
                    key={value}
                    type="button"
                    variant="ghost"
                    data-action="profile-tab"
                    data-value={value}
                    className={`tab-link h-auto rounded-none px-0${effectiveTab === value ? " active" : ""}`}
                    aria-pressed={effectiveTab === value}
                    onClick={() => setTab(value)}
                  >
                    {label}
                  </Button>
                ))}
              </nav>
              <motion.div id="profilePosts" className="space-y-4" animate={contentMotion}>
                {!isSelf && action.pending === "profile" ? (
                  <div role="status" aria-label={isEn ? "Loading posts…" : "Đang tải bài viết…"}>
                    <PostCardSkeleton count={2} />
                  </div>
                ) : !isSelf && action.error ? (
                  <div className="bento-shell">
                    <div className="bento-core empty-state p-6">
                      <span className="empty-symbol" aria-hidden="true">
                        ✳
                      </span>
                      <h2>{isEn ? "Could not load posts" : "Không tải được bài viết"}</h2>
                      <p>{isEn ? "Unable to verify view permissions right now." : "Không thể xác minh quyền xem từ máy chủ lúc này."}</p>
                      <Button
                        type="button"
                        variant="outline"
                        className="rounded-full"
                        data-action="retry-profile"
                        onClick={() => {
                          if (profileId) void run("profile", () => loadProfile(profileId));
                        }}
                      >
                        {t("shell.retry")}
                      </Button>
                    </div>
                  </div>
                ) : effectiveTab === "photos" ? (
                  photos.length ? (
                    <MediaGrid items={photos} />
                  ) : (
                    <Empty title={isEn ? "No photos yet" : "Chưa có ảnh nào"}>
                      {isEn ? "Shared photos will appear here." : "Ảnh đã chia sẻ sẽ xuất hiện tại đây."}
                    </Empty>
                  )
                ) : effectiveTab === "saved" && isSelf ? (
                  savedAction.error ? (
                    <div className="bento-shell">
                      <div className="bento-core empty-state p-6" role="alert">
                        <span className="empty-symbol" aria-hidden="true">
                          ✳
                        </span>
                        <h2>{t("saved.loadError")}</h2>
                        <p>{savedAction.error}</p>
                        <Button
                          type="button"
                          variant="outline"
                          className="rounded-full"
                          data-action="retry-saved"
                          onClick={() => {
                            if (typeof refreshSaved === "function") {
                              void runSaved("saved", () => refreshSaved());
                            }
                          }}
                        >
                          {t("saved.retry")}
                        </Button>
                      </div>
                    </div>
                  ) : savedAction.pending === "saved" && !savedPosts.length && !savedPlaces.length && savedSynced === false ? (
                    <div role="status" aria-label={t("saved.loading")}>
                      <PostCardSkeleton count={2} />
                    </div>
                  ) : savedPosts.length || savedPlaces.length ? (
                    <div className="space-y-5">
                      {savedPlaces.length > 0 && (
                        <section
                          aria-label={t("forYou.savedTitle")}
                          data-testid="saved-places-section"
                          className="bento-shell"
                        >
                          <div className="bento-core p-4 sm:p-5 space-y-3">
                            <h2 className="m-0 text-sm font-bold" style={{ color: "var(--text-main)" }}>
                              {t("forYou.savedTitle")} ({savedPlaces.length})
                            </h2>
                            <ul className="m-0 p-0 list-none grid gap-2 sm:grid-cols-2">
                              {savedPlaces.map((placeItem) => (
                                <li
                                  key={placeItem.placeId}
                                  className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5"
                                  style={{
                                    backgroundColor: "var(--surface-subtle)",
                                    borderColor: "var(--border-subtle)",
                                  }}
                                >
                                  <Link
                                    href={`/places/${encodeURIComponent(placeItem.placeId)}`}
                                    className="min-w-0 flex-1 no-underline"
                                  >
                                    <div
                                      className="text-sm font-semibold truncate"
                                      style={{ color: "var(--text-main)" }}
                                    >
                                      {placeItem.name}
                                    </div>
                                    <div className="text-xs truncate" style={{ color: "var(--text-sub)" }}>
                                      {placeItem.categoryName}
                                      {placeItem.rating != null ? ` · ★ ${placeItem.rating.toFixed(1)}` : ""}
                                    </div>
                                  </Link>
                                  {typeof removeSavedPlace === "function" && (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      className="rounded-full text-xs shrink-0"
                                      disabled={savedPlacesLoading}
                                      aria-label={t("forYou.unsaveAria", { name: placeItem.name })}
                                      onClick={() => {
                                        const removed = placeItem;
                                        setSavedPlaces((curr) =>
                                          curr.filter((item) => item.placeId !== removed.placeId),
                                        );
                                        void removeSavedPlace(removed.placeId).catch(() => {
                                          setSavedPlaces((curr) =>
                                            curr.some((item) => item.placeId === removed.placeId)
                                              ? curr
                                              : [removed, ...curr],
                                          );
                                        });
                                      }}
                                    >
                                      {t("forYou.unsave")}
                                    </Button>
                                  )}
                                </li>
                              ))}
                            </ul>
                          </div>
                        </section>
                      )}
                      {savedPosts.length > 0 && (
                        <div data-testid="saved-posts-list" className="space-y-4">
                          {savedPosts.map((post) => (
                            <PostCard key={post.id} post={post} />
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <Empty title={t("saved.emptyTitle")}>
                      {t("saved.emptyBody")}
                    </Empty>
                  )
                ) : list.length ? (
                  list.map((post) => <PostCard key={post.id} post={post} />)
                ) : isSelf ? (
                  <Empty title={isEn ? "A fresh page" : "Trang cá nhân mới"}>
                    {t("profile.emptyPosts")}
                  </Empty>
                ) : (
                  <Empty title={isEn ? "No posts yet" : "Chưa có bài viết nào"}>
                    {t("profile.lockedPosts")}
                  </Empty>
                )}
              </motion.div>
            </>
          )}
        </div>
      ) : action.pending ? (
        <div
          role="status"
          aria-label={isEn ? "Loading profile…" : "Đang tải hồ sơ…"}
          className="space-y-4"
        >
          <ProfileHeaderSkeleton />
          <PostCardSkeleton count={2} />
        </div>
      ) : (
        <>
          <ActionFeedback {...action} isEn={isEn} />
          <Empty title={isEn ? "Profile not found" : "Không tìm thấy hồ sơ"}>
            {isEn ? "Find more people in Friends." : "Khám phá thêm mọi người trong mục Bạn bè."}
          </Empty>
          {action.error && profileId && (
            <Button
              type="button"
              variant="outline"
              data-action="retry-profile"
              onClick={() => void run("profile", () => loadProfile(profileId))}
            >
              {t("shell.retry")}
            </Button>
          )}
          <Link className="text-link" href="/friends">
            {isEn ? "Discover people →" : "Khám phá thêm mọi người →"}
          </Link>
        </>
      )}
    </Screen>
  );
}

export function EditProfileScreen() {
  const social = useSocial();
  const { locale, t } = safeLocale(social);
  const isEn = locale === "en";
  const { self, updateProfile, updateAvatar, updateCover } = social;
  const action = useAsyncAction(undefined, (cause) => mapProfileError(cause, "save", locale), locale);
  const { run } = action;
  const [status, setStatus] = useState<"idle" | "dirty" | "saved">("idle");
  const displayStatus =
    status === "saved"
      ? (isEn ? "Profile saved." : "Đã lưu hồ sơ.")
      : status === "dirty"
        ? (isEn ? "Unsaved changes." : "Có thay đổi chưa lưu.")
        : (isEn
            ? "Changes here update what others see on your public profile."
            : "Thông tin tại đây hiển thị trên trang cá nhân của bạn.");
  const [formError, setFormError] = useState("");
  const [media, setMedia] = useState<{ tone: "status" | "alert"; text: string } | null>(null);
  const [uploading, setUploading] = useState<"AVATAR" | "COVER" | "">("");

  // Review Focus #2: validate here so a video or a >10 MB frame never reaches `/api/media/upload`.
  async function upload(kind: "AVATAR" | "COVER", file: File | undefined, apply: (file: File) => Promise<void>) {
    if (!file) return;
    const rejection = validateProfileImageFile(file, kind, locale);
    if (rejection) { setMedia({ tone: "alert", text: rejection }); return; }
    const label = kind === "AVATAR"
      ? (isEn ? "avatar" : "ảnh đại diện")
      : (isEn ? "cover photo" : "ảnh bìa");
    setUploading(kind);
    setMedia({ tone: "status", text: isEn ? `Uploading ${label}…` : `Đang tải ${label}…` });
    try {
      await apply(file);
      setMedia({ tone: "status", text: isEn ? `Updated ${label}.` : `Đã cập nhật ${label}.` });
    } catch (cause) {
      setMedia({ tone: "alert", text: mapProfileError(cause, kind === "AVATAR" ? "avatar" : "cover", locale) });
    } finally { setUploading(""); }
  }

  function pick(kind: "AVATAR" | "COVER", event: ChangeEvent<HTMLInputElement>) {
    event.stopPropagation?.();
    const file = event.target.files?.[0];
    // Clearing the value lets the same file be picked again after a rejected attempt.
    event.target.value = "";
    void upload(kind, file, kind === "AVATAR" ? updateAvatar : updateCover);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    // Review Focus #1: a blank `dob` / `gender` is omitted, never sent as "" to Spring's
    // `LocalDate` / `Gender` binding, which answers HTTP 400 for an empty string.
    const built = buildProfileUpdatePayload(
      {
        name: String(data.get("name") || ""),
        bio: String(data.get("bio") || ""),
        location: String(data.get("location") || ""),
        workplace: String(data.get("workplace") || ""),
        dob: String(data.get("dob") || ""),
        gender: String(data.get("gender") || ""),
        readReceiptsEnabled: self.readReceiptsEnabled ?? true,
      },
      locale,
    );
    if (!built.ok) { setFormError(built.error); return; }
    setFormError("");
    const { fullName, ...profileFields } = built.payload;
    void run("save", async () => {
      await updateProfile({ name: fullName, ...profileFields });
      setStatus("saved");
    });
  }

  const fieldLabelClass = "flex flex-col gap-1.5 text-[12.5px] font-medium text-[var(--text-sub)]";
  const selectControlClass =
    "h-10 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-3.5 text-sm text-[var(--text-main)] outline-none transition-colors focus:border-[var(--border-accent)]";

  return (
    <Screen>
      <div className="w-full flex flex-col gap-5 pb-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="page-intro m-0 text-sm" style={{ color: "var(--text-sub)" }}>
            {isEn
              ? "Update your cover photo, avatar, bio, and personal details."
              : "Cập nhật ảnh đại diện, ảnh bìa, tiểu sử và thông tin giới thiệu cá nhân."}
          </p>
          <Link
            href="/settings"
            className="text-xs font-semibold no-underline"
            style={{ color: "var(--accent-ink)" }}
          >
            {isEn ? "Account settings →" : "Cài đặt tài khoản →"}
          </Link>
        </div>

        <form
          key={self.id}
          data-form="profile-edit"
          className="flex flex-col gap-5"
          onSubmit={submit}
          onChange={() => setStatus("dirty")}
        >
          {/* Card 1: Profile Cover & Avatar */}
          <AntCard styles={{ body: { padding: 0 } }} className="overflow-hidden">
            <div
              className="profile-media-frame relative h-36 sm:h-44 w-full overflow-hidden border-b"
              data-kind="cover"
              style={{
                background: "linear-gradient(135deg, var(--surface-tray), var(--accent-soft))",
                borderColor: "var(--border-subtle)",
              }}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 820 176"
                preserveAspectRatio="xMidYMid slice"
                className="absolute inset-0 w-full h-full opacity-30 pointer-events-none"
              >
                <path d="M0 132 Q 220 84, 430 116 T 820 76" fill="none" stroke="var(--accent)" strokeWidth="1.25" />
                <circle cx="660" cy="54" r="22" fill="none" stroke="var(--accent)" strokeWidth="1" opacity="0.6" />
              </svg>
              <img
                key={self.cover || "default"}
                src={assetUrl(self.cover || "/assets/post1_photo3.png")}
                alt={isEn ? `${self.name || "Your"}'s cover photo` : `Ảnh bìa của ${self.name || "bạn"}`}
                className="relative z-10 w-full h-full object-cover"
                style={{
                  opacity: !self.cover || isPlaceholderMedia(self.cover) ? 0 : 1,
                  transition: "opacity 0.25s ease",
                }}
                onError={(event) => {
                  event.currentTarget.style.opacity = "0";
                }}
                onLoad={(event) => {
                  if (!self.cover || isPlaceholderMedia(self.cover)) return;
                  event.currentTarget.style.opacity = "1";
                }}
              />
              <label
                htmlFor="profile-cover-input"
                data-action="upload-cover"
                className="absolute bottom-3 right-3 z-20 inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold border cursor-pointer transition-colors hover:border-[var(--border-accent)]"
                style={{
                  backgroundColor: "var(--surface-solid)",
                  borderColor: "var(--border-strong)",
                  color: "var(--text-main)",
                }}
              >
                <Camera size={14} aria-hidden="true" />
                <span>
                  {uploading === "COVER"
                    ? (isEn ? "Uploading…" : "Đang tải…")
                    : (isEn ? "Change cover" : "Đổi ảnh bìa")}
                </span>
              </label>
              <input
                id="profile-cover-input"
                className="sr-only"
                type="file"
                name="cover"
                data-input="cover"
                accept="image/jpeg,image/png,image/gif,image/webp"
                disabled={!!uploading}
                onChange={(event) => pick("COVER", event)}
              />
            </div>

            <div className="px-5 sm:px-6 pb-5 pt-0 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div className="flex items-end gap-4 min-w-0">
                <div className="relative z-20 -mt-10 shrink-0">
                  <span
                    className="profile-media-frame block w-20 h-20 rounded-full overflow-hidden border-4 relative"
                    data-kind="avatar"
                    style={{
                      backgroundColor: "var(--accent-soft)",
                      borderColor: "var(--surface-solid)",
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className="absolute inset-0 grid place-items-center text-base font-bold tracking-wider pointer-events-none"
                      style={{ color: "var(--accent-ink)" }}
                    >
                      {monogramInitials(self.name)}
                    </span>
                    <img
                      key={self.avatar || "default"}
                      src={assetUrl(self.avatar)}
                      alt={isEn ? `${self.name || "Your"}'s avatar` : `Ảnh đại diện của ${self.name || "bạn"}`}
                      className="relative z-10 w-full h-full object-cover"
                      style={{
                        opacity: isPlaceholderMedia(self.avatar) ? 0 : 1,
                        transition: "opacity 0.25s ease",
                      }}
                      onError={(event) => {
                        event.currentTarget.style.opacity = "0";
                      }}
                      onLoad={(event) => {
                        if (isPlaceholderMedia(self.avatar)) return;
                        event.currentTarget.style.opacity = "1";
                      }}
                    />
                  </span>
                  <label
                    htmlFor="profile-avatar-input"
                    data-action="upload-avatar"
                    title={isEn ? "Change avatar" : "Đổi ảnh đại diện"}
                    className="absolute -bottom-0.5 -right-0.5 z-20 w-7 h-7 rounded-full flex items-center justify-center border cursor-pointer transition-transform hover:scale-105"
                    style={{
                      backgroundColor: "var(--accent)",
                      borderColor: "var(--surface-solid)",
                      color: "var(--accent-fg)",
                    }}
                  >
                    <Camera size={13} aria-hidden="true" />
                    <span className="sr-only">
                      {uploading === "AVATAR"
                        ? (isEn ? "Uploading…" : "Đang tải…")
                        : (isEn ? "Choose image" : "Chọn ảnh")}
                    </span>
                  </label>
                  <input
                    id="profile-avatar-input"
                    className="sr-only"
                    type="file"
                    name="avatar"
                    data-input="avatar"
                    accept="image/jpeg,image/png,image/gif,image/webp"
                    disabled={!!uploading}
                    onChange={(event) => pick("AVATAR", event)}
                  />
                </div>
                <div className="min-w-0 pt-2">
                  <p className="m-0 font-editorial text-lg font-semibold truncate" style={{ color: "var(--text-main)" }}>
                    {self.name || (isEn ? "Your profile" : "Hồ sơ của bạn")}
                  </p>
                  {[self.location, self.workplace].filter(Boolean).length > 0 && (
                    <p className="m-0 text-xs truncate mt-0.5" style={{ color: "var(--text-sub)" }}>
                      {[self.location, self.workplace].filter(Boolean).join(" · ")}
                    </p>
                  )}
                </div>
              </div>
              <p className="m-0 text-[11.5px] shrink-0" style={{ color: "var(--text-sub)" }}>
                {isEn ? "JPG, PNG, GIF, WebP · Max 10 MB" : "JPG, PNG, GIF, WebP · Tối đa 10 MB"}
              </p>
            </div>
            {media && (
              <div className="px-5 sm:px-6 pb-4">
                <p
                  className="profile-media-feedback m-0 text-xs font-medium px-3 py-2 rounded-xl border"
                  role={media.tone === "alert" ? "alert" : "status"}
                  style={{
                    backgroundColor: "var(--surface-subtle)",
                    borderColor: media.tone === "alert" ? "var(--danger)" : "var(--border-accent)",
                    color: media.tone === "alert" ? "var(--danger)" : "var(--accent-ink)",
                  }}
                >
                  {media.text}
                </p>
              </div>
            )}
          </AntCard>

          {/* Card 2: Personal Info */}
          <AntCard>
            <div className="flex items-start gap-3 mb-5">
              <span
                className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border"
                style={{
                  backgroundColor: "var(--accent-soft)",
                  borderColor: "var(--border-accent)",
                  color: "var(--accent-ink)",
                }}
              >
                <User size={17} aria-hidden="true" />
              </span>
              <div>
                <h2 className="m-0 text-[15.5px] font-semibold" style={{ color: "var(--text-main)" }}>
                  {t("settings.profileSection")}
                </h2>
                <p className="m-0 text-xs mt-0.5" style={{ color: "var(--text-sub)" }}>
                  {isEn ? "The details people see on your profile." : "Thông tin hiển thị công khai trên trang cá nhân."}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className={fieldLabelClass}>
                <span>{isEn ? "Display name" : "Tên hiển thị"}</span>
                <Input
                  name="name"
                  disabled={!!action.pending}
                  defaultValue={self.name}
                  required
                  maxLength={60}
                  pattern=".*\S.*"
                  autoComplete="name"
                  className="h-10 rounded-xl"
                  onChange={(event) => event.target.setCustomValidity("")}
                />
              </label>
              <label className={fieldLabelClass}>
                <span>{isEn ? "Workplace" : "Nơi làm việc"}</span>
                <Input
                  name="workplace"
                  disabled={!!action.pending}
                  defaultValue={self.workplace || ""}
                  maxLength={120}
                  autoComplete="organization"
                  className="h-10 rounded-xl"
                  placeholder={isEn ? "e.g. UIT University" : "Ví dụ: Đại học UIT"}
                />
              </label>
              <label className={`${fieldLabelClass} sm:col-span-2`}>
                <span>{isEn ? "Bio" : "Tiểu sử"}</span>
                <Textarea
                  disabled={!!action.pending}
                  name="bio"
                  defaultValue={self.bio}
                  maxLength={240}
                  rows={3}
                  className="rounded-xl resize-none"
                />
              </label>
              <label className={fieldLabelClass}>
                <span>{isEn ? "Location" : "Địa chỉ"}</span>
                <Input
                  name="location"
                  disabled={!!action.pending}
                  defaultValue={self.location}
                  maxLength={80}
                  autoComplete="address-level2"
                  className="h-10 rounded-xl"
                />
              </label>
              <label className={fieldLabelClass}>
                <span>{isEn ? "Birthday" : "Ngày sinh"}</span>
                <Input
                  name="dob"
                  type="date"
                  disabled={!!action.pending}
                  defaultValue={self.dob || ""}
                  max={localTodayIso()}
                  className="h-10 rounded-xl"
                />
              </label>
              <label className={`${fieldLabelClass} sm:col-span-2`}>
                <span>{isEn ? "Gender" : "Giới tính"}</span>
                <select
                  name="gender"
                  disabled={!!action.pending}
                  defaultValue={self.gender || ""}
                  className={selectControlClass}
                >
                  <option value="">{isEn ? "Not specified" : "Chưa chọn"}</option>
                  {PROFILE_GENDERS.map((gender) => (
                    <option key={gender} value={gender}>
                      {genderLabel(gender, locale)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </AntCard>

          {/* Footer Action Bar */}
          <AntCard size="small">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1 flex flex-col gap-1">
                <p data-profile-edit-status role="status" className="m-0 text-xs" style={{ color: "var(--text-sub)" }}>
                  {displayStatus}
                </p>
                {formError && <p role="alert" className="m-0 text-xs" style={{ color: "var(--danger)" }}>{formError}</p>}
                <ActionFeedback {...action} isEn={isEn} />
              </div>
              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <Link
                  href="/profile"
                  className="inline-flex items-center justify-center h-9 px-4 rounded-full text-xs font-semibold border no-underline"
                  style={{
                    backgroundColor: "var(--surface-subtle)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-main)",
                  }}
                >
                  {isEn ? "View profile" : "Xem trang cá nhân"}
                </Link>
                <AntButton
                  type="primary"
                  htmlType="submit"
                  shape="round"
                  size="large"
                  disabled={!!action.pending}
                >
                  {isEn ? "Save profile" : "Lưu hồ sơ"}
                </AntButton>
              </div>
            </div>
          </AntCard>
        </form>
      </div>
    </Screen>
  );
}

export function SettingsScreen() {
  const social = useSocial();
  const { locale, setLocale, t } = safeLocale(social);
  const isEn = locale === "en";
  const {
    self, updateProfile, preferences, setPreferences, theme, setTheme,
    storageStatus, storageError, logout,
  } = social;
  const action = useAsyncAction(undefined, undefined, locale);
  const { run } = action;
  const [status, setStatus] = useState<"idle" | "dirty" | "saved">("idle");
  const displayStatus =
    status === "saved"
      ? t("settings.saved")
      : status === "dirty"
        ? (isEn ? "Unsaved changes." : "Có thay đổi chưa lưu.")
        : (isEn
            ? "Privacy syncs with your account; display preferences stay on this browser."
            : "Quyền riêng tư đồng bộ theo tài khoản; tùy chọn giao diện lưu trên trình duyệt này.");
  const [formError, setFormError] = useState("");
  const [draftAudienceOverride, setDraftAudienceOverride] = useState<string | null>(null);
  const [readReceiptsOverride, setReadReceiptsOverride] = useState<boolean | null>(null);
  const [notificationsOverride, setNotificationsOverride] = useState<boolean | null>(null);

  const draftAudience = draftAudienceOverride ?? preferences.audience;
  const readReceipts = readReceiptsOverride ?? (self.readReceiptsEnabled ?? true);
  const notificationsOn = notificationsOverride ?? preferences.notifications;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const nextTheme = String(data.get("theme"));
    const audience = String(data.get("audience"));
    const nextLocaleRaw = data.get("locale");
    if (!["light", "dark"].includes(nextTheme) || !["Public", "Friends"].includes(audience)) return;

    const nextReadReceipts = data.has("readReceiptsEnabled");
    const built = buildProfileUpdatePayload(
      {
        name: self.name || "",
        bio: self.bio || "",
        location: self.location || "",
        workplace: self.workplace || "",
        dob: self.dob || "",
        gender: self.gender || "",
        readReceiptsEnabled: nextReadReceipts,
      },
      locale,
    );
    if (!built.ok) { setFormError(built.error); return; }
    setFormError("");
    const { fullName, ...profileFields } = built.payload;

    void run("save", async () => {
      if (nextReadReceipts !== (self.readReceiptsEnabled ?? true)) {
        await updateProfile({ name: fullName, ...profileFields });
      }
      setTheme(nextTheme);
      if (typeof nextLocaleRaw === "string" && (nextLocaleRaw === "vi" || nextLocaleRaw === "en")) {
        const normalized = typeof normalizeLocale === "function" ? normalizeLocale(nextLocaleRaw) : nextLocaleRaw;
        if (normalized !== locale) setLocale(normalized);
      }
      setPreferences({ audience, notifications: data.has("notifications") });
      setStatus("saved");
    });
  }

  return (
    <Screen>
      <div className="w-full flex flex-col gap-5 pb-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            href="/profile/edit"
            className="ml-auto text-xs font-semibold no-underline"
            style={{ color: "var(--accent-ink)" }}
          >
            {isEn ? "Edit profile →" : "Chỉnh sửa trang cá nhân →"}
          </Link>
        </div>

        <form
          key={self.id}
          data-form="settings"
          className="flex flex-col gap-5"
          onSubmit={submit}
          onChange={() => setStatus("dirty")}
        >
          {/* Card 1: Appearance & Language */}
          <AntCard>
            <div className="flex items-start gap-3 mb-4">
              <span
                className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border"
                style={{
                  backgroundColor: "var(--accent-soft)",
                  borderColor: "var(--border-accent)",
                  color: "var(--accent-ink)",
                }}
              >
                <Palette size={17} aria-hidden="true" />
              </span>
              <div>
                <h2 className="m-0 text-[15.5px] font-semibold" style={{ color: "var(--text-main)" }}>
                  {t("settings.appearanceSection")}
                </h2>
              </div>
            </div>

            <div className="flex flex-col divide-y divide-[var(--border-subtle)]">
              <div
                className="py-3.5 first:pt-1 flex flex-wrap items-center justify-between gap-3"
                onChange={(event) => event.stopPropagation()}
              >
                <div>
                  <p id="settings-theme-label" className="m-0 text-sm font-medium" style={{ color: "var(--text-main)" }}>
                    {t("settings.themeLabel")}
                  </p>
                </div>
                <AntSegmented
                  shape="round"
                  aria-labelledby="settings-theme-label"
                  disabled={!!action.pending}
                  value={theme}
                  options={[
                    { label: t("settings.themeDark"), value: "dark" },
                    { label: t("settings.themeLight"), value: "light" },
                  ]}
                  onChange={(value) => {
                    const next = String(value);
                    setTheme(next);
                  }}
                />
                <select
                  className="sr-only"
                  tabIndex={-1}
                  aria-hidden="true"
                  disabled={!!action.pending}
                  key={theme}
                  name="theme"
                  defaultValue={theme}
                >
                  <option value="light">{t("settings.themeLight")}</option>
                  <option value="dark">{t("settings.themeDark")}</option>
                </select>
              </div>

              <div
                className="py-3.5 last:pb-1 flex flex-wrap items-center justify-between gap-3"
                style={{ borderColor: "var(--border-subtle)" }}
                onChange={(event) => event.stopPropagation()}
              >
                <div className="flex items-center gap-2">
                  <Globe size={15} style={{ color: "var(--text-sub)" }} aria-hidden="true" />
                  <div>
                    <p id="settings-language-label" className="m-0 text-sm font-medium" style={{ color: "var(--text-main)" }}>
                      {t("settings.languageLabel")}
                    </p>
                  </div>
                </div>
                <AntSegmented
                  shape="round"
                  aria-labelledby="settings-language-label"
                  disabled={!!action.pending}
                  value={locale}
                  options={[
                    { label: t("settings.languageVi"), value: "vi" },
                    { label: t("settings.languageEn"), value: "en" },
                  ]}
                  onChange={(value) => {
                    const next = String(value);
                    if (next === "vi" || next === "en") {
                      setLocale(next);
                    }
                  }}
                />
                <select
                  className="sr-only"
                  tabIndex={-1}
                  aria-hidden="true"
                  disabled={!!action.pending}
                  key={locale}
                  name="locale"
                  defaultValue={locale}
                  onChange={(event) => {
                    event.stopPropagation?.();
                    const next = event.target.value;
                    if (next === "vi" || next === "en") setLocale(next);
                  }}
                >
                  <option value="vi">{t("settings.languageVi")}</option>
                  <option value="en">{t("settings.languageEn")}</option>
                </select>
              </div>
            </div>
          </AntCard>

          {/* Card 2: Privacy & Notifications */}
          <AntCard>
            <div className="flex items-start gap-3 mb-4">
              <span
                className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border"
                style={{
                  backgroundColor: "var(--accent-soft)",
                  borderColor: "var(--border-accent)",
                  color: "var(--accent-ink)",
                }}
              >
                <Shield size={17} aria-hidden="true" />
              </span>
              <div>
                <h2 className="m-0 text-[15.5px] font-semibold" style={{ color: "var(--text-main)" }}>
                  {isEn ? "Privacy & Notifications" : "Quyền riêng tư & Thông báo"}
                </h2>
              </div>
            </div>

            <div className="flex flex-col divide-y divide-[var(--border-subtle)]">
              <div className="py-3.5 first:pt-1 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p id="settings-audience-label" className="m-0 text-sm font-medium" style={{ color: "var(--text-main)" }}>
                    {t("settings.audienceLabel")}
                  </p>
                  <p className="m-0 text-xs mt-0.5" style={{ color: "var(--text-sub)" }}>
                    {isEn ? "For new posts." : "Cho bài viết mới."}
                  </p>
                </div>
                <AntSegmented
                  shape="round"
                  aria-labelledby="settings-audience-label"
                  disabled={!!action.pending}
                  value={draftAudience}
                  options={[
                    { label: t("composer.privacyPublic"), value: "Public" },
                    { label: t("composer.privacyFriends"), value: "Friends" },
                  ]}
                  onChange={(value) => {
                    const next = String(value);
                    setDraftAudienceOverride(next);
                    setStatus("dirty");
                  }}
                />
                <select
                  className="sr-only"
                  tabIndex={-1}
                  aria-hidden="true"
                  key={draftAudience}
                  disabled={!!action.pending}
                  name="audience"
                  defaultValue={draftAudience}
                >
                  {["Public", "Friends"].map((audience) => (
                    <option key={audience} value={audience}>
                      {audience === "Friends" ? t("composer.privacyFriends") : t("composer.privacyPublic")}
                    </option>
                  ))}
                </select>
              </div>

              <div className="py-3.5 flex items-center justify-between gap-4" style={{ borderColor: "var(--border-subtle)" }}>
                <div>
                  <p id="settings-read-receipts-label" className="m-0 text-sm font-medium" style={{ color: "var(--text-main)" }}>
                    {isEn ? "Read receipts" : "Biên nhận đã đọc"}
                  </p>
                  <p className="m-0 text-xs mt-0.5" style={{ color: "var(--text-sub)" }}>
                    {isEn
                      ? "Others see when you have read their messages."
                      : "Người khác thấy khi bạn đã đọc tin nhắn."}
                  </p>
                </div>
                <AntSwitch
                  data-testid="settings-read-receipts-switch"
                  aria-labelledby="settings-read-receipts-label"
                  checked={readReceipts}
                  disabled={!!action.pending}
                  onChange={(checked) => {
                    setReadReceiptsOverride(checked);
                    setStatus("dirty");
                  }}
                />
                <input
                  key={`read-receipts-${String(readReceipts)}`}
                  className="sr-only"
                  tabIndex={-1}
                  aria-hidden="true"
                  type="checkbox"
                  name="readReceiptsEnabled"
                  disabled={!!action.pending}
                  defaultChecked={readReceipts}
                />
              </div>

              <div className="py-3.5 last:pb-1 flex items-center justify-between gap-4" style={{ borderColor: "var(--border-subtle)" }}>
                <div className="flex items-center gap-2">
                  <Bell size={15} style={{ color: "var(--text-sub)" }} aria-hidden="true" />
                  <div>
                    <p id="settings-notifications-label" className="m-0 text-sm font-medium" style={{ color: "var(--text-main)" }}>
                      {t("settings.notificationsLabel")}
                    </p>
                    <p className="m-0 text-xs mt-0.5" style={{ color: "var(--text-sub)" }}>
                      {isEn ? "On this browser." : "Trên trình duyệt này."}
                    </p>
                  </div>
                </div>
                <AntSwitch
                  aria-labelledby="settings-notifications-label"
                  checked={notificationsOn}
                  disabled={!!action.pending}
                  onChange={(checked) => {
                    setNotificationsOverride(checked);
                    setStatus("dirty");
                  }}
                />
                <input
                  key={`notifications-${String(notificationsOn)}`}
                  className="sr-only"
                  tabIndex={-1}
                  aria-hidden="true"
                  type="checkbox"
                  name="notifications"
                  disabled={!!action.pending}
                  defaultChecked={notificationsOn}
                />
              </div>
            </div>
          </AntCard>

          {/* Footer Action Bar */}
          <AntCard size="small">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1 flex flex-col gap-1">
                <p data-settings-status role="status" className="m-0 text-xs" style={{ color: "var(--text-sub)" }}>
                  {displayStatus} · {storageStatus}
                </p>
                {storageError && <p role="alert" className="m-0 text-xs" style={{ color: "var(--danger)" }}>{storageError}</p>}
                {formError && <p role="alert" className="m-0 text-xs" style={{ color: "var(--danger)" }}>{formError}</p>}
                <ActionFeedback {...action} isEn={isEn} />
              </div>
              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                {typeof logout === "function" && (
                  <AntButton
                    htmlType="button"
                    shape="round"
                    danger
                    data-action="sign-out"
                    icon={<LogOut size={14} aria-hidden="true" />}
                    disabled={!!action.pending}
                    onClick={() => void run("logout", logout)}
                  >
                    {t("shell.signOut")}
                  </AntButton>
                )}
                <AntButton
                  type="primary"
                  htmlType="submit"
                  shape="round"
                  size="large"
                  disabled={!!action.pending}
                >
                  {t("settings.save")}
                </AntButton>
              </div>
            </div>
          </AntCard>
        </form>

        <ChangePasswordForm />
      </div>
    </Screen>
  );
}
