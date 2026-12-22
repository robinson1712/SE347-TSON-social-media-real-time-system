"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { MotionConfig } from "motion/react";
import { api, ApiError, SessionChangedError } from "@/lib/api-client";
import { normalizePostDto, privacyToApi, toComment, toMessage, toPerson, toPost } from "@/lib/adapters";
import { buildProfileUpdatePayload, validateProfileImageFile, type ProfileUpdateInput } from "@/lib/profile-contract";
import { StompConnection, type StompConnectionState } from "@/lib/realtime";
import { notificationHref } from "@/lib/notification-link";
import { regionStatus as loadStatusOf, type LoadRegion, type LoadStates } from "@/lib/load-state";
import { decodeRoute } from "@/lib/route";
import { createChatRequestApi } from "@/lib/chat-request-api";
import type { FanpageDto } from "@/lib/fanpage-contract";
import {
  isFanpageConversationId,
  isFanpageRevokedError,
  mapChatRequestError,
  parseChatRequest,
  parseChatSendError,
  parseFanpageConversationId,
  type ChatRequestView,
  type ThreadLockReason,
} from "@/lib/chat-request-contract";
import {
  normalizeAudiencePreference,
  openComposerDraftForPlace,
  parseTypedPostCreated,
  type CreateTypedPostBody,
  type ReviewPatchBody,
  type ReviewPatchResponse,
  type SharePatchBody,
  type SharePatchResponse,
  type TypedPostCreatedResponse,
  type TypedPostDraft,
} from "@/lib/place-post-contract";
import {
  parsePlaceDetail,
  parsePlaceRating,
  parseReviewRatingSummary,
  type PlaceDetail,
  type ReviewRatingSummary,
} from "@/lib/place-contract";
import type { CommentDto, ConversationDto, FollowStatusDto, FriendshipDto, FriendshipStatusDto, MessageDto, NotificationDto, PageDto, PostDto, ProfileDto } from "@/lib/backend";
import { NO_RELATION, mapRelationshipError, parseFollowStatus, parseFriendshipStatus, revokedPostIds, type FriendshipRelation } from "@/lib/social-relationship-contract";
import { parseSavedItemList, type ToggleSaveResult } from "@/lib/saved-contract";
import { DEFAULT_LOCALE, loadStoredLocale, normalizeLocale, saveStoredLocale, type Locale } from "@/lib/i18n";
import { userSafeError } from "@/lib/ui-error";
import { AppShellSkeleton } from "@/components/ui/skeleton";
import type { Attachment, ComposerDraft, Conversation, Message, Person, Post, Preview } from "@/lib/types";

