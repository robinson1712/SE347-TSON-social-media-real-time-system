import type { ApiError } from "./api-client.ts";
import { translate, type Locale } from "./i18n.ts";
import { userSafeError, transportErrorMessage } from "./ui-error.ts";
import { isPlaceInteractionClosed, type PlaceBusinessStatus, type PlaceDetail, type PlaceRecordStatus } from "./place-contract.ts";
import { parseProposalView, type ProposalView } from "./proposal-contract.ts";

export const POST_TYPES = ["SHARE", "REVIEW"] as const;
export type PostType = (typeof POST_TYPES)[number];

export const POST_VISIBILITIES = ["PUBLIC", "FRIENDS"] as const;
export type PostVisibility = (typeof POST_VISIBILITIES)[number];

/** Audience labels the product still shows. `PRIVATE` / "Only Me" is retired for new posts (FR-09). */
export const AUDIENCE_OPTIONS = ["Public", "Friends"] as const;
export type AudiencePreference = (typeof AUDIENCE_OPTIONS)[number];

export type ReviewAttributeOption = {
  id: string;
  label: string;
  categoryId: string;
};

/**
 * SRS v1.4 §6.1 / D-04 attribute catalog. The Backend seeds these row IDs in
 * `attribute_definitions`; keep this list in sync with that migration (BR-31).
 */
export const CATEGORY_ATTRIBUTES: Record<string, readonly ReviewAttributeOption[]> = {
  cafe: [
    { id: "drink-quality", label: "Chất lượng đồ uống", categoryId: "cafe" },
    { id: "quiet-space", label: "Không gian yên tĩnh", categoryId: "cafe" },
    { id: "study-work-friendly", label: "Phù hợp học tập/làm việc", categoryId: "cafe" },
    { id: "service-quality", label: "Chất lượng phục vụ", categoryId: "cafe" },
  ],
  "restaurant-food": [
    { id: "food-quality", label: "Chất lượng món ăn", categoryId: "restaurant-food" },
    { id: "hygiene", label: "Vệ sinh", categoryId: "restaurant-food" },
    { id: "comfortable-space", label: "Không gian thoải mái", categoryId: "restaurant-food" },
    { id: "staff-attitude", label: "Thái độ nhân viên", categoryId: "restaurant-food" },
  ],
  "fashion-store": [
    { id: "style-variety", label: "Đa dạng mẫu mã", categoryId: "fashion-store" },
    { id: "value-for-money", label: "Tương xứng giá – chất lượng", categoryId: "fashion-store" },
    { id: "fitting-room", label: "Trải nghiệm phòng thử", categoryId: "fashion-store" },
    { id: "fashion-staff-attitude", label: "Thái độ nhân viên", categoryId: "fashion-store" },
  ],
};

export type PlaceTarget =
  | { kind: "place"; place: PlaceDetail }
  | { kind: "proposal"; proposal: ProposalView };

/** A deep-review row may be unset (score `null`); it is never defaulted to 3 (BR-41). */
export type DeepReviewDraftRow = { attributeId: string; score: number | null };

export type ReviewAttributeAnswer = { attributeId: string; score: number };

export type TypedPostDraft = {
  postType: PostType;
  target: PlaceTarget | null;
  visibility: PostVisibility | string;
  content: string;
  mediaIds: string[];
  authorScore: number | null;
  attributes: readonly DeepReviewDraftRow[];
};

export type TypedPostValidationErrors = {
  target?: string;
  mediaIds?: string;
  authorScore?: string;
  contentOrMedia?: string;
  visibility?: string;
  attributes?: string;
};

export type ShareCreate = {
  postType: "SHARE";
  visibility: PostVisibility;
  placeId?: string;
  placeProposalId?: string;
  content?: string;
  mediaIds?: string[];
};

export type ReviewCreate = {
  postType: "REVIEW";
  visibility: PostVisibility;
  placeId?: string;
  placeProposalId?: string;
  content?: string;
  mediaIds?: string[];
  review: { authorScore: number; attributes?: ReviewAttributeAnswer[] };
};

export type CreateTypedPostBody = ShareCreate | ReviewCreate;

export type TypedPostPublishStatus = "PENDING_PLACE" | "PUBLISHING" | "PUBLISHED" | "DISCARDED" | "DELETED";

export type TypedPostCreatedResponse = {
  postId: string;
  postType: PostType;
  visibility: PostVisibility;
  placeId?: string;
  placeProposalId?: string;
  publishStatus: TypedPostPublishStatus;
  editCount: number;
  version: number;
};

