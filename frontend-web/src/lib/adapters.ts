import type { Person, Post, PostComment, Message } from "./types";
import type { ProfileDto, PostDto, PlaceLinkedPostDto, CommentDto, MessageDto, FeedPageDto } from "./backend";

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
    ...(profile.workplace !== undefined && profile.workplace !== null ? { workplace: profile.workplace } : {}),
    ...(profile.gender ? { gender: profile.gender } : {}),
    ...(profile.dob ? { dob: profile.dob } : {}),
    ...(typeof profile.readReceiptsEnabled === "boolean" ? { readReceiptsEnabled: profile.readReceiptsEnabled } : {}),
  };
}
/**
 * Normalises a feed response. The backend returns { items, hasNext }; hasNext is
 * the only end-of-feed signal, because a page may come back short (or empty)
 * after posts the viewer may not read were filtered out. A bare array is still
 * accepted from older backends, where only a full page implies more data.
 */
export function toFeedPage(data: FeedPageDto | PostDto[] | null | undefined, size: number): { items: PostDto[]; hasNext: boolean } {
  if (Array.isArray(data)) return { items: data, hasNext: data.length >= size };
  if (!data || !Array.isArray(data.items)) return { items: [], hasNext: false };
  return { items: data.items, hasNext: data.hasNext === true };
}
export function privacyToApi(value?: string) {
  return ({ Public: "PUBLIC", Friends: "FRIENDS", "Only Me": "PRIVATE" } as Record<string, string>)[value || "Public"] || "PUBLIC";
}
type NormalizedPostDto = Omit<PostDto, "authorScore"> & {
  authorScore?: number | null;
  reviewAttributes?: { attributeId: string; score: number }[];
  accessMode?: PlaceLinkedPostDto["accessMode"];
  authorDisplay?: string;
  discardReason?: string;
  retryAt?: string;
  permissions?: PlaceLinkedPostDto["permissions"];
};

