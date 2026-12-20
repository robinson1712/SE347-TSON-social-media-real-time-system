import type { FriendshipStatusDto } from "./backend";
import type { Post } from "./types";

export type RelationshipMap = Record<string, FriendshipStatusDto | undefined>;

/** HTTP 409 when a friend request was already accepted, declined or cancelled elsewhere. */
export function isRequestAlreadyHandled(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const status = (error as { status?: unknown }).status;
  const message = typeof (error as { message?: unknown }).message === "string" ? (error as { message: string }).message : "";
  return status === 409 && /not pending/i.test(message);
}

export function isBlockedRelation(
  userId: string | undefined,
  blocked: string[],
  relationships: RelationshipMap,
): boolean {
  if (!userId) return false;
  return blocked.includes(userId) || relationships[userId]?.blocked === true;
}

/**
 * Only an ACCEPTED friendship (never PENDING, DECLINED, Follow-only, or Block)
 * grants Friend status and access to FRIENDS content.
 */
export function isAcceptedFriend(
  userId: string | undefined,
  friends: string[],
  blocked: string[],
  relationships: RelationshipMap,
): boolean {
  if (!userId || isBlockedRelation(userId, blocked, relationships)) return false;
  const relation = relationships[userId];
  if (relation) return relation.status === "FRIENDS";
  return friends.includes(userId);
}

/**
 * Client-side privacy matrix guard aligned with backend PB-28 rules:
 * - Authors always see their own posts.
 * - Blocked relationships (either direction) hide the author's posts.
 * - FRIENDS posts (including SHARE FRIENDS) require an ACCEPTED friendship;
 *   Follow and pending/declined friend requests never open FRIENDS content.
 */
export function canViewPostByRelationship(
  post: Pick<Post, "authorId" | "audience">,
  selfId: string | undefined,
  friends: string[],
  blocked: string[],
  relationships: RelationshipMap,
): boolean {
  if (!post.authorId || post.authorId === selfId) return true;
  if (isBlockedRelation(post.authorId, blocked, relationships)) return false;
  if (post.audience === "Friends") {
    return isAcceptedFriend(post.authorId, friends, blocked, relationships);
  }
  return true;
}

export function filterFeedByRelationship(
  posts: Post[],
  filter: string,
  selfId: string | undefined,
  friends: string[],
  blocked: string[],
  relationships: RelationshipMap,
): Post[] {
  const visible = posts.filter((post) =>
    canViewPostByRelationship(post, selfId, friends, blocked, relationships),
  );
  if (filter === "friends") {
    return visible.filter(
      (post) =>
        post.authorId === selfId ||
        isAcceptedFriend(post.authorId, friends, blocked, relationships),
    );
  }
  if (filter === "popular") {
    return [...visible].sort((a, b) => b.likes - a.likes);
  }
  return visible;
}
