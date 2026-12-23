import type { ThreadLockReason } from "./chat-request-contract.ts";
import type { FanpageReviewReply } from "./place-contract.ts";
import type { DeepReviewDraftRow, PlaceTarget } from "./place-post-contract.ts";
import type { ProfileGender } from "./profile-contract.ts";
export type { Locale } from "./i18n.ts";
export type Person = {
  id: string;
  cover?: string;
  name: string;
  avatar: string;
  bio: string;
  location: string;
  /** `LocalDate` from `UserProfileResponse`, ISO `YYYY-MM-DD`. */
  dob?: string;
  gender?: ProfileGender;
  workplace?: string;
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
export type Conversation = {
  id?: string;
  participantId?: string;
  fanpageId?: string;
  chatRequestId?: string;
  lockedReason?: ThreadLockReason;
  unread: number;
  lastMessagePreview?: string;
  lastMessageAt?: string;
  messages: Message[];
};
export type Attachment = {
  file?: File;
  url: string;
  type: "image" | "video" | "document";
  name: string;
  mediaId?: string;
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
/** Backend-declared capabilities (`PostFull.permissions`). `false` is a hard no, never a hint. */
export type PostPermissions = {
  canViewAuthor: boolean;
  canReact: boolean;
  canComment: boolean;
  canRate: boolean;
  canFanpageReply?: boolean;
};
export type Post = {
  permissions?: PostPermissions;
  authorId?: string;
  pageId?: string;
  postType?: "SHARE" | "REVIEW";
  placeId?: string;
  placeProposalId?: string;
  publishStatus?: string;
  version?: number;
  editCount?: number;
  authorScore?: number;
  feedReason?: string;
  reviewAttributes?: { attributeId: string; score: number }[];
  fanpageReplies?: FanpageReviewReply[];
  accessMode?: string;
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
};
export type Preview = Attachment & { layoutId?: string };
export type ComposerDraft = {
  text: string;
  attachments: Attachment[];
  location?: string;
  audience: string | null;
  postType?: "SHARE" | "REVIEW";
  target?: PlaceTarget | null;
  authorScore?: number | null;
  attributes?: DeepReviewDraftRow[];
};
export type LocalReport = {
  postId: string;
  reason: string;
  details: string;
  createdAt: string;
};
