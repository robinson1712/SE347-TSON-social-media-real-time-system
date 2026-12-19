"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { MotionConfig } from "motion/react";
import { api, ApiError, SessionChangedError, type Session } from "@/lib/api-client";
import { commentErrorMessage, commentTargetOwnerId, isOutcomeUnknown } from "@/lib/comment-submission";
import { normalizePostDto, toComment, toFeedPage, toMessage, toPerson, toPost } from "@/lib/adapters";
import { buildPlaceLinkedPost, buildSharePatch, buildVisibilityPatch, placeLinkedErrorMessage, type PlaceLinkedCreated, type PlaceTarget, type PostKind, type PostVisibility, type ReviewAttributeDraft } from "@/lib/place-post";
import { StompConnection } from "@/lib/realtime";
import { sanitizeUiError } from "@/lib/ui-error";
import { AppShellSkeleton } from "./ui/skeleton";
import { applyChatRequest, chatAccessFromError, chatRequestErrorMessage, emptyChatRequestBoxes, type ChatAccess, type ChatRequestBoxes, type ChatRequestView } from "@/lib/chat-requests";
import type { ChatSendErrorDto, CommentDto, ConversationDto, FanpageDto, FeedPageDto, FollowStatusDto, FriendshipDto, FriendshipStatusDto, MessageDto, NotificationDto, PageDto, PlaceDto, PlaceLinkedPostDto, PostDto, ProfileDto, SavedItemDto } from "@/lib/backend";
import type { Attachment, ComposerDraft, Conversation, Message, Person, Post, Preview } from "@/lib/types";
import { canViewPostByRelationship, isBlockedRelation, type RelationshipMap } from "@/lib/relationships";
import { applyConfirmedSavedState, extractSavedPostIds, hasNextSavedPage, isSavedAccessRevoked, isSavedOutcomeUnknown, reconcileSavedIds, savedActionErrorMessage } from "@/lib/saved-posts";

const FEED_PAGE_SIZE = 20;
const SAVED_PAGE_SIZE = 20;
/** A page can be empty after permission filtering while later pages still hold readable posts. */
const FEED_EMPTY_PAGE_SKIP_LIMIT = 5;

const emptySelf: Person = { id: "", name: "", avatar: "share_avatar_circle.png", bio: "", location: "" };
const subscribeSession = (listener: () => void) => api.subscribe(listener);
const sessionSnapshot = () => api.getSession();
const serverSessionSnapshot = () => null;
type NotificationView = { id: string; actorId?: string; name: string; href: string; text: string; detail: string; unread: boolean };
type PendingSend = { clientMessageId: string; text: string; mediaUrl?: string; knownIds: Set<string>; resolve: () => void; reject: (error: Error) => void; timeout: ReturnType<typeof setTimeout> };
const query = (values: Record<string, string | number>) => new URLSearchParams(Object.entries(values).map(([key, value]) => [key, String(value)])).toString();
const unique = <T extends { id: string }>(items: T[]) => [...new Map(items.map(item => [item.id, item])).values()];
const mergeMessages = (current: Message[], incoming: Message[]) => [...new Map([...current, ...incoming].map(message => [message.id || message, message])).values()]
  .sort((a, b) => new Date(a.sentAt || 0).getTime() - new Date(b.sentAt || 0).getTime());
