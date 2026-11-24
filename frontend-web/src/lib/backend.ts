export type PageDto<T> = { content: T[]; page?: number; size?: number; totalElements?: number; totalPages?: number; last?: boolean };
export type ProfileDto = { id: string; fullName?: string; avatarUrl?: string; coverUrl?: string; bio?: string; location?: string; readReceiptsEnabled?: boolean };
export type PostDto = { id: string; authorId: string; content?: string; mediaUrls?: string[]; privacy?: string; pageId?: string; sharedPostId?: string; createdAt?: string; reactionCount?: number; commentCount?: number; shareCount?: number; pinned?: boolean;
  postType?: "SHARE" | "REVIEW"; placeId?: string; publishStatus?: string; publishedAt?: string };
/** GET /api/posts/{id} for a place-linked Post (PB-02 contract): different field names than the legacy entity. */
export type PlaceLinkedPostDto = { postId: string; postType: "SHARE" | "REVIEW"; author: { id: string }; visibility: string; placeId?: string; publishStatus: string; publishedAt?: string;
  content?: string; mediaUrls?: string[]; review?: { authorScore: number } };
export type PlaceDto = { id: string; name: string; primaryCategoryId?: string; businessStatus?: string; location?: { address?: string | null } };
export type ProposalDto = { id: string; name: string; status: string; address?: string | null };
export type CommentDto = { id: string; authorId: string; content: string; parentCommentId?: string; createdAt: string };
export type MessageDto = { id: string; conversationId: string; senderId: string; content?: string; mediaUrl?: string; sentAt: string; readBy?: string[]; deleted?: boolean };
export type ConversationDto = { id: string; type: string; participantIds: string[]; name?: string; lastMessagePreview?: string; lastMessageAt?: string; unreadCount?: number };
export type NotificationDto = { id: string; recipientId: string; actorId?: string; type: string; targetId?: string; targetType?: string; message?: string; read?: boolean; createdAt: string };
export type FriendshipDto = { id: string; requesterId: string; addresseeId: string; status: string };
export type RelationshipState = "NONE" | "PENDING_SENT" | "PENDING_RECEIVED" | "FRIENDS";
export type FriendshipStatusDto = { status: RelationshipState; friendshipId: string | null; blocked?: boolean };
export type FollowStatusDto = { following: boolean; followerCount?: number; followingCount?: number };
