export type PageDto<T> = { content: T[]; page?: number; size?: number; totalElements?: number; totalPages?: number; last?: boolean };
export type GenderDto = "MALE" | "FEMALE" | "OTHER";
export type ProfileDto = {
  id: string;
  fullName?: string;
  avatarUrl?: string;
  coverUrl?: string;
  bio?: string;
  dob?: string | null;
  gender?: GenderDto | null;
  location?: string;
  workplace?: string;
  readReceiptsEnabled?: boolean | null;
};
export type FeedReason = "FRIEND_RATED" | "FRIEND_LIKED" | "DISCOVER";
export type PostDto = { id: string; authorId: string; content?: string; mediaUrls?: string[]; privacy?: string; customAudienceUserIds?: string[]; pageId?: string; sharedPostId?: string; createdAt?: string; updatedAt?: string | null; reactionCount?: number; commentCount?: number; shareCount?: number; pinned?: boolean;
  /** PROMOTION (PB-48): Fanpage promotion, offer or event; never counted as a REVIEW. */
  postType?: "SHARE" | "REVIEW" | "PROMOTION"; placeId?: string; publishStatus?: string; publishedAt?: string; version?: number;
  promotion?: PromotionInfoDto;
  review?: { authorScore: number; attributes?: { attributeId: string; score: number }[] };
  authorScore?: number | null;
  author?: { id: string; displayName?: string; type?: "FANPAGE" } | null;
  authorDisplay?: string;
  accessMode?: "FULL" | "OWNER_STATE" | "ANONYMOUS_READ_ONLY";
  permissions?: { canViewAuthor: boolean; canReact: boolean; canComment: boolean; canRate: boolean };
  feedReason?: FeedReason | string | null };
/** GET /api/feed/me: hasNext is computed after permission filtering, so a short page does not mean the end. */
export type FeedPageDto = { items: PostDto[]; page: number; size: number; hasNext: boolean; nextPage?: number | null };
/** GET /api/posts/{id} for a place-linked Post (PB-02 contract): different field names than the legacy entity. */
/** PB-48 AC2/AC3: Fanpage, kind and running state of a PROMOTION post; EXPIRED once ended or past endsAt. */
export type PromotionInfoDto = { fanpageId: string; kind: "PROMOTION" | "OFFER" | "EVENT"; startsAt?: string | null; endsAt?: string | null; status: "ACTIVE" | "SCHEDULED" | "EXPIRED" };
export type PlaceLinkedPostDto = { postId: string; postType: "SHARE" | "REVIEW" | "PROMOTION"; promotion?: PromotionInfoDto; author?: { id: string; displayName?: string; type?: "FANPAGE" } | null; authorDisplay?: string; visibility: string; placeId?: string; placeProposalId?: string; publishStatus: string; publishedAt?: string; version?: number; editCount?: number; accessMode?: "FULL" | "OWNER_STATE" | "ANONYMOUS_READ_ONLY"; discardReason?: string; retryAt?: string;
  content?: string; mediaUrls?: string[]; permissions?: { canViewAuthor: boolean; canReact: boolean; canComment: boolean; canRate: boolean }; review?: { authorScore: number; attributes?: { attributeId: string; score: number }[] } };
export type CategoryDto = { id: string; name: string };
export type PlaceDto = { id: string; name: string; primaryCategoryId?: string; secondaryCategoryIds?: string[]; businessStatus?: "ACTIVE" | "TEMPORARILY_CLOSED" | "PERMANENTLY_CLOSED" | "RELOCATED" | string; recordStatus?: "ACTIVE" | "MERGED" | "ARCHIVED" | string; location?: { address?: string | null; latitude?: number | null; longitude?: number | null }; coverImageUrl?: string | null; rating?: number | null; reviewCount?: number };
export type ProposalDto = { id: string; name: string; status: "PENDING" | "APPROVED" | "REJECTED" | string; primaryCategoryId?: string; secondaryCategoryIds?: string[]; imageIds?: string[]; address?: string | null; latitude?: number | null; longitude?: number | null; createdAt?: string; placeId?: string; rejectionReason?: string };
export type AttributeDto = { id: string; name: string };
export type PlaceAttributeResultDto = {
  attributeId: string;
  name: string;
  averageScore: number;
  respondents: number;
  positiveRatio?: number;
  negativeRatio?: number;
};
export type PlaceAttributesDto = {
  placeId: string;
  advantages: PlaceAttributeResultDto[];
  disadvantages: PlaceAttributeResultDto[];
  hasMore: boolean;
};
/** authorId is absent (authorDisplay instead) when a FRIENDS REVIEW is read anonymously at its Place. */
export type CommentDto = { id: string; authorId?: string; authorDisplay?: string; content: string; parentCommentId?: string; createdAt: string };
export type MessageDto = { id: string; conversationId: string; senderId: string; content?: string; mediaUrl?: string; sentAt: string; readBy?: string[]; deleted?: boolean };
/** fanpageId is set when an Official Fanpage takes part; its current managers write as the Fanpage. */
export type ConversationDto = { id: string; type: string; participantIds: string[]; fanpageId?: string | null; chatRequestId?: string | null; name?: string; lastMessagePreview?: string; lastMessageAt?: string; unreadCount?: number };
/** /user/queue/errors payload: a refused STOMP message that was neither stored nor broadcast. */
export type ChatSendErrorDto = { conversationId?: string | null; clientMessageId?: string | null; status: number; code?: string; message?: string };
/** /user/queue/read-receipts payload pushed when a participant marks messages read. */
export type ChatReadReceiptEventDto = { conversationId: string; readerId: string; readAt?: string; messageIds?: string[] };
export type FanpageDto = { id: string; name?: string; avatarUrl?: string; description?: string };
export type NotificationDto = { id: string; recipientId: string; actorId?: string; type: string; targetId?: string; targetType?: string; message?: string; read?: boolean; createdAt: string };
export type FriendshipDto = { id: string; requesterId: string; addresseeId: string; status: string };
export type RelationshipState = "NONE" | "PENDING_SENT" | "PENDING_RECEIVED" | "FRIENDS";
export type FriendshipStatusDto = { status: RelationshipState; friendshipId: string | null; blocked?: boolean };
export type FollowStatusDto = { following: boolean; followerCount?: number; followingCount?: number };
export type SavedItemDto = { id: string; targetType: string; targetId: string; targetOwnerId?: string | null; userId?: string; createdAt?: string };