/** Accepts both the legacy entity shape and the place-linked read shape (postId/author/visibility). */
export function normalizePostDto(dto: PostDto | PlaceLinkedPostDto): NormalizedPostDto {
  if ("id" in dto && dto.id) {
    const legacy = dto as PostDto;
    if (!legacy.review && !legacy.author) {
      return legacy as NormalizedPostDto;
    }
    const authorScore = legacy.review?.authorScore ?? (typeof legacy.authorScore === "number" ? legacy.authorScore : undefined);
    return {
      ...legacy,
      ...(authorScore !== undefined ? { authorScore } : {}),
      ...(legacy.review?.attributes ? { reviewAttributes: legacy.review.attributes } : {}),
      ...(legacy.authorDisplay || legacy.author?.displayName ? { authorDisplay: legacy.authorDisplay ?? legacy.author?.displayName } : {}),
    };
  }
  const typed = dto as PlaceLinkedPostDto;
  return {
    id: typed.postId, authorId: typed.author?.id ?? "", content: typed.content, mediaUrls: typed.mediaUrls || [],
    privacy: typed.visibility, createdAt: typed.publishedAt, publishedAt: typed.publishedAt,
    postType: typed.postType, placeId: typed.placeId, publishStatus: typed.publishStatus,
    version: typed.version,
    promotion: typed.promotion,
    authorScore: typed.review?.authorScore,
    reviewAttributes: typed.review?.attributes,
    accessMode: typed.accessMode,
    authorDisplay: typed.authorDisplay ?? typed.author?.displayName,
    discardReason: typed.discardReason,
    retryAt: typed.retryAt,
    permissions: typed.permissions,
  };
}
export function toPost(input: PostDto | PlaceLinkedPostDto, people: Person[], currentUserId: string): Post {
  const dto = normalizePostDto(input);
  const anonymousReadOnly = dto.accessMode === "ANONYMOUS_READ_ONLY" || dto.permissions?.canViewAuthor === false;
  const ownerState = dto.accessMode === "OWNER_STATE";
  const resolvedAuthorId = anonymousReadOnly ? "" : (dto.authorId || (ownerState ? currentUserId : ""));
  const resolvedAuthor = anonymousReadOnly
    ? dto.authorDisplay || "Người dùng ẩn danh"
    : dto.pageId
      ? "Fanpage"
      : people.find(person => person.id === resolvedAuthorId)?.name || dto.authorDisplay || resolvedAuthorId;
  return {
    id: dto.id, authorId: resolvedAuthorId, author: resolvedAuthor,
    ...(dto.pageId ? { pageId: dto.pageId } : {}),
    text: dto.content || "", theme: "blue", time: dto.createdAt ? new Date(dto.createdAt).toLocaleString("vi") : "",
    likes: dto.reactionCount || 0, comments: [], commentCount: dto.commentCount || 0,
    ...(dto.shareCount && dto.shareCount > 0 ? { shareCount: dto.shareCount } : {}),
    own: anonymousReadOnly ? false : (ownerState || (!!resolvedAuthorId && resolvedAuthorId === currentUserId)), sharedPostId: dto.sharedPostId,
    audience: ({ PUBLIC: "Public", FRIENDS: "Friends", PRIVATE: "Only Me", CUSTOM: "Custom" } as Record<string, string>)[dto.privacy || "PUBLIC"],
    media: (dto.mediaUrls || []).map(url => ({ url, type: /\.(mp4|webm|mov)(\?|$)/i.test(url) ? "video" : "image", name: decodeURIComponent(url.split("/").at(-1)?.split("?")[0] || "Media") })),
    ...(dto.postType ? { postType: dto.postType } : {}),
    ...(dto.placeId ? { placeId: dto.placeId } : {}),
    ...(typeof dto.authorScore === "number" ? { score: dto.authorScore } : {}),
    ...(typeof dto.version === "number" ? { version: dto.version } : {}),
    ...(dto.feedReason ? { feedReason: dto.feedReason } : {}),
    ...(dto.promotion ? { promotion: { fanpageId: dto.promotion.fanpageId, kind: dto.promotion.kind, status: dto.promotion.status } } : {}),
    ...(dto.reviewAttributes?.length ? { reviewAttributes: dto.reviewAttributes } : {}),
    ...(dto.accessMode ? { accessMode: dto.accessMode } : {}),
    ...(dto.authorDisplay ? { authorDisplay: dto.authorDisplay } : {}),
    ...(dto.publishStatus ? { publishStatus: dto.publishStatus } : {}),
    ...(dto.discardReason ? { discardReason: dto.discardReason } : {}),
    ...(dto.retryAt ? { retryAt: dto.retryAt } : {}),
    ...(dto.permissions ? { permissions: dto.permissions } : {}),
  };
}
export function toComment(dto: CommentDto, people: Person[]): PostComment {
  // PB-64: an anonymous projection has no authorId, only a neutral display name.
  if (!dto.authorId) return { id: dto.id, author: dto.authorDisplay || "Người dùng ẩn danh", text: dto.content, createdAt: dto.createdAt, parentId: dto.parentCommentId || undefined };
  return { id: dto.id, authorId: dto.authorId, author: people.find(person => person.id === dto.authorId)?.name || dto.authorId, text: dto.content, createdAt: dto.createdAt, parentId: dto.parentCommentId || undefined };
}
export function toMessage(dto: MessageDto, currentUserId: string): Message {
  return {
    id: dto.id,
    conversationId: dto.conversationId,
    senderId: dto.senderId,
    text: dto.content || (dto.mediaUrl ? "Tệp đính kèm" : ""),
    own: dto.senderId === currentUserId,
    sentAt: dto.sentAt,
    mediaUrl: dto.mediaUrl,
    ...(Array.isArray(dto.readBy) ? { readBy: dto.readBy } : {}),
  };
}