function safeUiErrorMessage(cause: unknown, fallbackVi: string, fallbackEn: string, locale: Locale): string {
  const fallback = locale === "en" ? fallbackEn : fallbackVi;
  if (typeof userSafeError === "function") {
    return userSafeError(cause, fallback, locale);
  }
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

/** Drafts persisted by older sessions may lack the typed fields; fill them before merging. */
function typedDraftOf(draft: ComposerDraft): ComposerDraft & TypedPostDraft {
  return {
    ...draft,
    postType: draft.postType === "REVIEW" ? "REVIEW" : "SHARE",
    target: draft.target ?? null,
    authorScore: draft.authorScore ?? null,
    attributes: draft.attributes ?? [],
    visibility: normalizeAudiencePreference(draft.audience) === "Friends" ? "FRIENDS" : "PUBLIC",
    content: draft.text,
    mediaIds: draft.attachments.map(attachment => attachment.mediaId).filter((id): id is string => !!id),
  };
}

const emptySelf: Person = { id: "", name: "", avatar: "share_avatar_circle.png", bio: "", location: "" };
export type ResolvedPlaceSummary = PlaceDetail & { rating?: number | null; reviewCount?: number };
const subscribeSession = (listener: () => void) => api.subscribe(listener);
const sessionSnapshot = () => api.getSession();
const serverSessionSnapshot = () => null;
type NotificationView = { id: string; actorId?: string; type: string; name: string; href: string; text: string; detail: string; unread: boolean };
type PendingSend = { clientMessageId: string; ownIdentityId: string; text: string; mediaUrl?: string; knownIds: Set<string>; resolve: () => void; reject: (error: Error) => void; timeout: ReturnType<typeof setTimeout> };
const query = (values: Record<string, string | number>) => new URLSearchParams(Object.entries(values).map(([key, value]) => [key, String(value)])).toString();
const unique = <T extends { id: string }>(items: T[]) => [...new Map(items.map(item => [item.id, item])).values()];
const mergeMessages = (current: Message[], incoming: Message[]) => [...new Map([...current, ...incoming].map(message => [message.id || message, message])).values()]
  .sort((a, b) => new Date(a.sentAt || 0).getTime() - new Date(b.sentAt || 0).getTime());
function mergeHydratedPost(existing: Post | undefined, incoming: Post, fromFeed: boolean): Post {
  if (!existing) return incoming;
  const preserveTyped = !incoming.postType && Boolean(existing.postType);
  return {
    ...(preserveTyped
      ? {
          postType: existing.postType,
          ...(existing.placeId ? { placeId: existing.placeId } : {}),
          ...(existing.placeProposalId ? { placeProposalId: existing.placeProposalId } : {}),
          ...(existing.publishStatus ? { publishStatus: existing.publishStatus } : {}),
          ...(typeof existing.version === "number" ? { version: existing.version } : {}),
          ...(typeof existing.editCount === "number" ? { editCount: existing.editCount } : {}),
          ...(typeof existing.authorScore === "number" ? { authorScore: existing.authorScore } : {}),
          ...(existing.reviewAttributes ? { reviewAttributes: existing.reviewAttributes } : {}),
          ...(existing.fanpageReplies ? { fanpageReplies: existing.fanpageReplies } : {}),
          ...(existing.accessMode ? { accessMode: existing.accessMode } : {}),
          ...(existing.permissions ? { permissions: existing.permissions } : {}),
        }
      : {}),
    // Profile and saved-post reads can refresh content without replacing the current feed signal.
    ...(!fromFeed && existing.feedReason ? { feedReason: existing.feedReason } : {}),
    ...incoming,
    comments: existing.comments || [],
  };
}
// A permission-filtered page can be empty while later pages still have items, so an empty page only
// ends the walk when the server sends no paging metadata. The cap guards against a server that never says last.
const MAX_PAGES = 200;
const COMMENT_PAGE_SIZE = 20;
function reconcileCommentPage(
  existing: Post["comments"],
  incoming: Post["comments"],
  options: { parentId?: string; page: number; last: boolean; total?: number; preserveId?: string },
): Post["comments"] {
  const { parentId, page, last, total, preserveId } = options;

  const incomingIds = new Set(incoming.map(comment => comment.id));
  const fullScope = last || (!parentId && total === 0);

  const pruneDescendants = (source: Post["comments"], seedIds: Set<string>): Set<string> => {
    const removedIds = new Set(seedIds);
    let expanded = true;
    while (expanded) {
      expanded = false;
      for (const comment of source) {
        if (comment.parentId && removedIds.has(comment.parentId) && !removedIds.has(comment.id)) {
          removedIds.add(comment.id);
          expanded = true;
        }
      }
    }
    return removedIds;
  };

  if (page > 0) {
    // Match server order within this branch. A full page can push its old tail
    // onto the next page, so only the final page owns the entire remaining tail.
    const direction = parentId ? 1 : -1;
    const order = (date: string) => direction * Date.parse(date);
    const offset = page * COMMENT_PAGE_SIZE;
    const tail = existing.filter(c => c.parentId === parentId)
      .sort((a, b) => order(a.createdAt) - order(b.createdAt))
      .slice(offset, last ? undefined : offset + COMMENT_PAGE_SIZE);
    const boundary = last || !incoming.length ? Infinity : order(incoming[incoming.length - 1].createdAt);
    const missing = tail.filter(c => !incomingIds.has(c.id) && c.id !== preserveId &&
      (last || order(c.createdAt) <= boundary));
    const removed = pruneDescendants(existing, new Set(missing.map(c => c.id)));
    return unique([...existing.filter(c => !removed.has(c.id)), ...incoming]);
  }

  if (!parentId) {
    // Top-level comments are newest-first (DESC).
    if (fullScope) {
      const removedTopIds = new Set(
        existing
          .filter(comment => !comment.parentId && !incomingIds.has(comment.id) && comment.id !== preserveId)
          .map(comment => comment.id),
      );
      const removedIds = removedTopIds.size > 0 ? pruneDescendants(existing, removedTopIds) : removedTopIds;
      const kept = existing.filter(
        comment => (Boolean(comment.parentId) || comment.id === preserveId) && !removedIds.has(comment.id),
      );
      return unique([...kept, ...incoming]);
    }
    const incomingTimes = incoming.map(comment => Date.parse(comment.createdAt)).filter(Number.isFinite);
    const oldestIncoming = incomingTimes.length ? Math.min(...incomingTimes) : null;
    const kept = existing.filter(comment => {
      if (comment.parentId) return true;
      if (incomingIds.has(comment.id) || comment.id === preserveId) return true;
      if (oldestIncoming === null) return true;
      const t = Date.parse(comment.createdAt);
      // Keep items from later pages (older than or equal to page 0's oldest item); drop newer items missing from page 0.
      return !Number.isFinite(t) || t <= oldestIncoming;
    });
    return unique([...kept, ...incoming]);
  }

  // Replies are oldest-first (ASC).
  if (last) {
    const removedDirectIds = new Set(
      existing
        .filter(comment => comment.parentId === parentId && !incomingIds.has(comment.id) && comment.id !== preserveId)
        .map(comment => comment.id),
    );
    const removedIds = removedDirectIds.size > 0 ? pruneDescendants(existing, removedDirectIds) : removedDirectIds;
    const kept = existing.filter(
      comment => (comment.parentId !== parentId || comment.id === preserveId) && !removedIds.has(comment.id),
    );
    return unique([...kept, ...incoming]);
  }
  const incomingTimes = incoming.map(comment => Date.parse(comment.createdAt)).filter(Number.isFinite);
  const newestIncoming = incomingTimes.length ? Math.max(...incomingTimes) : null;
  const kept = existing.filter(comment => {
    if (comment.parentId !== parentId) return true;
    if (incomingIds.has(comment.id) || comment.id === preserveId) return true;
    if (newestIncoming === null) return true;
    const t = Date.parse(comment.createdAt);
    // Keep replies from later pages (newer than or equal to page 0's newest item), e.g. reply #21 just posted.
    return !Number.isFinite(t) || t >= newestIncoming;
  });
  return unique([...kept, ...incoming]);
}
// The feed endpoint returns a page object; a bare array is accepted too.
type FeedPayload = PostDto[] | { items?: PostDto[]; hasNext?: boolean } | null | undefined;
const feedItems = (data: FeedPayload): PostDto[] => Array.isArray(data) ? data : data?.items ?? [];
const feedHasNext = (data: FeedPayload): boolean => Array.isArray(data) ? data.length === 20 : Boolean(data?.hasNext);
async function pages<T extends { id: string }>(path: string): Promise<T[]> {
  const result: T[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const data = await api.request<PageDto<T>>(`${path}${path.includes("?") ? "&" : "?"}page=${page}&size=50`);
    result.push(...data.content);
    const paged = data.last !== undefined || data.totalPages !== undefined;
    if (data.last || (data.totalPages !== undefined && page + 1 >= data.totalPages) || (!paged && !data.content.length)) break;
  }
  return unique(result);
}
function useSocialState() {
  const session = useSyncExternalStore(subscribeSession, sessionSnapshot, serverSessionSnapshot);
  const [ready, setReady] = useState(false), [loading, setLoading] = useState(false), [error, setError] = useState("");
  const [loadStates, setLoadStates] = useState<LoadStates>({});
  // Records one load outcome per region; a failure keeps `loaded` (and the data) from an earlier success.
  // Signed-out visitors never load these regions, so they read as "ready" (nothing to wait for).
  const regionStatus = useCallback((key: string) => session ? loadStatusOf(loadStates, key) : "ready", [loadStates, session]);
  const markLoad = useCallback((version: number, updates: Record<string, "ok" | "fail" | "retrying">) => {
    if (version !== api.getVersion()) return;
    setLoadStates(current => {
      const next = { ...current };
      for (const [key, outcome] of Object.entries(updates)) {
        const before = current[key];
        next[key] = outcome === "retrying"
          ? { loaded: before?.loaded ?? false, failed: before?.failed ?? false, retrying: true }
          : { loaded: outcome === "ok" || !!before?.loaded, failed: outcome === "fail", retrying: false };
      }
      return next;
    });
  }, []);
  const [people, setPeople] = useState<Person[]>([emptySelf]), [posts, setPosts] = useState<Post[]>([]);
  const [feedIds, setFeedIds] = useState<string[]>([]), [hasMoreFeed, setHasMoreFeed] = useState(false);
  const feedPage = useRef(0), feedPending = useRef(false);
  const [conversations, setConversations] = useState<Record<string, Conversation>>({});
  const [friends, setFriends] = useState<string[]>([]), [requests, setRequests] = useState<string[]>([]), [following, setFollowing] = useState<string[]>([]);
  const followingRef = useRef<string[]>([]);
  const [saved, setSaved] = useState<string[]>([]);
  const [savedSynced, setSavedSynced] = useState(false);
  const savedRef = useRef<string[]>([]);
  const savedLoadSeqRef = useRef(0);
  const savedInFlightRef = useRef(new Map<string, Promise<ToggleSaveResult>>());
  const updateSaved = useCallback((updater: string[] | ((current: string[]) => string[])) => {
    setSaved(current => {
      const next = typeof updater === "function" ? updater(current) : updater;
      savedRef.current = next;
      return next;
    });
  }, []);
  /** AC3/AT-37: users this account blocked, straight from `GET /api/users/me/blocked`. */
  const [blocked, setBlocked] = useState<string[]>([]);
  const [friendshipStatuses, setFriendshipStatuses] = useState<Record<string, FriendshipRelation>>({});
  /** AC2: exact ordered post ids of the latest `GET /api/posts/author/{id}` answer per profile. */
  const [profilePostIds, setProfilePostIds] = useState<Record<string, string[]>>({});
  const [placesById, setPlacesById] = useState<Record<string, ResolvedPlaceSummary>>({});
  const [placeRevisions, setPlaceRevisions] = useState<Record<string, number>>({});
  const [reviewRatingRevisions, setReviewRatingRevisions] = useState<Record<string, number>>({});
  const bumpPlaceRevision = useCallback((placeId?: string) => {
    if (!placeId) return;
    setPlaceRevisions(current => ({ ...current, [placeId]: (current[placeId] ?? 0) + 1 }));
  }, []);
  const fetchedPlaceIds = useRef(new Set<string>());
  // Latest committed post cache, read by purges that finish after an await (never a stale closure).
  const postCache = useRef<{ posts: Post[]; feedIds: string[]; profilePostIds: Record<string, string[]> }>({ posts: [], feedIds: [], profilePostIds: {} });
  const [notifications, setNotifications] = useState<NotificationView[]>([]);
  const [preferences, setPreferences] = useState({ audience: "Public", notifications: true }), [theme, setThemeState] = useState("dark");
  const themeHydrated = useRef(false);
  const setTheme = useCallback((next: string | ((current: string) => string)) => {
    setThemeState(current => {
      const resolved = (typeof next === "function" ? next(current) : next) === "light" ? "light" : "dark";
      try { localStorage.setItem("vibesocial.theme.mode", resolved); } catch { /* ignore storage errors */ }
      if (typeof document !== "undefined") {
        document.documentElement.dataset.theme = resolved;
        document.documentElement.classList.toggle("dark", resolved === "dark");
      }
      return resolved;
    });
  }, []);
  const [locale, setLocaleState] = useState<Locale>(DEFAULT_LOCALE);
  const localeRef = useRef<Locale>(DEFAULT_LOCALE ?? "vi");
  const setLocale = useCallback((next: Locale | ((current: Locale) => Locale)) => {
    setLocaleState(current => {
      const resolved = normalizeLocale(typeof next === "function" ? next(current) : next);
      localeRef.current = resolved;
      saveStoredLocale(resolved);
      if (typeof document !== "undefined") document.documentElement.lang = resolved;
      return resolved;
    });
  }, []);
  const chatRequestApi = useMemo(() => createChatRequestApi(api), []);
  const [incomingChatRequests, setIncomingChatRequests] = useState<ChatRequestView[]>([]);
  const [outgoingChatRequests, setOutgoingChatRequests] = useState<ChatRequestView[]>([]);
  const [fanpageOutgoingChatRequests, setFanpageOutgoingChatRequests] = useState<Record<string, ChatRequestView[]>>({});
  const [chatConnectionState, setChatConnectionState] = useState<StompConnectionState>("disconnected");
  const [threadLocks, setThreadLocks] = useState<Record<string, ThreadLockReason>>({});
  const [fanpageProfiles, setFanpageProfiles] = useState<Record<string, FanpageDto>>({});
  const [fanpageConversations, setFanpageConversations] = useState<Record<string, Record<string, Conversation>>>({});
  const [composerDraft, setComposerDraft] = useState<ComposerDraft>({ text: "", attachments: [], audience: null });
  const [composerSignal, setComposerSignal] = useState(0);
  const [messageDrafts, setMessageDrafts] = useState<Record<string, string>>({}), [draftAccount, setDraftAccount] = useState("");
  const [storageError, setStorageError] = useState("");
  const toastSeqRef = useRef(0);
  const [toastState, setToastState] = useState<{ id: number; text: string }>({ id: 0, text: "" });
  const toast = toastState.text;
  const toastId = toastState.id;
  const writeToast = useCallback((message: string) => {
    const trimmed = typeof message === "string" ? message.trim() : "";
    if (!trimmed) {
      setToastState(current => (current.text ? { id: current.id, text: "" } : current));
      return;
    }
    toastSeqRef.current += 1;
    setToastState({ id: toastSeqRef.current, text: trimmed });
  }, []);
  const [preview, writePreview] = useState<Preview | null>(null);
  const previewFocus = useRef<HTMLElement | null>(null);
  const [shareFlight, setShareFlight] = useState<{ id: number; from: { x: number; y: number } } | null>(null), shareCounter = useRef(0);
  const [chatConnected, setChatConnected] = useState(false);
  const profileCache = useRef(new Map<string, Person>()), profilePending = useRef(new Map<string, Promise<Person>>());
  const fanpageProfileCache = useRef(new Map<string, FanpageDto>()), fanpageProfilePending = useRef(new Map<string, Promise<FanpageDto>>());
  const loadedFanpageIdsRef = useRef(new Set<string>());
  const sendSeqRef = useRef(0);
  const profileLoadSeqRef = useRef(new Map<string, number>());
  const blockedRef = useRef(new Set<string>());
  const requestCache = useRef(new Map<string, FriendshipDto>());
  const conversationIndex = useRef(new Map<string, string>());
  const peerConversationIds = useRef(new Map<string, string>());
  const convOpSeqRef = useRef(0);
  const convListSeqRef = useRef(0);
  const fanpageInboxSeqRef = useRef(new Map<string, number>());
  const openConvSeqRef = useRef(new Map<string, number>());
  const openConvAtRef = useRef(new Map<string, number>());
  const failedOpenKeys = useRef(new Set<string>());
  const convTouchedAtRef = useRef(new Map<string, number>());
  const listedConversationKeysRef = useRef(new Set<string>());
  const seenPostIdsRef = useRef(new Set<string>());
  const seenQueueRef = useRef(new Set<string>());
  const seenFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const knownMessageIds = useRef(new Set<string>());
  const chatSocket = useRef<StompConnection | null>(null), notificationSocket = useRef<StompConnection | null>(null);
  const bootRealtimeRef = useRef<(() => Promise<void>) | null>(null);
  const pendingSends = useRef(new Map<string, PendingSend>()), objectURLs = useRef(new Map<string, Blob>());
  const uploadedFiles = useRef(new WeakMap<File, Map<string, Attachment>>());
  const refreshPending = useRef<{ version: number; promise: Promise<void> } | null>(null);
  const partialRetryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const partialRetryCount = useRef(0);
  const refreshDataRef = useRef<(() => Promise<void>) | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (partialRetryTimer.current) {
        clearTimeout(partialRetryTimer.current);
        partialRetryTimer.current = null;
      }
      if (seenFlushTimerRef.current) {
        clearTimeout(seenFlushTimerRef.current);
        seenFlushTimerRef.current = null;
      }
      if (draftSaveTimerRef.current) {
        clearTimeout(draftSaveTimerRef.current);
        draftSaveTimerRef.current = null;
      }
    };
  }, []);
  const setToast = useCallback((message: string, always = false) => { if (always || preferences.notifications) writeToast(message); }, [preferences.notifications, writeToast]);
  // quiet: the caller shows the failure itself (inline error area or its own toast), so no provider toast.
  const perform = useCallback(async <T,>(operation: () => Promise<T>, quiet = false) => {
    try { return await operation(); } catch (failure) {
      if (!quiet && !(failure instanceof SessionChangedError)) {
        writeToast(safeUiErrorMessage(failure, "Thao tác thất bại. Vui lòng thử lại.", "Action failed. Please try again.", localeRef.current));
      }
      throw failure;
    }
  }, [writeToast]);
  const syncPeople = useCallback(() => {
    const id = api.getSession()?.accountId, list = [...profileCache.current.values()];
    setPeople([list.find(person => person.id === id) || emptySelf, ...list.filter(person => person.id !== id)]);
  }, []);
  const ensureProfiles = useCallback(async (ids: (string | undefined)[]) => {
    const version = api.getVersion();
    await Promise.all([...new Set(ids.filter((id): id is string => !!id))].map(async id => {
      if (profileCache.current.has(id)) return;
      let pending = profilePending.current.get(id);
      if (!pending) { pending = api.request<ProfileDto>(`/api/users/${encodeURIComponent(id)}`).then(toPerson); profilePending.current.set(id, pending); }
      try { const person = await pending; if (api.getVersion() === version) profileCache.current.set(id, person); }
      catch (failure) { if (failure instanceof SessionChangedError) throw failure; }
      finally { profilePending.current.delete(id); }
    }));
    if (version !== api.getVersion()) throw new SessionChangedError();
    syncPeople(); return [...profileCache.current.values()];
  }, [syncPeople]);
  const ensureFanpageProfileRef = useRef<((fanpageId: string) => Promise<FanpageDto | null>) | null>(null);
  const hydratePosts = useCallback(async (data: PostDto[], fromFeed = false) => {
    const incoming = data.map(normalizePostDto).filter((dto): dto is PostDto => dto !== null);
    const version = api.getVersion(), selfId = api.getSession()?.accountId || "";
    const personalAuthorIds = incoming.filter(post => !post.pageId).map(post => post.authorId);
    const fanpageIds = [...new Set(incoming.map(post => post.pageId).filter((id): id is string => Boolean(id)))];
    const profiles = await ensureProfiles(personalAuthorIds);
    if (fanpageIds.length && ensureFanpageProfileRef.current) {
      await Promise.allSettled(fanpageIds.map(id => ensureFanpageProfileRef.current!(id)));
    }
    const currentLocale = localeRef.current;
    const mapped = (await Promise.all(incoming.map(async dto => {
      const post = toPost(dto, profiles, selfId, currentLocale);
      // ANONYMOUS_READ_ONLY belongs to /places/[id]; never hydrate it into Feed/Profile state (AT-06/07).
      if (!post) return null;
      try { const reaction = await api.request<{ type: string } | undefined>(`/api/reactions/me?${query({ targetType: "POST", targetId: dto.id })}`); post.reaction = reaction?.type.toLowerCase(); }
      catch (failure) { if (failure instanceof SessionChangedError) throw failure; }
      return post;
    }))).filter((post): post is Post => post !== null);
    if (version !== api.getVersion()) throw new SessionChangedError();
    setPosts(current => { const next = new Map(current.map(post => [post.id, post])); for (const post of mapped) next.set(post.id, mergeHydratedPost(next.get(post.id), post, fromFeed)); return [...next.values()]; });
    return mapped;
  }, [ensureProfiles]);
  const hydrateSavedIds = useCallback(async (rawItems: unknown, version: number): Promise<string[]> => {
    const parsed = parseSavedItemList(rawItems);
    if (!parsed.length) return [];
    const targetIds = parsed.map(item => item.targetId);
    const authorizedSet = new Set<string>();
    for (let i = 0; i < targetIds.length; i += 50) {
      const chunk = targetIds.slice(i, i + 50);
      const batchDtos = await api.request<PostDto[]>(`/api/posts/batch?${query({ ids: chunk.join(",") })}`);
      if (version !== api.getVersion()) throw new SessionChangedError();
      const hydrated = await hydratePosts(Array.isArray(batchDtos) ? batchDtos : []);
      for (const post of hydrated) authorizedSet.add(post.id);
    }
    if (version !== api.getVersion()) throw new SessionChangedError();
    return targetIds.filter(id => authorizedSet.has(id));
  }, [hydratePosts]);
  const refreshSaved = useCallback(async (): Promise<string[]> => {
    if (!api.getSession()) {
      updateSaved([]);
      setSavedSynced(false);
      return [];
    }
    const version = api.getVersion();
    const seq = ++savedLoadSeqRef.current;
    const rows = await pages<{ id: string; targetId: string; targetType: string; createdAt?: string }>("/api/saved/mine");
    if (version !== api.getVersion()) throw new SessionChangedError();
    const reconciled = await hydrateSavedIds(rows, version);
    if (version !== api.getVersion()) throw new SessionChangedError();
    if (savedLoadSeqRef.current === seq) {
      updateSaved(reconciled);
      setSavedSynced(true);
    }
    return reconciled;
  }, [hydrateSavedIds, updateSaved]);
  const pendingPreviews = useRef(new Map<string, symbol>());
  // Loads ONE page: top-level comments (newest first) or the replies of `parentId` (oldest first).
  // Reconciles the loaded page (including empty responses) while keeping other branches and partial pages intact.
  // `silent` (feed preview) skips the failure toast and `size` shrinks the page; the caller owns error handling.
  const loadComments = useCallback((postId: string, options?: { parentId?: string; page?: number; silent?: boolean; size?: number; preserveId?: string }) => {
    const preview = options?.silent ? Symbol() : undefined;
    if (preview) pendingPreviews.current.set(postId, preview);
    else pendingPreviews.current.delete(postId);
    const run = async () => {
    const version = api.getVersion(), page = options?.page ?? 0, parentId = options?.parentId, size = options?.size ?? COMMENT_PAGE_SIZE;
    const path = parentId ? `/api/comments/${encodeURIComponent(parentId)}/replies?` : `/api/comments?${query({ targetType: "POST", targetId: postId })}&`;
    const data = await api.request<PageDto<CommentDto>>(`${path}page=${page}&size=${size}`);
    const items = Array.isArray(data?.content) ? data.content : [];
    const profiles = await ensureProfiles(items.map(comment => comment.authorId));
    if (version !== api.getVersion()) throw new SessionChangedError();
    const incoming = items.map(comment => toComment(comment, profiles));
    const last = data?.last ?? (data?.totalPages !== undefined ? page + 1 >= data.totalPages : items.length < size);
    // A newer preview, full read or confirmed write supersedes this snapshot.
    if (preview && pendingPreviews.current.get(postId) !== preview) return { page, last };
    pendingPreviews.current.delete(postId);
    // A top-level page carries the authoritative total (top-level comments only). Reply pages and partial lists never touch it.
    const total = !parentId && typeof data?.totalElements === "number" ? data.totalElements : undefined;
    setPosts(current => current.map(post => post.id === postId ? {
      ...post,
      comments: reconcileCommentPage(post.comments, incoming, { parentId, page, last, total, preserveId: options?.preserveId }),
      ...(total !== undefined ? { commentCount: total } : {}),
    } : post));
    return { page, last };
    };
    if (!preview) return perform(run, true);
    return run().finally(() => {
      if (pendingPreviews.current.get(postId) === preview) pendingPreviews.current.delete(postId);
    });
  }, [perform, ensureProfiles]);
  const loadPost = useCallback(async (id: string): Promise<Post | null> => {
    try {
      const hydrated = await hydratePosts([await api.request<PostDto>(`/api/posts/${encodeURIComponent(id)}`)]);
      return hydrated[0] ?? null;
    } catch (failure) {
      const status = (failure as { status?: unknown } | null)?.status;
      if (!(failure instanceof SessionChangedError) && status !== 403 && status !== 404) {
        writeToast(safeUiErrorMessage(failure, "Không thể tải bài viết. Vui lòng thử lại.", "Could not load post. Please try again.", localeRef.current));
      }
      throw failure;
    }
  }, [hydratePosts, writeToast]);
  const loadPlaceSummary = useCallback(async (placeId: string, version: number): Promise<ResolvedPlaceSummary | null> => {
    const encodedId = encodeURIComponent(placeId);
    const anonymous = !api.getSession();
    const [detailRes, ratingRes] = await Promise.allSettled([
      api.request<unknown>(`/api/places/${encodedId}`, { anonymous }),
      api.request<unknown>(`/api/places/${encodedId}/rating`, { anonymous }),
    ]);
    if (version !== api.getVersion()) return null;
    if (detailRes.status === "rejected") {
      const err = detailRes.reason;
      const status = err instanceof ApiError ? err.status : 0;
      // Allow retries after transient network/5xx errors; avoid retry storms on 404/403.
      if (status !== 404 && status !== 403) fetchedPlaceIds.current.delete(placeId);
      return null;
    }
    const rawDetail = detailRes.value;
    const rawRating = ratingRes.status === "fulfilled" ? ratingRes.value : null;
    const detailSource =
      rawDetail && typeof rawDetail === "object" && !Array.isArray(rawDetail) && "place" in rawDetail
        ? (rawDetail as { place: unknown }).place
        : rawDetail;
    const parsedDetail = parsePlaceDetail(detailSource);
    let resolved: ResolvedPlaceSummary | null = parsedDetail;
    if (!resolved && detailSource && typeof detailSource === "object" && !Array.isArray(detailSource)) {
      const rec = detailSource as Record<string, unknown>;
      if (typeof rec.id === "string" && rec.id.trim() && typeof rec.name === "string" && rec.name.trim()) {
        const loc =
          rec.location && typeof rec.location === "object" && !Array.isArray(rec.location)
            ? (rec.location as Record<string, unknown>)
            : rec;
        const lat = typeof loc.latitude === "number" && Number.isFinite(loc.latitude) ? loc.latitude : null;
        const lng = typeof loc.longitude === "number" && Number.isFinite(loc.longitude) ? loc.longitude : null;
        const validBusinessStatus =
          rec.businessStatus === "ACTIVE" ||
          rec.businessStatus === "TEMPORARILY_CLOSED" ||
          rec.businessStatus === "PERMANENTLY_CLOSED" ||
          rec.businessStatus === "RELOCATED"
            ? rec.businessStatus
            : "ACTIVE";
        const validRecordStatus =
          rec.recordStatus === "ACTIVE" ||
          rec.recordStatus === "MERGED" ||
          rec.recordStatus === "ARCHIVED"
            ? rec.recordStatus
            : "ACTIVE";
        resolved = {
          id: rec.id,
          name: rec.name,
          primaryCategoryId:
            typeof rec.primaryCategoryId === "string" && rec.primaryCategoryId.trim()
              ? rec.primaryCategoryId
              : "cafe",
          secondaryCategoryIds: Array.isArray(rec.secondaryCategoryIds)
            ? rec.secondaryCategoryIds.filter((item): item is string => typeof item === "string")
            : [],
          businessStatus: validBusinessStatus,
          recordStatus: validRecordStatus,
          location: {
            address: typeof loc.address === "string" ? loc.address : "",
            latitude: lat !== null && lng !== null ? lat : null,
            longitude: lat !== null && lng !== null ? lng : null,
          },
          ...(typeof rec.rating === "number" && Number.isFinite(rec.rating) ? { rating: rec.rating } : {}),
          ...(typeof rec.reviewCount === "number" && Number.isFinite(rec.reviewCount) ? { reviewCount: rec.reviewCount } : {}),
        };
      }
    }
    if (!resolved) return null;
    const ratingSource =
      rawRating ??
      (rawDetail && typeof rawDetail === "object" && !Array.isArray(rawDetail) && "rating" in rawDetail
        ? (rawDetail as { rating: unknown }).rating
        : null);
    const parsedRating = parsePlaceRating(ratingSource);
    const summary: ResolvedPlaceSummary = parsedRating
      ? { ...resolved, rating: parsedRating.rating, reviewCount: parsedRating.nReview }
      : resolved;
    setPlacesById(current => ({ ...current, [placeId]: summary }));
    return summary;
  }, []);
  const refreshPlaceSummary = useCallback(async (placeId: string): Promise<ResolvedPlaceSummary | null> => {
    if (!placeId) return null;
    fetchedPlaceIds.current.add(placeId);
    try {
      return await loadPlaceSummary(placeId, api.getVersion());
    } catch {
      fetchedPlaceIds.current.delete(placeId);
      return null;
    }
  }, [loadPlaceSummary]);
  const setRelation = useCallback((id: string, relation: FriendshipRelation) => setFriendshipStatuses(current => ({ ...current, [id]: relation })), []);
  const clearProfilePosts = useCallback((id: string) => {
    const selfId = api.getSession()?.accountId || "";
    if (!id || id === selfId) return;
    const nextSeq = (profileLoadSeqRef.current.get(id) ?? 0) + 1;
    profileLoadSeqRef.current.set(id, nextSeq);
    setProfilePostIds(current => {
      if (!(id in current)) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
  }, []);
  const loadProfile = useCallback((id: string) => {
    const isOther = id !== (api.getSession()?.accountId || "");
    const seq = (profileLoadSeqRef.current.get(id) ?? 0) + 1;
    profileLoadSeqRef.current.set(id, seq);
    if (isOther) {
      setProfilePostIds(current => {
        if (!(id in current)) return current;
        const next = { ...current };
        delete next[id];
        return next;
      });
    }
    return perform(async () => {
      const profile = await api.request<ProfileDto>(`/api/users/${encodeURIComponent(id)}`), authored = await pages<PostDto>(`/api/posts/author/${encodeURIComponent(id)}`);
      if (profileLoadSeqRef.current.get(id) !== seq) return;
      profileCache.current.set(id, toPerson(profile)); syncPeople(); const hydrated = await hydratePosts(authored);
      // AC2: the latest author response is the only authority on what this profile may render —
      // the global `posts` cache keeps older FRIENDS posts and must never decide this.
      if (profileLoadSeqRef.current.get(id) !== seq) return;
      setProfilePostIds(current => ({ ...current, [id]: hydrated.map(post => post.id) }));
      if (id === api.getSession()?.accountId) return;
      if (!blockedRef.current.has(id)) {
        try {
          const follow = parseFollowStatus(await api.request<FollowStatusDto>(`/api/users/${encodeURIComponent(id)}/follow-status`));
          if (profileLoadSeqRef.current.get(id) !== seq) return;
          if (follow && !blockedRef.current.has(id)) setFollowing(current => follow.following ? [...new Set([...current, id])] : current.filter(user => user !== id));
        } catch (failure) { if (failure instanceof SessionChangedError) throw failure; }
      }
      try {
        const relation = parseFriendshipStatus(await api.request<FriendshipStatusDto>(`/api/users/${encodeURIComponent(id)}/friendship-status`));
        if (profileLoadSeqRef.current.get(id) !== seq) return;
        if (relation) {
          const effective = blockedRef.current.has(id) ? NO_RELATION : relation;
          setRelation(id, effective);
          setFriends(current => effective.status === "FRIENDS"
            ? (current.includes(id) ? current : [...current, id])
            : current.filter(user => user !== id));
          if (effective.status === "PENDING_RECEIVED") {
            setRequests(current => current.includes(id) ? current : [...current, id]);
          } else {
            setRequests(current => current.filter(user => user !== id));
            requestCache.current.delete(id);
          }
        }
      } catch (failure) { if (failure instanceof SessionChangedError) throw failure; }
    });
  }, [perform, syncPeople, hydratePosts, setRelation]);
  // quiet: the caller shows the failure inline, so no toast (otherwise it would be announced twice).
  const searchPeople = useCallback((text: string, options?: { quiet?: boolean }) => {
    const search = async () => {
      if (!text.trim()) return;
      const result = await api.request<PageDto<ProfileDto>>(`/api/users/search?${query({ q: text.trim(), page: 0, size: 50 })}`);
      result.content.forEach(profile => profileCache.current.set(profile.id, toPerson(profile))); syncPeople();
    };
    return options?.quiet ? search() : perform(search);
  }, [perform, syncPeople]);
  const isReadingThread = useCallback((threadKey: string) => {
    if (typeof window === "undefined") return false;
    const path = window.location.pathname;
    if (!path.startsWith("/messages/")) return false;
    return decodeRoute(path.slice("/messages/".length)) === threadKey;
  }, []);
  const clearChatLock = useCallback((keys: (string | null | undefined)[], reason: ThreadLockReason) => {
    const targets = keys.filter((k): k is string => Boolean(k));
    if (!targets.length) return;
    setThreadLocks(current => {
      let changed = false;
      const next = { ...current };
      for (const key of targets) {
        if (next[key] === reason) {
          delete next[key];
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, []);
  const ensureFanpageProfile = useCallback(async (fanpageId: string): Promise<FanpageDto | null> => {
    if (!fanpageId) return null;
    const cached = fanpageProfileCache.current.get(fanpageId);
    if (cached) return cached;
    const version = api.getVersion();
    let pending = fanpageProfilePending.current.get(fanpageId);
    if (!pending) {
      pending = chatRequestApi.getFanpageProfile(fanpageId);
      fanpageProfilePending.current.set(fanpageId, pending);
    }
    try {
      const page = await pending;
      if (api.getVersion() === version) {
        fanpageProfileCache.current.set(fanpageId, page);
        setFanpageProfiles(current => ({ ...current, [fanpageId]: page }));
      }
      return page;
    } catch (failure) {
      if (failure instanceof SessionChangedError) throw failure;
      return null;
    } finally {
      fanpageProfilePending.current.delete(fanpageId);
    }
  }, [chatRequestApi]);
  useEffect(() => {
    ensureFanpageProfileRef.current = ensureFanpageProfile;
  }, [ensureFanpageProfile]);
  const renderNotifications = useCallback(async (data: NotificationDto[]) => {
    const selfId = api.getSession()?.accountId || "";
    const fanpageIds = new Set<string>();
    const userIds: (string | undefined)[] = [];
    for (const item of data) {
      const fpTarget =
        (item.type === "MESSAGE" || item.type === "CHAT_REQUEST_ACCEPTED") && item.targetId
          ? parseFanpageConversationId(item.targetId)
          : null;
      if (fpTarget) {
        fanpageIds.add(fpTarget.fanpageId);
        if (item.actorId && item.actorId !== fpTarget.fanpageId) {
          userIds.push(item.actorId);
        }
      } else {
        userIds.push(item.actorId ?? undefined);
      }
    }
    await Promise.all([
      ensureProfiles(userIds),
      ...[...fanpageIds].map(fpId => ensureFanpageProfile(fpId).catch(() => null)),
    ]);
    setNotifications(data.map(item => {
      const fpTarget =
        (item.type === "MESSAGE" || item.type === "CHAT_REQUEST_ACCEPTED") && item.targetId
          ? parseFanpageConversationId(item.targetId)
          : null;
      const other = item.targetId ? conversationIndex.current.get(item.targetId) : undefined;
      const href = notificationHref(item, other, selfId || undefined);
      const name = fpTarget && item.actorId === fpTarget.fanpageId
        ? (fanpageProfileCache.current.get(fpTarget.fanpageId)?.name || "Fanpage")
        : (profileCache.current.get(item.actorId || "")?.name || "Thông báo");
      const dateLocale = localeRef.current === "en" ? "en-US" : "vi-VN";
      return {
        id: item.id, actorId: item.actorId ?? undefined, type: item.type, name, href,
        text: item.message || item.type, detail: new Date(item.createdAt).toLocaleString(dateLocale), unread: !item.read,
      };
    }));
  }, [ensureProfiles, ensureFanpageProfile]);
  const refreshNotifications = useCallback(async () => {
    const version = api.getVersion();
    try {
      await renderNotifications(await pages<NotificationDto>("/api/notifications/me"));
      markLoad(version, { notifications: "ok" });
    } catch (failure) {
      if (!(failure instanceof SessionChangedError)) markLoad(version, { notifications: "fail" });
      throw failure;
    }
  }, [renderNotifications, markLoad]);
  const loadConversationsBody = useCallback(async (listSeq: number): Promise<{ stale: boolean; historyStates: Record<string, "ok" | "fail"> }> => {
    const startSeq = ++convOpSeqRef.current;
    const isStale = () => listSeq !== convListSeqRef.current;
    const selfId = api.getSession()?.accountId || "", data = await api.request<ConversationDto[]>("/api/chat/conversations"), chats = data.filter(item => item.type === "PRIVATE");
    if (isStale()) return { stale: true, historyStates: {} };
    const userIds: string[] = [];
    const fanpageIds = new Set<string>();
    for (const item of chats) {
      const fpTarget = parseFanpageConversationId(item.id);
      const fpId = item.fanpageId || fpTarget?.fanpageId || null;
      if (fpId) {
        fanpageIds.add(fpId);
        for (const pid of item.participantIds) if (pid !== fpId) userIds.push(pid);
      } else {
        userIds.push(...item.participantIds);
      }
    }
    await Promise.all([
      ensureProfiles(userIds),
      ...[...fanpageIds].map(fpId => ensureFanpageProfile(fpId).catch(() => null)),
    ]);
    if (isStale()) return { stale: true, historyStates: {} };
    const version = api.getVersion();
    const entries = await Promise.all(chats.map(async item => {
      const fpTarget = parseFanpageConversationId(item.id);
      const fpId = item.fanpageId || fpTarget?.fanpageId || undefined;
      const threadKey = fpId ? item.id : item.participantIds.find(id => id !== selfId)!;
      const participantId = fpId ? (fpTarget?.recipientId || item.participantIds.find(id => id !== fpId) || selfId) : threadKey;
      const reading = isReadingThread(threadKey);
      const previewText = typeof item.lastMessagePreview === "string" ? item.lastMessagePreview : undefined;
      const lastAt = typeof item.lastMessageAt === "string" ? item.lastMessageAt : undefined;
      const metadataEntry = {
        id: item.id,
        participantId,
        ...(fpId ? { fanpageId: fpId } : {}),
        ...(item.chatRequestId ? { chatRequestId: item.chatRequestId } : {}),
        ...(previewText !== undefined ? { lastMessagePreview: previewText } : {}),
        ...(lastAt !== undefined ? { lastMessageAt: lastAt } : {}),
        unread: typeof item.unreadCount === "number" ? item.unreadCount : undefined,
        readConfirmed: false,
        messages: null as Message[] | null,
        historyStatus: "skipped" as "skipped" | "ok" | "fail",
      };
      if (!reading) {
        return [threadKey, metadataEntry] as const;
      }
      try {
        const msgs = await pages<MessageDto>(`/api/chat/conversations/${encodeURIComponent(item.id)}/messages`);
        let readConfirmed = false;
        try {
          await api.request(`/api/chat/conversations/${encodeURIComponent(item.id)}/read`, { method: "POST" });
          readConfirmed = true;
        } catch (cause) {
          if (cause instanceof SessionChangedError) throw cause;
        }
        const mapped = msgs.slice().reverse().map(message => toMessage(message, selfId));
        const lastMapped = mapped[mapped.length - 1];
        return [threadKey, {
          id: item.id,
          participantId,
          ...(fpId ? { fanpageId: fpId } : {}),
          ...(item.chatRequestId ? { chatRequestId: item.chatRequestId } : {}),
          ...(previewText !== undefined || lastMapped?.text ? { lastMessagePreview: previewText ?? lastMapped?.text } : {}),
          ...(lastAt !== undefined || lastMapped?.sentAt ? { lastMessageAt: lastAt ?? lastMapped?.sentAt } : {}),
          unread: readConfirmed ? 0 : (typeof item.unreadCount === "number" ? item.unreadCount : undefined),
          readConfirmed,
          messages: mapped,
          historyStatus: "ok" as const,
        }] as const;
      } catch (cause) {
        if (cause instanceof SessionChangedError) throw cause;
        return [threadKey, { ...metadataEntry, historyStatus: "fail" as const }] as const;
      }
    }));
    if (version !== api.getVersion()) throw new SessionChangedError();
    if (isStale()) return { stale: true, historyStates: {} };
    const historyStates: Record<string, "ok" | "fail"> = {};
    for (const [threadKey, snapshot] of entries) {
      conversationIndex.current.set(snapshot.id, threadKey);
      if (!snapshot.fanpageId) peerConversationIds.current.set(threadKey, snapshot.id);
      for (const message of snapshot.messages ?? []) if (message.id) knownMessageIds.current.add(message.id);
      if (snapshot.historyStatus === "skipped") continue;
      if ((openConvAtRef.current.get(threadKey) ?? 0) > startSeq) continue;
      if (!failedOpenKeys.current.has(threadKey)) {
        historyStates[`chat:${threadKey}`] = snapshot.historyStatus;
      }
    }
    setConversations(current => {
      const next: Record<string, Conversation> = {};
      for (const [key, snapshot] of entries) {
        const existing = current[key];
        const live = existing?.messages || [];
        const lastMessagePreview = snapshot.lastMessagePreview ?? existing?.lastMessagePreview;
        const lastMessageAt = snapshot.lastMessageAt ?? existing?.lastMessageAt;
        if (snapshot.messages === null) {
          next[key] = {
            id: snapshot.id,
            participantId: snapshot.participantId,
            ...(snapshot.fanpageId ? { fanpageId: snapshot.fanpageId } : {}),
            ...(snapshot.chatRequestId ? { chatRequestId: snapshot.chatRequestId } : {}),
            ...(lastMessagePreview !== undefined ? { lastMessagePreview } : {}),
            ...(lastMessageAt !== undefined ? { lastMessageAt } : {}),
            messages: live,
            unread: snapshot.unread ?? existing?.unread ?? 0,
          };
          continue;
        }
        const ids = new Set(snapshot.messages.map(message => message.id));
        const merged = mergeMessages(live, snapshot.messages);
        const latest = merged[merged.length - 1];
        next[key] = {
          id: snapshot.id,
          participantId: snapshot.participantId,
          ...(snapshot.fanpageId ? { fanpageId: snapshot.fanpageId } : {}),
          ...(snapshot.chatRequestId ? { chatRequestId: snapshot.chatRequestId } : {}),
          ...(latest?.text || lastMessagePreview !== undefined ? { lastMessagePreview: latest?.text ?? lastMessagePreview } : {}),
          ...(latest?.sentAt || lastMessageAt !== undefined ? { lastMessageAt: latest?.sentAt ?? lastMessageAt } : {}),
          messages: merged,
          unread: snapshot.readConfirmed
            ? 0
            : (snapshot.unread ?? existing?.unread ?? 0) + live.filter(message => !message.own && !ids.has(message.id)).length,
        };
      }
      // Reconcile previously listed server conversations against the fresh list while preserving
      // threads opened directly (e.g. AT-37 history) or updated during flight.
      const prevListed = listedConversationKeysRef.current;
      const nextListed = new Set<string>(Object.keys(next));
      for (const [key, existing] of Object.entries(current)) {
        if (key in next) continue;
        if (!prevListed.has(key) || (convTouchedAtRef.current.get(key) ?? 0) > startSeq) {
          next[key] = existing;
        }
      }
      listedConversationKeysRef.current = nextListed;
      return next;
    });
    return { stale: false, historyStates };
  }, [ensureProfiles, ensureFanpageProfile, isReadingThread]);
  const loadConversations = useCallback(async () => {
    const version = api.getVersion();
    const listSeq = ++convListSeqRef.current;
    try {
      const { stale, historyStates } = await loadConversationsBody(listSeq);
      if (stale) return;
      markLoad(version, { conversations: "ok", ...historyStates });
    } catch (failure) {
      if (failure instanceof SessionChangedError) throw failure;
      if (listSeq !== convListSeqRef.current) return;
      markLoad(version, { conversations: "fail" });
      throw failure;
    }
  }, [loadConversationsBody, markLoad]);
  const refreshChatRequests = useCallback(async () => {
    if (!api.getSession()) return;
    const [incoming, outgoing] = await Promise.all([
      chatRequestApi.listIncomingChatRequests(),
      chatRequestApi.listOutgoingChatRequests(),
    ]);
    const fpIds = new Set<string>();
    const userIds: string[] = [];
    for (const req of incoming) {
      if (req.fanpageId) fpIds.add(req.fanpageId);
      else if (req.senderId) userIds.push(req.senderId);
    }
    for (const req of outgoing) {
      userIds.push(req.recipientId);
      if (req.fanpageId) fpIds.add(req.fanpageId);
    }
    await Promise.all([
      ensureProfiles(userIds),
      ...[...fpIds].map(fpId => ensureFanpageProfile(fpId).catch(() => null)),
    ]);
    setIncomingChatRequests(incoming);
    setOutgoingChatRequests(outgoing);
  }, [chatRequestApi, ensureProfiles, ensureFanpageProfile]);
  const loadFanpageInbox = useCallback(async (fanpageId: string) => {
    if (!fanpageId) return;
    const version = api.getVersion();
    const inboxSeq = (fanpageInboxSeqRef.current.get(fanpageId) ?? 0) + 1;
    fanpageInboxSeqRef.current.set(fanpageId, inboxSeq);
    const startSeq = ++convOpSeqRef.current;
    const isStale = () => fanpageInboxSeqRef.current.get(fanpageId) !== inboxSeq;
    const regionKey = `fanpage-inbox:${fanpageId}`;
    loadedFanpageIdsRef.current.add(fanpageId);
    markLoad(version, { [regionKey]: "retrying" });
    try {
      await ensureFanpageProfile(fanpageId).catch(() => null);
      const [rawConvs, rawOutgoing] = await Promise.all([
        chatRequestApi.listFanpageConversations(fanpageId),
        chatRequestApi.listOutgoingChatRequests(fanpageId),
      ]);
      if (isStale()) return;
      const chats = rawConvs.filter(item => item.type === "PRIVATE");
      const customerIds = [
        ...chats.flatMap(item => item.participantIds.filter(id => id !== fanpageId)),
        ...rawOutgoing.map(req => req.recipientId),
      ];
      await ensureProfiles(customerIds);
      if (isStale()) return;
      const revokedIds: string[] = [];
      const entries = await Promise.all(chats.map(async item => {
        const fpTarget = parseFanpageConversationId(item.id);
        const recipientId = fpTarget?.recipientId || item.participantIds.find(id => id !== fanpageId) || "";
        const previewText = typeof item.lastMessagePreview === "string" ? item.lastMessagePreview : undefined;
        const lastAt = typeof item.lastMessageAt === "string" ? item.lastMessageAt : undefined;
        const metadataEntry = {
          id: item.id,
          participantId: recipientId,
          fanpageId,
          ...(item.chatRequestId ? { chatRequestId: item.chatRequestId } : {}),
          ...(previewText !== undefined ? { lastMessagePreview: previewText } : {}),
          ...(lastAt !== undefined ? { lastMessageAt: lastAt } : {}),
          unread: typeof item.unreadCount === "number" ? item.unreadCount : undefined,
          readConfirmed: false,
          messages: null as Message[] | null,
          historyStatus: "fail" as "ok" | "fail",
        };
        try {
          const msgs = await pages<MessageDto>(`/api/chat/conversations/${encodeURIComponent(item.id)}/messages`);
          const reading = isReadingThread(item.id);
          let readConfirmed = false;
          if (reading) {
            try {
              await api.request(`/api/chat/conversations/${encodeURIComponent(item.id)}/read`, { method: "POST" });
              readConfirmed = true;
            } catch (cause) {
              if (cause instanceof SessionChangedError) throw cause;
            }
          }
          const mapped = msgs.slice().reverse().map(message => toMessage(message, fanpageId));
          const latest = mapped[mapped.length - 1];
          return [item.id, {
            id: item.id,
            participantId: recipientId,
            fanpageId,
            ...(item.chatRequestId ? { chatRequestId: item.chatRequestId } : {}),
            ...(previewText !== undefined || latest?.text ? { lastMessagePreview: previewText ?? latest?.text } : {}),
            ...(lastAt !== undefined || latest?.sentAt ? { lastMessageAt: lastAt ?? latest?.sentAt } : {}),
            unread: readConfirmed
              ? 0
              : typeof item.unreadCount === "number"
                ? item.unreadCount
                : msgs.filter(message => message.senderId !== fanpageId && !message.readBy?.includes(fanpageId)).length,
            readConfirmed,
            messages: mapped,
            historyStatus: "ok" as const,
          }] as const;
        } catch (cause) {
          if (cause instanceof SessionChangedError) throw cause;
          if (isFanpageRevokedError(cause, item.id)) revokedIds.push(item.id);
          return [item.id, metadataEntry] as const;
        }
      }));
      if (version !== api.getVersion()) throw new SessionChangedError();
      if (isStale()) return;
      if (revokedIds.length) {
        setThreadLocks(current => {
          const next = { ...current };
          for (const id of revokedIds) next[id] = "FANPAGE_CHAT_NOT_ALLOWED";
          return next;
        });
      }
      const historyStates: Record<string, "ok" | "fail"> = {};
      for (const [convId, snapshot] of entries) {
        conversationIndex.current.set(convId, convId);
        for (const message of snapshot.messages ?? []) if (message.id) knownMessageIds.current.add(message.id);
        if ((openConvAtRef.current.get(convId) ?? 0) > startSeq) continue;
        if (!failedOpenKeys.current.has(convId)) {
          historyStates[`chat:${convId}`] = snapshot.historyStatus;
        }
      }
      setFanpageConversations(current => {
        const existingMap = current[fanpageId] || {};
        const nextMap: Record<string, Conversation> = {};
        for (const [convId, snapshot] of entries) {
          const existing = existingMap[convId];
          const live = existing?.messages || [];
          const lastMessagePreview = snapshot.lastMessagePreview ?? existing?.lastMessagePreview;
          const lastMessageAt = snapshot.lastMessageAt ?? existing?.lastMessageAt;
          if (snapshot.messages === null) {
            nextMap[convId] = {
              id: snapshot.id,
              participantId: snapshot.participantId,
              fanpageId: snapshot.fanpageId,
              ...(snapshot.chatRequestId ? { chatRequestId: snapshot.chatRequestId } : {}),
              ...(lastMessagePreview !== undefined ? { lastMessagePreview } : {}),
              ...(lastMessageAt !== undefined ? { lastMessageAt } : {}),
              messages: live,
              unread: snapshot.unread ?? existing?.unread ?? 0,
            };
            continue;
          }
          const ids = new Set(snapshot.messages.map(m => m.id));
          nextMap[convId] = {
            id: snapshot.id,
            participantId: snapshot.participantId,
            fanpageId: snapshot.fanpageId,
            ...(snapshot.chatRequestId ? { chatRequestId: snapshot.chatRequestId } : {}),
            ...(lastMessagePreview !== undefined ? { lastMessagePreview } : {}),
            ...(lastMessageAt !== undefined ? { lastMessageAt } : {}),
            messages: mergeMessages(live, snapshot.messages),
            unread: snapshot.readConfirmed
              ? 0
              : (snapshot.unread ?? existing?.unread ?? 0) + live.filter(m => !m.own && !ids.has(m.id)).length,
          };
        }
        for (const [convId, existing] of Object.entries(existingMap)) {
          if (!(convId in nextMap) && (convTouchedAtRef.current.get(convId) ?? 0) > startSeq) {
            nextMap[convId] = existing;
          }
        }
        return { ...current, [fanpageId]: nextMap };
      });
      setFanpageOutgoingChatRequests(current => ({ ...current, [fanpageId]: rawOutgoing }));
      markLoad(version, { [regionKey]: "ok", ...historyStates });
    } catch (failure) {
      if (failure instanceof SessionChangedError) throw failure;
      if (isStale()) return;
      markLoad(version, { [regionKey]: "fail" });
      if (isFanpageRevokedError(failure)) {
        setThreadLocks(current => {
          const next = { ...current };
          for (const key of Object.keys(next)) {
            if (key.startsWith(`dm-page:${fanpageId}:`)) next[key] = "FANPAGE_CHAT_NOT_ALLOWED";
          }
          return next;
        });
      }
      const translated = mapChatRequestError(failure, "fanpage_inbox", localeRef.current);
      writeToast(translated);
      const status = failure instanceof ApiError ? failure.status : 0;
      const code = failure instanceof ApiError ? failure.code : undefined;
      throw new ApiError(translated, status, code);
    }
  }, [chatRequestApi, ensureFanpageProfile, ensureProfiles, isReadingThread, markLoad, writeToast]);
  const refreshData = useCallback(async () => {
    if (!api.getSession()) return;
    const version = api.getVersion(); if (refreshPending.current?.version === version) return refreshPending.current.promise;
    if (partialRetryTimer.current) {
      clearTimeout(partialRetryTimer.current);
      partialRetryTimer.current = null;
    }
    const promise = (async () => {
      fetchedPlaceIds.current.clear();
      setLoading(true); setError("");
      try {
        const result = await Promise.allSettled([
          api.request<ProfileDto>("/api/users/me"), api.request<FeedPayload>("/api/feed/me?page=0&size=20"), pages<ProfileDto>("/api/users/me/friends"), pages<FriendshipDto>("/api/users/me/friend-requests"),
          api.request<{ profile: ProfileDto }[]>("/api/users/me/suggestions?limit=20"), pages<{ id: string; targetId: string; targetType: string }>("/api/saved/mine"),
          pages<ProfileDto>("/api/users/me/blocked"),
          pages<ProfileDto>("/api/users/me/following"),
          pages<FriendshipDto>("/api/users/me/friend-requests/sent"),
        ] as const);
        if (version !== api.getVersion()) throw new SessionChangedError();
        if (result[0].status === "rejected") throw result[0].reason;
        const value = <T,>(entry: PromiseSettledResult<T>, fallback: T): T => entry.status === "fulfilled" ? entry.value : fallback;
        const self = toPerson(result[0].value); profileCache.current.set(self.id, self);
        const friendProfiles = value(result[2], []), incoming = value(result[3], []), blockedProfiles = value(result[6], []);
        const friendsLoaded = result[2].status === "fulfilled", incomingLoaded = result[3].status === "fulfilled", blockedLoaded = result[6].status === "fulfilled";
        // A failed region keeps what the account already had instead of showing it as empty.
        markLoad(version, {
          friends: friendsLoaded ? "ok" : "fail",
          requests: incomingLoaded ? "ok" : "fail",
          suggestions: result[4].status === "fulfilled" ? "ok" : "fail",
        });
        const followingLoaded = result[7].status === "fulfilled";
        const followingProfiles = value(result[7], []);
        const sentLoaded = result[8].status === "fulfilled";
        const outgoingRequests = value(result[8], []);
        // AT-37: a block outranks every other relation, so nothing derived may keep the blocked ids.
        const blockedSet = new Set(blockedLoaded ? blockedProfiles.map(profile => profile.id) : blockedRef.current);
        [...friendProfiles, ...blockedProfiles, ...followingProfiles, ...value(result[4], []).map(item => item.profile)].forEach(profile => profileCache.current.set(profile.id, toPerson(profile)));
        const activeFriends = friendProfiles.filter(profile => !blockedSet.has(profile.id));
        const activeIncoming = incoming.filter(item => !blockedSet.has(item.requesterId));
        const activeFollowing = followingProfiles.filter(profile => profile.id !== self.id && !blockedSet.has(profile.id));
        const activeOutgoing = outgoingRequests.filter(item => !blockedSet.has(item.addresseeId));
        if (incomingLoaded) requestCache.current = new Map(activeIncoming.map(item => [item.requesterId, item]));
        if (friendsLoaded) setFriends(activeFriends.map(profile => profile.id));
        else setFriends(current => current.filter(id => !blockedSet.has(id)));
        if (incomingLoaded) setRequests(activeIncoming.map(item => item.requesterId));
        else setRequests(current => current.filter(id => !blockedSet.has(id)));
        await ensureProfiles([...activeIncoming.map(item => item.requesterId), ...activeOutgoing.map(item => item.addresseeId)]);
        blockedRef.current = blockedSet;
        setBlocked([...blockedSet]);
        if (followingLoaded) {
          setFollowing([...new Set(activeFollowing.map(profile => profile.id))]);
        } else {
          setFollowing(current => { const kept = current.filter(id => !blockedSet.has(id)); return kept.length === current.length ? current : kept; });
        }
        // Rebuilt, not merged: a FRIENDS or PENDING_RECEIVED entry the Backend no longer lists is stale.
        // When GET /api/users/me/friend-requests/sent succeeds, PENDING_SENT is hydrated authoritatively too (C-15).
        setFriendshipStatuses(current => {
          const next: Record<string, FriendshipRelation> = {};
          for (const [id, relation] of Object.entries(current)) {
            if (blockedSet.has(id)) continue;
            if ((!sentLoaded && relation.status === "PENDING_SENT") || (!friendsLoaded && relation.status === "FRIENDS") || (!incomingLoaded && relation.status === "PENDING_RECEIVED") || relation.status === "NONE") next[id] = relation;
          }
          for (const id of blockedSet) next[id] = NO_RELATION;
          // A block outranks the friendship it removed, even if a stale list still carries the id.
          for (const profile of friendProfiles) if (!blockedSet.has(profile.id)) next[profile.id] = { status: "FRIENDS", friendshipId: current[profile.id]?.friendshipId ?? null };
          for (const request of incoming) if (!blockedSet.has(request.requesterId)) next[request.requesterId] = { status: "PENDING_RECEIVED", friendshipId: request.id };
          for (const request of activeOutgoing) next[request.addresseeId] = { status: "PENDING_SENT", friendshipId: request.id };
          return next;
        });
        if (result[1].status === "fulfilled") {
          try { const feed = feedItems(result[1].value); const hydrated = await hydratePosts(feed, true); setFeedIds(hydrated.map(post => post.id)); feedPage.current = 0; setHasMoreFeed(feedHasNext(result[1].value)); markLoad(version, { feed: "ok" }); }
          catch (failure) { if (failure instanceof SessionChangedError) throw failure; markLoad(version, { feed: "fail" }); }
        } else markLoad(version, { feed: "fail" });
        if (result[5].status === "fulfilled") {
          const seq = ++savedLoadSeqRef.current;
          const reconciledSaved = await hydrateSavedIds(result[5].value, version);
          if (savedLoadSeqRef.current === seq) {
            updateSaved(reconciledSaved);
            setSavedSynced(true);
          }
        }
        // Fallback polling only when authoritative list endpoints are unavailable (e.g. legacy test mocks).
        const followTargetIds = [...profileCache.current.keys()].filter(id => id !== self.id && !blockedSet.has(id));
        const friendIdSet = new Set(activeFriends.map(profile => profile.id));
        const incomingIdSet = new Set(activeIncoming.map(item => item.requesterId));
        let followCursor = 0;
        let followFailed = false;
        const pollFollowBatch = async () => {
          if (followingLoaded && sentLoaded) return;
          const workers = Array.from({ length: Math.min(3, followTargetIds.length) }, async () => {
            while (followCursor < followTargetIds.length) {
              const id = followTargetIds[followCursor++];
              if (version !== api.getVersion()) return;
              if (!followingLoaded) {
                try {
                  const status = await api.request<{ following: boolean }>(`/api/users/${encodeURIComponent(id)}/follow-status`);
                  if (version !== api.getVersion()) return;
                  setFollowing(current => status.following ? [...new Set([...current, id])] : current.filter(user => user !== id));
                } catch {
                  followFailed = true;
                }
              }
              if (!sentLoaded && !friendIdSet.has(id) && !incomingIdSet.has(id) && !blockedSet.has(id)) {
                try {
                  const relation = parseFriendshipStatus(
                    await api.request<FriendshipStatusDto>(`/api/users/${encodeURIComponent(id)}/friendship-status`),
                  );
                  if (version !== api.getVersion()) return;
                  if (relation?.status === "PENDING_SENT") {
                    setFriendshipStatuses(current => ({ ...current, [id]: relation }));
                  }
                } catch {
                  /* Non-fatal: profile revisit will still resolve exact friendship status. */
                }
              }
            }
          });
          await Promise.all(workers);
        };
        const extra = await Promise.allSettled([refreshNotifications(), loadConversations(), refreshChatRequests(), pollFollowBatch()]);
        setFollowing(current => { const kept = current.filter(id => !blockedSet.has(id)); return kept.length === current.length ? current : kept; });
        if (version !== api.getVersion()) throw new SessionChangedError();
        const failures = [...result.slice(1, 7), ...extra].filter(entry => entry.status === "rejected");
        // The feed failure is shown by the feed itself (loadStates.feed), not as a second global error.
        if (failures.length || followFailed) {
          // Schedule at most one short background retry for transient boot blips without hiding feed errors.
          const retryDelaysMs = [2_500];
          const attempt = partialRetryCount.current;
          if (attempt < retryDelaysMs.length) {
            partialRetryCount.current = attempt + 1;
            if (mountedRef.current) {
              partialRetryTimer.current = setTimeout(() => {
                partialRetryTimer.current = null;
                if (mountedRef.current && api.getVersion() === version && api.getSession()) {
                  void refreshDataRef.current?.().catch(() => {});
                }
              }, retryDelaysMs[attempt]);
            }
          }
        } else {
          partialRetryCount.current = 0;
        }
      } catch (failure) {
        if (version === api.getVersion()) {
          setError(safeUiErrorMessage(failure, "Không thể kết nối máy chủ. Vui lòng thử lại.", "Could not reach the server. Please try again.", localeRef.current));
        }
        throw failure;
      }
      finally { if (version === api.getVersion()) setLoading(false); if (refreshPending.current?.version === version) refreshPending.current = null; }
    })(); refreshPending.current = { version, promise }; return promise;
  }, [ensureProfiles, hydratePosts, hydrateSavedIds, updateSaved, refreshNotifications, loadConversations, refreshChatRequests, markLoad]);
  const refreshFriends = useCallback(async () => {
    if (!api.getSession()) return;
    const version = api.getVersion();
    try {
      const friendsList = await pages<ProfileDto>("/api/users/me/friends");
      if (version !== api.getVersion()) return;
      const blockedSet = blockedRef.current;
      const activeFriends = friendsList.filter(profile => !blockedSet.has(profile.id));
      activeFriends.forEach(profile => profileCache.current.set(profile.id, toPerson(profile)));
      syncPeople();
      setFriends(activeFriends.map(profile => profile.id));
      setFriendshipStatuses(current => {
        const next = { ...current };
        for (const profile of activeFriends) {
          next[profile.id] = { status: "FRIENDS", friendshipId: current[profile.id]?.friendshipId ?? null };
        }
        return next;
      });
      markLoad(version, { friends: "ok" });
    } catch (failure) {
      if (!(failure instanceof SessionChangedError)) markLoad(version, { friends: "fail" });
      throw failure;
    }
  }, [syncPeople, markLoad]);
  const refreshFriendRequests = useCallback(async () => {
    if (!api.getSession()) return;
    const version = api.getVersion();
    try {
      const reqsList = await pages<FriendshipDto>("/api/users/me/friend-requests");
      if (version !== api.getVersion()) return;
      const blockedSet = blockedRef.current;
      const activeIncoming = reqsList.filter(item => !blockedSet.has(item.requesterId));
      requestCache.current = new Map(activeIncoming.map(item => [item.requesterId, item]));
      setRequests(activeIncoming.map(item => item.requesterId));
      await ensureProfiles(activeIncoming.map(item => item.requesterId)).catch(() => {});
      if (version !== api.getVersion()) return;
      setFriendshipStatuses(current => {
        const next = { ...current };
        for (const req of activeIncoming) {
          next[req.requesterId] = { status: "PENDING_RECEIVED", friendshipId: req.id };
        }
        return next;
      });
      markLoad(version, { requests: "ok" });
    } catch (failure) {
      if (!(failure instanceof SessionChangedError)) markLoad(version, { requests: "fail" });
      throw failure;
    }
  }, [ensureProfiles, markLoad]);
  const refreshSocialConnections = useCallback(async () => {
    if (!api.getSession()) return;
    await Promise.allSettled([refreshFriends(), refreshFriendRequests()]);
  }, [refreshFriends, refreshFriendRequests]);
  const markFeedSeen = useCallback((postIds: readonly string[]) => {
    if (!api.getSession() || !postIds.length) return;
    let added = false;
    for (const rawId of postIds) {
      const id = typeof rawId === "string" ? rawId.trim() : "";
      if (!id || seenPostIdsRef.current.has(id)) continue;
      seenPostIdsRef.current.add(id);
      seenQueueRef.current.add(id);
      added = true;
    }
    if (!added || seenFlushTimerRef.current) return;
    seenFlushTimerRef.current = setTimeout(() => {
      seenFlushTimerRef.current = null;
      if (!api.getSession() || seenQueueRef.current.size === 0) {
        seenQueueRef.current.clear();
        return;
      }
      const batch = [...seenQueueRef.current].slice(0, 100);
      batch.forEach(id => seenQueueRef.current.delete(id));
      void api.request("/api/feed/seen", { method: "POST", body: { postIds: batch } }).catch(() => {
        /* Impression tracking is best-effort and never blocks reading. */
      });
    }, 800);
  }, []);
  useEffect(() => { refreshDataRef.current = refreshData; }, [refreshData]);
  const loadMoreFeed = useCallback(() => perform(async () => {
    if (feedPending.current) return;
    feedPending.current = true;
    try {
      const next = feedPage.current + 1, payload = await api.request<FeedPayload>(`/api/feed/me?page=${next}&size=20`), data = feedItems(payload);
      const hydrated = await hydratePosts(data, true); setFeedIds(current => [...new Set([...current, ...hydrated.map(post => post.id)])]); feedPage.current = next; setHasMoreFeed(feedHasNext(payload));
    } finally { feedPending.current = false; }
  }), [perform, hydratePosts]);
  const retryingRegions = useRef(new Set<string>());
  // Reloads one region only; filters, keywords and the selected conversation live in the screens and stay untouched.
  const retryRegion = useCallback(async (region: LoadRegion) => {
    if (!api.getSession() || retryingRegions.current.has(region)) return;
    const version = api.getVersion();
    retryingRegions.current.add(region);
    markLoad(version, { [region]: "retrying" });
    try {
      if (region === "feed") {
        const feedRaw = await api.request<FeedPayload>("/api/feed/me?page=0&size=20"), feed = feedItems(feedRaw);
        const hydrated = await hydratePosts(feed, true);
        if (version !== api.getVersion()) return;
        setFeedIds(hydrated.map(post => post.id)); feedPage.current = 0; setHasMoreFeed(feedHasNext(feedRaw));
        markLoad(version, { feed: "ok" });
      } else if (region === "notifications") await refreshNotifications();
      else if (region === "conversations") await loadConversations();
      else if (region === "suggestions") {
        const items = await api.request<{ profile: ProfileDto }[]>("/api/users/me/suggestions?limit=20");
        if (version !== api.getVersion()) return;
        items.forEach(item => profileCache.current.set(item.profile.id, toPerson(item.profile))); syncPeople();
        markLoad(version, { suggestions: "ok" });
      } else if (region === "friends") await refreshFriends();
      else if (region === "requests") await refreshFriendRequests();
    } catch (failure) {
      if (!(failure instanceof SessionChangedError)) markLoad(version, { [region]: "fail" });
    } finally { retryingRegions.current.delete(region); }
  }, [markLoad, hydratePosts, refreshNotifications, loadConversations, refreshFriends, refreshFriendRequests, syncPeople]);
  const uploadMedia = useCallback((file: File, purpose: string) => perform(async (): Promise<Attachment> => {
    const previous = uploadedFiles.current.get(file)?.get(purpose);
    if (previous) return previous;
    const isEn = localeRef.current === "en";
    // MediaService.java:56-61 keeps AVATAR/COVER image-only at <= 10 MB; fail here, not at the servlet.
    if (purpose === "AVATAR" || purpose === "COVER") {
      const rejection = validateProfileImageFile(file, purpose, localeRef.current);
      if (rejection) throw new ApiError(rejection, 0);
    }
    const image = ["image/jpeg", "image/png", "image/gif", "image/webp"].includes(file.type), video = ["video/mp4", "video/webm", "video/quicktime"].includes(file.type);
    if (file.size >= 50 * 1024 * 1024 - 65536) {
      throw new ApiError(isEn ? "File must be smaller than 50 MB." : "Tệp phải nhỏ hơn 50 MB.", 0);
    }
    if (purpose !== "CHAT" && !image && !video) {
      throw new ApiError(
        isEn
          ? "Only JPEG/PNG/GIF/WebP images or MP4/WebM/MOV videos are supported."
          : "Mục này chỉ nhận ảnh JPEG/PNG/GIF/WebP hoặc video MP4/WebM/MOV.",
        0,
      );
    }
    const body = new FormData(); body.append("file", file); body.append("purpose", purpose);
    const uploaded = await api.request<{ id: string; url: string }>("/api/media/upload", { method: "POST", body });
    const attachment: Attachment = { url: uploaded.url, mediaId: uploaded.id, name: file.name, type: image ? "image" : video ? "video" : "document" };
    const cached = uploadedFiles.current.get(file) || new Map<string, Attachment>();
    cached.set(purpose, attachment); uploadedFiles.current.set(file, cached);
    return attachment;
  }, true), [perform]);
  const prependSelfProfilePost = useCallback((post: Post) => {
    const selfId = api.getSession()?.accountId;
    if (!selfId || post.authorId !== selfId) return;
    setProfilePostIds(current => {
      const existing = current[selfId];
      if (!existing) return { ...current, [selfId]: [post.id] };
      return { ...current, [selfId]: [post.id, ...existing.filter(id => id !== post.id)] };
    });
  }, []);
  const createPost = useCallback((input: { text: string; attachment: Attachment | null; location?: string; audience?: string }) => perform(async () => {
    const attachment = input.attachment?.file ? await uploadMedia(input.attachment.file, "POST") : input.attachment;
    if (attachment?.url.startsWith("blob:")) {
      throw new ApiError(localeRef.current === "en" ? "File has not finished uploading." : "Tệp chưa hoàn tất tải lên.", 0);
    }
    const dto = await api.request<PostDto>("/api/posts", { method: "POST", body: { content: input.text.trim(), mediaUrls: attachment ? [attachment.url] : [], privacy: privacyToApi(input.audience) } });
    const [post] = await hydratePosts([dto]);
    if (post) {
      setFeedIds(current => [post.id, ...current.filter(id => id !== post.id)]);
      prependSelfProfilePost(post);
    }
    return post;
  }), [perform, uploadMedia, hydratePosts, prependSelfProfilePost]);
  const createTypedPost = useCallback((body: CreateTypedPostBody, idempotencyKey: string) => perform(async (): Promise<TypedPostCreatedResponse> => {
    const created = parseTypedPostCreated(await api.request<unknown>("/api/posts", {
      method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body,
    }));
    if (!created) {
      throw new ApiError(
        localeRef.current === "en"
          ? "Received an unexpected response while creating the post."
          : "Máy chủ trả kết quả tạo bài không hợp lệ.",
        0,
      );
    }
    // PENDING_PLACE stays out of the public Feed until the proposal is approved.
    if (created.publishStatus === "PUBLISHED" && created.placeId) {
      bumpPlaceRevision(created.placeId);
      void refreshPlaceSummary(created.placeId).catch(() => null);
      try {
        const raw = await api.request<PostDto>(`/api/posts/${encodeURIComponent(created.postId)}`);
        // The read-back PostFull carries the real version; fall back to the create response.
        const [post] = await hydratePosts([{ ...raw, version: raw?.version ?? created.version }]);
        if (post) {
          setFeedIds(current => [post.id, ...current.filter(id => id !== post.id)]);
          prependSelfProfilePost(post);
        }
      } catch (failure) {
        if (failure instanceof SessionChangedError) throw failure;
        // The post exists on the server; a failed read must not invite a duplicate create.
        setToast(
          localeRef.current === "en"
            ? "Post published. Could not refresh the post view right now."
            : "Đã tạo bài viết. Chưa thể tải lại nội dung ngay lúc này.",
        );
      }
    }
    return created;
  }, true), [perform, bumpPlaceRevision, refreshPlaceSummary, hydratePosts, prependSelfProfilePost, setToast]);
  const upgradePostVisibility = useCallback((postId: string, expectedVersion: number, idempotencyKey: string) => perform(async () => {
    const updated = await api.request<{ version?: number } | undefined>(`/api/posts/${encodeURIComponent(postId)}/visibility`, {
      method: "PATCH", headers: { "Idempotency-Key": idempotencyKey }, body: { visibility: "PUBLIC", expectedVersion },
    });
    const version = typeof updated?.version === "number" ? updated.version : expectedVersion + 1;
    setPosts(current => current.map(post => post.id === postId ? { ...post, audience: "Public", version } : post));
  }), [perform]);
  const openComposer = useCallback(() => {
    setComposerSignal(value => value + 1);
  }, []);
  const openComposerForPlace = useCallback((place: PlaceDetail) => {
    setComposerDraft(current => openComposerDraftForPlace(typedDraftOf(current), place));
    setComposerSignal(value => value + 1);
  }, []);
  const editPost = useCallback((id: string, text: string) => perform(async () => {
    const dto = await api.request<PostDto>(`/api/posts/${encodeURIComponent(id)}`, { method: "PUT", body: { content: text.trim() } }); await hydratePosts([dto]); return true;
  }, true), [perform, hydratePosts]);
  const editSharePost = useCallback(async (id: string, body: SharePatchBody, idempotencyKey: string): Promise<SharePatchResponse> => {
    const placeId = postCache.current.posts.find(post => post.id === id)?.placeId;
    try {
      const updated = await api.request<SharePatchResponse>(`/api/shares/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Idempotency-Key": idempotencyKey },
        body,
      });
      const nextMedia: Attachment[] = (updated.mediaUrls || []).map(url => ({
        url,
        type: /\.(mp4|webm|mov)(\?|$)/i.test(url) ? "video" : "image",
        name: decodeURIComponent(url.split("/").at(-1)?.split("?")[0] || "Media"),
      }));
      setPosts(current => current.map(post => post.id === id ? {
        ...post,
        text: updated.content !== undefined ? updated.content : post.text,
        media: nextMedia,
        editCount: updated.editCount,
        version: updated.version,
      } : post));
      bumpPlaceRevision(placeId);
      return updated;
    } catch (failure) {
      if (failure instanceof ApiError && (failure.code === "CONCURRENT_MODIFICATION" || failure.code === "SHARE_EDIT_LIMIT_REACHED")) {
        await loadPost(id).catch(() => null);
      } else if (failure instanceof ApiError && failure.code === "PLACE_CLOSED" && placeId) {
        await refreshPlaceSummary(placeId).catch(() => null);
      }
      throw failure;
    }
  }, [bumpPlaceRevision, loadPost, refreshPlaceSummary]);
  const editReviewPost = useCallback(async (id: string, body: ReviewPatchBody, idempotencyKey: string): Promise<ReviewPatchResponse> => {
    const placeId = postCache.current.posts.find(post => post.id === id)?.placeId;
    try {
      const updated = await api.request<ReviewPatchResponse>(`/api/reviews/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Idempotency-Key": idempotencyKey },
        body,
      });
      setPosts(current => current.map(post => post.id === id ? {
        ...post,
        text: body.content !== undefined ? body.content : post.text,
        authorScore: body.authorScore !== undefined ? body.authorScore : post.authorScore,
        reviewAttributes: body.attributes !== undefined ? body.attributes.map(item => ({ ...item })) : post.reviewAttributes,
        editCount: updated.editCount,
        version: updated.version,
      } : post));
      setReviewRatingRevisions(current => ({ ...current, [id]: (current[id] ?? 0) + 1 }));
      bumpPlaceRevision(placeId);
      if (body.authorScore !== undefined && placeId) {
        await refreshPlaceSummary(placeId).catch(() => null);
      }
      return updated;
    } catch (failure) {
      if (failure instanceof ApiError && (failure.code === "CONCURRENT_MODIFICATION" || failure.code === "REVIEW_EDIT_LIMIT_REACHED")) {
        await loadPost(id).catch(() => null);
      } else if (failure instanceof ApiError && failure.code === "PLACE_CLOSED" && placeId) {
        await refreshPlaceSummary(placeId).catch(() => null);
      }
      throw failure;
    }
  }, [bumpPlaceRevision, loadPost, refreshPlaceSummary]);
  const submitCommunityRating = useCallback(async (reviewId: string, score: number, idempotencyKey: string, placeId?: string): Promise<ReviewRatingSummary> => {
    const targetPlaceId = placeId || postCache.current.posts.find(post => post.id === reviewId)?.placeId;
    try {
      const raw = await api.request<unknown>(`/api/reviews/${encodeURIComponent(reviewId)}/community-rating`, {
        method: "PUT",
        headers: { "Idempotency-Key": idempotencyKey },
        body: { score },
      });
      const summary = parseReviewRatingSummary(raw);
      if (!summary) throw new ApiError("Máy chủ trả dữ liệu đánh giá cộng đồng không hợp lệ.", 0);
      if (targetPlaceId) {
        bumpPlaceRevision(targetPlaceId);
        await refreshPlaceSummary(targetPlaceId).catch(() => null);
      }
      return summary;
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === "PLACE_CLOSED" && targetPlaceId) {
        await refreshPlaceSummary(targetPlaceId).catch(() => null);
      }
      throw failure;
    }
  }, [bumpPlaceRevision, refreshPlaceSummary]);
  const deletePost = useCallback((id: string) => perform(async () => {
    const placeId = postCache.current.posts.find(post => post.id === id)?.placeId;
    await api.request(`/api/posts/${encodeURIComponent(id)}`, { method: "DELETE" });
    setPosts(current => current.filter(post => post.id !== id));
    setFeedIds(current => current.filter(post => post !== id));
    updateSaved(current => current.filter(post => post !== id));
    setProfilePostIds(current => {
      let changed = false;
      const next: Record<string, string[]> = {};
      for (const [ownerId, ids] of Object.entries(current)) {
        const filtered = ids.filter(postId => postId !== id);
        if (filtered.length !== ids.length) changed = true;
        next[ownerId] = filtered;
      }
      return changed ? next : current;
    });
    if (placeId) {
      bumpPlaceRevision(placeId);
      void refreshPlaceSummary(placeId).catch(() => null);
    }
  }, true), [perform, updateSaved, bumpPlaceRevision, refreshPlaceSummary]);
  const addComment = useCallback((postId: string, text: string, parentId?: string) => perform(async () => {
    // The backend resolves the post owner and checks access itself; a REVIEW reader never needs the reviewer's ID.
    const dto = await api.request<CommentDto>("/api/comments", { method: "POST", body: { targetType: "POST", targetId: postId, content: text.trim(), parentCommentId: parentId } });
    pendingPreviews.current.delete(postId);
    const comment = toComment(dto, [...profileCache.current.values()]);
    const isTopLevel = !parentId && !comment.parentId;
    setPosts(current => current.map(item => {
      if (item.id !== postId) return item;
      const baseCount = typeof item.commentCount === "number"
        ? item.commentCount
        : item.comments.filter(existing => !existing.parentId).length;
      return {
        ...item,
        comments: unique([...item.comments, comment]),
        commentCount: isTopLevel ? baseCount + 1 : baseCount,
      };
    }));
    // The POST is confirmed. A failed synchronization must not invite a duplicate POST.
    void loadComments(postId, parentId ? { parentId, preserveId: comment.id } : { preserveId: comment.id }).catch(failure => {
      if (!(failure instanceof SessionChangedError)) {
        writeToast(localeRef.current === "en" ? "Comment saved. Could not refresh the list right now." : "Đã lưu bình luận. Chưa tải lại được danh sách ngay lúc này.");
      }
    });
  }, true), [perform, loadComments, writeToast]);
  const editComment = useCallback((postId: string, commentId: string, text: string) => perform(async () => {
    const dto = await api.request<CommentDto>(`/api/comments/${encodeURIComponent(commentId)}`, { method: "PUT", body: { content: text.trim() } });
    pendingPreviews.current.delete(postId);
    const comment = toComment(dto, [...profileCache.current.values()]);
    setPosts(current => current.map(item => item.id === postId ? { ...item, comments: item.comments.map(existing => existing.id === commentId ? comment : existing) } : item));
    return true;
  }, true), [perform]);
  const deleteComment = useCallback((postId: string, commentId: string) => perform(async () => {
    await api.request(`/api/comments/${encodeURIComponent(commentId)}`, { method: "DELETE" });
    pendingPreviews.current.delete(postId);
    setPosts(current => current.map(post => {
      if (post.id !== postId) return post;
      const targetComment = post.comments.find(comment => comment.id === commentId);
      const removedIds = new Set<string>([commentId]);
      let expanded = true;
      while (expanded) {
        expanded = false;
        for (const comment of post.comments) {
          if (comment.parentId && removedIds.has(comment.parentId) && !removedIds.has(comment.id)) {
            removedIds.add(comment.id);
            expanded = true;
          }
        }
      }
      const nextComments = post.comments.filter(comment => !removedIds.has(comment.id));
      // Parity with BE CommentService / PostEventListener: Post.commentCount tracks top-level comments only.
      const decrement = !targetComment?.parentId ? 1 : 0;
      const baseCount = typeof post.commentCount === "number"
        ? post.commentCount
        : post.comments.filter(comment => !comment.parentId).length;
      return { ...post, comments: nextComments, commentCount: Math.max(0, baseCount - decrement) };
    }));
  }, true), [perform]);
  const reactToPost = useCallback((id: string, reaction: string) => perform(async () => {
    const version = api.getVersion();
    const target = query({ targetType: "POST", targetId: id });
    const existing = postCache.current.posts.find(post => post.id === id);
    const prevReaction = existing?.reaction;
    const prevLikes = existing?.likes ?? 0;
    const normalized = reaction.toLowerCase();
    const remove = prevReaction?.toLowerCase() === normalized;
    const nextLikes = Math.max(0, prevLikes + (remove ? -1 : prevReaction ? 0 : 1));
    const nextReaction = remove ? undefined : normalized;

    setPosts(current => current.map(post => post.id === id ? { ...post, likes: nextLikes, reaction: nextReaction } : post));
    try {
      await api.request(`/api/reactions${remove ? `?${target}` : ""}`, {
        method: remove ? "DELETE" : "PUT",
        body: remove ? undefined : { targetType: "POST", targetId: id, type: reaction.toUpperCase() },
      });
    } catch (failure) {
      if (version === api.getVersion()) {
        setPosts(current => current.map(post => post.id === id ? { ...post, likes: prevLikes, reaction: prevReaction } : post));
      }
      throw failure;
    }
    void api.request<{ total?: number; counts?: Record<string, number> }>(`/api/reactions/summary?${target}`)
      .then(summary => {
        if (version === api.getVersion() && typeof summary?.total === "number") {
          const counts = summary.counts && typeof summary.counts === "object" ? summary.counts : undefined;
          setPosts(current => current.map(post => {
            if (post.id !== id || post.reaction !== nextReaction) return post;
            return {
              ...post,
              likes: summary.total!,
              ...(counts ? { reactionSummary: { counts, total: summary.total!, reaction: nextReaction?.toUpperCase() } } : {}),
            };
          }));
        }
      })
      .catch(() => { /* Optimistic count already applied; background reconciliation is best-effort. */ });
  }), [perform]);
  const toggleSave = useCallback((id: string): Promise<ToggleSaveResult> => {
    const inFlight = savedInFlightRef.current.get(id);
    if (inFlight) return inFlight;
    const flight = perform(async (): Promise<ToggleSaveResult> => {
      const version = api.getVersion();
      const prevSaved = [...savedRef.current];
      const wasSaved = prevSaved.includes(id);
      const placeId = postCache.current.posts.find(post => post.id === id)?.placeId;
      const target = query({ targetType: "POST", targetId: id });

      // Optimistic toggle before network write (eliminates redundant pre-GET /api/saved/me).
      if (wasSaved) {
        updateSaved(current => current.filter(postId => postId !== id));
      } else {
        updateSaved(current => [id, ...current.filter(postId => postId !== id)]);
      }

      try {
        if (wasSaved) {
          try {
            await api.request(`/api/saved?${target}`, { method: "DELETE" });
          } catch (delErr) {
            if (!(delErr instanceof ApiError && delErr.status === 404)) throw delErr;
          }
          return { saved: false };
        }
        await api.request("/api/saved", { method: "PUT", body: { targetType: "POST", targetId: id } });
        if (version === api.getVersion() && !postCache.current.posts.some(post => post.id === id)) {
          void loadPost(id).catch(() => null);
        }
        return { saved: true };
      } catch (mutErr) {
        if (version === api.getVersion()) {
          updateSaved(current =>
            wasSaved
              ? (current.includes(id) ? current : [id, ...current])
              : current.filter(postId => postId !== id),
          );
        }
        if (mutErr instanceof ApiError && mutErr.code === "PLACE_CLOSED" && placeId) {
          await refreshPlaceSummary(placeId).catch(() => null);
        }
        throw mutErr;
      }
    }).finally(() => {
      savedInFlightRef.current.delete(id);
    });
    savedInFlightRef.current.set(id, flight);
    return flight;
  }, [perform, updateSaved, loadPost, refreshPlaceSummary]);
  const reportTarget = useCallback((targetType: "POST" | "COMMENT" | "USER" | "FANPAGE" | "FANPAGE_PROMOTION", targetId: string, reason: string, details: string) => perform(async () => {
    await api.request("/api/moderation/reports", {
      method: "POST",
      body: {
        targetType,
        targetId,
        reason: ({ Spam: "SPAM", Harassment: "HARASSMENT", "Inappropriate content": "OTHER" } as Record<string, string>)[reason] || reason,
        description: details,
      },
    });
  }, true), [perform]);
  const reportPost = useCallback((id: string, reason: string, details: string) => reportTarget("POST", id, reason, details), [reportTarget]);
  const updateProfile = useCallback((input: ProfileUpdateInput) => perform(async () => {
    // Review Focus #1: never let `dob: ""` / `gender: ""` reach Spring's `LocalDate` / `Gender` binding.
    const built = buildProfileUpdatePayload(input, localeRef.current);
    if (!built.ok) throw new ApiError(built.error, 0);
    const dto = await api.request<ProfileDto>("/api/users/me", { method: "PUT", body: built.payload }); profileCache.current.set(dto.id, toPerson(dto)); syncPeople();
    setPosts(current => current.map(post => ({ ...post, author: post.pageId ? "Fanpage" : (profileCache.current.get(post.authorId || "")?.name || post.author), comments: post.comments.map(comment => ({ ...comment, author: profileCache.current.get(comment.authorId || "")?.name || comment.author })) })));
  }, true), [perform, syncPeople]);
  /** `POST /api/media/upload (purpose=AVATAR)` then `PUT /api/users/me/avatar`. */
  const updateAvatar = useCallback((file: File) => perform(async () => {
    const rejection = validateProfileImageFile(file, "AVATAR", localeRef.current);
    if (rejection) throw new ApiError(rejection, 0);
    const attachment = await uploadMedia(file, "AVATAR");
    const dto = await api.request<ProfileDto>("/api/users/me/avatar", { method: "PUT", body: { mediaUrl: attachment.url } });
    profileCache.current.set(dto.id, toPerson(dto)); syncPeople();
  }, true), [perform, syncPeople, uploadMedia]);
  /** `POST /api/media/upload (purpose=COVER)` then `PUT /api/users/me/cover`. */
  const updateCover = useCallback((file: File) => perform(async () => {
    const rejection = validateProfileImageFile(file, "COVER", localeRef.current);
    if (rejection) throw new ApiError(rejection, 0);
    const attachment = await uploadMedia(file, "COVER");
    const dto = await api.request<ProfileDto>("/api/users/me/cover", { method: "PUT", body: { mediaUrl: attachment.url } });
    profileCache.current.set(dto.id, toPerson(dto)); syncPeople();
  }, true), [perform, syncPeople, uploadMedia]);
  const toggleFollow = useCallback((id: string) => perform(async () => {
    const version = api.getVersion();
    const wasFollowing = followingRef.current.includes(id);
    const nextList = wasFollowing
      ? followingRef.current.filter(user => user !== id)
      : [...new Set([...followingRef.current, id])];
    followingRef.current = nextList;
    setFollowing(nextList);
    try {
      await api.request(`/api/users/${encodeURIComponent(id)}/follow`, { method: wasFollowing ? "DELETE" : "POST" });
    } catch (failure) {
      if (version === api.getVersion()) {
        setFollowing(current => {
          const rolled = wasFollowing
            ? [...new Set([...current, id])]
            : current.filter(user => user !== id);
          followingRef.current = rolled;
          return rolled;
        });
      }
      throw failure;
    }
  }, true), [perform]);
  /**
   * Review Focus #2: accept/decline/cancel all address the same row. `FriendshipService.decline`
   * (`FriendshipService.java:91-113`) serves both addressee decline and requester cancel, so the
   * id comes from the pending-request cache, else the cached relation, else Backend on reload.
   */
  const friendshipIdOf = useCallback(async (id: string) => {
    const cached = requestCache.current.get(id)?.id || friendshipStatuses[id]?.friendshipId;
    if (cached) return cached;
    const relation = parseFriendshipStatus(await api.request<FriendshipStatusDto>(`/api/users/${encodeURIComponent(id)}/friendship-status`));
    if (relation?.friendshipId) return relation.friendshipId;
    throw new ApiError("Lời mời không còn tồn tại. Hãy tải lại.", 404);
  }, [friendshipStatuses]);
  const acceptFriend = useCallback((id: string) => perform(async () => {
    const friendshipId = await friendshipIdOf(id);
    await api.request(`/api/users/friend-requests/${encodeURIComponent(friendshipId)}/accept`, { method: "PUT" });
    setFriends(current => [...new Set([...current, id])]); setFollowing(current => [...new Set([...current, id])]); setRequests(current => current.filter(user => user !== id)); requestCache.current.delete(id); setRelation(id, { status: "FRIENDS", friendshipId });
    clearChatLock([id], "CHAT_REQUEST_REQUIRED");
  }, true), [perform, friendshipIdOf, setRelation, clearChatLock]);
  const declineFriend = useCallback((id: string) => perform(async () => {
    const friendshipId = await friendshipIdOf(id);
    await api.request(`/api/users/friend-requests/${encodeURIComponent(friendshipId)}/decline`, { method: "PUT" });
    setRequests(current => current.filter(user => user !== id)); requestCache.current.delete(id); setRelation(id, NO_RELATION);
  }, true), [perform, friendshipIdOf, setRelation]);
  const cancelFriendRequest = useCallback((id: string) => perform(async () => {
    const friendshipId = await friendshipIdOf(id);
    await api.request(`/api/users/friend-requests/${encodeURIComponent(friendshipId)}/decline`, { method: "PUT" });
    setRequests(current => current.filter(user => user !== id)); requestCache.current.delete(id); setRelation(id, NO_RELATION);
  }, true), [perform, friendshipIdOf, setRelation]);
  const requestFriend = useCallback((id: string) => perform(async () => {
    const dto = await api.request<FriendshipDto>(`/api/users/${encodeURIComponent(id)}/friend-request`, { method: "POST" });
    setRelation(id, { status: "PENDING_SENT", friendshipId: dto?.id || null });
    writeToast(localeRef.current === "en" ? "Friend request sent." : "Đã gửi lời mời kết bạn.");
  }, true), [perform, setRelation, writeToast]);
  // AC2: a revoked relationship must drop what Backend just hid, not merely stop painting it.
  // The ids are read from the latest committed cache and the writes are functional, so a
  // hydratePosts/loadProfile commit that lands while the request is in flight survives.
  const purgeRelationship = useCallback((targetId: string, change: "unfriend" | "block") => {
    const revoked = revokedPostIds({ posts: postCache.current.posts, feedIds: postCache.current.feedIds, profilePostIds: postCache.current.profilePostIds }, targetId, change);
    if (revoked.size) {
      savedLoadSeqRef.current += 1;
      setPosts(current => current.filter(post => !revoked.has(post.id)));
      setFeedIds(current => current.filter(id => !revoked.has(id)));
      updateSaved(current => current.filter(id => !revoked.has(id)));
    }
    setProfilePostIds(current => {
      const cached = current[targetId];
      if (change === "block") return cached && !cached.length ? current : { ...current, [targetId]: [] };
      if (cached === undefined) return current;
      const kept = cached.filter(id => !revoked.has(id));
      return kept.length === cached.length ? current : { ...current, [targetId]: kept };
    });
  }, [updateSaved]);
  // `quiet`: the caller shows the failure itself (confirm dialog), so skip the provider toast.
  const removeFriend = useCallback((id: string, quiet = false) => perform(async () => {
    await api.request(`/api/users/friends/${encodeURIComponent(id)}`, { method: "DELETE" });
    setFriends(current => current.filter(user => user !== id)); setRelation(id, NO_RELATION); purgeRelationship(id, "unfriend");
    void refreshData().catch(() => { /* the purge already removed what Backend revoked */ });
  }, quiet), [perform, setRelation, purgeRelationship, refreshData]);
  const blockUser = useCallback((id: string) => perform(async () => {
    await api.request(`/api/users/${encodeURIComponent(id)}/block`, { method: "POST" });
    try {
      await api.request(`/api/users/${encodeURIComponent(id)}/follow`, { method: "DELETE" });
    } catch (failure) {
      if (failure instanceof SessionChangedError) throw failure;
    }
    blockedRef.current.add(id);
    setBlocked(current => [...new Set([...current, id])]); setFriends(current => current.filter(user => user !== id));
    setRequests(current => current.filter(user => user !== id)); setFollowing(current => current.filter(user => user !== id));
    requestCache.current.delete(id); setRelation(id, NO_RELATION);
    // AT-37: `conversations[id]` is deliberately untouched — prior chat history stays readable.
    purgeRelationship(id, "block");
    void refreshData().catch(() => { /* the purge already removed what Backend revoked */ });
    writeToast(
      localeRef.current === "en"
        ? "User blocked. Earlier messages and comments are preserved."
        : "Đã chặn người dùng. Tin nhắn và bình luận trước đó vẫn được giữ lại.",
    );
  }, true), [perform, setRelation, purgeRelationship, refreshData, writeToast]);
  const unblockUser = useCallback((id: string) => perform(async () => {
    await api.request(`/api/users/${encodeURIComponent(id)}/block`, { method: "DELETE" });
    blockedRef.current.delete(id);
    setBlocked(current => current.filter(user => user !== id));
    setThreadLocks(current => {
      let changed = false;
      const next = { ...current };
      for (const [key, lock] of Object.entries(next)) {
        if (lock === "BLOCKED" && (key === id || key.endsWith(`:${id}`))) {
          delete next[key];
          changed = true;
        }
      }
      return changed ? next : current;
    });
    void refreshData().catch(() => { /* the blocked list already dropped the row */ });
    writeToast(localeRef.current === "en" ? "User unblocked." : "Đã bỏ chặn người dùng.");
  }, true), [perform, refreshData, writeToast]);
  const openConversationBody = useCallback(async (targetKey: string) => {
    const selfId = api.getSession()?.accountId || "";
    const fpTarget = parseFanpageConversationId(targetKey);
    if (fpTarget) {
      const { fanpageId, recipientId } = fpTarget;
      const isCustomer = recipientId === selfId;
      const ownIdentityId = isCustomer ? selfId : fanpageId;
      await ensureFanpageProfile(fanpageId).catch(() => null);
      if (!isCustomer) await ensureProfiles([recipientId]);
      try {
        const data = await pages<MessageDto>(`/api/chat/conversations/${encodeURIComponent(targetKey)}/messages`);
        let readConfirmed = false;
        try {
          await api.request(`/api/chat/conversations/${encodeURIComponent(targetKey)}/read`, { method: "POST" });
          readConfirmed = true;
        } catch (cause) {
          if (cause instanceof SessionChangedError) throw cause;
        }
        conversationIndex.current.set(targetKey, targetKey);
        data.forEach(message => knownMessageIds.current.add(message.id));
        clearChatLock([targetKey], "FANPAGE_CHAT_NOT_ALLOWED");
        const mapped = data.slice().reverse().map(message => toMessage(message, ownIdentityId));
        convTouchedAtRef.current.set(targetKey, ++convOpSeqRef.current);
        if (isCustomer) {
          setConversations(current => ({
            ...current,
            [targetKey]: {
              id: targetKey,
              participantId: recipientId,
              fanpageId,
              unread: readConfirmed ? 0 : (current[targetKey]?.unread ?? 0),
              messages: mergeMessages(current[targetKey]?.messages || [], mapped),
            },
          }));
        } else {
          setFanpageConversations(current => {
            const fpMap = current[fanpageId] || {};
            return {
              ...current,
              [fanpageId]: {
                ...fpMap,
                [targetKey]: {
                  id: targetKey,
                  participantId: recipientId,
                  fanpageId,
                  unread: readConfirmed ? 0 : (fpMap[targetKey]?.unread ?? 0),
                  messages: mergeMessages(fpMap[targetKey]?.messages || [], mapped),
                },
              },
            };
          });
        }
      } catch (failure) {
        if (failure instanceof SessionChangedError) throw failure;
        if (isFanpageRevokedError(failure, targetKey)) {
          setThreadLocks(current => ({ ...current, [targetKey]: "FANPAGE_CHAT_NOT_ALLOWED" }));
          writeToast(mapChatRequestError(failure, "open_conversation", localeRef.current, targetKey));
          return;
        }
        if (failure instanceof ApiError && failure.code === "BLOCKED") {
          setThreadLocks(current => ({ ...current, [targetKey]: "BLOCKED" }));
          throw new ApiError(mapChatRequestError(failure, "open_conversation", localeRef.current, targetKey), failure.status, failure.code);
        }
        throw failure;
      }
      return;
    }

    await ensureProfiles([targetKey]);
    try {
      const dto = await api.request<ConversationDto>("/api/chat/conversations", { method: "POST", body: { participantIds: [targetKey] } });
      const data = await pages<MessageDto>(`/api/chat/conversations/${encodeURIComponent(dto.id)}/messages`);
      let readConfirmed = false;
      try {
        await api.request(`/api/chat/conversations/${encodeURIComponent(dto.id)}/read`, { method: "POST" });
        readConfirmed = true;
      } catch (cause) {
        if (cause instanceof SessionChangedError) throw cause;
      }
      conversationIndex.current.set(dto.id, targetKey);
      peerConversationIds.current.set(targetKey, dto.id);
      data.forEach(message => knownMessageIds.current.add(message.id));
      clearChatLock([targetKey, dto.id], "CHAT_REQUEST_REQUIRED");
      const mapped = data.slice().reverse().map(message => toMessage(message, selfId));
      convTouchedAtRef.current.set(targetKey, ++convOpSeqRef.current);
      // ponytail: existing UI renders full history; add windowed pagination when conversations grow.
      setConversations(current => {
        const merged = mergeMessages(current[targetKey]?.messages || [], mapped);
        const latest = merged[merged.length - 1];
        return {
          ...current,
          [targetKey]: {
            id: dto.id,
            participantId: targetKey,
            unread: readConfirmed ? 0 : (current[targetKey]?.unread ?? (typeof dto.unreadCount === "number" ? dto.unreadCount : 0)),
            ...(latest?.text || dto.lastMessagePreview ? { lastMessagePreview: latest?.text ?? dto.lastMessagePreview } : {}),
            ...(latest?.sentAt || dto.lastMessageAt ? { lastMessageAt: latest?.sentAt ?? dto.lastMessageAt } : {}),
            messages: merged,
          },
        };
      });
    } catch (failure) {
      if (failure instanceof SessionChangedError) throw failure;
      if (failure instanceof ApiError && failure.status === 403 && failure.code === "CHAT_REQUEST_REQUIRED") {
        setThreadLocks(current => ({ ...current, [targetKey]: "CHAT_REQUEST_REQUIRED" }));
        void refreshChatRequests().catch(() => {});
        return;
      }
      if (failure instanceof ApiError && failure.status === 403 && failure.code === "BLOCKED") {
        setThreadLocks(current => ({ ...current, [targetKey]: "BLOCKED" }));
        void refreshChatRequests().catch(() => {});
        throw new ApiError(mapChatRequestError(failure, "open_conversation", localeRef.current), 403, "BLOCKED");
      }
      throw failure;
    }
  }, [ensureProfiles, ensureFanpageProfile, clearChatLock, refreshChatRequests, writeToast]);
  // The history failure is shown inside that conversation (loadStates["chat:<key>"]), so no toast here.
  const openConversation = useCallback(async (targetKey: string) => {
    const version = api.getVersion(), key = `chat:${targetKey}`;
    const openSeq = (openConvSeqRef.current.get(targetKey) ?? 0) + 1;
    openConvSeqRef.current.set(targetKey, openSeq);
    openConvAtRef.current.set(targetKey, ++convOpSeqRef.current);
    markLoad(version, { [key]: "retrying" });
    try {
      await openConversationBody(targetKey);
      if (openConvSeqRef.current.get(targetKey) !== openSeq) return;
      failedOpenKeys.current.delete(targetKey);
      markLoad(version, { [key]: "ok" });
    } catch (failure) {
      if (failure instanceof SessionChangedError) throw failure;
      if (openConvSeqRef.current.get(targetKey) !== openSeq) return;
      failedOpenKeys.current.add(targetKey);
      markLoad(version, { [key]: "fail" });
      throw failure;
    }
  }, [openConversationBody, markLoad]);
  const removeOptimisticMessage = useCallback((targetKey: string, clientMessageId: string, fanpageId?: string, isCustomer = true) => {
    if (fanpageId && !isCustomer) {
      setFanpageConversations(current => {
        const fpMap = current[fanpageId];
        const chat = fpMap?.[targetKey];
        if (!chat) return current;
        const nextMessages = chat.messages.filter(item => item.id !== clientMessageId);
        if (nextMessages.length === chat.messages.length) return current;
        return { ...current, [fanpageId]: { ...fpMap, [targetKey]: { ...chat, messages: nextMessages } } };
      });
      return;
    }
    setConversations(current => {
      const chat = current[targetKey];
      if (!chat) return current;
      const nextMessages = chat.messages.filter(item => item.id !== clientMessageId);
      if (nextMessages.length === chat.messages.length) return current;
      return { ...current, [targetKey]: { ...chat, messages: nextMessages } };
    });
  }, []);
  const receiveMessage = useCallback(async (dto: MessageDto) => {
    const selfId = api.getSession()?.accountId; if (!selfId) return;
    const fpTarget = parseFanpageConversationId(dto.conversationId);
    if (fpTarget) {
      const { fanpageId, recipientId } = fpTarget;
      const isCustomer = recipientId === selfId;
      const ownIdentityId = isCustomer ? selfId : fanpageId;
      const message = toMessage(dto, ownIdentityId);
      knownMessageIds.current.add(dto.id);
      conversationIndex.current.set(dto.conversationId, dto.conversationId);
      void ensureFanpageProfile(fanpageId).catch(() => null);
      if (!isCustomer) void ensureProfiles([recipientId]).catch(() => {});
      const reading = isReadingThread(dto.conversationId);
      const isUnread = isCustomer
        ? (!message.own && !dto.readBy?.includes(selfId))
        : (dto.senderId !== fanpageId && !dto.readBy?.includes(fanpageId));
      if (reading && isUnread) {
        void api.request(`/api/chat/conversations/${encodeURIComponent(dto.conversationId)}/read`, { method: "POST" }).catch(failure => {
          if (!(failure instanceof SessionChangedError)) {
            writeToast(localeRef.current === "en" ? "Message received, but read status could not be synced." : "Đã nhận tin. Chưa đồng bộ được trạng thái đã đọc.");
          }
        });
      }
      const pending = pendingSends.current.get(dto.conversationId);
      const matchedPending = Boolean(
        pending && !pending.knownIds.has(dto.id) && dto.senderId === pending.ownIdentityId && (dto.content || "") === pending.text && (dto.mediaUrl || undefined) === pending.mediaUrl,
      );
      convTouchedAtRef.current.set(dto.conversationId, ++convOpSeqRef.current);
      if (isCustomer) {
        setConversations(current => {
          const chat = current[dto.conversationId] || { id: dto.conversationId, participantId: recipientId, fanpageId, unread: 0, messages: [] };
          if (chat.messages.some(item => item.id === dto.id)) return current;
          const baseMessages = matchedPending && pending ? chat.messages.filter(item => item.id !== pending.clientMessageId) : chat.messages;
          return {
            ...current,
            [dto.conversationId]: {
              ...chat,
              lastMessagePreview: message.text,
              lastMessageAt: message.sentAt,
              messages: [...baseMessages, message],
              unread: reading ? 0 : chat.unread + (isUnread ? 1 : 0),
            },
          };
        });
      } else {
        setFanpageConversations(current => {
          const fpMap = current[fanpageId] || {};
          const chat = fpMap[dto.conversationId] || { id: dto.conversationId, participantId: recipientId, fanpageId, unread: 0, messages: [] };
          if (chat.messages.some(item => item.id === dto.id)) return current;
          const baseMessages = matchedPending && pending ? chat.messages.filter(item => item.id !== pending.clientMessageId) : chat.messages;
          return {
            ...current,
            [fanpageId]: {
              ...fpMap,
              [dto.conversationId]: {
                ...chat,
                lastMessagePreview: message.text,
                lastMessageAt: message.sentAt,
                messages: [...baseMessages, message],
                unread: reading ? 0 : chat.unread + (isUnread ? 1 : 0),
              },
            },
          };
        });
      }
      if (matchedPending && pending) {
        clearTimeout(pending.timeout); pending.resolve(); pendingSends.current.delete(dto.conversationId);
      }
      return;
    }

    let userId = conversationIndex.current.get(dto.conversationId); if (!userId) { await loadConversations(); userId = conversationIndex.current.get(dto.conversationId); } if (!userId) return;
    peerConversationIds.current.set(userId, dto.conversationId);
    const key = userId, message = toMessage(dto, selfId);
    knownMessageIds.current.add(dto.id);
    const reading = isReadingThread(key);
    if (reading && !message.own) {
      void api.request(`/api/chat/conversations/${encodeURIComponent(dto.conversationId)}/read`, { method: "POST" }).catch(failure => {
        if (!(failure instanceof SessionChangedError)) {
          writeToast(localeRef.current === "en" ? "Message received, but read status could not be synced." : "Đã nhận tin. Chưa đồng bộ được trạng thái đã đọc.");
        }
      });
    }
    const pending = pendingSends.current.get(dto.conversationId);
    const matchedPending = Boolean(
      pending && !pending.knownIds.has(dto.id) && dto.senderId === pending.ownIdentityId && (dto.content || "") === pending.text && (dto.mediaUrl || undefined) === pending.mediaUrl,
    );
    convTouchedAtRef.current.set(key, ++convOpSeqRef.current);
    setConversations(current => {
      const chat = current[key] || { id: dto.conversationId, participantId: key, unread: 0, messages: [] };
      if (chat.messages.some(item => item.id === dto.id)) return current;
      const baseMessages = matchedPending && pending ? chat.messages.filter(item => item.id !== pending.clientMessageId) : chat.messages;
      return {
        ...current,
        [key]: {
          ...chat,
          lastMessagePreview: message.text,
          lastMessageAt: message.sentAt,
          messages: [...baseMessages, message],
          unread: reading ? 0 : chat.unread + (message.own ? 0 : 1),
        },
      };
    });
    if (matchedPending && pending) { clearTimeout(pending.timeout); pending.resolve(); pendingSends.current.delete(dto.conversationId); }
  }, [loadConversations, ensureFanpageProfile, ensureProfiles, isReadingThread, writeToast]);
  const receiveChatError = useCallback((raw: unknown) => {
    const err = parseChatSendError(raw);
    if (!err) return;
    let matchedKey: string | null = null;
    let matchedPending: PendingSend | undefined;
    if (err.clientMessageId) {
      for (const [key, pending] of pendingSends.current.entries()) {
        if (pending.clientMessageId === err.clientMessageId) {
          matchedKey = key;
          matchedPending = pending;
          break;
        }
      }
    }
    if (!matchedPending && err.conversationId) {
      const pending = pendingSends.current.get(err.conversationId);
      if (pending) {
        matchedKey = err.conversationId;
        matchedPending = pending;
      }
    }
    const lockReason: ThreadLockReason | null = isFanpageRevokedError(err, err.conversationId)
      ? "FANPAGE_CHAT_NOT_ALLOWED"
      : err.code === "BLOCKED" || err.code === "CHAT_REQUEST_REQUIRED" || err.code === "FANPAGE_CHAT_NOT_ALLOWED"
        ? err.code
        : null;
    if (lockReason && err.conversationId) {
      const lockKey = isFanpageConversationId(err.conversationId)
        ? err.conversationId
        : (conversationIndex.current.get(err.conversationId) ?? err.conversationId);
      setThreadLocks(current => ({ ...current, [lockKey]: lockReason }));
    }
    const translated = mapChatRequestError(err, "send_message", localeRef.current, err.conversationId);
    writeToast(translated);
    if (matchedPending && matchedKey) {
      clearTimeout(matchedPending.timeout);
      pendingSends.current.delete(matchedKey);
      matchedPending.reject(new ApiError(translated, err.status, err.code ?? undefined));
    }
  }, [writeToast]);
  const receiveReadReceipt = useCallback((raw: unknown) => {
    if (!raw || typeof raw !== "object") return;
    const payload = raw as { conversationId?: unknown; readerId?: unknown; messageIds?: unknown };
    const conversationId = typeof payload.conversationId === "string" ? payload.conversationId.trim() : "";
    const readerId = typeof payload.readerId === "string" ? payload.readerId.trim() : "";
    if (!conversationId || !readerId) return;
    const idSet = Array.isArray(payload.messageIds)
      ? new Set(payload.messageIds.filter((item): item is string => typeof item === "string" && item.length > 0))
      : null;
    const applyToConversation = (chat: Conversation): Conversation => {
      if (chat.id !== conversationId) return chat;
      let changed = false;
      const nextMessages = chat.messages.map(item => {
        if (idSet && (!item.id || !idSet.has(item.id))) return item;
        if (item.readBy?.includes(readerId)) return item;
        changed = true;
        return { ...item, readBy: [...(item.readBy ?? []), readerId] };
      });
      return changed ? { ...chat, messages: nextMessages } : chat;
    };
    setConversations(current => {
      let changed = false;
      const next: Record<string, Conversation> = {};
      for (const [key, chat] of Object.entries(current)) {
        const updated = applyToConversation(chat);
        if (updated !== chat) changed = true;
        next[key] = updated;
      }
      return changed ? next : current;
    });
    setFanpageConversations(current => {
      let changed = false;
      const next: Record<string, Record<string, Conversation>> = {};
      for (const [fpId, fpMap] of Object.entries(current)) {
        let fpChanged = false;
        const nextFp: Record<string, Conversation> = {};
        for (const [key, chat] of Object.entries(fpMap)) {
          const updated = applyToConversation(chat);
          if (updated !== chat) fpChanged = true;
          nextFp[key] = updated;
        }
        if (fpChanged) changed = true;
        next[fpId] = fpChanged ? nextFp : fpMap;
      }
      return changed ? next : current;
    });
  }, []);
  const receiveChatRequest = useCallback((raw: unknown) => {
    const req = parseChatRequest(raw);
    if (!req) return;
    const selfId = api.getSession()?.accountId || "";
    if (req.status === "PENDING" && req.recipientId === selfId) {
      setIncomingChatRequests(current => [req, ...current.filter(item => item.id !== req.id)]);
      if (req.fanpageId) {
        void ensureFanpageProfile(req.fanpageId).catch(() => null);
      } else if (req.senderId) {
        void ensureProfiles([req.senderId]).catch(() => {});
      }
      return;
    }
    if (req.status === "ACCEPTED") {
      setIncomingChatRequests(current => current.filter(item => item.id !== req.id));
      setOutgoingChatRequests(current => current.filter(item => item.id !== req.id));
      if (req.fanpageId) {
        const fpId = req.fanpageId;
        setFanpageOutgoingChatRequests(current => {
          const list = current[fpId];
          if (!list) return current;
          return { ...current, [fpId]: list.filter(item => item.id !== req.id) };
        });
      }
      const mappedKey = req.conversationId ? conversationIndex.current.get(req.conversationId) : undefined;
      clearChatLock(
        [req.conversationId, mappedKey, req.recipientId, req.fanpageId === null ? req.senderId : undefined],
        "CHAT_REQUEST_REQUIRED",
      );
      void loadConversations().catch(() => {});
      if (req.fanpageId && loadedFanpageIdsRef.current.has(req.fanpageId)) {
        void loadFanpageInbox(req.fanpageId).catch(() => {});
      }
    }
  }, [ensureFanpageProfile, ensureProfiles, clearChatLock, loadConversations, loadFanpageInbox]);
  const sendChatRequest = useCallback(async (input: { recipientId: string; fanpageId?: string; note?: string }) => {
    try {
      const created = await chatRequestApi.sendChatRequest(input);
      if (created.status === "PENDING") {
        if (created.fanpageId != null) {
          const fpId = created.fanpageId;
          setFanpageOutgoingChatRequests(current => {
            const list = current[fpId] || [];
            return { ...current, [fpId]: [created, ...list.filter(item => item.id !== created.id)] };
          });
        } else {
          setOutgoingChatRequests(current => [created, ...current.filter(item => item.id !== created.id)]);
        }
      }
      return created;
    } catch (failure) {
      if (failure instanceof SessionChangedError) throw failure;
      const code = failure instanceof ApiError ? failure.code : undefined;
      const status = failure instanceof ApiError ? failure.status : 0;
      const translated = mapChatRequestError(failure, "send_request", localeRef.current);
      if (code !== "REVERSE_REQUEST_PENDING" && code !== "ALREADY_FRIENDS" && code !== "CHAT_ALREADY_OPEN") {
        writeToast(translated);
      }
      if (code === "BLOCKED") {
        setThreadLocks(current => ({ ...current, [input.recipientId]: "BLOCKED" }));
      }
      throw new ApiError(translated, status, code);
    }
  }, [chatRequestApi, writeToast]);
  const acceptChatRequest = useCallback(async (id: string) => {
    try {
      const accepted = await chatRequestApi.acceptChatRequest(id);
      setIncomingChatRequests(current => current.filter(item => item.id !== id));
      if (accepted.senderId) {
        setOutgoingChatRequests(current =>
          current.filter(item => !(item.fanpageId === null && item.recipientId === accepted.senderId)),
        );
      }
      const mappedKey = accepted.conversationId ? conversationIndex.current.get(accepted.conversationId) : undefined;
      clearChatLock(
        [accepted.conversationId, mappedKey, accepted.fanpageId === null ? accepted.senderId : undefined],
        "CHAT_REQUEST_REQUIRED",
      );
      if (accepted.fanpageId) {
        await ensureFanpageProfile(accepted.fanpageId).catch(() => null);
      }
      await loadConversations().catch(() => {});
      return accepted;
    } catch (failure) {
      if (failure instanceof SessionChangedError) throw failure;
      const code = failure instanceof ApiError ? failure.code : undefined;
      const status = failure instanceof ApiError ? failure.status : 0;
      const translated = mapChatRequestError(failure, "accept_request", localeRef.current);
      writeToast(translated);
      throw new ApiError(translated, status, code);
    }
  }, [chatRequestApi, clearChatLock, ensureFanpageProfile, loadConversations, writeToast]);
  const rejectChatRequest = useCallback(async (id: string) => {
    try {
      const rejected = await chatRequestApi.rejectChatRequest(id);
      setIncomingChatRequests(current => current.filter(item => item.id !== id));
      return rejected;
    } catch (failure) {
      if (failure instanceof SessionChangedError) throw failure;
      const code = failure instanceof ApiError ? failure.code : undefined;
      const status = failure instanceof ApiError ? failure.status : 0;
      const translated = mapChatRequestError(failure, "reject_request", localeRef.current);
      writeToast(translated);
      throw new ApiError(translated, status, code);
    }
  }, [chatRequestApi, writeToast]);
  const reconnectChat = useCallback(async () => {
    if (chatSocket.current) {
      void notificationSocket.current?.reconnect().catch(() => {});
      await chatSocket.current.reconnect();
      return;
    }
    await bootRealtimeRef.current?.();
  }, []);
  const sendMessage = useCallback((targetKey: string, text: string, metadata: { mediaUrl?: string } = {}) => perform(async () => {
    const selfId = api.getSession()?.accountId || "";
    const fpTarget = parseFanpageConversationId(targetKey);
    const isCustomer = fpTarget ? fpTarget.recipientId === selfId : true;
    let conversationId = targetKey;
    let ownIdentityId = selfId;
    if (fpTarget) {
      ownIdentityId = isCustomer ? selfId : fpTarget.fanpageId;
    } else {
      await ensureProfiles([targetKey]);
      const cachedConvId = peerConversationIds.current.get(targetKey);
      if (cachedConvId) {
        conversationId = cachedConvId;
        conversationIndex.current.set(conversationId, targetKey);
      } else {
        try {
          const conversation = await api.request<ConversationDto>("/api/chat/conversations", { method: "POST", body: { participantIds: [targetKey] } });
          conversationId = conversation.id;
          conversationIndex.current.set(conversationId, targetKey);
          peerConversationIds.current.set(targetKey, conversationId);
        } catch (failure) {
          if (failure instanceof SessionChangedError) throw failure;
          if (failure instanceof ApiError && failure.status === 403 && (failure.code === "CHAT_REQUEST_REQUIRED" || failure.code === "BLOCKED")) {
            const code = failure.code;
            setThreadLocks(current => ({ ...current, [targetKey]: code }));
            throw new ApiError(mapChatRequestError(failure, "send_message", localeRef.current), 403, code);
          }
          throw failure;
        }
      }
    }
    const isEn = localeRef.current === "en";
    const socket = chatSocket.current;
    if (!socket) {
      throw new ApiError(
        isEn
          ? "Chat is still connecting. Your draft is safe; please try again."
          : "Chat đang khởi tạo kết nối. Nội dung vẫn được giữ lại, hãy thử lại.",
        0,
      );
    }
    const connected = typeof socket.isConnected === "function" ? socket.isConnected() : true;
    const connecting = typeof socket.isConnecting === "function" ? socket.isConnecting() : false;
    if (!connected && !connecting) {
      throw new ApiError(
        isEn
          ? "Chat is disconnected. Your draft is safe; please try again once reconnected."
          : "Chat chưa kết nối. Nội dung vẫn được giữ lại, hãy thử lại khi kết nối lại.",
        0,
      );
    }
    await socket.connect();
    if (pendingSends.current.has(conversationId)) {
      throw new ApiError(
        isEn ? "Previous message is still being sent." : "Tin nhắn trước đang chờ xác nhận.",
        0,
      );
    }
    const trimmed = text.trim();
    const clientMessageId = globalThis.crypto?.randomUUID?.() ?? `cm-${Date.now()}-${++sendSeqRef.current}`;
    const optimisticBubble: Message = {
      id: clientMessageId,
      conversationId,
      senderId: ownIdentityId,
      text: trimmed || (metadata.mediaUrl ? (isEn ? "Attachment" : "Tệp đính kèm") : ""),
      own: true,
      pending: true,
      sentAt: new Date().toISOString(),
      ...(metadata.mediaUrl ? { mediaUrl: metadata.mediaUrl } : {}),
    };
    convTouchedAtRef.current.set(targetKey, ++convOpSeqRef.current);
    if (fpTarget && !isCustomer) {
      const fpId = fpTarget.fanpageId;
      setFanpageConversations(current => {
        const fpMap = current[fpId] || {};
        const chat = fpMap[targetKey] || { id: conversationId, participantId: fpTarget.recipientId, fanpageId: fpId, unread: 0, messages: [] };
        return { ...current, [fpId]: { ...fpMap, [targetKey]: { ...chat, messages: [...chat.messages, optimisticBubble] } } };
      });
    } else {
      setConversations(current => {
        const chat = current[targetKey] || {
          id: conversationId,
          participantId: fpTarget ? fpTarget.recipientId : targetKey,
          ...(fpTarget ? { fanpageId: fpTarget.fanpageId } : {}),
          unread: 0,
          messages: [],
        };
        return { ...current, [targetKey]: { ...chat, messages: [...chat.messages, optimisticBubble] } };
      });
    }
    try {
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          pendingSends.current.delete(conversationId);
          reject(
            new ApiError(
              isEn
                ? "Did not receive delivery confirmation. Check chat history before retrying."
                : "Chưa nhận được xác nhận gửi tin. Hãy kiểm tra lịch sử trước khi thử lại.",
              0,
            ),
          );
        }, 12_000);
        pendingSends.current.set(conversationId, { clientMessageId, ownIdentityId, text: trimmed, ...metadata, knownIds: new Set(knownMessageIds.current), resolve, reject, timeout });
        try {
          socket.send("/app/chat.send", { conversationId, content: trimmed, ...metadata, clientMessageId });
        } catch (failure) {
          clearTimeout(timeout);
          pendingSends.current.delete(conversationId);
          reject(failure);
        }
      });
    } catch (failure) {
      removeOptimisticMessage(targetKey, clientMessageId, fpTarget?.fanpageId, isCustomer);
      throw failure;
    }
  }, true), [perform, ensureProfiles, removeOptimisticMessage]);
  const sharePost = useCallback((id: string, recipients: string[], from: { x: number; y: number }) => perform(async () => {
    const link = `${window.location.origin}/post/${encodeURIComponent(id)}`; for (const recipient of [...new Set(recipients)]) await sendMessage(recipient, link); setShareFlight({ id: ++shareCounter.current, from }); return true;
  }, true), [perform, sendMessage]);
  const readNotifications = useCallback((ids: string[]) => perform(async () => { await Promise.all(ids.map(id => api.request(`/api/notifications/${encodeURIComponent(id)}/read`, { method: "PUT" }))); setNotifications(current => current.map(item => ids.includes(item.id) ? { ...item, unread: false } : item)); }), [perform]);
  useEffect(() => {
    void Promise.resolve().then(() => {
      api.restoreSession();
      const storedLocale = loadStoredLocale();
      localeRef.current = storedLocale;
      setLocaleState(storedLocale);
      if (typeof document !== "undefined") document.documentElement.lang = storedLocale;
      try {
        const storedTheme = localStorage.getItem("vibesocial.theme.mode");
        if (storedTheme === "dark" || storedTheme === "light") setThemeState(storedTheme);
      } catch { /* ignore private-browsing storage errors */ }
      setReady(true);
    });
  }, []);
  useEffect(() => {
    if (!ready) return;
    let active = true;
    const urls = objectURLs.current;
    void Promise.resolve().then(async () => {
      if (!active) return;
      profileCache.current.clear(); profilePending.current.clear(); profileLoadSeqRef.current.clear(); blockedRef.current.clear(); conversationIndex.current.clear(); peerConversationIds.current.clear(); convListSeqRef.current += 1; fanpageInboxSeqRef.current.clear(); openConvSeqRef.current.clear(); openConvAtRef.current.clear(); failedOpenKeys.current.clear(); convTouchedAtRef.current.clear(); listedConversationKeysRef.current.clear(); requestCache.current.clear();
      seenPostIdsRef.current.clear(); seenQueueRef.current.clear();
      if (seenFlushTimerRef.current) {
        clearTimeout(seenFlushTimerRef.current);
        seenFlushTimerRef.current = null;
      }
      fanpageProfileCache.current.clear(); fanpageProfilePending.current.clear(); loadedFanpageIdsRef.current.clear();
      fetchedPlaceIds.current.clear();
      if (partialRetryTimer.current) {
        clearTimeout(partialRetryTimer.current);
        partialRetryTimer.current = null;
      }
      partialRetryCount.current = 0;
      savedInFlightRef.current.clear();
      savedLoadSeqRef.current++;
      knownMessageIds.current.clear();
      uploadedFiles.current = new WeakMap();
      setPeople([emptySelf]); setPosts([]); setFeedIds([]); setConversations({}); setPlacesById({}); setPlaceRevisions({}); setReviewRatingRevisions({});
      setFriends([]); setRequests([]); setFollowing([]); updateSaved([]); setSavedSynced(false); setNotifications([]); setError(""); setLoading(false); setLoadStates({}); retryingRegions.current.clear();
      setIncomingChatRequests([]); setOutgoingChatRequests([]); setFanpageOutgoingChatRequests({}); setThreadLocks({}); setFanpageProfiles({}); setFanpageConversations({}); setChatConnectionState("disconnected");
      // Review Focus #5: Account A's blocks and relations must never survive into Account B.
      setBlocked([]); setFriendshipStatuses({}); setProfilePostIds({});
      writePreview(null); setDraftAccount(""); setPreferences({ audience: "Public", notifications: true });
      if (!session?.accountId) { setComposerDraft({ text: "", attachments: [], audience: null }); setMessageDrafts({}); return; }
      try {
        const raw = localStorage.getItem(`vibesocial.drafts.${session.accountId}`), stored = raw ? JSON.parse(raw) : {};
        setComposerDraft({ text: typeof stored.text === "string" ? stored.text : "", attachments: [], audience: typeof stored.audience === "string" ? normalizeAudiencePreference(stored.audience) : null });
        setMessageDrafts(stored.messages && typeof stored.messages === "object" ? Object.fromEntries(Object.entries(stored.messages).filter((entry): entry is [string, string] => typeof entry[1] === "string")) : {});
        if (stored.preferences && typeof stored.preferences.audience === "string") setPreferences({ audience: normalizeAudiencePreference(stored.preferences.audience), notifications: stored.preferences.notifications !== false });
        setThemeState(localStorage.getItem("vibesocial.theme.mode") === "light" ? "light" : "dark");
      } catch {
        setStorageError(
          localeRef.current === "en"
            ? "Could not read browser preferences. Your account data is unaffected."
            : "Không đọc được tùy chọn trình duyệt. Dữ liệu tài khoản không bị ảnh hưởng.",
        );
      }
      setDraftAccount(session.accountId);
      try { await refreshData(); } catch { /* Retry banner displays errors; failed authentication clears the session. */ }
    });
    return () => {
      active = false;
      if (partialRetryTimer.current) {
        clearTimeout(partialRetryTimer.current);
        partialRetryTimer.current = null;
      }
      urls.forEach((_, url) => URL.revokeObjectURL(url));
      urls.clear();
    };
    // Only account identity owns the data lifecycle; token rotation must preserve loaded data.
  }, [ready, session?.accountId, refreshData, updateSaved]);
  useEffect(() => {
    if (!ready || !session?.accountId) return;
    let active = true;
    let bootRetry: ReturnType<typeof setTimeout> | undefined;
    let booting: Promise<void> | null = null;
    let bootFailedOnce = false;
    let lastForcedRefreshAt = 0;
    const endpoint = (path: string) => {
      const base = process.env.NEXT_PUBLIC_WS_BASE_URL || api.baseUrl || window.location.origin, url = new URL(`${base.replace(/\/$/, "")}${path}/websocket`);
      url.protocol = url.protocol === "https:" || url.protocol === "wss:" ? "wss:" : "ws:"; return url.toString();
    };
    const prepareRealtimeAuth = async ({ attempt }: { attempt: number; hadConnected: boolean }) => {
      if (!active || !api.getSession()) throw new SessionChangedError();
      const shouldForce = attempt >= 2 && Date.now() - lastForcedRefreshAt >= 30_000;
      if (shouldForce) lastForcedRefreshAt = Date.now();
      await api.ensureFreshAccessToken({ minTtlMs: 60_000, force: shouldForce });
    };
    const boot = (): Promise<void> => {
      if (!active || chatSocket.current) return Promise.resolve();
      if (booting) return booting;
      clearTimeout(bootRetry);
      bootRetry = undefined;
      booting = api.request("/api/auth/me").then(() => {
        if (!active) return;
        bootFailedOnce = false;
        const chat = new StompConnection({
          url: () => endpoint("/ws"),
          accessToken: () => api.getSession()?.accessToken || "",
          beforeConnect: prepareRealtimeAuth,
          destination: "/user/queue/messages",
          subscriptions: [
            { id: "user-messages", destination: "/user/queue/messages", onMessage: data => { void receiveMessage(data as MessageDto).catch(() => {}); } },
            { id: "user-errors", destination: "/user/queue/errors", onMessage: data => { receiveChatError(data); } },
            { id: "user-chat-requests", destination: "/user/queue/chat-requests", onMessage: data => { receiveChatRequest(data); } },
            { id: "user-read-receipts", destination: "/user/queue/read-receipts", onMessage: data => { receiveReadReceipt(data); } },
          ],
          onStateChange: state => setChatConnectionState(state),
          onStatus: connected => {
            setChatConnected(connected);
            if (connected) {
              void loadConversations().catch(failure => { if (!(failure instanceof SessionChangedError)) writeToast("Đã nối lại chat. Chưa tải bù được lịch sử; hãy mở lại cuộc trò chuyện để thử lại."); });
              void refreshChatRequests().catch(() => {});
              for (const fpId of loadedFanpageIdsRef.current) {
                void loadFanpageInbox(fpId).catch(() => {});
              }
            }
            if (!connected) {
              pendingSends.current.forEach(pending => { clearTimeout(pending.timeout); pending.reject(new ApiError("Kết nối chat bị ngắt trước khi xác nhận. Nội dung vẫn được giữ lại.", 0)); });
              pendingSends.current.clear();
            }
          },
          onMessage: data => { void receiveMessage(data as MessageDto).catch(() => {}); },
          // AT-37: a remote block arrives as a STOMP ERROR frame and the socket closes immediately after,
          // so the reason has to be attached to every in-flight send before onStatus(false) overwrites it
          // with the generic disconnect copy. A real network drop never carries a reason.
          onError: message => {
            const translated = mapRelationshipError(message, "message", localeRef.current);
            writeToast(translated);
            const status = /block|blocked|chặn/i.test(message) ? 403 : 0;
            pendingSends.current.forEach(pending => { clearTimeout(pending.timeout); pending.reject(new ApiError(translated, status)); });
            pendingSends.current.clear();
          },
        });
        const notify = new StompConnection({
          url: () => endpoint("/ws-notifications"),
          accessToken: () => api.getSession()?.accessToken || "",
          beforeConnect: prepareRealtimeAuth,
          destination: "/user/queue/notifications",
          onMessage: data => {
            void refreshNotifications().catch(() => {});
            const type =
              data && typeof data === "object" && "type" in data && typeof (data as { type?: unknown }).type === "string"
                ? (data as { type: string }).type
                : "";
            if (
              type === "FRIEND_REQUEST" ||
              type === "FRIEND_REQUEST_ACCEPTED" ||
              type === "FRIEND_ACCEPTED" ||
              type === "FOLLOW"
            ) {
              void refreshSocialConnections().catch(() => {});
            } else if (type === "CHAT_REQUEST" || type === "CHAT_REQUEST_ACCEPTED") {
              void refreshChatRequests().catch(() => {});
            }
          },
        });
        chatSocket.current = chat; notificationSocket.current = notify; void chat.connect().catch(() => {}); void notify.connect().catch(() => {});
      }).catch(failure => {
        if (!active || !api.getSession()) return;
        if (!(failure instanceof SessionChangedError) && !bootFailedOnce) {
          bootFailedOnce = true;
          writeToast(
            localeRef.current === "en"
              ? "Realtime connection is temporarily unavailable. Retrying; your drafts are safe."
              : "Chưa kết nối được thời gian thực. Đang thử lại; bản nháp vẫn được giữ.",
          );
        }
        bootRetry = setTimeout(() => { void boot(); }, 5000);
      }).finally(() => {
        booting = null;
      });
      return booting;
    };
    bootRealtimeRef.current = boot;
    void boot();
    const onOnline = () => {
      if (!active || !api.getSession()) return;
      if (chatSocket.current) {
        void chatSocket.current.reconnect().catch(() => {});
        void notificationSocket.current?.reconnect().catch(() => {});
      } else {
        void boot();
      }
    };
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("online", onOnline);
    }
    const polling = setInterval(() => {
      if (!active || !api.getSession()) return;
      if (!notificationSocket.current?.isConnected()) {
        void refreshNotifications().catch(() => {});
      }
      if (!chatSocket.current?.isConnected()) {
        void loadConversations().catch(() => {});
        void refreshChatRequests().catch(() => {});
      }
    }, 15_000);
    const sends = pendingSends.current;
    return () => {
      active = false; bootRealtimeRef.current = null;
      if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
        window.removeEventListener("online", onOnline);
      }
      clearTimeout(bootRetry); clearInterval(polling); chatSocket.current?.disconnect(); notificationSocket.current?.disconnect(); chatSocket.current = null; notificationSocket.current = null;
      sends.forEach(pending => { clearTimeout(pending.timeout); pending.reject(new SessionChangedError()); }); sends.clear();
    };
    // Reconnect reads the latest token; do not restart sockets on token refresh.
  }, [ready, session?.accountId, receiveMessage, receiveChatError, receiveChatRequest, receiveReadReceipt, refreshNotifications, refreshSocialConnections, loadConversations, refreshChatRequests, loadFanpageInbox, writeToast]);
  useEffect(() => {
    if (!draftAccount || draftAccount !== session?.accountId) return;
    if (draftSaveTimerRef.current) {
      clearTimeout(draftSaveTimerRef.current);
      draftSaveTimerRef.current = null;
    }
    const payload = JSON.stringify({ text: composerDraft.text, audience: composerDraft.audience, messages: messageDrafts, preferences });
    draftSaveTimerRef.current = setTimeout(() => {
      draftSaveTimerRef.current = null;
      try { localStorage.setItem(`vibesocial.drafts.${draftAccount}`, payload); }
      catch { /* A failed draft save must never replace server data. */ }
    }, 300);
    return () => {
      if (draftSaveTimerRef.current) {
        clearTimeout(draftSaveTimerRef.current);
        draftSaveTimerRef.current = null;
      }
    };
  }, [draftAccount, session?.accountId, composerDraft.text, composerDraft.audience, messageDrafts, preferences]);
  useEffect(() => { postCache.current = { posts, feedIds, profilePostIds }; savedRef.current = saved; followingRef.current = following; }, [posts, feedIds, profilePostIds, saved, following]);
  useEffect(() => {
    if (!ready) return;
    const missingPlaceIds = [...new Set(
      posts
        .map(post => post.placeId)
        .filter((id): id is string => !!id && !fetchedPlaceIds.current.has(id)),
    )];
    if (!missingPlaceIds.length) return;
    missingPlaceIds.forEach(id => fetchedPlaceIds.current.add(id));
    const version = api.getVersion();
    void Promise.all(
      missingPlaceIds.map(async placeId => {
        try {
          await loadPlaceSummary(placeId, version);
        } catch {
          fetchedPlaceIds.current.delete(placeId);
        }
      }),
    );
  }, [ready, posts, loadPlaceSummary]);
  useEffect(() => {
    if (!themeHydrated.current) {
      themeHydrated.current = true;
      try {
        const stored = localStorage.getItem("vibesocial.theme.mode");
        if (stored === "light" && theme !== "light") return;
      } catch { /* ignore private-browsing storage errors */ }
    }
    document.documentElement.dataset.theme = theme;
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);
  useEffect(() => { localeRef.current = locale; document.documentElement.lang = locale; }, [locale]);
  useEffect(() => { if (!toastState.text) return; const timer = setTimeout(() => writeToast(""), 4200); return () => clearTimeout(timer); }, [toastState.id, toastState.text, writeToast]);
  const setPreview = useCallback((value: Preview | null) => { if (value) previewFocus.current = document.activeElement as HTMLElement; writePreview(value); }, []);
  const trackObjectURL = useCallback((url: string, blob: Blob) => { objectURLs.current.set(url, blob); }, []);
  const releaseObjectURL = useCallback((url: string) => { if (objectURLs.current.delete(url)) URL.revokeObjectURL(url); }, []);
  const clearShareFlight = useCallback((id?: number) => setShareFlight(current => id === undefined || current?.id === id ? null : current), []);
  const login = useCallback(async (email: string, password: string) => { await api.login(email, password); }, []);
  const register = useCallback(async (input: { email: string; password: string; fullName: string; phone: string }) => { await api.register(input); }, []);
  const logout = useCallback(async () => { await api.logout(); }, []);
  const enrichedPosts = useMemo(
    () =>
      posts.map(post => {
        if (!post.placeId || post.location) return post;
        const placeName = placesById[post.placeId]?.name;
        return placeName ? { ...post, location: placeName } : post;
      }),
    [posts, placesById],
  );
  const feedPosts = useMemo(
    () =>
      feedIds
        .map(id => enrichedPosts.find(post => post.id === id))
        .filter((post): post is Post => !!post),
    [feedIds, enrichedPosts],
  );
  const selfPerson = useMemo(
    () => people.find(person => person.id === session?.accountId) || emptySelf,
    [people, session?.accountId],
  );
  const resolvedLoading = loading || (!!session && !error && people[0].id !== session.accountId);
  const storageStatus =
    locale === "en"
      ? "Drafts & preferences stay in this browser; account and social data stay synced automatically."
      : "Bản nháp và tùy chọn được lưu trên trình duyệt; dữ liệu tài khoản được đồng bộ tự động.";
  return useMemo(() => ({
    session, ready, loading: resolvedLoading, error, loadStates, regionStatus, retryRegion, refreshData, login, register, logout,
    people, self: selfPerson,
    posts: enrichedPosts, feedPosts, placesById, placeRevisions, reviewRatingRevisions, hasMoreFeed, loadMoreFeed, conversations, friends, requests, following, saved, savedSynced, refreshSaved,
    blocked, friendshipStatuses, profilePostIds,
    notifications, preferences, setPreferences, theme, setTheme, locale, setLocale,
    preview, setPreview, previewFocus, composerDraft, setComposerDraft, messageDrafts, setMessageDrafts,
    storageStatus, storageError,
    toast, toastId, setToast, shareFlight, clearShareFlight, chatConnected, chatConnectionState,
    incomingChatRequests, outgoingChatRequests, fanpageOutgoingChatRequests, threadLocks, fanpageProfiles, fanpageConversations,
    refreshChatRequests, sendChatRequest, acceptChatRequest, rejectChatRequest, loadFanpageInbox, reconnectChat, ensureFanpageProfile,
    createPost, createTypedPost, upgradePostVisibility, openComposer, openComposerForPlace, composerSignal,
    editPost, editSharePost, editReviewPost, submitCommunityRating, refreshPlaceSummary, deletePost, addComment, loadComments, editComment, deleteComment, reactToPost, toggleSave, reportPost, reportTarget, markFeedSeen,
    loadPost, loadProfile, clearProfilePosts, searchPeople, ensureProfiles, updateProfile, updateAvatar, updateCover, toggleFollow, acceptFriend, declineFriend, cancelFriendRequest, requestFriend, removeFriend, blockUser, unblockUser,
    openConversation, sendMessage, sharePost, readNotifications,
    uploadMedia, trackObjectURL, releaseObjectURL,
  }), [
    session, ready, resolvedLoading, error, loadStates, regionStatus, retryRegion, refreshData, login, register, logout,
    people, selfPerson,
    enrichedPosts, feedPosts, placesById, placeRevisions, reviewRatingRevisions, hasMoreFeed, loadMoreFeed, conversations, friends, requests, following, saved, savedSynced, refreshSaved,
    blocked, friendshipStatuses, profilePostIds,
    notifications, preferences, theme, setTheme, locale, setLocale,
    preview, setPreview, composerDraft, messageDrafts,
    storageStatus, storageError,
    toast, toastId, setToast, shareFlight, clearShareFlight, chatConnected, chatConnectionState,
    incomingChatRequests, outgoingChatRequests, fanpageOutgoingChatRequests, threadLocks, fanpageProfiles, fanpageConversations,
    refreshChatRequests, sendChatRequest, acceptChatRequest, rejectChatRequest, loadFanpageInbox, reconnectChat, ensureFanpageProfile,
    createPost, createTypedPost, upgradePostVisibility, openComposer, openComposerForPlace, composerSignal,
    editPost, editSharePost, editReviewPost, submitCommunityRating, refreshPlaceSummary, deletePost, addComment, loadComments, editComment, deleteComment, reactToPost, toggleSave, reportPost, reportTarget, markFeedSeen,
    loadPost, loadProfile, clearProfilePosts, searchPeople, ensureProfiles, updateProfile, updateAvatar, updateCover, toggleFollow, acceptFriend, declineFriend, cancelFriendRequest, requestFriend, removeFriend, blockUser, unblockUser,
    openConversation, sendMessage, sharePost, readNotifications,
    uploadMedia, trackObjectURL, releaseObjectURL,
  ]);
}
type RawSocialState = ReturnType<typeof useSocialState>;
export type SocialContextValue = Omit<
  RawSocialState,
  | "clearProfilePosts"
  | "placesById"
  | "placeRevisions"
  | "openComposer"
  | "reviewRatingRevisions"
  | "refreshPlaceSummary"
  | "editSharePost"
  | "editReviewPost"
  | "submitCommunityRating"
  | "savedSynced"
  | "refreshSaved"
  | "toggleSave"
  | "toastId"
  | "reportTarget"
  | "markFeedSeen"
  | "ensureProfiles"
  | "incomingChatRequests"
  | "outgoingChatRequests"
  | "fanpageOutgoingChatRequests"
  | "chatConnectionState"
  | "threadLocks"
  | "fanpageProfiles"
  | "fanpageConversations"
  | "refreshChatRequests"
  | "sendChatRequest"
  | "acceptChatRequest"
  | "rejectChatRequest"
  | "loadFanpageInbox"
  | "reconnectChat"
  | "ensureFanpageProfile"
