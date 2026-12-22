import type { PlaceTarget, PostKind, ReviewAttributeAnswer, ReviewAttributeDraft } from "./place-post";

export type Person = {
  id: string;
  cover?: string;
  name: string;
  avatar: string;
  bio: string;
  location: string;
  workplace?: string;
  gender?: "MALE" | "FEMALE" | "OTHER" | "";
  dob?: string;
  readReceiptsEnabled?: boolean;
};
export type SharedPost = {
  id: string;
  author: string;
  text: string;
};
export type Message = {
  id?: string;
  conversationId?: string;
  senderId?: string;
  sentAt?: string;
  mediaUrl?: string;
  readBy?: string[];
  text: string;
  own: boolean;
  pending?: boolean;
  sharedPost?: SharedPost;
};
export type Conversation = { id?: string; participantId?: string; unread: number; messages: Message[] };
export type Attachment = {
  id?: string;
  file?: File;
  url: string;
  type: "image" | "video" | "document";
  name: string;
  postId?: string;
  pageId?: string;
  author?: Person;
};
export type PostComment = {
  authorId?: string;
  id: string;
  author: string;
  text: string;
  createdAt: string;
  parentId?: string;
};
export type Post = {
  authorId?: string;
  pageId?: string;
  sharedPostId?: string;
  commentCount?: number;
  shareCount?: number;
  id: string;
  author: string;
  text: string;
  theme: "blue" | "yellow";
  time: string;
  likes: number;
  reaction?: string;
  reactionSummary?: { counts: Record<string, number>; total: number; reaction?: string };
  comments: PostComment[];
  media?: Attachment[];
  location?: string;
  audience?: string;
  own?: boolean;
  /** PB-16 / PB-17 place-linked fields; absent on legacy Posts. */
  postType?: "SHARE" | "REVIEW" | "PROMOTION";
  placeId?: string;
  score?: number;
  version?: number;
  feedReason?: string;
  reviewAttributes?: ReviewAttributeAnswer[];
  /** PB-48: publisher Fanpage and running state of a PROMOTION post. */
  promotion?: { fanpageId: string; kind: "PROMOTION" | "OFFER" | "EVENT"; status: "ACTIVE" | "SCHEDULED" | "EXPIRED" };
  /** PB-41 AC3: DTO access/permission metadata propagated from backend. */
  accessMode?: "FULL" | "OWNER_STATE" | "ANONYMOUS_READ_ONLY";
  authorDisplay?: string;
  publishStatus?: string;
  discardReason?: string;
  retryAt?: string;
  permissions?: {
    canViewAuthor: boolean;
    canReact: boolean;
    canComment: boolean;
    canRate: boolean;
  };
  placeBusinessStatus?: string;
  placeCoverImageUrl?: string | null;
  placeAddress?: string | null;
};
export type Preview = Attachment & { layoutId?: string };
export type ComposerDraft = {
  text: string;
  attachment: Attachment | null;
  target?: PlaceTarget;
  postType?: PostKind;
  score?: number;
  scoreInput?: string;
  attributes?: ReviewAttributeDraft[];
  attributesOpen?: boolean;
  audience: string | null;
};
export type LocalReport = {
  postId: string;
  reason: string;
  details: string;
  createdAt: string;
};