export type VisibilityPatchBody = { visibility: "PUBLIC"; expectedVersion: number };

export const MAX_TYPED_POST_EDITS = 2;
export const MAX_REVIEW_ATTRIBUTES = 12;

export type SharePatchBody = { expectedVersion: number; content?: string; mediaIds?: string[] };
export type ReviewPatchBody = {
  expectedVersion: number;
  content?: string;
  authorScore?: number;
  attributes?: ReviewAttributeAnswer[];
};
export type SharePatchResponse = {
  postId: string;
  postType: "SHARE";
  editCount: number;
  remainingEdits: number;
  version: number;
  content?: string;
  mediaUrls: string[];
};
export type ReviewPatchResponse = {
  reviewId: string;
  postId: string;
  editCount: number;
  remainingEdits: number;
  version: number;
  ratingRecalculation: string;
};
export type TypedEditEligibility =
  | { allowed: true; remainingEdits: number }
  | {
      allowed: false;
      reasonCode: "NOT_TYPED" | "NOT_OWNER" | "NOT_PUBLISHED" | "EDIT_LIMIT_REACHED" | "PLACE_CLOSED";
      remainingEdits: number;
    };

const ATTRIBUTE_IDS = new Set(Object.values(CATEGORY_ATTRIBUTES).flat().map(attribute => attribute.id));
const PROPOSAL_STATUSES = new Set(["PENDING", "APPROVED", "REJECTED"]);
const PUBLISH_STATUSES = new Set<TypedPostPublishStatus>([
  "PENDING_PLACE",
  "PUBLISHING",
  "PUBLISHED",
  "DISCARDED",
  "DELETED",
]);

