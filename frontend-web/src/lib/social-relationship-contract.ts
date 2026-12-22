import type { Locale } from "./i18n.ts";
import type { Post } from "./types.ts";
import { userSafeError, transportErrorMessage } from "./ui-error.ts";

/**
 * Client mirror of `FriendshipService.relationshipStatus` (user-service
 * `GET /api/users/{targetId}/friendship-status`) — `RelationshipStatus` in
 * `com/socialapp/user/dto/RelationshipStatus.java`. The raw entity status alone
 * cannot tell "I sent this" from "they sent it to me", so the wire carries the
 * already-resolved `PENDING_SENT` / `PENDING_RECEIVED` view.
 */
export const FRIENDSHIP_RELATION_STATUSES = ["NONE", "PENDING_SENT", "PENDING_RECEIVED", "FRIENDS"] as const;
export type FriendshipRelationStatus = (typeof FRIENDSHIP_RELATION_STATUSES)[number];

/** `friendshipId` is the row the FE must address for accept/decline/cancel; null only for `NONE`. */
export type FriendshipRelation = { status: FriendshipRelationStatus; friendshipId: string | null };

/** `FollowStatusResponse(following, followerCount, followingCount)` — one-way, independent of friendship. */
export type FollowSummary = { following: boolean; followerCount: number; followingCount: number };

export type RelationshipSummary = { friendship: FriendshipRelation; following: boolean; blockedBySelf: boolean };

export type RelationshipBadgeTone = "friend" | "pending" | "follow" | "blocked" | "stranger";
export type RelationshipBadge = { label: string; detail: string; tone: RelationshipBadgeTone };

/** Which cross-module surface is translating a Backend rejection (SE214-64). */
export type RelationshipActionContext = "friend" | "follow" | "block" | "message" | "interact";

export const NO_RELATION: FriendshipRelation = { status: "NONE", friendshipId: null };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const nonBlank = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0);
const isFriendsAudience = (post: Post) => /^friends?$/i.test(String(post.audience || "").trim());

/**
 * Strict parser: an unrecognized status is a contract break, and a non-`NONE`
 * relation without an addressable `friendshipId` cannot be acted on.
 */
export function parseFriendshipStatus(value: unknown): FriendshipRelation | null {
  if (!isRecord(value)) return null;
  const status = value.status;
  if (typeof status !== "string" || !(FRIENDSHIP_RELATION_STATUSES as readonly string[]).includes(status)) return null;
  if (status === "NONE") return { status: "NONE", friendshipId: null };
  return nonBlank(value.friendshipId)
    ? { status: status as FriendshipRelationStatus, friendshipId: value.friendshipId.trim() }
    : null;
}

export function parseFollowStatus(value: unknown): FollowSummary | null {
  if (!isRecord(value) || typeof value.following !== "boolean") return null;
  return { following: value.following, followerCount: count(value.followerCount), followingCount: count(value.followingCount) };
}

/**
 * AC1 / AT-08: a Follow must never read as a Friend. Blocking outranks every
 * other state, because a block removes the relationship row server-side.
 */
export function relationshipBadgeText(summary: RelationshipSummary, locale: "vi" | "en" = "vi"): RelationshipBadge {
  const isEn = locale === "en";
  if (summary.blockedBySelf) {
    return {
      label: isEn ? "Blocked" : "Đã chặn",
      detail: isEn
        ? "New friend requests, follows, comments, and messages are blocked. Earlier history is preserved."
        : "Không thể kết bạn, theo dõi, bình luận hay nhắn tin mới. Lịch sử trước đó vẫn được giữ lại.",
      tone: "blocked",
    };
  }
  const { status } = summary.friendship;
  if (status === "FRIENDS") {
    return {
      label: isEn ? "Friends" : "Bạn bè",
      detail: isEn
        ? "Friends-only posts are fully visible."
        : "Bài viết ở chế độ Bạn bè được hiển thị đầy đủ.",
      tone: "friend",
    };
  }
  if (status === "PENDING_SENT") {
    return {
      label: isEn ? "Request sent" : "Đã gửi lời mời",
      detail: isEn
        ? "Waiting for this person to accept your friend request."
        : "Đang chờ người này chấp nhận lời mời kết bạn.",
      tone: "pending",
    };
  }
  if (status === "PENDING_RECEIVED") {
    return {
      label: isEn ? "Pending response" : "Đang chờ xác nhận",
      detail: isEn
        ? "This person sent you a friend request."
        : "Người này đã gửi lời mời kết bạn cho bạn.",
      tone: "pending",
    };
  }
  if (summary.following) {
    return {
      label: isEn ? "Following" : "Đang theo dõi",
      detail: isEn
        ? "Following · Public posts only. Following does not unlock Friends-only posts."
        : "Đang theo dõi · Chỉ xem bài Công khai. Theo dõi không mở khoá bài Bạn bè.",
      tone: "follow",
    };
  }
  return {
    label: isEn ? "Not connected" : "Chưa kết nối",
    detail: isEn
      ? "You can only see public posts."
      : "Bạn chỉ xem được bài viết ở chế độ Công khai.",
    tone: "stranger",
  };
}

