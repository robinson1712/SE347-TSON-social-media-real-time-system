import type { RelationshipMap } from "./relationships";
import type { ChatAccess } from "./chat-requests";
import type { Conversation, Person, Post } from "./types";

function isBlocked(userId: string, blocked: string[], relationships: RelationshipMap): boolean {
  return blocked.includes(userId) || relationships[userId]?.blocked === true;
}

/**
 * Preserves first-seen order while removing duplicate items by ID.
 * Used across feed, comments, notifications and Place review pagination
 * so reloads or offset shifts never duplicate UI state (PB-41 AC4).
 */
export function dedupeById<T>(items: readonly T[], keyOf: (item: T) => string | undefined): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const item of items) {
    const key = keyOf(item);
    if (!key) {
      result.push(item);
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
}

export type ResolvedPostPermissions = {
  anonymousReadOnly: boolean;
  ownerState: boolean;
  placeClosedReadOnly: boolean;
  canViewAuthor: boolean;
  canReact: boolean;
  canComment: boolean;
  canRate: boolean;
  canEdit: boolean;
  canChangeVisibility: boolean;
  canSave: boolean;
  canShare: boolean;
  displayAuthor: string;
  readOnlyReason: string | null;
};

function formatIsoTime(value?: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString("vi-VN");
}

/**
 * PB-41 AC3: derive UI capabilities strictly from backend DTO fields
 * (accessMode, permissions, publishStatus, placeBusinessStatus).
 */
export function resolvePostPermissions(
  post: Pick<
    Post,
    | "accessMode"
    | "permissions"
    | "placeBusinessStatus"
    | "publishStatus"
    | "discardReason"
    | "retryAt"
    | "authorId"
    | "author"
    | "authorDisplay"
    | "own"
  >,
): ResolvedPostPermissions {
  const anonymousReadOnly =
    post.accessMode === "ANONYMOUS_READ_ONLY" || post.permissions?.canViewAuthor === false;
  const ownerState =
    post.accessMode === "OWNER_STATE" ||
    post.publishStatus === "PENDING_PLACE" ||
    post.publishStatus === "DISCARDED";
  const placeClosedReadOnly =
    post.placeBusinessStatus === "PERMANENTLY_CLOSED" ||
    post.placeBusinessStatus === "RELOCATED";

  const canViewAuthor = !anonymousReadOnly && Boolean(post.authorId);
  const canReact =
    !anonymousReadOnly &&
    !ownerState &&
    !placeClosedReadOnly &&
    post.permissions?.canReact !== false;
  const canComment =
    !anonymousReadOnly &&
    !ownerState &&
    !placeClosedReadOnly &&
    post.permissions?.canComment !== false;
  const canRate =
    !anonymousReadOnly &&
    !ownerState &&
    !placeClosedReadOnly &&
    post.permissions?.canRate !== false;
  const canEdit = Boolean(post.own) && !ownerState && !placeClosedReadOnly;
  const canChangeVisibility = Boolean(post.own) && !ownerState && !placeClosedReadOnly;
  const canSave = !anonymousReadOnly && !ownerState;
  const canShare = !anonymousReadOnly && !ownerState;

  const displayAuthor = anonymousReadOnly
    ? post.authorDisplay || "Người dùng ẩn danh"
    : post.author || post.authorDisplay || "Người dùng";

  let readOnlyReason: string | null = null;
  if (post.publishStatus === "DISCARDED") {
    const retry = formatIsoTime(post.retryAt);
    if (post.discardReason === "REVIEW_COOLDOWN") {
      readOnlyReason = retry
        ? `Bài đánh giá chờ duyệt đã bị hủy do giới hạn 30 ngày. Bạn có thể đánh giá lại sau ${retry}.`
        : "Bài đánh giá chờ duyệt đã bị hủy do giới hạn 30 ngày.";
    } else if (post.discardReason === "PROPOSAL_REJECTED") {
      readOnlyReason = "Bài viết đã bị hủy vì đề xuất địa điểm không được duyệt.";
    } else {
      readOnlyReason = "Bài viết đã bị hủy và không còn khả dụng để tương tác.";
    }
  } else if (ownerState) {
    readOnlyReason =
      "Bài viết đang chờ duyệt địa điểm — chỉ tác giả xem được trạng thái này và chưa thể tương tác.";
  } else if (anonymousReadOnly) {
    readOnlyReason = "Đánh giá ở chế độ chỉ đọc ẩn danh — danh tính tác giả và nút tương tác đã bị khóa.";
  } else if (post.placeBusinessStatus === "PERMANENTLY_CLOSED") {
    readOnlyReason = "Địa điểm đã đóng cửa vĩnh viễn — chỉ đọc nội dung cũ, không nhận tương tác hay chỉnh sửa mới.";
  } else if (post.placeBusinessStatus === "RELOCATED") {
    readOnlyReason = "Địa điểm đã chuyển đi — chỉ đọc nội dung cũ, không nhận tương tác hay chỉnh sửa mới.";
  } else if (!canReact && !canComment) {
    readOnlyReason = "Bài viết hiện ở chế độ chỉ đọc theo quyền trả về từ server.";
  }

  return {
    anonymousReadOnly,
    ownerState,
    placeClosedReadOnly,
    canViewAuthor,
    canReact,
    canComment,
    canRate,
    canEdit,
    canChangeVisibility,
    canSave,
    canShare,
    displayAuthor,
    readOnlyReason,
  };
}

export type ResolvedChatTarget =
  | { kind: "none" }
  | { kind: "not-found" }
  | {
      kind: "contact" | "blocked-anonymous";
      id: string;
      person: Person;
      isPage: boolean;
      anonymousBlocked: boolean;
      access: ChatAccess | undefined;
    };

const BLOCKED_ANONYMOUS_LABEL = "Người dùng không khả dụng";

/**
 * PB-41 / PB-37 UI2-5: resolve the active `/messages/[name]` target without crashing to
 * "Conversation not found" when `GET /api/users/{name}` returns 403 due to Block.
 * Never fabricates or leaks identity fields beyond what backend DTOs returned.
 */
export function resolveChatTarget({
  name,
  requestId,
  selfId,
  people,
  pageContacts,
  conversations,
  chatAccess,
  blocked,
  relationships,
}: {
  name: string;
  requestId: string;
  selfId: string;
  people: readonly Person[];
  pageContacts: Record<string, Person>;
  conversations: Record<string, Conversation>;
  chatAccess: Record<string, ChatAccess>;
  blocked: string[];
  relationships: RelationshipMap;
}): ResolvedChatTarget {
  if (!name || requestId || name === selfId) return { kind: "none" };
  const userContact = people.find((item) => item.id === name && item.id !== selfId);
  const pageContact = pageContacts[name];
  const contact = userContact || pageContact;
  const isPage = Boolean(pageContact && !userContact);
  const hasConversation = Boolean(conversations[name]);
  const blockedRelation =
    !isPage &&
    (chatAccess[name] === "blocked" || isBlocked(name, blocked, relationships));

  if (contact) {
    return {
      kind: "contact",
      id: contact.id,
      person: contact,
      isPage,
      anonymousBlocked: false,
      access: blockedRelation ? "blocked" : chatAccess[contact.id],
    };
  }

  if (blockedRelation || hasConversation) {
    return {
      kind: blockedRelation ? "blocked-anonymous" : "contact",
      id: name,
      person: {
        id: name,
        name: blockedRelation ? BLOCKED_ANONYMOUS_LABEL : "Cuộc trò chuyện",
        avatar: "share_avatar_circle.png",
        bio: "",
        location: "",
      },
      isPage: false,
      anonymousBlocked: blockedRelation,
      access: blockedRelation ? "blocked" : chatAccess[name],
    };
  }

  return { kind: "not-found" };
}