/** Categories a place can no longer receive new posts for (FR-08 / AT-05). */
export const MAX_POST_MEDIA = 20;
const CLOSED_FOR_POSTING = new Set(["PERMANENTLY_CLOSED", "RELOCATED"]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonBlankString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isStarScore(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= 5;
}

export function attributesForCategory(categoryId: string | null | undefined): readonly ReviewAttributeOption[] {
  if (typeof categoryId !== "string") return [];
  return CATEGORY_ATTRIBUTES[categoryId] ?? [];
}

export function targetCategoryId(target: PlaceTarget | null | undefined): string | null {
  if (!target) return null;
  const categoryId = target.kind === "place" ? target.place.primaryCategoryId : target.proposal.primaryCategoryId;
  return isNonBlankString(categoryId) ? categoryId : null;
}

export function canPostToTarget(target: PlaceTarget, postType: PostType): { allowed: true } | { allowed: false; reason: string } {
  if (target.kind === "proposal") {
    return target.proposal.status === "PENDING"
      ? { allowed: true }
      : { allowed: false, reason: "Đề xuất này đã được xử lý. Chọn đề xuất khác đang chờ duyệt." };
  }
  const status = target.place.businessStatus;
  if (isPlaceInteractionClosed(target.place)) {
    return { allowed: false, reason: "Địa điểm đã đóng cửa hoặc chuyển chỗ nên không nhận bài viết mới." };
  }
  if (status === "TEMPORARILY_CLOSED" && postType === "REVIEW") {
    return { allowed: false, reason: "Địa điểm đang tạm đóng cửa nên chỉ có thể chia sẻ, chưa thể đánh giá." };
  }
  return { allowed: true };
}

function validateAttributes(draft: TypedPostDraft): string | undefined {
  const categoryId = targetCategoryId(draft.target);
  const allowed = new Set(attributesForCategory(categoryId).map(attribute => attribute.id));
  const seen = new Set<string>();
  for (const row of draft.attributes) {
    if (!isPlainObject(row) || !isNonBlankString(row.attributeId)) return "Thuộc tính đánh giá không hợp lệ.";
    if (!allowed.has(row.attributeId)) return "Thuộc tính không thuộc lĩnh vực của địa điểm đã chọn.";
    if (seen.has(row.attributeId)) return "Mỗi thuộc tính chỉ được đánh giá một lần.";
    seen.add(row.attributeId);
    if (row.score !== null && !isStarScore(row.score)) return "Điểm thuộc tính phải là số sao nguyên từ 1 đến 5.";
  }
  return undefined;
}

export function validateTypedPostDraft(draft: TypedPostDraft): TypedPostValidationErrors | null {
  const errors: TypedPostValidationErrors = {};
  if (!draft.target) {
    errors.target = "Chọn một địa điểm hoặc đề xuất đang chờ duyệt để gắn vào bài viết.";
  } else {
    const verdict = canPostToTarget(draft.target, draft.postType);
    if (!verdict.allowed) errors.target = verdict.reason;
  }
  if (!POST_VISIBILITIES.includes(draft.visibility as PostVisibility)) {
    errors.visibility = "Chế độ hiển thị chỉ có thể là Công khai hoặc Bạn bè.";
  }
  if (draft.postType === "REVIEW" && !isStarScore(draft.authorScore)) {
    errors.authorScore = "Đánh giá cần số sao nguyên từ 1 đến 5.";
  }
  const hasContent = typeof draft.content === "string" && draft.content.trim().length > 0;
  const hasMedia = Array.isArray(draft.mediaIds) && draft.mediaIds.length > 0;
  if (!hasContent && !hasMedia) errors.contentOrMedia = "Nhập nội dung hoặc đính kèm ít nhất một ảnh/video.";
  if (Array.isArray(draft.mediaIds) && draft.mediaIds.length > MAX_POST_MEDIA) {
    errors.mediaIds = `Mỗi bài viết chỉ được đính kèm tối đa ${MAX_POST_MEDIA} ảnh/video.`;
  }
  if (draft.postType === "REVIEW") {
    const attributeError = validateAttributes(draft);
    if (attributeError) errors.attributes = attributeError;
  }
  return Object.keys(errors).length ? errors : null;
}

export function buildCreateTypedPostBody(draft: TypedPostDraft): CreateTypedPostBody {
  const visibility = (POST_VISIBILITIES.includes(draft.visibility as PostVisibility)
    ? draft.visibility
    : "PUBLIC") as PostVisibility;
  const shared: Omit<ShareCreate, "postType"> = { visibility };
  if (draft.target?.kind === "place") shared.placeId = draft.target.place.id;
  else if (draft.target?.kind === "proposal") shared.placeProposalId = draft.target.proposal.id;
  const content = typeof draft.content === "string" ? draft.content.trim() : "";
  if (content) shared.content = content;
  const mediaIds = Array.isArray(draft.mediaIds) ? [...new Set(draft.mediaIds.filter(isNonBlankString))] : [];
  if (mediaIds.length) shared.mediaIds = mediaIds;

  if (draft.postType === "SHARE") return { postType: "SHARE", ...shared };

  const answers: ReviewAttributeAnswer[] = [];
  const seen = new Set<string>();
  for (const row of draft.attributes) {
    if (!isPlainObject(row) || !isNonBlankString(row.attributeId)) continue;
    if (!ATTRIBUTE_IDS.has(row.attributeId) || !isStarScore(row.score) || seen.has(row.attributeId)) continue;
    seen.add(row.attributeId);
    answers.push({ attributeId: row.attributeId, score: row.score });
  }
  // REVIEW always sends an integer authorScore; unset deep-review rows are omitted (BR-41).
  const review: ReviewCreate["review"] = { authorScore: isStarScore(draft.authorScore) ? draft.authorScore : 0 };
  if (answers.length) review.attributes = answers;
  return { postType: "REVIEW", ...shared, review };
}

export function parseTypedPostCreated(value: unknown): TypedPostCreatedResponse | null {
  if (!isPlainObject(value)) return null;
  const { postId, postType, visibility, placeId, placeProposalId, publishStatus, editCount, version } = value;
  if (!isNonBlankString(postId)) return null;
  if (postType !== "SHARE" && postType !== "REVIEW") return null;
  if (visibility !== "PUBLIC" && visibility !== "FRIENDS") return null;
  if (typeof publishStatus !== "string" || !PUBLISH_STATUSES.has(publishStatus as TypedPostPublishStatus)) return null;
  if (typeof editCount !== "number" || !Number.isSafeInteger(editCount) || editCount < 0 || editCount > 2) return null;
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1) return null;
  const hasPlace = isNonBlankString(placeId);
  const hasProposal = isNonBlankString(placeProposalId);
  if (hasPlace === hasProposal) return null;
  if (publishStatus === "PENDING_PLACE" && !hasProposal) return null;
  if (publishStatus === "PUBLISHED" && !hasPlace) return null;
  const parsed: TypedPostCreatedResponse = {
    postId,
    postType,
    visibility,
    publishStatus: publishStatus as TypedPostPublishStatus,
    editCount,
    version,
  };
  if (hasPlace) parsed.placeId = placeId as string;
  if (hasProposal) parsed.placeProposalId = placeProposalId as string;
  return parsed;
}