export type RelationshipPostCache = {
  posts: Post[];
  feedIds: string[];
  profilePostIds: Record<string, string[]>;
};

/**
 * AC2 / Review Focus #1 — the only sanctioned way to drop what Backend just
 * revoked. `unfriend` drops only the target's `FRIENDS`-audience posts;
 * `block` drops every cached post of the target. Nothing here touches
 * `conversations`, comments or reactions (AT-37 keeps prior history).
 */
/** The exact ids a relationship change revokes, so callers can filter fresh state instead of stale. */
export function revokedPostIds(state: RelationshipPostCache, targetId: string, change: "unfriend" | "block"): Set<string> {
  return new Set(
    state.posts
      .filter(post => post.authorId === targetId && (change === "block" || isFriendsAudience(post)))
      .map(post => post.id),
  );
}

export function purgePostsAfterRelationshipChange(
  state: RelationshipPostCache,
  targetId: string,
  change: "unfriend" | "block",
): RelationshipPostCache {
  const revoked = revokedPostIds(state, targetId, change);
  const profileIds = state.profilePostIds[targetId];
  return {
    posts: revoked.size ? state.posts.filter(post => !revoked.has(post.id)) : state.posts,
    feedIds: revoked.size ? state.feedIds.filter(id => !revoked.has(id)) : state.feedIds,
    profilePostIds: profileIds === undefined && change !== "block"
      ? state.profilePostIds
      : { ...state.profilePostIds, [targetId]: change === "block" ? [] : (profileIds || []).filter(id => !revoked.has(id)) },
  };
}

const BLOCKED_COPY: Record<RelationshipActionContext, string> = {
  friend: "Không thể kết bạn vì đang có chặn giữa hai bên. Bỏ chặn trước khi gửi lời mời.",
  follow: "Không thể theo dõi người này vì đang có chặn giữa hai bên.",
  block: "Không thể chặn người dùng này. Hãy tải lại trang rồi thử lại.",
  message: "Không thể gửi tin nhắn vì đang có chặn giữa hai bên. Tin nhắn cũ vẫn được giữ lại.",
  interact: "Không thể bình luận hoặc bày tỏ cảm xúc vì đang có chặn giữa hai bên. Nội dung cũ vẫn được giữ lại.",
};

const FORBIDDEN_COPY: Record<RelationshipActionContext, string> = {
  friend: "Bạn không có quyền gửi lời mời kết bạn tới người này.",
  follow: "Bạn không có quyền theo dõi người này.",
  block: "Bạn không có quyền chặn người dùng này.",
  message: "Bạn không thể gửi tin nhắn trong cuộc trò chuyện này.",
  interact: "Bạn không có quyền bình luận hoặc bày tỏ cảm xúc trên bài viết này.",
};

const CONFLICT_COPY: Record<RelationshipActionContext, string> = {
  friend: "Quan hệ bạn bè vừa thay đổi. Hãy tải lại để xem trạng thái mới nhất.",
  follow: "Trạng thái theo dõi vừa thay đổi. Hãy tải lại rồi thử lại.",
  block: "Trạng thái chặn vừa thay đổi. Hãy tải lại rồi thử lại.",
  message: "Cuộc trò chuyện vừa thay đổi. Hãy mở lại để xem trạng thái mới nhất.",
  interact: "Bài viết vừa thay đổi. Hãy tải lại rồi thử lại.",
};

