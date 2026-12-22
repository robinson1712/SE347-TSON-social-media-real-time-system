import type { Person, Post, PostComment, Message } from "./types";
import type { ProfileDto, PostDto, CommentDto, MessageDto } from "./backend";
import type { Locale } from "./i18n";
import { parseFanpageReviewReplies } from "./place-contract.ts";
import { parseProfileGender } from "./profile-contract.ts";

export function assetUrl(value?: string) {
  if (!value) return "/assets/share_avatar_circle.png";
  if (/^(https?:\/\/|blob:|\/)/.test(value)) return value;
  return `/assets/${value}`;
}
export function toPerson(profile: ProfileDto): Person {
  return {
    id: profile.id,
    name: profile.fullName || profile.id,
    avatar: profile.avatarUrl || "share_avatar_circle.png",
    bio: profile.bio || "",
    location: profile.location || "",
    cover: profile.coverUrl,
    // Absent stays absent: the UI distinguishes "not set" from an empty string.
    dob: profile.dob || undefined,
    gender: parseProfileGender(profile.gender),
    workplace: profile.workplace || undefined,
    readReceiptsEnabled: typeof profile.readReceiptsEnabled === "boolean" ? profile.readReceiptsEnabled : undefined,
  };
}
export function privacyToApi(value?: string) {
  return ({ Public: "PUBLIC", Friends: "FRIENDS", "Only Me": "PRIVATE" } as Record<string, string>)[value || "Public"] || "PUBLIC";
}
/** Accepts legacy `PostDto` and PB-02 `PostFull` (postId/author.id) shapes. */
export function normalizePostDto(value: unknown): PostDto | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const raw = value as Partial<PostDto>;
  const id = raw.id || raw.postId;
  const authorId = raw.authorId || raw.author?.id;
  if (!id || !authorId) return null;
  return { ...(raw as PostDto), id, authorId };
}
function timeOf(value?: string, locale: Locale = "vi") {
  return value ? new Date(value).toLocaleString(locale === "en" ? "en-US" : "vi-VN") : "";
}
/** PB-02 exposes `visibility`; legacy rows expose `privacy`. Both land on the same label. */
function audienceOf(value?: string) {
  return ({ PUBLIC: "Public", FRIENDS: "Friends", PRIVATE: "Only Me", CUSTOM: "Custom" } as Record<string, string>)[value || "PUBLIC"] || "Public";
}
export function toPost(dto: PostDto, people: Person[], currentUserId: string, locale: Locale = "vi"): Post | null {
  // AT-06/07 defense in depth: ANONYMOUS_READ_ONLY projections belong to /places/[id] only.
  if (dto.accessMode === "ANONYMOUS_READ_ONLY") return null;
  // Both PB-02 `PostFull` (postId/author.id) and legacy PostDto must hydrate here.
  const id = dto.id || dto.postId;
  const authorId = dto.authorId || dto.author?.id;
  if (!id || !authorId) return null;
  let fanpageReplies: Post["fanpageReplies"];
  if (dto.postType === "REVIEW" && Array.isArray(dto.fanpageReplies)) {
    const parsedReplies = parseFanpageReviewReplies(dto.fanpageReplies);
    if (
      parsedReplies &&
      parsedReplies.every(
        reply => reply.reviewId === id && (!dto.placeId || reply.placeId === dto.placeId) && reply.official === true,
      )
    ) {
      fanpageReplies = parsedReplies;
    }
  }
  return {
    ...(dto.pageId ? { pageId: dto.pageId } : {}),
    ...(dto.postType ? { postType: dto.postType } : {}),
    ...(dto.placeId ? { placeId: dto.placeId } : {}),
    ...(dto.placeProposalId ? { placeProposalId: dto.placeProposalId } : {}),
    ...(dto.publishStatus ? { publishStatus: dto.publishStatus } : {}),
    ...(typeof dto.version === "number" ? { version: dto.version } : {}),
    ...(typeof dto.editCount === "number" ? { editCount: dto.editCount } : {}),
    ...(dto.review ? { authorScore: dto.review.authorScore }
      : typeof dto.authorScore === "number" ? { authorScore: dto.authorScore } : {}),
    ...(dto.feedReason ? { feedReason: dto.feedReason } : {}),
    ...(Array.isArray(dto.review?.attributes)
      ? { reviewAttributes: dto.review.attributes.map(item => ({ attributeId: item.attributeId, score: item.score })) }
      : {}),
    ...(fanpageReplies !== undefined ? { fanpageReplies } : {}),
    ...(dto.accessMode ? { accessMode: dto.accessMode } : {}),
    ...(dto.permissions ? { permissions: { ...dto.permissions } } : {}),
    id,
    authorId,
    author: dto.pageId ? "Fanpage" : (people.find(person => person.id === authorId)?.name || dto.author?.displayName || authorId),
    text: dto.content || "", theme: "blue", time: timeOf(dto.publishedAt || dto.createdAt, locale),
    likes: dto.reactionCount || 0, comments: [], commentCount: dto.commentCount || 0,
    ...(dto.shareCount && dto.shareCount > 0 ? { shareCount: dto.shareCount } : {}),
    own: authorId === currentUserId, sharedPostId: dto.sharedPostId,
    audience: audienceOf(dto.visibility || dto.privacy),
    media: (dto.mediaUrls || []).map(url => ({ url, type: /\.(mp4|webm|mov)(\?|$)/i.test(url) ? "video" : "image", name: decodeURIComponent(url.split("/").at(-1)?.split("?")[0] || "Media") })),
  };
}
export function toComment(dto: CommentDto, people: Person[]): PostComment {
  // An anonymous projection has no authorId, only a neutral display name.
  if (!dto.authorId) return { id: dto.id, author: dto.authorDisplay || "Người dùng ẩn danh", text: dto.content, createdAt: dto.createdAt, parentId: dto.parentCommentId || undefined };
  return { id: dto.id, authorId: dto.authorId, author: people.find(person => person.id === dto.authorId)?.name || dto.authorId, text: dto.content, createdAt: dto.createdAt, parentId: dto.parentCommentId || undefined };
}
/** Generalizes own-identity ownership check for both personal (`selfId`) and Fanpage (`fanpageId`) threads. */
export function toMessage(dto: MessageDto, ownIdentityId: string): Message {
  return {
    id: dto.id,
    conversationId: dto.conversationId,
    senderId: dto.senderId,
    text: dto.content || (dto.mediaUrl ? "Tệp đính kèm" : ""),
    own: dto.senderId === ownIdentityId,
    sentAt: dto.sentAt,
    mediaUrl: dto.mediaUrl,
    ...(Array.isArray(dto.readBy) ? { readBy: dto.readBy } : {}),
  };
}