export function normalizeAudiencePreference(value: unknown): AudiencePreference {
  if (value === "Friends") return "Friends";
  if (value === "Public") return "Public";
  // Legacy "Only Me" / PRIVATE drafts migrate to Friends instead of failing (FR-09).
  if (typeof value === "string" && ["Only Me", "PRIVATE", "Private", "CUSTOM", "Custom"].includes(value.trim())) return "Friends";
  return "Public";
}

export function visibilityFromAudience(audience: AudiencePreference | string | null | undefined): PostVisibility {
  return normalizeAudiencePreference(audience) === "Friends" ? "FRIENDS" : "PUBLIC";
}

/** Merge a Place chosen elsewhere (e.g. `/places/[id]` CTA) into the current composer draft. */
export function openComposerDraftForPlace<T extends TypedPostDraft>(current: T, place: PlaceDetail): T {
  const next: T = { ...current, target: { kind: "place", place } };
  const categoryChanged = targetCategoryId(current.target) !== targetCategoryId({ kind: "place", place });
  if (categoryChanged) {
    // Attribute IDs are category-scoped; stale rows would fail INVALID_ATTRIBUTE on the server.
    next.attributes = [];
    next.authorScore = null;
  }
  if (place.businessStatus === "TEMPORARILY_CLOSED" && next.postType === "REVIEW") {
    // REVIEW is blocked on a temporarily closed Place; do not strand the user on a locked tab.
    next.postType = "SHARE";
    next.authorScore = null;
    next.attributes = [];
  }
  return next;
}

/** Merge a caller's own PENDING proposal (e.g. from `/proposals` "My proposals") into the composer draft. */
export function openComposerDraftForProposal<
  T extends {
    postType?: PostType;
    target?: PlaceTarget | null;
    authorScore?: number | null;
    attributes?: readonly DeepReviewDraftRow[];
  },
>(current: T, proposal: ProposalView): T {
  const nextTarget: PlaceTarget = { kind: "proposal", proposal };
  const categoryChanged = targetCategoryId(current.target) !== targetCategoryId(nextTarget);
  return {
    ...current,
    postType: current.postType === "REVIEW" ? "REVIEW" : "SHARE",
    target: nextTarget,
    ...(categoryChanged ? { attributes: [], authorScore: null } : {}),
  };
}