const BLOCKED_COPY_EN: Record<RelationshipActionContext, string> = {
  friend: "Cannot send a friend request while a block exists between these accounts. Unblock first.",
  follow: "Cannot follow this account while a block exists between these accounts.",
  block: "Could not block this user. Please refresh and try again.",
  message: "Cannot send new messages while a block exists. Earlier messages are preserved.",
  interact: "Cannot comment or react while a block exists. Earlier activity is preserved.",
};

const FORBIDDEN_COPY_EN: Record<RelationshipActionContext, string> = {
  friend: "You do not have permission to send a friend request to this user.",
  follow: "You do not have permission to follow this user.",
  block: "You do not have permission to block this user.",
  message: "You cannot send messages in this conversation.",
  interact: "You do not have permission to comment or react on this post.",
};

const CONFLICT_COPY_EN: Record<RelationshipActionContext, string> = {
  friend: "Friendship status changed. Please reload to view the latest state.",
  follow: "Follow status changed. Please reload and try again.",
  block: "Block status changed. Please reload and try again.",
  message: "This conversation changed. Please reopen it to see the latest state.",
  interact: "This post changed. Please reload and try again.",
};

const BLOCK_ERROR_CODES = new Set(["USER_BLOCKED", "BLOCKED", "RELATIONSHIP_BLOCKED"]);
const codeOf = (error: unknown): string => {
  if (isRecord(error) && typeof error.code === "string") return error.code;
  if (isRecord(error) && isRecord(error.cause) && typeof error.cause.code === "string") return error.cause.code;
  return "";
};
const statusOf = (error: unknown): number => {
  if (isRecord(error) && typeof error.status === "number") return error.status;
  if (isRecord(error) && isRecord(error.cause) && typeof error.cause.status === "number") return error.cause.status;
  return 0;
};
const messageOf = (error: unknown): string => {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return isRecord(error) && typeof error.message === "string" ? error.message : "";
};

/** 409 from accept/decline when the request is no longer pending (already accepted, declined or cancelled). */
export function isRequestAlreadyHandled(error: unknown): boolean {
  return statusOf(error) === 409 && /not pending/i.test(messageOf(error));
}

/**
 * AC3 / AT-37 — Backend block rejections (`403`/`409` from user-service and
 * SE214-64) land as clear localized copy. Never wipes local history: the
 * caller keeps existing comments, reactions and messages.
 */
export function mapRelationshipError(
  error: unknown,
  context: RelationshipActionContext,
  locale: Locale = "vi",
): string {
  const isEn = locale === "en";
  const transport = transportErrorMessage(error, locale);
  if (transport) return transport;
  const code = codeOf(error).trim().toUpperCase();
  const message = messageOf(error).trim();
  const status = statusOf(error);
  if (context === "friend" && isRequestAlreadyHandled(error)) {
    return isEn
      ? "This friend request has already been handled. Refresh the list to see the latest status."
      : "Lời mời kết bạn này đã được xử lý trước đó. Hãy cập nhật danh sách để xem trạng thái mới nhất.";
  }
  if (BLOCK_ERROR_CODES.has(code) || /block|blocked|chặn/i.test(message)) {
    return isEn ? BLOCKED_COPY_EN[context] : BLOCKED_COPY[context];
  }
  if (status === 403) return isEn ? FORBIDDEN_COPY_EN[context] : FORBIDDEN_COPY[context];
  const conflictFallback = isEn ? CONFLICT_COPY_EN[context] : CONFLICT_COPY[context];
  if (status === 409) {
    return message ? userSafeError({ status, message }, conflictFallback, locale) : conflictFallback;
  }
  const genericFallback = isEn
    ? "Action could not be completed. Please try again."
    : "Thao tác không thực hiện được. Hãy thử lại.";
  return message ? userSafeError({ status, message }, genericFallback, locale) : genericFallback;
}
