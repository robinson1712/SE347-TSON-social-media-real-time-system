export type PageDto<T> = { content: T[]; page?: number; size?: number; totalElements?: number; totalPages?: number; last?: boolean };
export type ProfileDto = { id: string; fullName?: string; avatarUrl?: string; coverUrl?: string; bio?: string; location?: string; readReceiptsEnabled?: boolean; dob?: string | null; gender?: string | null; workplace?: string | null };
export type PostPermissionsDto = { canViewAuthor: boolean; canReact: boolean; canComment: boolean; canRate: boolean; canFanpageReply?: boolean };
export type PostReviewDto = { authorScore: number; attributes?: { attributeId: string; score: number }[] };
export type PostDto = {
  id: string;
  postId?: string;
  authorId: string;
  author?: { id: string; displayName?: string };
  content?: string;
  mediaUrls?: string[];
  privacy?: string;
  /** PB-02 `PostFull` exposes visibility/publishedAt instead of privacy/createdAt. */
  visibility?: string;
  publishedAt?: string;
  pageId?: string;
  sharedPostId?: string;
  createdAt?: string;
  reactionCount?: number;
  commentCount?: number;
  shareCount?: number;
  pinned?: boolean;
  postType?: "SHARE" | "REVIEW";
  placeId?: string;
  placeProposalId?: string;
  publishStatus?: string;
  version?: number;
  editCount?: number;
  accessMode?: "FULL" | "ANONYMOUS_READ_ONLY";
  authorDisplay?: string;
  permissions?: PostPermissionsDto;
  review?: PostReviewDto;
  authorScore?: number | null;
  feedReason?: string | null;
  fanpageReplies?: unknown[];
};
export type CommentDto = { id: string; authorId?: string; authorDisplay?: string; content: string; parentCommentId?: string; createdAt: string };
export type MessageDto = { id: string; conversationId: string; senderId: string; content?: string; mediaUrl?: string; sentAt: string; readBy?: string[]; deleted?: boolean };
export type ConversationDto = {
  id: string;
  type: string;
  participantIds: string[];
  fanpageId?: string | null;
  chatRequestId?: string | null;
  name?: string;
  lastMessagePreview?: string;
  lastMessageAt?: string;
  unreadCount?: number;
  createdAt?: string;
};
export type NotificationDto = { id: string; recipientId: string; actorId?: string | null; type: string; targetId?: string | null; targetType?: string | null; postId?: string | null; message?: string; read?: boolean; createdAt: string; restricted?: boolean };
export type FriendshipDto = { id: string; requesterId: string; addresseeId: string; status: string };
/** `FriendshipStatusResponse(RelationshipStatus status, String friendshipId)` from user-service. */
export type FriendshipStatusDto = { status: string; friendshipId?: string | null };
/** `FollowStatusResponse(boolean following, long followerCount, long followingCount)` from user-service. */
export type FollowStatusDto = { following: boolean; followerCount?: number; followingCount?: number };