export function createIdempotencyKey(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  } catch { /* Fall back for environments without Web Crypto. */ }
  return `idem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function sameStringSet(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a);
  const right = new Set(b);
  if (left.size !== right.size) return false;
  for (const item of left) {
    if (!right.has(item)) return false;
  }
  return true;
}

function normalizeReviewAnswers(
  rows: readonly DeepReviewDraftRow[],
  categoryId: string | null,
): { answers: ReviewAttributeAnswer[]; error?: string } {
  const allowed = categoryId ? new Set(attributesForCategory(categoryId).map(attribute => attribute.id)) : null;
  const seen = new Set<string>();
  const answers: ReviewAttributeAnswer[] = [];
  for (const row of rows) {
    if (!isPlainObject(row) || !isNonBlankString(row.attributeId)) {
      return { answers: [], error: "Thuộc tính đánh giá không hợp lệ." };
    }
    if (seen.has(row.attributeId)) {
      return { answers: [], error: "Mỗi thuộc tính chỉ được đánh giá một lần." };
    }
    seen.add(row.attributeId);
    if (row.score === null) continue;
    if (!isStarScore(row.score)) {
      return { answers: [], error: "Điểm thuộc tính phải là số sao nguyên từ 1 đến 5." };
    }
    if (allowed && !allowed.has(row.attributeId)) {
      return { answers: [], error: "Thuộc tính không thuộc lĩnh vực của địa điểm đã chọn." };
    }
    answers.push({ attributeId: row.attributeId, score: row.score });
  }
  if (answers.length > MAX_REVIEW_ATTRIBUTES) {
    return { answers: [], error: `Chỉ được đánh giá tối đa ${MAX_REVIEW_ATTRIBUTES} thuộc tính.` };
  }
  answers.sort((a, b) => a.attributeId.localeCompare(b.attributeId));
  return { answers };
}

export function extractMediaIdFromUrl(url: string): string | null {
  if (typeof url !== "string") return null;
  const match = url.match(/^\/api\/media\/([a-zA-Z0-9-]+)\/content\/[^/?#]+(?:\?.*)?$/);
  return match ? match[1] : null;
}

export function getTypedEditEligibility(
  post: { own?: boolean; postType?: string; publishStatus?: string; editCount?: number },
  placeBusinessStatus?: PlaceBusinessStatus | null,
  placeRecordStatus?: PlaceRecordStatus | null,
): TypedEditEligibility {
  const typed = post.postType === "SHARE" || post.postType === "REVIEW";
  if (!typed) return { allowed: false, reasonCode: "NOT_TYPED", remainingEdits: 0 };
  const editCount =
    typeof post.editCount === "number" && Number.isSafeInteger(post.editCount) && post.editCount >= 0
      ? post.editCount
      : 0;
  const remainingEdits = Math.max(0, MAX_TYPED_POST_EDITS - editCount);
  if (!post.own) return { allowed: false, reasonCode: "NOT_OWNER", remainingEdits };
  if (post.publishStatus !== undefined && post.publishStatus !== "PUBLISHED") {
    return { allowed: false, reasonCode: "NOT_PUBLISHED", remainingEdits };
  }
  if (placeRecordStatus && placeRecordStatus !== "ACTIVE") {
    return { allowed: false, reasonCode: "PLACE_CLOSED", remainingEdits };
  }
  if (placeBusinessStatus && CLOSED_FOR_POSTING.has(placeBusinessStatus)) {
    return { allowed: false, reasonCode: "PLACE_CLOSED", remainingEdits };
  }
  if (post.postType === "REVIEW" && placeBusinessStatus === "TEMPORARILY_CLOSED") {
    return { allowed: false, reasonCode: "PLACE_CLOSED", remainingEdits };
  }
  if (remainingEdits <= 0) return { allowed: false, reasonCode: "EDIT_LIMIT_REACHED", remainingEdits: 0 };
  return { allowed: true, remainingEdits };
}

export function buildSharePatchBody(input: {
  expectedVersion: number;
  initialContent: string;
  nextContent: string;
  initialMediaIds: readonly string[];
  nextMediaIds: readonly string[];
  initialExternalUrls?: readonly string[];
  nextExternalUrls?: readonly string[];
}): { body: SharePatchBody | null; error?: string } {
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
    return { body: null, error: "Phiên bản bài viết không hợp lệ. Tải lại bài viết rồi thử lại." };
  }
  const initialTrim = typeof input.initialContent === "string" ? input.initialContent.trim() : "";
  const nextTrim = typeof input.nextContent === "string" ? input.nextContent.trim() : "";
  const initialIds = [...new Set(input.initialMediaIds.filter(isNonBlankString))];
  const nextIds = [...new Set(input.nextMediaIds.filter(isNonBlankString))];
  const initialExt = [...new Set((input.initialExternalUrls ?? []).filter(isNonBlankString))];
  const nextExt = [...new Set((input.nextExternalUrls ?? []).filter(isNonBlankString))];

  if (nextIds.length > MAX_POST_MEDIA) {
    return { body: null, error: `Mỗi bài viết chỉ được đính kèm tối đa ${MAX_POST_MEDIA} ảnh/video.` };
  }
  if (initialTrim.length > 0 && nextTrim.length === 0) {
    return { body: null, error: "Không thể xóa trắng nội dung đã có của bài viết." };
  }
  const extChanged = !sameStringSet(initialExt, nextExt);
  const idsChanged = !sameStringSet(initialIds, nextIds);
  const mediaChanged = extChanged || idsChanged;
  if (mediaChanged && nextExt.length > 0) {
    return { body: null, error: "Hãy gỡ các ảnh liên kết ngoài cũ trước khi thay đổi danh sách ảnh/video." };
  }
  if (nextTrim.length === 0 && nextIds.length === 0 && nextExt.length === 0) {
    return { body: null, error: "Nhập nội dung hoặc giữ ít nhất một ảnh/video." };
  }
  const contentChanged = nextTrim !== initialTrim;
  if (!contentChanged && !mediaChanged) return { body: null };

  const body: SharePatchBody = { expectedVersion: input.expectedVersion };
  if (contentChanged) body.content = nextTrim;
  if (mediaChanged) body.mediaIds = nextIds;
  return { body };
}

export function buildReviewPatchBody(input: {
  expectedVersion: number;
  initialContent: string;
  nextContent: string;
  initialAuthorScore: number;
  nextAuthorScore: number | null;
  initialAttributes: readonly ReviewAttributeAnswer[];
  nextAttributes: readonly DeepReviewDraftRow[];
  categoryId: string | null;
}): { body: ReviewPatchBody | null; error?: string } {
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
    return { body: null, error: "Phiên bản bài viết không hợp lệ. Tải lại bài viết rồi thử lại." };
  }
  if (!isStarScore(input.nextAuthorScore)) {
    return { body: null, error: "Đánh giá cần số sao nguyên từ 1 đến 5." };
  }
  const initialTrim = typeof input.initialContent === "string" ? input.initialContent.trim() : "";
  const nextTrim = typeof input.nextContent === "string" ? input.nextContent.trim() : "";
  if (initialTrim.length > 0 && nextTrim.length === 0) {
    return { body: null, error: "Không thể xóa trắng nội dung đã có của bài đánh giá." };
  }
  const { answers: nextSorted, error: attrError } = normalizeReviewAnswers(input.nextAttributes, input.categoryId);
  if (attrError) return { body: null, error: attrError };

  const initialSorted = [...input.initialAttributes]
    .filter(item => isNonBlankString(item.attributeId) && isStarScore(item.score))
    .map(item => ({ attributeId: item.attributeId, score: item.score }))
    .sort((a, b) => a.attributeId.localeCompare(b.attributeId));

  const contentChanged = nextTrim !== initialTrim;
  const scoreChanged = input.nextAuthorScore !== input.initialAuthorScore;
  const attrsChanged =
    initialSorted.length !== nextSorted.length ||
    initialSorted.some(
      (item, index) => item.attributeId !== nextSorted[index].attributeId || item.score !== nextSorted[index].score,
    );

  if (!contentChanged && !scoreChanged && !attrsChanged) return { body: null };

  const body: ReviewPatchBody = { expectedVersion: input.expectedVersion };
  if (contentChanged) body.content = nextTrim;
  if (scoreChanged) body.authorScore = input.nextAuthorScore;
  if (attrsChanged) body.attributes = nextSorted;
  return { body };
}

export function canUpgradeVisibility(
  post: { own?: boolean; audience?: string; postType?: string; publishStatus?: string; version?: number },
  placeBusinessStatus?: PlaceBusinessStatus | null,
): boolean {
  if (placeBusinessStatus && CLOSED_FOR_POSTING.has(placeBusinessStatus)) return false;
  // Only typed, published posts with a valid server version may be promoted (FR-09).
  const typed = post.postType === "SHARE" || post.postType === "REVIEW";
  const hasVersion = typeof post.version === "number" && Number.isSafeInteger(post.version) && post.version >= 1;
  return Boolean(post.own) && typed && post.audience === "Friends" && post.publishStatus === "PUBLISHED" && hasVersion;
}

export function canLegacyEditPost(post: { own?: boolean; postType?: string }): boolean {
  return Boolean(post.own) && post.postType !== "SHARE" && post.postType !== "REVIEW";
}

type LocalizedMessage = { vi: string; en: string };

const ERROR_MESSAGES: Record<string, LocalizedMessage> = {
  REVIEW_COOLDOWN: {
    vi: "Bạn vừa đánh giá địa điểm này. Vui lòng chờ hết thời gian cooldown rồi đăng lại.",
    en: "You recently reviewed this place. Please wait until the cooldown expires.",
  },
  PLACE_CLOSED: {
    vi: "Địa điểm này đã đóng cửa nên không nhận bài viết mới.",
    en: "This place is closed and does not accept new posts.",
  },
  PROPOSAL_ALREADY_DECIDED: {
    vi: "Đề xuất này đã được duyệt hoặc từ chối. Chọn đề xuất khác đang chờ duyệt.",
    en: "This proposal has already been decided. Choose another pending proposal.",
  },
  INVALID_ATTRIBUTE: {
    vi: "Thuộc tính đánh giá không khớp lĩnh vực của địa điểm. Kiểm tra lại danh sách thuộc tính.",
    en: "Review attributes do not match this place's category. Please check your selection.",
  },
  INVALID_REVIEW_SCORE: {
    vi: "Số sao đánh giá phải là số nguyên từ 1 đến 5.",
    en: "Rating score must be a whole number from 1 to 5.",
  },
  VISIBILITY_DOWNGRADE_NOT_ALLOWED: {
    vi: "Không thể chuyển bài về Bạn bè. Chỉ hỗ trợ chuyển một chiều sang Công khai.",
    en: "Visibility can only be upgraded one-way to Public.",
  },
  IDEMPOTENCY_KEY_REUSED: {
    vi: "Yêu cầu trước đã dùng khóa này cho dữ liệu khác. Hãy gửi lại với nội dung hiện tại.",
    en: "This idempotency key was reused for a different payload. Please submit again.",
  },
  VISIBILITY_NOT_SUPPORTED: {
    vi: "Máy chủ chưa hỗ trợ đổi chế độ hiển thị. Bài viết vẫn giữ nguyên ở chế độ Bạn bè.",
    en: "Server does not support changing visibility yet. Post remains Friends-only.",
  },
  PLACE_NOT_FOUND: {
    vi: "Không tìm thấy địa điểm này. Chọn địa điểm khác rồi gửi lại.",
    en: "Place not found. Choose another place and try again.",
  },
  RESOURCE_NOT_FOUND: {
    vi: "Không tìm thấy dữ liệu cần thiết. Tải lại trang rồi thử lại.",
    en: "Requested resource was not found. Reload the page and try again.",
  },
  PERMISSION_DENIED: {
    vi: "Bạn không có quyền thực hiện thao tác này với bài viết hoặc địa điểm đó.",
    en: "You do not have permission to perform this action.",
  },
  INVALID_POST_PAYLOAD: {
    vi: "Dữ liệu bài viết không hợp lệ. Kiểm tra lại nội dung, địa điểm và số sao.",
    en: "Invalid post payload. Please check content, place, and rating.",
  },
  INVALID_PLACE_REFERENCE: {
    vi: "Địa điểm hoặc đề xuất gắn vào bài viết không hợp lệ. Chọn lại giúp mình.",
    en: "Invalid place or proposal reference. Please select again.",
  },
  INVALID_VISIBILITY: {
    vi: "Chế độ hiển thị không hợp lệ. Chỉ hỗ trợ Công khai hoặc Bạn bè.",
    en: "Invalid visibility. Only Public or Friends is supported.",
  },
  CONCURRENT_MODIFICATION: {
    vi: "Bài viết vừa được thay đổi ở nơi khác. Tải lại để lấy bản mới nhất.",
    en: "This post was modified elsewhere. Refreshed to the latest version — please retry.",
  },
  SHARE_EDIT_LIMIT_REACHED: {
    vi: "Bài chia sẻ (SHARE) này đã dùng hết 2/2 lượt chỉnh sửa.",
    en: "This SHARE post has reached its 2/2 edit limit.",
  },
  REVIEW_EDIT_LIMIT_REACHED: {
    vi: "Bài đánh giá (REVIEW) này đã dùng hết 2/2 lượt chỉnh sửa.",
    en: "This REVIEW post has reached its 2/2 edit limit.",
  },
  IMMUTABLE_FIELD: {
    vi: "Không thể thay đổi loại bài viết, địa điểm hoặc quyền riêng tư khi chỉnh sửa.",
    en: "Post type, place, and visibility cannot be changed when editing.",
  },
  SELF_RATING_NOT_ALLOWED: {
    vi: "Bạn không thể tự chấm điểm bài đánh giá của chính mình.",
    en: "You cannot rate your own review.",
  },
  REVIEW_NOT_RATEABLE: {
    vi: "Bài đánh giá này hiện không thể chấm điểm cộng đồng.",
    en: "This review is not eligible for community rating.",
  },
};

export type TypedPostErrorContext = "create" | "visibility" | "edit" | "rating" | "interact";

const PLACE_CLOSED_BY_CONTEXT: Record<TypedPostErrorContext, LocalizedMessage> = {
  create: ERROR_MESSAGES.PLACE_CLOSED,
  visibility: {
    vi: "Địa điểm đã đóng cửa vĩnh viễn hoặc chuyển đi — không thể đổi chế độ hiển thị.",
    en: "This place is permanently closed or relocated — visibility cannot be changed.",
  },
  edit: {
    vi: "Địa điểm hiện đang đóng cửa nên không thể chỉnh sửa bài viết này.",
    en: "This place is closed and does not allow editing this post.",
  },
  rating: {
    vi: "Địa điểm đã đóng cửa — không thể chấm điểm bài đánh giá này.",
    en: "This place is closed — community rating is disabled.",
  },
  interact: {
    vi: "Địa điểm đã đóng cửa — không thể tương tác hay bình luận mới.",
    en: "This place is closed — new reactions and comments are locked.",
  },
};

export function mapTypedPostError(
  error: unknown,
  context: TypedPostErrorContext = "create",
  locale: Locale = "vi",
): string {
  const lang: Locale = locale === "en" ? "en" : "vi";
  // 501 is not a failure here: it means the visibility upgrade is unsupported (mapped below).
  const transport = (error as ApiError | null)?.status === 501 ? null : transportErrorMessage(error, lang);
  if (transport) return transport;
  if (error instanceof Error) {
    const code = (error as ApiError).code;
    if (code === "PLACE_CLOSED") return PLACE_CLOSED_BY_CONTEXT[context][lang];
    if (typeof code === "string" && ERROR_MESSAGES[code]) return ERROR_MESSAGES[code][lang];
    const status = (error as ApiError).status;
    // An unmounted PATCH endpoint only means "unsupported" for the visibility upgrade.
    if (context === "visibility" && (status === 404 || status === 501)) {
      return ERROR_MESSAGES.VISIBILITY_NOT_SUPPORTED[lang];
    }
    if (context === "rating" && status === 429) return translate(lang, "rating.rateLimited");
    if (status === 404) return ERROR_MESSAGES.RESOURCE_NOT_FOUND[lang];
    if (status === 403) return ERROR_MESSAGES.PERMISSION_DENIED[lang];
    if (status === 409) return ERROR_MESSAGES.CONCURRENT_MODIFICATION[lang];
    const generic = lang === "en" ? "Could not send request. Please try again." : "Không gửi được yêu cầu. Vui lòng thử lại.";
    if (typeof error.message === "string" && error.message.trim()) return userSafeError(error, generic, lang);
  }
  return lang === "en" ? "Could not send request. Please try again." : "Không gửi được yêu cầu. Vui lòng thử lại.";
}

const RECENT_PROPOSALS_LIMIT = 10;
export const recentProposalsKey = (accountId: string) => `vibesocial.recentProposals.${accountId}`;

function resolveStorage(storage?: Storage): Storage | undefined {
  if (storage) return storage;
  try {
    return typeof window === "undefined" ? undefined : window.sessionStorage;
  } catch {
    return undefined;
  }
}

export function loadRecentPendingProposals(accountId: string, storage?: Storage): ProposalView[] {
  if (!accountId) return [];
  const store = resolveStorage(storage);
  if (!store) return [];
  try {
    const raw = store.getItem(recentProposalsKey(accountId));
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const result: ProposalView[] = [];
    for (const item of parsed) {
      const proposal = parseProposalView(item);
      if (!proposal || proposal.status !== "PENDING" || seen.has(proposal.id)) continue;
      seen.add(proposal.id);
      result.push(proposal);
    }
    return result;
  } catch {
    return [];
  }
}

export function rememberPendingProposal(accountId: string, proposal: ProposalView, storage?: Storage): void {
  // Only PENDING proposals may receive posts, so only they are worth replaying.
  if (!accountId || proposal.status !== "PENDING" || !PROPOSAL_STATUSES.has(proposal.status)) return;
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    const existing = loadRecentPendingProposals(accountId, store).filter(item => item.id !== proposal.id);
    const next = [proposal, ...existing].slice(0, RECENT_PROPOSALS_LIMIT);
    store.setItem(recentProposalsKey(accountId), JSON.stringify(next));
  } catch { /* Memory draft still works when browser storage is unavailable. */ }
}

/** Reconcile cached PENDING proposals with authoritative `GET /api/place-proposals/me` results. */
export function syncRecentPendingProposals(
  accountId: string,
  proposals: readonly ProposalView[],
  storage?: Storage,
): void {
  if (!accountId) return;
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    const seen = new Set<string>();
    const pending: ProposalView[] = [];
    for (const item of proposals) {
      if (!item || item.status !== "PENDING" || !PROPOSAL_STATUSES.has(item.status) || seen.has(item.id)) {
        continue;
      }
      seen.add(item.id);
      pending.push(item);
      if (pending.length >= RECENT_PROPOSALS_LIMIT) break;
    }
    if (pending.length === 0) {
      store.removeItem(recentProposalsKey(accountId));
    } else {
      store.setItem(recentProposalsKey(accountId), JSON.stringify(pending));
    }
  } catch { /* Best-effort cache sync. */ }
}