async function pages<T extends { id: string }>(path: string): Promise<T[]> {
  const result: T[] = [];
  for (let page = 0; ; page++) {
    const data = await api.request<PageDto<T>>(`${path}${path.includes("?") ? "&" : "?"}page=${page}&size=50`);
    result.push(...data.content);
    if (data.last || !data.content.length || (data.totalPages !== undefined && page + 1 >= data.totalPages)) return unique(result);
  }
}
function useSocialState(session: Session | null) {
  const ready = true;
  const [loading, setLoading] = useState(false), [error, setError] = useState("");
  const [people, setPeople] = useState<Person[]>([emptySelf]), [posts, setPosts] = useState<Post[]>([]);
  const [feedIds, setFeedIds] = useState<string[]>([]), [hasMoreFeed, setHasMoreFeed] = useState(false);
  const feedPage = useRef(0), feedPending = useRef(false);
  const [conversations, setConversations] = useState<Record<string, Conversation>>({});
  const [friends, setFriends] = useState<string[]>([]), [requests, setRequests] = useState<string[]>([]), [following, setFollowing] = useState<string[]>([]);
  const [blocked, setBlocked] = useState<string[]>([]), [relationships, setRelationships] = useState<RelationshipMap>({});
  const [saved, setSavedState] = useState<string[]>([]);
  const [hasMoreSaved, setHasMoreSaved] = useState(false);
  const savedRef = useRef<string[]>([]);
  const savedPage = useRef(0);
  const savedPending = useRef(false);
  const setSaved = useCallback((next: string[] | ((current: string[]) => string[])) => {
    setSavedState(current => {
      const resolved = typeof next === "function" ? next(current) : next;
      savedRef.current = resolved;
      return resolved;
    });
  }, []);
  const [notifications, setNotifications] = useState<NotificationView[]>([]);
  const [preferences, setPreferences] = useState({ audience: "Public", notifications: true });
  const [theme, setTheme] = useState(() => {
    try { return localStorage.getItem("vibesocial_theme") === "dark" ? "dark" : "light"; }
    catch { return "light"; }
  });
  const [composerDraft, setComposerDraft] = useState<ComposerDraft>({ text: "", attachment: null, audience: null });
  const [messageDrafts, setMessageDrafts] = useState<Record<string, string>>({}), [draftAccount, setDraftAccount] = useState("");
  const [storageError, setStorageError] = useState("");
  const [toast, writeToast] = useState("");
  const [preview, writePreview] = useState<Preview | null>(null);
  const previewFocus = useRef<HTMLElement | null>(null);
  const [shareFlight, setShareFlight] = useState<{ id: number; from: { x: number; y: number } } | null>(null), shareCounter = useRef(0);
  const [chatConnected, setChatConnected] = useState(false);
  const profileCache = useRef(new Map<string, Person>()), profilePending = useRef(new Map<string, Promise<Person>>());
  const requestCache = useRef(new Map<string, FriendshipDto>());
  const conversationIndex = useRef(new Map<string, string>());
  // PB-35: PENDING chat requests, per-contact write access, and Fanpages that take part in a conversation.
  const [chatRequests, setChatRequests] = useState<ChatRequestBoxes>(emptyChatRequestBoxes);
  const [chatAccess, setChatAccess] = useState<Record<string, ChatAccess>>({});
  const [pageContacts, setPageContacts] = useState<Record<string, Person>>({});
  const pageCache = useRef(new Map<string, Person>()), fanpageConversations = useRef(new Map<string, string>());
  const knownMessageIds = useRef(new Set<string>());
  const chatSocket = useRef<StompConnection | null>(null), notificationSocket = useRef<StompConnection | null>(null);
  const pendingSends = useRef(new Map<string, PendingSend>()), objectURLs = useRef(new Map<string, Blob>());
  const uploadedFiles = useRef(new WeakMap<File, Map<string, Attachment>>());
  const placeInfos = useRef(new Map<string, Promise<{ name?: string; businessStatus?: string } | undefined>>());
  const createAttempt = useRef<{ signature: string; key: string } | null>(null);
  const visibilityAttempts = useRef(new Map<string, { signature: string; key: string }>());
  const editAttempts = useRef(new Map<string, { signature: string; key: string }>());
  const refreshPending = useRef<{ version: number; promise: Promise<void> } | null>(null);
  const setToast = useCallback((message: string, always = false) => { if (always || preferences.notifications) writeToast(message); }, [preferences.notifications]);
  const perform = useCallback(async <T,>(operation: () => Promise<T>) => {
    try { return await operation(); } catch (caught) {
      let failure = caught;
      // PB-50: a Place closed while this page held stale data — show why, never a fake success.
      if (failure instanceof ApiError && failure.code === "PLACE_CLOSED") {
        failure = new ApiError(placeLinkedErrorMessage(failure.code, failure.details) ?? failure.message, failure.status, failure.code, failure.fieldErrors, failure.details);
      }
      if (!(failure instanceof SessionChangedError)) writeToast(failure instanceof Error ? failure.message : "Thao tác thất bại.");
      throw failure;
    }
  }, []);
  const syncPeople = useCallback(() => {
    const id = api.getSession()?.accountId, list = [...profileCache.current.values()];
    setPeople([list.find(person => person.id === id) || emptySelf, ...list.filter(person => person.id !== id)]);
  }, []);
  const syncRelationship = useCallback(async (id: string) => {
    const version = api.getVersion(), selfId = api.getSession()?.accountId;
    if (!id || id === selfId) return;
    const [follow, relation] = await Promise.all([
      api.request<FollowStatusDto>(`/api/users/${encodeURIComponent(id)}/follow-status`),
      api.request<FriendshipStatusDto>(`/api/users/${encodeURIComponent(id)}/friendship-status`),
    ]);
    if (version !== api.getVersion()) throw new SessionChangedError();
    const blockedRelation = Boolean(relation.blocked);
    setFollowing(current => follow.following && !blockedRelation ? [...new Set([...current, id])] : current.filter(user => user !== id));
    setRelationships(current => ({ ...current, [id]: { status: relation.status, friendshipId: relation.friendshipId, blocked: blockedRelation } }));
    setFriends(current => relation.status === "FRIENDS" && !blockedRelation ? [...new Set([...current, id])] : current.filter(user => user !== id));
    if (relation.status === "PENDING_RECEIVED" && relation.friendshipId) {
      requestCache.current.set(id, { id: relation.friendshipId, requesterId: id, addresseeId: selfId || "", status: "PENDING" });
      setRequests(current => [...new Set([...current, id])]);
    } else {
      requestCache.current.delete(id);
      setRequests(current => current.filter(user => user !== id));
    }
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
  const placeInfo = useCallback((id: string) => {
    let pending = placeInfos.current.get(id);
    if (!pending) {
      pending = api.request<PlaceDto>(`/api/places/${encodeURIComponent(id)}`, { retryRateLimit: true }).then(
        place => ({ name: place.name, businessStatus: place.businessStatus }),
        failure => {
          placeInfos.current.delete(id); if (failure instanceof SessionChangedError) throw failure; return undefined;
        },
      );
      placeInfos.current.set(id, pending);
    }
    return pending;
  }, []);
  const hydratePosts = useCallback(async (input: (PostDto | PlaceLinkedPostDto)[]) => {
    const data = unique(input.map(normalizePostDto));
    const version = api.getVersion(), selfId = api.getSession()?.accountId || "";
    const profileIds = data
      .filter(post => post.accessMode !== "ANONYMOUS_READ_ONLY" && post.permissions?.canViewAuthor !== false && post.authorId)
      .map(post => post.authorId);
    const profiles = await ensureProfiles(profileIds);
    const mapped = await Promise.all(data.map(async dto => {
      const post = toPost(dto, profiles, selfId);
      const skipReactionLookup = dto.accessMode === "ANONYMOUS_READ_ONLY" || dto.accessMode === "OWNER_STATE";
      if (!skipReactionLookup) {
        try { const reaction = await api.request<{ type: string } | undefined>(`/api/reactions/me?${query({ targetType: "POST", targetId: dto.id })}`); post.reaction = reaction?.type.toLowerCase(); }
        catch (failure) { if (failure instanceof SessionChangedError) throw failure; }
      }
      if (dto.placeId) {
        const info = await placeInfo(dto.placeId);
        if (info?.name) post.location = info.name;
        if (info?.businessStatus) post.placeBusinessStatus = info.businessStatus;
      }
      return post;
    }));
    if (version !== api.getVersion()) throw new SessionChangedError();
    setPosts(current => { const next = new Map(current.map(post => [post.id, post])); for (const post of mapped) next.set(post.id, { ...post, comments: next.get(post.id)?.comments || [] }); return [...next.values()]; });
    return mapped;
  }, [ensureProfiles, placeInfo]);
  const loadComments = useCallback((postId: string) => perform(async () => {
    const all = unique(await pages<CommentDto>(`/api/comments?${query({ targetType: "POST", targetId: postId })}`));
    let level = [...all];
    while (level.length) {
      const replies = unique((await Promise.all(level.map(comment => pages<CommentDto>(`/api/comments/${encodeURIComponent(comment.id)}/replies`)))).flat());
      const seen = new Set(all.map(comment => comment.id));
      level = replies.filter(comment => !seen.has(comment.id));
      all.push(...level);
    }
    const deduped = unique(all);
    const profiles = await ensureProfiles(deduped.map(comment => comment.authorId)), comments = deduped.map(comment => toComment(comment, profiles));
    setPosts(current => current.map(post => post.id === postId ? { ...post, comments, commentCount: comments.length } : post));
  }), [perform, ensureProfiles]);
  const loadPost = useCallback((id: string) => perform(async () => {
    try {
      const post = await api.request<PostDto | PlaceLinkedPostDto>(`/api/posts/${encodeURIComponent(id)}`, { retryRateLimit: true });
      await hydratePosts([post]);
    } catch (failure) {
      if (failure instanceof ApiError && (failure.status === 403 || failure.status === 404)) {
        setPosts(current => current.filter(post => post.id !== id));
        setSaved(current => applyConfirmedSavedState(current, id, false));
      }
      throw failure;
    }
  }), [perform, hydratePosts, setSaved]);
  const fetchSavedPage = useCallback(async (page: number) => {
    const version = api.getVersion();
    const response = await api.request<PageDto<SavedItemDto>>(`/api/saved/mine?${query({ page, size: SAVED_PAGE_SIZE })}`);
    if (version !== api.getVersion()) throw new SessionChangedError();
    const hasNext = hasNextSavedPage(response, page);
    const orderedIds = extractSavedPostIds(response.content || []);
    if (!orderedIds.length) {
      return { ids: [] as string[], revokedIds: [] as string[], hydrated: [] as Post[], hasNext };
    }
    const fetched: PostDto[] = [];
    for (let index = 0; index < orderedIds.length; index += 50) {
      const chunk = orderedIds.slice(index, index + 50);
      fetched.push(...await api.request<PostDto[]>(`/api/posts/batch?${query({ ids: chunk.join(",") })}`));
    }
    if (version !== api.getVersion()) throw new SessionChangedError();
    const hydrated = await hydratePosts(fetched);
    const readableIds = reconcileSavedIds(orderedIds, hydrated);
    const readableSet = new Set(readableIds);
    const revokedIds = orderedIds.filter(id => !readableSet.has(id));
    return { ids: readableIds, revokedIds, hydrated, hasNext };
  }, [hydratePosts]);
  const loadSavedPosts = useCallback(async () => {
    const { ids, revokedIds, hydrated, hasNext } = await fetchSavedPage(0);
    if (revokedIds.length) {
      const revokedSet = new Set(revokedIds);
      setPosts(current => current.filter(post => !revokedSet.has(post.id)));
    }
    savedPage.current = 0;
    setHasMoreSaved(hasNext);
    setSaved(ids);
    return hydrated;
  }, [fetchSavedPage, setSaved]);
  const loadMoreSavedPosts = useCallback(async () => {
    if (savedPending.current || !hasMoreSaved) return [] as Post[];
    savedPending.current = true;
    try {
      const nextPage = savedPage.current + 1;
      const { ids, revokedIds, hydrated, hasNext } = await fetchSavedPage(nextPage);
      if (revokedIds.length) {
        const revokedSet = new Set(revokedIds);
        setPosts(current => current.filter(post => !revokedSet.has(post.id)));
      }
      savedPage.current = nextPage;
      setHasMoreSaved(hasNext);
      setSaved(current => [...new Set([...current, ...ids])]);
      return hydrated;
    } finally {
      savedPending.current = false;
    }
  }, [fetchSavedPage, hasMoreSaved, setSaved]);
  const loadProfile = useCallback((id: string) => perform(async () => {
    const version = api.getVersion(), selfId = api.getSession()?.accountId;
    const isOwn = !!selfId && id === selfId;
    let profile: ProfileDto;
    try {
      profile = await api.request<ProfileDto>(isOwn ? "/api/users/me" : `/api/users/${encodeURIComponent(id)}`);
    } catch (failure) {
      if (failure instanceof ApiError && (failure.status === 403 || failure.status === 404) && !isOwn) {
        profileCache.current.delete(id);
        syncPeople();
        setFollowing(current => current.filter(user => user !== id));
        if (failure.status === 403) {
          setPosts(current => current.filter(post => post.authorId !== id));
        }
      }
      throw failure;
    }
    const authored = await pages<PostDto>(`/api/posts/author/${encodeURIComponent(id)}`);
    if (version !== api.getVersion()) throw new SessionChangedError();
    profileCache.current.set(id, toPerson(profile)); syncPeople();
    const mapped = await hydratePosts(authored);
    const visibleIds = new Set(mapped.map(post => post.id));
    setPosts(current => current.filter(post => post.authorId !== id || visibleIds.has(post.id)));
    if (!isOwn) {
      const follow = await api.request<{ following: boolean }>(`/api/users/${encodeURIComponent(id)}/follow-status`);
      setFollowing(current => follow.following ? [...new Set([...current, id])] : current.filter(user => user !== id));
    }
  }), [perform, syncPeople, hydratePosts]);
  const searchPeople = useCallback((text: string) => perform(async () => {
    if (!text.trim()) return;
    const result = await api.request<PageDto<ProfileDto>>(`/api/users/search?${query({ q: text.trim(), page: 0, size: 50 })}`);
    result.content.forEach(profile => profileCache.current.set(profile.id, toPerson(profile))); syncPeople();
    const selfId = api.getSession()?.accountId;
    await Promise.allSettled(result.content.filter(profile => profile.id !== selfId).map(profile => syncRelationship(profile.id)));
  }), [perform, syncPeople, syncRelationship]);
  const renderNotifications = useCallback(async (input: NotificationDto[]) => {
    const data = unique(input);
    await ensureProfiles(data.map(item => item.actorId));
    setNotifications(data.map(item => {
      const other = item.targetId ? conversationIndex.current.get(item.targetId) : undefined;
      const href = item.type === "FRIEND_REQUEST" ? "/friends/requests" : item.type === "MESSAGE" ? other ? `/messages/${encodeURIComponent(other)}` : "/messages"
        : item.type === "CHAT_REQUEST" ? item.targetId ? `/messages/requests/${encodeURIComponent(item.targetId)}` : "/messages"
        : item.type === "CHAT_REQUEST_ACCEPTED" ? item.targetId && conversationIndex.current.get(item.targetId) ? `/messages/${encodeURIComponent(conversationIndex.current.get(item.targetId)!)}` : "/messages"
        : item.targetType === "POST" ? `/post/${encodeURIComponent(item.targetId || "")}`
        : item.targetType === "PLACE" && item.targetId ? `/places/${encodeURIComponent(item.targetId)}`
        : item.targetType === "USER" ? `/profile/${encodeURIComponent(item.actorId || item.targetId || "")}` : "/notifications";
      return { id: item.id, actorId: item.actorId, name: profileCache.current.get(item.actorId || "")?.name || "Thông báo", href, text: item.message || item.type, detail: new Date(item.createdAt).toLocaleString("vi"), unread: !item.read };
    }));
  }, [ensureProfiles]);
  const refreshNotifications = useCallback(async () => { await renderNotifications(await pages<NotificationDto>("/api/notifications/me")); }, [renderNotifications]);
  /** A Fanpage is shown by its public name and avatar; a lookup failure falls back to a neutral label. */
  const ensurePages = useCallback(async (ids: string[]) => {
    await Promise.all([...new Set(ids)].filter(id => !pageCache.current.has(id)).map(async id => {
      try {
        const page = await api.request<FanpageDto>(`/api/pages/${encodeURIComponent(id)}`);
        pageCache.current.set(id, { id, name: page.name || "Fanpage", avatar: page.avatarUrl || "share_avatar_circle.png", bio: page.description || "", location: "" });
      } catch (failure) {
        if (failure instanceof SessionChangedError) throw failure;
        pageCache.current.set(id, { id, name: "Fanpage", avatar: "share_avatar_circle.png", bio: "", location: "" });
      }
    }));
    setPageContacts(Object.fromEntries(pageCache.current));
  }, []);
  const loadChatRequests = useCallback(async () => {
    const version = api.getVersion();
    const [incoming, outgoing] = await Promise.all([
      api.request<ChatRequestView[]>("/api/chat/requests?box=incoming"),
      api.request<ChatRequestView[]>("/api/chat/requests?box=outgoing"),
    ]);
    await Promise.all([
      ensureProfiles([...incoming.map(item => item.fanpageId ? undefined : item.senderId || undefined), ...outgoing.map(item => item.recipientId)]),
      ensurePages(incoming.flatMap(item => item.fanpageId ? [item.fanpageId] : [])),
    ]);
    if (version !== api.getVersion()) throw new SessionChangedError();
    const selfId = api.getSession()?.accountId || "";
    setChatRequests([...incoming, ...outgoing].reduce((boxes, item) => applyChatRequest(boxes, item, selfId), emptyChatRequestBoxes));
  }, [ensureProfiles, ensurePages]);
  const loadConversations = useCallback(async () => {
    const selfId = api.getSession()?.accountId || "", data = await api.request<ConversationDto[]>("/api/chat/conversations"), chats = data.filter(item => item.type === "PRIVATE");
    await ensureProfiles(chats.flatMap(item => item.fanpageId ? item.participantIds.filter(id => id !== item.fanpageId) : item.participantIds));
    await ensurePages(chats.flatMap(item => item.fanpageId ? [item.fanpageId] : []));
    const entries = await Promise.all(chats.map(async item => {
      const other = item.participantIds.find(id => id !== selfId)!;
      if (item.fanpageId && other === item.fanpageId) fanpageConversations.current.set(other, item.id);
      const data = await pages<MessageDto>(`/api/chat/conversations/${encodeURIComponent(item.id)}/messages`);
      const reading = window.location.pathname === `/messages/${encodeURIComponent(other)}`;
      if (reading) await api.request(`/api/chat/conversations/${encodeURIComponent(item.id)}/read`, { method: "POST" });
      data.forEach(message => knownMessageIds.current.add(message.id));
      conversationIndex.current.set(item.id, other);
      return [other, { id: item.id, participantId: other, unread: reading ? 0 : data.filter(message => message.senderId !== selfId && !message.readBy?.includes(selfId)).length, messages: data.slice().reverse().map(message => toMessage(message, selfId)) }] as const;
    }));
    setConversations(current => {
      const next = { ...current };
      for (const [other, snapshot] of entries) {
        const live = current[other]?.messages || [], ids = new Set(snapshot.messages.map(message => message.id));
        const reading = window.location.pathname === `/messages/${encodeURIComponent(other)}`;
        next[other] = { ...snapshot, messages: mergeMessages(live, snapshot.messages), unread: reading ? 0 : snapshot.unread + live.filter(message => !message.own && !ids.has(message.id)).length };
      }
      return next;
    });
  }, [ensureProfiles, ensurePages]);
  const refreshData = useCallback(async () => {
    if (!api.getSession()) return;
    const version = api.getVersion(); if (refreshPending.current?.version === version) return refreshPending.current.promise;
    const promise = (async () => {
      setLoading(true); setError("");
      try {
        const result = await Promise.allSettled([
          api.request<ProfileDto>("/api/users/me", { retryRateLimit: true }), api.request<FeedPageDto | PostDto[]>(`/api/feed/me?page=0&size=${FEED_PAGE_SIZE}`), pages<ProfileDto>("/api/users/me/friends"), pages<FriendshipDto>("/api/users/me/friend-requests"),
          api.request<{ profile: ProfileDto }[]>("/api/users/me/suggestions?limit=20"), api.request<PageDto<SavedItemDto>>(`/api/saved/mine?page=0&size=${SAVED_PAGE_SIZE}`), pages<ProfileDto>("/api/users/me/blocked"),
          pages<ProfileDto>("/api/users/me/following"),
          pages<FriendshipDto>("/api/users/me/friend-requests/sent"),
        ] as const);
        if (version !== api.getVersion()) throw new SessionChangedError();
        if (result[0].status === "rejected") throw result[0].reason;
        const value = <T,>(entry: PromiseSettledResult<T>, fallback: T): T => entry.status === "fulfilled" ? entry.value : fallback;
        const self = toPerson(result[0].value); profileCache.current.set(self.id, self);
        const friendProfiles = value(result[2], []), incoming = value(result[3], []), blockedProfiles = value(result[6], []);
        const followingLoaded = result[7].status === "fulfilled";
        const followingProfiles = value(result[7], []);
        const sentLoaded = result[8].status === "fulfilled";
        const outgoingRequests = value(result[8], []);
        const suggestionProfiles = value(result[4], []).map(item => item.profile);
        [...friendProfiles, ...blockedProfiles, ...suggestionProfiles, ...followingProfiles].forEach(profile => profileCache.current.set(profile.id, toPerson(profile)));
        requestCache.current = new Map(incoming.map(item => [item.requesterId, item]));
        const blockedIds = [...new Set(blockedProfiles.map(profile => profile.id))];
        const activeFollowing = followingProfiles.filter(profile => profile.id !== self.id && !blockedIds.includes(profile.id));
        const activeOutgoing = outgoingRequests.filter(item => item.addresseeId && !blockedIds.includes(item.addresseeId));
        setBlocked(blockedIds);
        setFriends([...new Set(friendProfiles.map(profile => profile.id).filter(id => !blockedIds.includes(id)))]);
        setRequests([...new Set(incoming.map(item => item.requesterId).filter(id => !blockedIds.includes(id)))]);
        if (followingLoaded) {
          setFollowing([...new Set(activeFollowing.map(profile => profile.id))]);
        }
        setRelationships(current => {
          const next: RelationshipMap = { ...current };
          for (const profile of friendProfiles) next[profile.id] = { status: "FRIENDS", friendshipId: next[profile.id]?.friendshipId ?? null, blocked: false };
          for (const item of incoming) next[item.requesterId] = { status: "PENDING_RECEIVED", friendshipId: item.id, blocked: false };
          if (sentLoaded) {
            for (const item of activeOutgoing) next[item.addresseeId] = { status: "PENDING_SENT", friendshipId: item.id, blocked: false };
          }
          for (const profile of blockedProfiles) next[profile.id] = { status: "NONE", friendshipId: null, blocked: true };
          return next;
        });
        await ensureProfiles([...incoming.map(item => item.requesterId), ...activeOutgoing.map(item => item.addresseeId)]);
        const feed = toFeedPage(value(result[1], []), FEED_PAGE_SIZE); await hydratePosts(feed.items); setFeedIds([...new Set(feed.items.map(post => post.id))]); feedPage.current = 0; setHasMoreFeed(feed.hasNext);
        if (result[5].status === "fulfilled") {
          const savedResponse = result[5].value;
          const orderedSavedIds = extractSavedPostIds(savedResponse.content || []);
          savedPage.current = 0;
          setHasMoreSaved(hasNextSavedPage(savedResponse, 0));
          if (!orderedSavedIds.length) {
            setSaved([]);
          } else {
            const fetchedSaved: PostDto[] = [];
            for (let index = 0; index < orderedSavedIds.length; index += 50) {
              const chunk = orderedSavedIds.slice(index, index + 50);
              fetchedSaved.push(...await api.request<PostDto[]>(`/api/posts/batch?${query({ ids: chunk.join(",") })}`));
            }
            const hydratedSaved = await hydratePosts(fetchedSaved);
            setSaved(reconcileSavedIds(orderedSavedIds, hydratedSaved));
          }
        }
        const bootRelTargets = [...new Set([...friendProfiles, ...suggestionProfiles].map(profile => profile.id))]
          .filter(id => id !== self.id && !blockedIds.includes(id))
          .slice(0, 3);
        const extra = await Promise.allSettled([refreshNotifications(), loadConversations(), loadChatRequests(),
          ...bootRelTargets.map(id => syncRelationship(id)),
        ]);
        if (version !== api.getVersion()) throw new SessionChangedError();
        if (result[1].status === "rejected") {
          setError("Không thể tải bảng tin lúc này. Bấm thử lại để cập nhật.");
        } else {
          void extra;
        }
      } catch (failure) { if (version === api.getVersion()) setError(sanitizeUiError(failure, "Không thể tải dữ liệu lúc này. Vui lòng thử lại.")); throw failure; }
      finally { if (version === api.getVersion()) setLoading(false); if (refreshPending.current?.version === version) refreshPending.current = null; }
    })(); refreshPending.current = { version, promise }; return promise;
  }, [ensureProfiles, hydratePosts, refreshNotifications, loadConversations, loadChatRequests, syncRelationship, setSaved]);
  const loadMoreFeed = useCallback(() => perform(async () => {
    if (feedPending.current) return;
    feedPending.current = true;
    try {
      let next = feedPage.current, data: { items: PostDto[]; hasNext: boolean } = { items: [], hasNext: true };
      for (let attempt = 0; attempt < FEED_EMPTY_PAGE_SKIP_LIMIT && data.items.length === 0 && data.hasNext; attempt++) {
        next += 1;
        data = toFeedPage(await api.request<FeedPageDto | PostDto[]>(`/api/feed/me?page=${next}&size=${FEED_PAGE_SIZE}`), FEED_PAGE_SIZE);
      }
      const items = data.items;
      await hydratePosts(items); setFeedIds(current => [...new Set([...current, ...items.map(post => post.id)])]); feedPage.current = next; setHasMoreFeed(data.hasNext);
    } finally { feedPending.current = false; }
  }), [perform, hydratePosts]);
  const uploadMedia = useCallback((file: File, purpose: string) => perform(async (): Promise<Attachment> => {
    const previous = uploadedFiles.current.get(file)?.get(purpose);
    if (previous) return previous;
    const image = ["image/jpeg", "image/png", "image/gif", "image/webp"].includes(file.type), video = ["video/mp4", "video/webm", "video/quicktime"].includes(file.type);
    if (file.size >= 50 * 1024 * 1024 - 65536) throw new ApiError("Tệp phải nhỏ hơn 50 MB để gửi multipart.", 0);
    if (purpose !== "CHAT" && !image && !video) throw new ApiError("Mục này chỉ nhận ảnh JPEG/PNG/GIF/WebP hoặc video MP4/WebM/MOV.", 0);
    const body = new FormData(); body.append("file", file); body.append("purpose", purpose);
    const uploaded = await api.request<{ id: string; url: string }>("/api/media/upload", { method: "POST", body });
    const attachment: Attachment = { id: uploaded.id, url: uploaded.url, name: file.name, type: image ? "image" : video ? "video" : "document" };
    const cached = uploadedFiles.current.get(file) || new Map<string, Attachment>();
    cached.set(purpose, attachment); uploadedFiles.current.set(file, cached);
    return attachment;
  }), [perform]);
  /** PB-16 / PB-17: every new Post is a SHARE/REVIEW linked to one Place or one of the author's pending Proposals. */
  const createPost = useCallback((input: { text: string; attachment: Attachment | null; audience?: string; postType: PostKind; target?: PlaceTarget; score?: number; attributes?: ReviewAttributeDraft[] }) => perform(async () => {
    const attachment = input.attachment?.file ? await uploadMedia(input.attachment.file, "POST") : input.attachment;
    if (attachment && (!attachment.id || attachment.url.startsWith("blob:"))) throw new ApiError("Tệp chưa được upload lên server.", 0);
    const body = buildPlaceLinkedPost({ ...input, mediaIds: attachment?.id ? [attachment.id] : [] });
    // A retry of the same draft reuses its key so a lost response can never create a second Post.
    const signature = JSON.stringify(body);
    if (createAttempt.current?.signature !== signature) createAttempt.current = { signature, key: crypto.randomUUID() };
    let created: PlaceLinkedCreated;
    try {
      created = await api.request<PlaceLinkedCreated>("/api/posts", { method: "POST", headers: { "Idempotency-Key": createAttempt.current.key }, body });
    } catch (failure) {
      if (failure instanceof ApiError) {
        if (failure.code === "IDEMPOTENCY_KEY_REUSED") createAttempt.current = null;
        const message = placeLinkedErrorMessage(failure.code, failure.details, failure.status, failure.fieldErrors);
        if (message) throw new ApiError(message, failure.status, failure.code, failure.fieldErrors, failure.details);
      }
      throw failure;
    }
    // POST succeeded (201): clear idempotency state immediately so a follow-up read failure cannot invite duplicates.
    createAttempt.current = null;
    // Pending-place Posts are owner-only and stay out of the feed until the Proposal is approved (AC3).
    if (created.publishStatus !== "PUBLISHED") { return { pending: true as const, postId: created.postId, publishStatus: created.publishStatus }; }
    try {
      const dto = await api.request<PlaceLinkedPostDto>(`/api/posts/${encodeURIComponent(created.postId)}`);
      const mergedDto = dto.version === undefined && created.version !== undefined ? { ...dto, version: created.version } : dto;
      const [post] = await hydratePosts([mergedDto]); setFeedIds(current => [post.id, ...current.filter(id => id !== post.id)]);
      return { pending: false as const, post };
    } catch (syncError) {
      if (syncError instanceof SessionChangedError) throw syncError;
      return { pending: false as const, postId: created.postId, syncWarning: true as const };
    }
  }), [perform, uploadMedia, hydratePosts]);
  /** PB-17 AC5: one-way FRIENDS -> PUBLIC visibility change via PATCH /api/posts/{id}/visibility. */
  const updatePostVisibility = useCallback((id: string, visibility: PostVisibility, expectedVersion?: number) => perform(async () => {
    let version = expectedVersion;
    if (!Number.isInteger(version) || (version ?? 0) < 1) {
      const current = await api.request<PlaceLinkedPostDto>(`/api/posts/${encodeURIComponent(id)}`);
      version = typeof current.version === "number" && Number.isInteger(current.version) && current.version >= 1 ? current.version : 1;
    }
    const body = buildVisibilityPatch(visibility, version!);
    const signature = JSON.stringify(body);
    let attempt = visibilityAttempts.current.get(id);
    if (attempt?.signature !== signature) {
      attempt = { signature, key: crypto.randomUUID() };
      visibilityAttempts.current.set(id, attempt);
    }
    let updated: PlaceLinkedPostDto;
    try {
      updated = await api.request<PlaceLinkedPostDto>(`/api/posts/${encodeURIComponent(id)}/visibility`, {
        method: "PATCH",
        headers: { "Idempotency-Key": attempt.key },
        body,
      });
    } catch (failure) {
      if (failure instanceof ApiError) {
        if (failure.code === "CONCURRENT_MODIFICATION" || failure.code === "IDEMPOTENCY_KEY_REUSED") {
          visibilityAttempts.current.delete(id);
        }
        const message = placeLinkedErrorMessage(failure.code, failure.details, failure.status, failure.fieldErrors);
        if (message) throw new ApiError(message, failure.status, failure.code, failure.fieldErrors, failure.details);
      }
      throw failure;
    }
    visibilityAttempts.current.delete(id);
    const [post] = await hydratePosts([updated]);
    return post;
  }), [perform, hydratePosts]);
  const editPost = useCallback((id: string, text: string, target?: { postType?: "SHARE" | "REVIEW" | "PROMOTION"; version?: number }) => perform(async () => {
    if (target?.postType === "SHARE" || target?.postType === "REVIEW") {
      // PB-53 / PB-22: typed PATCH with the version this card loaded; a retry of the same save reuses its key.
      const body = buildSharePatch(text, target.version ?? 1);
      const path = target.postType === "SHARE" ? "shares" : "reviews", signature = `${path}:${id}:${JSON.stringify(body)}`;
      let attempt = editAttempts.current.get(id);
      if (attempt?.signature !== signature) { attempt = { signature, key: crypto.randomUUID() }; editAttempts.current.set(id, attempt); }
      try {
        await api.request(`/api/${path}/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "Idempotency-Key": attempt.key }, body });
      } catch (failure) {
        if (failure instanceof ApiError) {
          if (failure.code !== undefined) editAttempts.current.delete(id);
          const message = placeLinkedErrorMessage(failure.code, failure.details, failure.status, failure.fieldErrors);
          if (message) throw new ApiError(message, failure.status, failure.code, failure.fieldErrors, failure.details);
        }
        throw failure;
      }
      editAttempts.current.delete(id);
      await hydratePosts([await api.request<PlaceLinkedPostDto>(`/api/posts/${encodeURIComponent(id)}`)]);
      return true;
    }
    const dto = await api.request<PostDto>(`/api/posts/${encodeURIComponent(id)}`, { method: "PUT", body: { content: text.trim() } }); await hydratePosts([dto]); return true;
  }), [perform, hydratePosts]);
  const deletePost = useCallback((id: string) => perform(async () => {
    await api.request(`/api/posts/${encodeURIComponent(id)}`, { method: "DELETE" });
    setPosts(current => current.filter(post => post.id !== id)); setFeedIds(current => current.filter(post => post !== id)); setSaved(current => current.filter(post => post !== id));
  }), [perform, setSaved]);
  const addComment = useCallback(async (postId: string, text: string, parentId?: string) => {
    const content = text.trim();
    // SHARE/REVIEW reads carry the owner as author.id, legacy posts as authorId; the backend
    // resolves the owner itself, so the request stays valid either way.
    const targetOwnerId = commentTargetOwnerId(await perform(() => api.request<PostDto | PlaceLinkedPostDto>(`/api/posts/${encodeURIComponent(postId)}`)));
    let dto: CommentDto;
    try {
      dto = await api.request<CommentDto>("/api/comments", { method: "POST", body: { targetType: "POST", targetId: postId, targetOwnerId, content, parentCommentId: parentId } });
    } catch (failure) {
      if (failure instanceof SessionChangedError) throw failure;
      // PB-64 AC6: never report success or resend the POST; when the outcome is unknown,
      // reload the list so the user sees what the backend actually stored.
      if (isOutcomeUnknown(failure)) await loadComments(postId).catch(() => undefined);
      const message = commentErrorMessage(failure); writeToast(message);
      throw new ApiError(message, failure instanceof ApiError ? failure.status : 0, failure instanceof ApiError ? failure.code : undefined);
    }
    const comment = toComment(dto, [...profileCache.current.values()]);
    setPosts(current => current.map(item => item.id === postId ? { ...item, comments: unique([...item.comments, comment]), commentCount: (item.commentCount ?? item.comments.length) + 1 } : item));
    // The POST is confirmed. A failed synchronization must not invite a duplicate POST.
    void loadComments(postId).catch(failure => { if (!(failure instanceof SessionChangedError)) writeToast("Đã lưu bình luận. Chưa tải lại được danh sách từ backend."); });
  }, [perform, loadComments]);
  const editComment = useCallback((postId: string, commentId: string, text: string) => perform(async () => {
    const dto = await api.request<CommentDto>(`/api/comments/${encodeURIComponent(commentId)}`, { method: "PUT", body: { content: text.trim() } });
    const comment = toComment(dto, [...profileCache.current.values()]);
    setPosts(current => current.map(item => item.id === postId ? { ...item, comments: item.comments.map(existing => existing.id === commentId ? comment : existing) } : item));
    return true;
  }), [perform]);
  const deleteComment = useCallback((postId: string, commentId: string) => perform(async () => {
    await api.request(`/api/comments/${encodeURIComponent(commentId)}`, { method: "DELETE" });
    setPosts(current => current.map(post => post.id === postId ? { ...post, comments: post.comments.filter(comment => comment.id !== commentId) } : post));
  }), [perform]);
  const reactToPost = useCallback((id: string, reaction: string) => perform(async () => {
    const target = query({ targetType: "POST", targetId: id }), current = await api.request<{ type: string } | undefined>(`/api/reactions/me?${target}`), remove = current?.type === reaction.toUpperCase();
    await api.request(`/api/reactions${remove ? `?${target}` : ""}`, { method: remove ? "DELETE" : "PUT", body: remove ? undefined : { targetType: "POST", targetId: id, type: reaction.toUpperCase() } });
    setPosts(posts => posts.map(post => post.id === id ? { ...post, likes: Math.max(0, post.likes + (remove ? -1 : current ? 0 : 1)), reaction: remove ? undefined : reaction } : post));
    try {
      const summary = await api.request<{ total: number }>(`/api/reactions/summary?${target}`);
      setPosts(posts => posts.map(post => post.id === id ? { ...post, likes: summary.total } : post));
    } catch (failure) {
      if (failure instanceof SessionChangedError) throw failure;
      writeToast("Đã lưu phản ứng. Tổng số sẽ được cập nhật khi tải lại.");
    }
  }), [perform]);
  const toggleSave = useCallback(async (id: string, desired?: boolean): Promise<boolean> => {
    const targetSaved = desired ?? !savedRef.current.includes(id);
    const target = query({ targetType: "POST", targetId: id });
    const version = api.getVersion();
    try {
      if (targetSaved) {
        await api.request<SavedItemDto>("/api/saved", { method: "PUT", body: { targetType: "POST", targetId: id } });
      } else {
        await api.request<void>(`/api/saved?${target}`, { method: "DELETE" });
      }
      if (version !== api.getVersion()) throw new SessionChangedError();
      setSaved(current => applyConfirmedSavedState(current, id, targetSaved));
      return targetSaved;
    } catch (failure) {
      if (failure instanceof SessionChangedError) throw failure;
      if (version === api.getVersion()) {
        if (isSavedAccessRevoked(failure)) {
          setSaved(current => applyConfirmedSavedState(current, id, false));
        } else if (isSavedOutcomeUnknown(failure)) {
          // PB-66 AC5: when the network drops after sending, reconcile with the server
          // without fabricating a local state or reporting fake success.
          try {
            const actual = await api.request<SavedItemDto | null | undefined>(`/api/saved/me?${target}`);
            if (version === api.getVersion()) {
              setSaved(current => applyConfirmedSavedState(current, id, Boolean(actual?.id)));
            }
          } catch (reconcileError) {
            if (reconcileError instanceof SessionChangedError) throw reconcileError;
            if (version === api.getVersion() && isSavedAccessRevoked(reconcileError)) {
              setSaved(current => applyConfirmedSavedState(current, id, false));
            }
          }
        }
      }
      const message = savedActionErrorMessage(failure, targetSaved);
      writeToast(message);
      throw new ApiError(
        message,
        failure instanceof ApiError ? failure.status : 0,
        failure instanceof ApiError ? failure.code : undefined,
      );
    }
  }, [setSaved]);
  const reportPost = useCallback((id: string, reason: string, details: string) => perform(async () => {
    await api.request("/api/moderation/reports", { method: "POST", body: { targetType: "POST", targetId: id, reason: ({ Spam: "SPAM", Harassment: "HARASSMENT", "Inappropriate content": "OTHER" } as Record<string, string>)[reason] || reason, description: details } });
  }), [perform]);
  const updateProfile = useCallback((input: {
    name: string;
    bio: string;
    location: string;
    workplace?: string;
    dob?: string;
    gender?: "MALE" | "FEMALE" | "OTHER" | "";
    readReceiptsEnabled?: boolean;
  }) => perform(async () => {
    const body: Record<string, unknown> = { fullName: input.name, bio: input.bio, location: input.location };
    if (input.workplace !== undefined) body.workplace = input.workplace;
    if (input.dob) body.dob = input.dob;
    if (input.gender) body.gender = input.gender;
    if (input.readReceiptsEnabled !== undefined) body.readReceiptsEnabled = input.readReceiptsEnabled;
    const dto = await api.request<ProfileDto>("/api/users/me", { method: "PUT", body }); profileCache.current.set(dto.id, toPerson(dto)); syncPeople();
    setPosts(current => current.map(post => ({ ...post, author: profileCache.current.get(post.authorId || "")?.name || post.author, comments: post.comments.map(comment => ({ ...comment, author: profileCache.current.get(comment.authorId || "")?.name || comment.author })) })));
    return dto;
  }), [perform, syncPeople]);
  const updateAvatar = useCallback((file: File) => perform(async () => {
    const uploaded = await uploadMedia(file, "AVATAR");
    const dto = await api.request<ProfileDto>("/api/users/me/avatar", { method: "PUT", body: { mediaId: uploaded.id, mediaUrl: uploaded.url } });
    profileCache.current.set(dto.id, toPerson(dto)); syncPeople();
    return dto;
  }), [perform, uploadMedia, syncPeople]);
  const updateCover = useCallback((file: File) => perform(async () => {
    const uploaded = await uploadMedia(file, "COVER");
    const dto = await api.request<ProfileDto>("/api/users/me/cover", { method: "PUT", body: { mediaId: uploaded.id, mediaUrl: uploaded.url } });
    profileCache.current.set(dto.id, toPerson(dto)); syncPeople();
    return dto;
  }), [perform, uploadMedia, syncPeople]);
  const toggleFollow = useCallback((id: string) => perform(async () => {
    if (isBlockedRelation(id, blocked, relationships)) {
      setFollowing(current => current.filter(user => user !== id));
      throw new ApiError("Không thể theo dõi khi đang có trạng thái chặn.", 409);
    }
    const status = await api.request<FollowStatusDto>(`/api/users/${encodeURIComponent(id)}/follow-status`);
    try {
      await api.request(`/api/users/${encodeURIComponent(id)}/follow`, { method: status.following ? "DELETE" : "POST" });
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409) {
        setFollowing(current => current.filter(user => user !== id));
        setRelationships(current => ({ ...current, [id]: { status: "NONE", friendshipId: null, blocked: true } }));
      }
      throw failure;
    }
    setFollowing(current => status.following ? current.filter(user => user !== id) : [...new Set([...current, id])]);
  }), [perform, blocked, relationships]);
  const acceptFriend = useCallback((id: string) => perform(async () => {
    let friendshipId = requestCache.current.get(id)?.id ?? (relationships[id]?.status === "PENDING_RECEIVED" ? relationships[id]?.friendshipId : null);
    if (!friendshipId) {
      const status = await api.request<FriendshipStatusDto>(`/api/users/${encodeURIComponent(id)}/friendship-status`);
      if (status.status === "PENDING_RECEIVED") friendshipId = status.friendshipId;
    }
    if (!friendshipId) throw new ApiError("Lời mời không còn tồn tại. Hãy tải lại.", 404);
    await api.request(`/api/users/friend-requests/${encodeURIComponent(friendshipId)}/accept`, { method: "PUT" });
    setFriends(current => [...new Set([...current, id])]); setFollowing(current => [...new Set([...current, id])]);
    setRequests(current => current.filter(user => user !== id)); requestCache.current.delete(id);
    setRelationships(current => ({ ...current, [id]: { status: "FRIENDS", friendshipId, blocked: false } }));
  }), [perform, relationships]);
  const declineFriend = useCallback((id: string) => perform(async () => {
    let friendshipId = requestCache.current.get(id)?.id ?? (relationships[id]?.status === "PENDING_RECEIVED" ? relationships[id]?.friendshipId : null);
    if (!friendshipId) {
      const status = await api.request<FriendshipStatusDto>(`/api/users/${encodeURIComponent(id)}/friendship-status`);
      if (status.status === "PENDING_RECEIVED") friendshipId = status.friendshipId;
    }
    if (!friendshipId) throw new ApiError("Lời mời không còn tồn tại. Hãy tải lại.", 404);
    await api.request(`/api/users/friend-requests/${encodeURIComponent(friendshipId)}/decline`, { method: "PUT" });
    setRequests(current => current.filter(user => user !== id)); requestCache.current.delete(id);
    setRelationships(current => ({ ...current, [id]: { status: "NONE", friendshipId: null, blocked: false } }));
  }), [perform, relationships]);
  const requestFriend = useCallback((id: string) => perform(async () => {
    if (isBlockedRelation(id, blocked, relationships)) {
      throw new ApiError("Không thể gửi lời mời kết bạn khi đang có trạng thái chặn.", 409);
    }
    const created = await api.request<FriendshipDto>(`/api/users/${encodeURIComponent(id)}/friend-request`, { method: "POST" });
    setRelationships(current => ({ ...current, [id]: { status: "PENDING_SENT", friendshipId: created?.id ?? null, blocked: false } }));
    writeToast("Đã gửi lời mời kết bạn.");
  }), [perform, blocked, relationships]);
  const cancelFriendRequest = useCallback((id: string) => perform(async () => {
    let friendshipId = relationships[id]?.status === "PENDING_SENT" ? relationships[id]?.friendshipId : null;
    if (!friendshipId) {
      const status = await api.request<FriendshipStatusDto>(`/api/users/${encodeURIComponent(id)}/friendship-status`);
      if (status.status === "PENDING_SENT") friendshipId = status.friendshipId;
    }
    if (!friendshipId) throw new ApiError("Lời mời không còn tồn tại. Hãy tải lại.", 404);
    await api.request(`/api/users/friend-requests/${encodeURIComponent(friendshipId)}/decline`, { method: "PUT" });
    setRelationships(current => ({ ...current, [id]: { status: "NONE", friendshipId: null, blocked: false } }));
    writeToast("Đã hủy lời mời kết bạn.");
  }), [perform, relationships]);
  const removeFriend = useCallback((id: string) => perform(async () => {
    await api.request(`/api/users/friends/${encodeURIComponent(id)}`, { method: "DELETE" });
    setFriends(current => current.filter(user => user !== id));
    setRelationships(current => ({ ...current, [id]: { status: "NONE", friendshipId: null, blocked: false } }));
    setPosts(current => current.filter(post => !(post.authorId === id && post.audience === "Friends")));
  }), [perform]);
  const blockUser = useCallback((id: string) => perform(async () => {
    await api.request(`/api/users/${encodeURIComponent(id)}/block`, { method: "POST" });
    setBlocked(current => [...new Set([...current, id])]);
    setFriends(current => current.filter(user => user !== id));
    setFollowing(current => current.filter(user => user !== id));
    setRequests(current => current.filter(user => user !== id));
    requestCache.current.delete(id);
    setRelationships(current => ({ ...current, [id]: { status: "NONE", friendshipId: null, blocked: true } }));
    setChatAccess(current => ({ ...current, [id]: "blocked" }));
    // Hide the blocked user's posts from active views while preserving historical comments/reactions on remaining posts.
    setPosts(current => current.filter(post => post.authorId !== id));
    writeToast("Đã chặn tài khoản này.");
  }), [perform]);
  const unblockUser = useCallback((id: string) => perform(async () => {
    await api.request(`/api/users/${encodeURIComponent(id)}/block`, { method: "DELETE" });
    setBlocked(current => current.filter(user => user !== id));
    setChatAccess(current => {
      if (current[id] !== "blocked") return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
    try {
      const status = await api.request<FriendshipStatusDto>(`/api/users/${encodeURIComponent(id)}/friendship-status`);
      setRelationships(current => ({ ...current, [id]: { status: status.status, friendshipId: status.friendshipId, blocked: Boolean(status.blocked) } }));
    } catch (failure) {
      if (failure instanceof SessionChangedError) throw failure;
      setRelationships(current => ({ ...current, [id]: { status: "NONE", friendshipId: null, blocked: false } }));
    }
    writeToast("Đã bỏ chặn tài khoản này.");
  }), [perform]);
  /**
   * The conversation with userId. A stranger without an accepted chat request (or a Block) is not an
   * error here: the screen shows the request or read-only blocked state instead of a composer.
   * PB-41 / PB-37 UI2-5: a 403 from GET /api/users/{userId} (blocked profile) never prevents opening
   * the chat access check or reading historical messages already returned by chat-service.
   */
  const openConversation = useCallback((userId: string) => perform(async (): Promise<ChatAccess | "not-found"> => {
    const version = api.getVersion(), selfId = api.getSession()?.accountId || "";
    const pageConversation = fanpageConversations.current.get(userId);
    const hasExistingConversation = [...conversationIndex.current.values()].includes(userId);
    if (!pageConversation && !profileCache.current.has(userId)) {
      try {
        const profile = await api.request<ProfileDto>(`/api/users/${encodeURIComponent(userId)}`);
        if (api.getVersion() === version) {
          profileCache.current.set(userId, toPerson(profile));
          syncPeople();
        }
      } catch (failure) {
        if (failure instanceof SessionChangedError) throw failure;
        if (failure instanceof ApiError && failure.status === 404 && !hasExistingConversation) {
          return "not-found";
        }
        // 403 (blocked profile) or transient profile error: continue so chat-service resolves BLOCKED / history.
      }
    }
    let dto: Pick<ConversationDto, "id">;
    try {
      dto = pageConversation ? { id: pageConversation } : await api.request<ConversationDto>("/api/chat/conversations", { method: "POST", body: { participantIds: [userId] } });
    } catch (failure) {
      const access = chatAccessFromError(failure);
      if (!access) throw failure;
      setChatAccess(current => ({ ...current, [userId]: access }));
      return access;
    }
    setChatAccess(current => ({ ...current, [userId]: "open" }));
    const data = await pages<MessageDto>(`/api/chat/conversations/${encodeURIComponent(dto.id)}/messages`);
    await api.request(`/api/chat/conversations/${encodeURIComponent(dto.id)}/read`, { method: "POST" }); conversationIndex.current.set(dto.id, userId);
    data.forEach(message => knownMessageIds.current.add(message.id));
    // ponytail: existing UI renders full history; add windowed pagination when conversations grow.
    setConversations(current => ({ ...current, [userId]: { id: dto.id, participantId: userId, unread: 0, messages: mergeMessages(current[userId]?.messages || [], data.slice().reverse().map(message => toMessage(message, selfId))) } }));
    return "open";
  }), [perform, syncPeople]);
  const receiveMessage = useCallback(async (dto: MessageDto) => {
    const selfId = api.getSession()?.accountId; if (!selfId) return;
    let userId = conversationIndex.current.get(dto.conversationId); if (!userId) { await loadConversations(); userId = conversationIndex.current.get(dto.conversationId); } if (!userId) return;
    const key = userId, message = toMessage(dto, selfId);
    knownMessageIds.current.add(dto.id);
    const reading = window.location.pathname === `/messages/${encodeURIComponent(key)}`;
    if (reading && !message.own) {
      void api.request(`/api/chat/conversations/${encodeURIComponent(dto.conversationId)}/read`, { method: "POST" }).catch(failure => {
        if (!(failure instanceof SessionChangedError)) writeToast("Đã nhận tin. Chưa đồng bộ được trạng thái đã đọc.");
      });
    }
    setConversations(current => { const chat = current[key] || { id: dto.conversationId, participantId: key, unread: 0, messages: [] }; if (chat.messages.some(item => item.id === dto.id)) return current; return { ...current, [key]: { ...chat, messages: [...chat.messages, message], unread: reading ? 0 : chat.unread + (message.own ? 0 : 1) } }; });
    const pending = pendingSends.current.get(dto.conversationId);
    if (pending && !pending.knownIds.has(dto.id) && dto.senderId === selfId && (dto.content || "") === pending.text && (dto.mediaUrl || undefined) === pending.mediaUrl) { clearTimeout(pending.timeout); pending.resolve(); pendingSends.current.delete(dto.conversationId); }
  }, [loadConversations]);
  const sendMessage = useCallback((userId: string, text: string, metadata: { mediaUrl?: string } = {}) => perform(async () => {
    // A known conversation is written to directly: the backend checks access on every STOMP message
    // and answers a refusal on /user/queue/errors (Block or request state changed after the page opened).
    const known = fanpageConversations.current.get(userId) || [...conversationIndex.current].find(([, contact]) => contact === userId)?.[0];
    let conversation: Pick<ConversationDto, "id">;
    try {
      if (!known) await ensureProfiles([userId]);
      conversation = known ? { id: known } : await api.request<ConversationDto>("/api/chat/conversations", { method: "POST", body: { participantIds: [userId] } });
    } catch (failure) {
      // PB-35 AC2/AC4: no accepted request (or a Block): nothing is sent and the draft stays.
      const access = chatAccessFromError(failure);
      if (!access) throw failure;
      setChatAccess(current => ({ ...current, [userId]: access }));
      throw new ApiError(chatRequestErrorMessage(failure), failure instanceof ApiError ? failure.status : 403, failure instanceof ApiError ? failure.code : undefined);
    }
    conversationIndex.current.set(conversation.id, userId);
    const socket = chatSocket.current; if (!socket) throw new ApiError("Chat đang khởi tạo kết nối. Nội dung vẫn được giữ lại, hãy thử lại.", 0); await socket.connect();
    if (pendingSends.current.has(conversation.id)) throw new ApiError("Tin nhắn trước đang chờ backend xác nhận.", 0);
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => { pendingSends.current.delete(conversation.id); reject(new ApiError("Chưa nhận được xác nhận gửi tin. Hãy kiểm tra lịch sử trước khi thử lại.", 0)); }, 12_000);
      const clientMessageId = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
      pendingSends.current.set(conversation.id, { clientMessageId, text: text.trim(), ...metadata, knownIds: new Set(knownMessageIds.current), resolve, reject, timeout });
      try { socket.send("/app/chat.send", { conversationId: conversation.id, content: text.trim(), ...metadata, clientMessageId }); } catch (failure) { clearTimeout(timeout); pendingSends.current.delete(conversation.id); reject(failure); }
    });
  }), [perform, ensureProfiles]);
  /** /user/queue/errors: the backend refused a message. It was not stored, so the draft must stay. */
  const receiveSendError = useCallback((dto: ChatSendErrorDto) => {
    const conversationId = dto.conversationId || [...pendingSends.current.entries()].find(([, pending]) => pending.clientMessageId === dto.clientMessageId)?.[0];
    if (!conversationId) return;
    const pending = pendingSends.current.get(conversationId);
    if (pending && (!dto.clientMessageId || dto.clientMessageId === pending.clientMessageId)) {
      clearTimeout(pending.timeout); pendingSends.current.delete(conversationId);
      pending.reject(new ApiError(chatRequestErrorMessage(dto), dto.status || 403, dto.code));
    }
    const access = chatAccessFromError(dto), userId = conversationIndex.current.get(conversationId);
    if (access && userId) {
      setChatAccess(current => ({ ...current, [userId]: access }));
      void loadChatRequests().catch(() => {});
    }
  }, [loadChatRequests]);
  /** /user/queue/chat-requests: a new incoming request, or one of ours was accepted. */
  const receiveChatRequest = useCallback(async (view: ChatRequestView) => {
    const selfId = api.getSession()?.accountId; if (!selfId || !view?.id) return;
    if (view.status === "PENDING") {
      await Promise.all([ensureProfiles([view.fanpageId ? undefined : view.senderId || undefined, view.recipientId]), ensurePages(view.fanpageId ? [view.fanpageId] : [])]);
    }
    setChatRequests(current => applyChatRequest(current, view, selfId));
    if (view.status === "ACCEPTED") {
      const other = view.recipientId === selfId ? view.fanpageId || view.senderId : view.recipientId;
      if (other) setChatAccess(current => ({ ...current, [other]: "open" }));
      await loadConversations();
      if (view.recipientId !== selfId) writeToast(`${profileCache.current.get(view.recipientId)?.name || "Người nhận"} đã chấp nhận yêu cầu nhắn tin.`);
    }
  }, [ensureProfiles, ensurePages, loadConversations]);
  const sendChatRequest = useCallback((userId: string) => perform(async () => {
    let view: ChatRequestView;
    try {
      view = await api.request<ChatRequestView>("/api/chat/requests", { method: "POST", body: { recipientId: userId } });
    } catch (failure) {
      // Already friends or already accepted: the conversation is open, so the screen just opens it.
      if (failure instanceof ApiError && (failure.code === "ALREADY_FRIENDS" || failure.code === "CHAT_ALREADY_OPEN")) {
        setChatAccess(current => ({ ...current, [userId]: "open" }));
        return;
      }
      const access = chatAccessFromError(failure);
      if (access) setChatAccess(current => ({ ...current, [userId]: access }));
      throw new ApiError(chatRequestErrorMessage(failure), failure instanceof ApiError ? failure.status : 0, failure instanceof ApiError ? failure.code : undefined);
    }
    const selfId = api.getSession()?.accountId || "";
    setChatRequests(current => applyChatRequest(current, view, selfId));
  }), [perform]);
  /** Accept opens the conversation and returns the contact it is listed under; reject returns null. */
  const decideChatRequest = useCallback((id: string, decision: "accept" | "reject") => perform(async () => {
    const selfId = api.getSession()?.accountId || "";
    let view: ChatRequestView;
    try {
      view = await api.request<ChatRequestView>(`/api/chat/requests/${encodeURIComponent(id)}/${decision}`, { method: "POST" });
    } catch (failure) {
      // Decided elsewhere, gone, or blocked since the page opened: show the server state, not ours.
      await loadChatRequests().catch(() => {});
      throw new ApiError(chatRequestErrorMessage(failure), failure instanceof ApiError ? failure.status : 0, failure instanceof ApiError ? failure.code : undefined);
    }
    setChatRequests(current => applyChatRequest(current, view, selfId));
    if (view.status !== "ACCEPTED") return null;
    const contact = view.fanpageId || view.senderId || null;
    if (contact) setChatAccess(current => ({ ...current, [contact]: "open" }));
    await loadConversations();
    return contact;
  }), [perform, loadChatRequests, loadConversations]);
  const sharePost = useCallback((id: string, recipients: string[], from: { x: number; y: number }) => perform(async () => {
    const link = `${window.location.origin}/post/${encodeURIComponent(id)}`; for (const recipient of [...new Set(recipients)]) await sendMessage(recipient, link); setShareFlight({ id: ++shareCounter.current, from }); return true;
  }), [perform, sendMessage]);
  const readNotifications = useCallback((ids: string[]) => perform(async () => { await Promise.all(ids.map(id => api.request(`/api/notifications/${encodeURIComponent(id)}/read`, { method: "PUT" }))); setNotifications(current => current.map(item => ids.includes(item.id) ? { ...item, unread: false } : item)); }), [perform]);
  useEffect(() => {
    let active = true;
    const urls = objectURLs.current;
    void Promise.resolve().then(async () => {
      if (!active || !session?.accountId) return;
      try {
        const raw = localStorage.getItem(`vibesocial.drafts.${session.accountId}`), stored = raw ? JSON.parse(raw) : {};
        setComposerDraft({ text: typeof stored.text === "string" ? stored.text : "", attachment: null, audience: ["Public", "Friends", "Only Me"].includes(stored.audience) ? stored.audience : null });
        setMessageDrafts(stored.messages && typeof stored.messages === "object" ? Object.fromEntries(Object.entries(stored.messages).filter((entry): entry is [string, string] => typeof entry[1] === "string")) : {});
        if (stored.preferences && ["Public", "Friends", "Only Me"].includes(stored.preferences.audience)) setPreferences({ audience: stored.preferences.audience, notifications: stored.preferences.notifications !== false });
      } catch { setStorageError("Không đọc được tùy chọn trình duyệt. Dữ liệu server không bị ảnh hưởng."); }
      setDraftAccount(session.accountId);
      try { await refreshData(); } catch { /* Retry banner displays errors; failed authentication clears the session. */ }
    });
    return () => { active = false; urls.forEach((_, url) => URL.revokeObjectURL(url)); urls.clear(); };
    // Only account identity owns the data lifecycle; token rotation must preserve loaded data.
  }, [session?.accountId, refreshData]);
  useEffect(() => {
    if (!session?.accountId) return;
    let active = true;
    let bootRetry: ReturnType<typeof setTimeout> | undefined;
    const endpoint = (path: string) => {
      const base = process.env.NEXT_PUBLIC_WS_BASE_URL || api.baseUrl || window.location.origin, url = new URL(`${base.replace(/\/$/, "")}${path}/websocket`);
      url.protocol = url.protocol === "https:" || url.protocol === "wss:" ? "wss:" : "ws:";
      return url.toString();
    };
    const accessToken = () => api.getSession()?.accessToken || "";
    const boot = () => { void api.request("/api/auth/me").then(() => {
      if (!active) return;
      const chat = new StompConnection({ url: () => endpoint("/ws"), accessToken, prepareToken: () => api.ensureFreshAccessToken(), destination: "/user/queue/messages", onStatus: connected => {
        setChatConnected(connected);
        if (connected) void loadChatRequests().catch(() => {});
        if (connected) void loadConversations().catch(failure => { if (!(failure instanceof SessionChangedError)) writeToast("Đã nối lại chat. Chưa tải bù được lịch sử; hãy mở lại cuộc trò chuyện để thử lại."); });
        if (!connected) {
          pendingSends.current.forEach(pending => { clearTimeout(pending.timeout); pending.reject(new ApiError("Kết nối chat bị ngắt trước khi xác nhận. Nội dung vẫn được giữ lại.", 0)); });
          pendingSends.current.clear();
        }
      }, onMessage: data => { void receiveMessage(data as MessageDto).catch(() => {}); }, onError: writeToast, subscriptions: {
        "/user/queue/chat-requests": data => { void receiveChatRequest(data as ChatRequestView).catch(() => {}); },
        "/user/queue/errors": data => receiveSendError(data as ChatSendErrorDto),
      } });
      const notify = new StompConnection({ url: () => endpoint("/ws-notifications"), accessToken, prepareToken: () => api.ensureFreshAccessToken(), destination: "/user/queue/notifications", onMessage: () => { void refreshNotifications().catch(() => {}); } });
      chatSocket.current = chat; notificationSocket.current = notify; void chat.connect().catch(() => {}); void notify.connect().catch(() => {});
    }).catch(() => {
      if (!active || !api.getSession()) return;
      bootRetry = setTimeout(boot, 5000);
    }); }; boot();
    const polling = setInterval(() => {
      if (!active || !api.getSession()) return;
      if (!notificationSocket.current?.isConnected()) void refreshNotifications().catch(() => {});
      if (!chatSocket.current?.isConnected()) { void loadConversations().catch(() => {}); void loadChatRequests().catch(() => {}); }
    }, 15_000);
    const sends = pendingSends.current;
    return () => {
      active = false; clearTimeout(bootRetry); clearInterval(polling); chatSocket.current?.disconnect(); notificationSocket.current?.disconnect(); chatSocket.current = null; notificationSocket.current = null;
      sends.forEach(pending => { clearTimeout(pending.timeout); pending.reject(new SessionChangedError()); }); sends.clear();
    };
    // Reconnect reads the latest token; do not restart sockets on token refresh.
  }, [session?.accountId, receiveMessage, receiveChatRequest, receiveSendError, refreshNotifications, loadConversations, loadChatRequests]);
  useEffect(() => {
    if (!draftAccount || draftAccount !== session?.accountId) return;
    try { localStorage.setItem(`vibesocial.drafts.${draftAccount}`, JSON.stringify({ text: composerDraft.text, audience: composerDraft.audience, messages: messageDrafts, preferences })); }
    catch { /* A failed draft save must never replace server data. */ }
  }, [draftAccount, session?.accountId, composerDraft.text, composerDraft.audience, messageDrafts, preferences]);
  useEffect(() => { document.documentElement.dataset.theme = theme; document.documentElement.classList.toggle("dark", theme === "dark"); try { localStorage.setItem("vibesocial_theme", theme); } catch {} }, [theme]);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => writeToast(""), 4200); return () => clearTimeout(timer); }, [toast]);
  const setPreview = useCallback((value: Preview | null) => { if (value) previewFocus.current = document.activeElement as HTMLElement; writePreview(value); }, []);
  const trackObjectURL = useCallback((url: string, blob: Blob) => { objectURLs.current.set(url, blob); }, []);
  const releaseObjectURL = useCallback((url: string) => { if (objectURLs.current.delete(url)) URL.revokeObjectURL(url); }, []);
  const clearShareFlight = useCallback((id?: number) => setShareFlight(current => id === undefined || current?.id === id ? null : current), []);
  const login = useCallback(async (email: string, password: string) => { await api.login(email, password); }, []);
  const register = useCallback(async (input: { email: string; password: string; fullName: string; phone: string }) => { await api.register(input); }, []);
  const logout = useCallback(async () => { await api.logout(); }, []);
  const feedPosts = useMemo(
    () => feedIds
      .map(id => posts.find(post => post.id === id))
      .filter((post): post is Post => !!post && canViewPostByRelationship(post, session?.accountId, friends, blocked, relationships)),
    [feedIds, posts, session?.accountId, friends, blocked, relationships],
  );
  return {
    session, ready, loading: loading || (!!session && !error && people[0].id !== session.accountId), error, refreshData, login, register, logout,
    people, self: people.find(person => person.id === session?.accountId) || emptySelf,
    posts, feedPosts, hasMoreFeed, loadMoreFeed, conversations, friends, requests, following, saved, hasMoreSaved,
    notifications, preferences, setPreferences, theme, setTheme,
    preview, setPreview, previewFocus, composerDraft, setComposerDraft, messageDrafts, setMessageDrafts,
    storageStatus: "Bản nháp/tùy chọn lưu theo tài khoản trên trình duyệt; dữ liệu nghiệp vụ lưu ở backend.", storageError,
    toast, setToast, shareFlight, clearShareFlight, chatConnected,
    createPost, updatePostVisibility, editPost, deletePost, addComment, loadComments, editComment, deleteComment, reactToPost, toggleSave, reportPost,
    loadPost, loadSavedPosts, loadMoreSavedPosts, loadProfile, searchPeople, updateProfile, updateAvatar, updateCover, toggleFollow, acceptFriend, declineFriend, requestFriend, removeFriend,
    openConversation, sendMessage, sharePost, readNotifications,
    chatRequests, chatAccess, pageContacts, loadChatRequests, sendChatRequest, decideChatRequest,
    uploadMedia, trackObjectURL, releaseObjectURL,
    blocked, relationships, syncRelationship, cancelFriendRequest, blockUser, unblockUser,
  };
}
type ReportSessionInterruption = () => void;
const SocialContext = createContext<(ReturnType<typeof useSocialState> & {
  reportSessionInterruption: ReportSessionInterruption;
}) | null>(null);
export function SocialProvider({ children }: { children: ReactNode }) {
  const session = useSyncExternalStore(subscribeSession, sessionSnapshot, serverSessionSnapshot);
  const [ready, setReady] = useState(false);
  // This notice survives the session subtree remount and contains no account data.
  const [sessionNotice, setSessionNotice] = useState(false);
  const reportSessionInterruption = useCallback(() => setSessionNotice(true), []);
  useEffect(() => {
    if (!sessionNotice) return;
    const timer = setTimeout(() => setSessionNotice(false), 4200);
    return () => clearTimeout(timer);
  }, [sessionNotice]);
  useEffect(() => {
    const stopWatching = api.watchLogout();
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      api.restoreSession();
      setReady(true);
    });
    return () => { active = false; stopWatching(); };
  }, []);
  return <MotionConfig reducedMotion="user">{ready
    ? <SocialSession key={api.getVersion()} session={session} reportSessionInterruption={reportSessionInterruption}>
        {children}
      </SocialSession>
    : <AppShellSkeleton label="Đang khôi phục phiên…" />}
    {sessionNotice && (
      <div className="toast-container" role="status">
        <div className="toast">Phiên đăng nhập đã thay đổi. Hãy kiểm tra đề xuất trước khi gửi lại.</div>
      </div>
    )}
  </MotionConfig>;
}
function SocialSession({ session, children, reportSessionInterruption }: {
  session: Session | null;
  children: ReactNode;
  reportSessionInterruption: ReportSessionInterruption;
}) {
  const state = useSocialState(session);
  return <SocialContext.Provider value={{ ...state, reportSessionInterruption }}>{children}</SocialContext.Provider>;
}
export function useSocial() { const state = useContext(SocialContext); if (!state) throw new Error("SocialProvider missing"); return state; }