> & {
  clearProfilePosts?: RawSocialState["clearProfilePosts"];
  placesById?: RawSocialState["placesById"];
  placeRevisions?: RawSocialState["placeRevisions"];
  openComposer?: RawSocialState["openComposer"];
  reviewRatingRevisions?: RawSocialState["reviewRatingRevisions"];
  refreshPlaceSummary?: RawSocialState["refreshPlaceSummary"];
  editSharePost?: RawSocialState["editSharePost"];
  editReviewPost?: RawSocialState["editReviewPost"];
  submitCommunityRating?: RawSocialState["submitCommunityRating"];
  savedSynced?: RawSocialState["savedSynced"];
  refreshSaved?: RawSocialState["refreshSaved"];
  toggleSave: (id: string) => Promise<ToggleSaveResult | void>;
  toastId?: RawSocialState["toastId"];
  reportTarget?: RawSocialState["reportTarget"];
  markFeedSeen?: RawSocialState["markFeedSeen"];
  ensureProfiles?: RawSocialState["ensureProfiles"];
  incomingChatRequests?: RawSocialState["incomingChatRequests"];
  outgoingChatRequests?: RawSocialState["outgoingChatRequests"];
  fanpageOutgoingChatRequests?: RawSocialState["fanpageOutgoingChatRequests"];
  chatConnectionState?: RawSocialState["chatConnectionState"];
  threadLocks?: RawSocialState["threadLocks"];
  fanpageProfiles?: RawSocialState["fanpageProfiles"];
  fanpageConversations?: RawSocialState["fanpageConversations"];
  refreshChatRequests?: RawSocialState["refreshChatRequests"];
  sendChatRequest?: RawSocialState["sendChatRequest"];
  acceptChatRequest?: RawSocialState["acceptChatRequest"];
  rejectChatRequest?: RawSocialState["rejectChatRequest"];
  loadFanpageInbox?: RawSocialState["loadFanpageInbox"];
  reconnectChat?: RawSocialState["reconnectChat"];
  ensureFanpageProfile?: RawSocialState["ensureFanpageProfile"];
};
const SocialContext = createContext<SocialContextValue | null>(null);
export function SocialProvider({ children }: { children: ReactNode }) {
  const state = useSocialState();
  const pathname = usePathname() || "";
  const isAuthRoute = /^\/(login|register)(\/|$)/.test(pathname);
  return (
    <SocialContext.Provider value={state}>
      <MotionConfig reducedMotion="user">
        {state.ready ? (
          children
        ) : isAuthRoute ? (
          <div className="min-h-screen" style={{ backgroundColor: "var(--surface-canvas)" }} aria-busy="true" />
        ) : (
          <AppShellSkeleton />
        )}
      </MotionConfig>
    </SocialContext.Provider>
  );
}
export function useSocial() { const state = useContext(SocialContext); if (!state) throw new Error("SocialProvider missing"); return state; }
