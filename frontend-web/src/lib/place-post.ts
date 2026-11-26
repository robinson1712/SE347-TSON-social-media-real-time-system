/** PB-16 / PB-17: every new Post is a SHARE or REVIEW linked to exactly one Place or pending Proposal. */
export type PostKind = "SHARE" | "REVIEW";
export type PostVisibility = "PUBLIC" | "FRIENDS";
export type PlaceTarget = {
  kind: "place" | "proposal";
  id: string;
  name: string;
  detail?: string;
  primaryCategoryId?: string;
};
export type ReviewAttributeAnswer = { attributeId: string; score: number };
export type ReviewAttributeDraft = { attributeId: string; score?: number | null };
export type PlaceLinkedCreated = {
  postId: string;
  postType: PostKind;
  placeId?: string;
  placeProposalId?: string;
  visibility?: PostVisibility;
  publishStatus: "PUBLISHED" | "PENDING_PLACE" | string;
  version?: number;
};
export type ComposerFieldErrors = {
  content?: string;
  target?: string;
  score?: string;
  attributes?: string;
};

export const postKinds: [PostKind, string][] = [["SHARE", "Chia sẻ"], ["REVIEW", "Đánh giá"]];
export const composerAudiences = ["Public", "Friends"] as const;
export type ComposerAudience = (typeof composerAudiences)[number];

/**
 * Place-linked Posts only allow PUBLIC or FRIENDS. Any narrower legacy preference
 * (Only Me, Custom) falls back to FRIENDS so a draft is never widened to PUBLIC.
 */
export function placeAudience(audience?: string | null): ComposerAudience {
  return audience === "Public" ? "Public" : "Friends";
}

export function audienceToVisibility(audience?: string | null): PostVisibility {
  return placeAudience(audience) === "Public" ? "PUBLIC" : "FRIENDS";
}

export function visibilityLabel(visibility?: string | null): string {
  if (visibility === "PUBLIC" || visibility === "Public") return "Công khai";
  if (visibility === "FRIENDS" || visibility === "Friends") return "Bạn bè";
  if (visibility === "PRIVATE" || visibility === "Only Me") return "Chỉ mình tôi";
  if (visibility === "CUSTOM" || visibility === "Custom") return "Tùy chỉnh";
  return visibility || "";
}

export function parseScoreInput(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  return Number(trimmed);
}

function isValidStarScore(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 5;
}

/**
 * PB-17 AC2/AC6: validate all fields before any request leaves the browser.
 * Unrated attributes (score == null) are intentionally omitted, never defaulted to 3.
 */
export function validatePlaceLinkedDraft({
  postType,
  target,
  text,
  hasAttachment,
  score,
  attributes,
}: {
  postType: PostKind;
  target?: PlaceTarget | null;
  text: string;
  hasAttachment: boolean;
  score?: number | null;
  attributes?: ReviewAttributeDraft[];
}): ComposerFieldErrors {
  const errors: ComposerFieldErrors = {};
  if (!text.trim() && !hasAttachment) {
    errors.content = "Nhập nội dung hoặc đính kèm ảnh/video trước khi gửi.";
  }
  if (!target?.id) {
    errors.target = "Chọn địa điểm hoặc đề xuất đang chờ duyệt cho bài viết.";
  }
  if (postType === "REVIEW") {
    if (score === undefined || score === null) {
      errors.score = "Chọn điểm đánh giá từ 1 đến 5.";
    } else if (!isValidStarScore(score)) {
      errors.score = "Điểm đánh giá phải là số nguyên từ 1 đến 5.";
    }
    if (attributes && attributes.length > 0) {
      if (attributes.length > 12) {
        errors.attributes = "Tối đa 12 thuộc tính chuyên sâu cho mỗi bài đánh giá.";
      } else {
        const seen = new Set<string>();
        for (const item of attributes) {
          if (!item.attributeId?.trim() || seen.has(item.attributeId)) {
            errors.attributes = "Danh sách thuộc tính chuyên sâu không hợp lệ.";
            break;
          }
          seen.add(item.attributeId);
          if (item.score !== undefined && item.score !== null && !isValidStarScore(item.score)) {
            errors.attributes = "Điểm thuộc tính chuyên sâu phải là số nguyên từ 1 đến 5.";
            break;
          }
        }
      }
    }
  }
  return errors;
}

export function buildPlaceLinkedPost({
  postType,
  target,
  text,
  mediaIds,
  audience,
  score,
  attributes,
}: {
  postType: PostKind;
  target?: PlaceTarget | null;
  text: string;
  mediaIds: string[];
  audience?: string | null;
  score?: number | null;
  attributes?: ReviewAttributeDraft[];
}) {
  if (!target?.id) throw new Error("Chọn địa điểm hoặc đề xuất đang chờ duyệt cho bài viết.");
  const content = text.trim();
  if (!content && !mediaIds.length) throw new Error("Nhập nội dung hoặc đính kèm ảnh/video.");
  if (mediaIds.length > 20 || mediaIds.some(id => !id) || new Set(mediaIds).size !== mediaIds.length) {
    throw new Error("Tệp đính kèm chưa được tải lên. Hãy thử lại.");
  }
  if (postType === "REVIEW" && !isValidStarScore(score)) {
    throw new Error("Chọn điểm đánh giá từ 1 đến 5.");
  }
  const answeredAttributes: ReviewAttributeAnswer[] = [];
  if (postType === "REVIEW" && attributes?.length) {
    const seen = new Set<string>();
    for (const item of attributes) {
      // Removed or unrated attributes are omitted and NEVER defaulted to 3 (BR-41 / AC6).
      if (item.score === undefined || item.score === null) continue;
      if (!item.attributeId?.trim() || seen.has(item.attributeId) || !isValidStarScore(item.score)) {
        throw new Error("Điểm thuộc tính chuyên sâu phải là số nguyên từ 1 đến 5.");
      }
      seen.add(item.attributeId);
      answeredAttributes.push({ attributeId: item.attributeId, score: item.score });
    }
    if (answeredAttributes.length > 12) {
      throw new Error("Tối đa 12 thuộc tính chuyên sâu cho mỗi bài đánh giá.");
    }
  }
  return {
    postType,
    ...(target.kind === "place" ? { placeId: target.id } : { placeProposalId: target.id }),
    visibility: audienceToVisibility(audience),
    ...(content ? { content } : {}),
    ...(mediaIds.length ? { mediaIds } : {}),
    // A SHARE never carries an author score or attributes (AC1 / AC2a / AC5).
    ...(postType === "REVIEW"
      ? {
          review: {
            authorScore: score!,
            ...(answeredAttributes.length ? { attributes: answeredAttributes } : {}),
          },
        }
      : {}),
  };
}

export function buildVisibilityPatch(visibility: PostVisibility, expectedVersion: number) {
  if (visibility !== "PUBLIC" && visibility !== "FRIENDS") {
    throw new Error("Quyền hiển thị chỉ hỗ trợ Công khai hoặc Bạn bè.");
  }
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
    throw new Error("Phiên bản bài viết không hợp lệ.");
  }
  return { visibility, expectedVersion };
}

/** PB-53: SharePatch body. expectedVersion is the version this tab loaded, never a fresh re-read. */
export function buildSharePatch(content: string, expectedVersion: number) {
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
    throw new Error("Phiên bản bài viết không hợp lệ.");
  }
  const trimmed = content.trim();
  if (!trimmed) throw new Error("Nội dung bài Chia sẻ không được để trống.");
  return { expectedVersion, content: trimmed };
}

function formatRetryAt(retryAt?: unknown): string | undefined {
  if (typeof retryAt !== "string" || !retryAt.trim()) return undefined;
  const date = new Date(retryAt);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toLocaleString("vi-VN");
}

const errorMessages: Record<string, string> = {
  INVALID_PLACE_REFERENCE: "Bài viết phải gắn đúng một địa điểm hoặc một đề xuất đang chờ duyệt (INVALID_PLACE_REFERENCE).",
  INVALID_REVIEW_SCORE: "Bài đánh giá cần điểm từ 1 đến 5 (INVALID_REVIEW_SCORE).",
  INVALID_VISIBILITY: "Bài gắn địa điểm chỉ hỗ trợ chế độ Công khai hoặc Bạn bè (INVALID_VISIBILITY).",
  INVALID_POST_PAYLOAD: "Nội dung bài viết chưa hợp lệ. Kiểm tra lại rồi thử lại (INVALID_POST_PAYLOAD).",
  INVALID_ATTRIBUTE: "Thuộc tính chuyên sâu không hợp lệ hoặc không thuộc lĩnh vực của địa điểm (INVALID_ATTRIBUTE).",
  PLACE_NOT_FOUND: "Địa điểm không còn tồn tại. Hãy chọn địa điểm khác (PLACE_NOT_FOUND).",
  PERMISSION_DENIED: "Bạn không có quyền thực hiện thao tác này với tài khoản hoặc tài nguyên đã chọn (PERMISSION_DENIED).",
  PROPOSAL_ALREADY_DECIDED: "Đề xuất đã được xử lý. Hãy chọn lại địa điểm (PROPOSAL_ALREADY_DECIDED).",
  RESOURCE_NOT_FOUND: "Không tìm thấy tài nguyên hoặc đề xuất. Hãy chọn lại địa điểm (RESOURCE_NOT_FOUND).",
  VISIBILITY_DOWNGRADE_NOT_ALLOWED: "Không thể chuyển bài Công khai về Bạn bè sau khi xuất bản (VISIBILITY_DOWNGRADE_NOT_ALLOWED).",
  CONCURRENT_MODIFICATION: "Bài viết vừa được cập nhật ở nơi khác. Hãy tải lại rồi thử lại (CONCURRENT_MODIFICATION).",
  REVIEW_EDIT_LIMIT_REACHED: "Bài Đánh giá đã dùng hết 2 lượt sửa chung cho nội dung, điểm và thuộc tính (REVIEW_EDIT_LIMIT_REACHED).",
  SHARE_EDIT_LIMIT_REACHED: "Bài Chia sẻ đã dùng hết 2 lượt sửa nội dung và ảnh (SHARE_EDIT_LIMIT_REACHED).",
  USE_TYPED_PATCH: "Bài gắn địa điểm phải được sửa qua chức năng sửa riêng của loại bài (USE_TYPED_PATCH).",
  IDEMPOTENCY_KEY_REUSED: "Khóa chống gửi trùng đã được dùng cho nội dung khác. Hãy thử gửi lại (IDEMPOTENCY_KEY_REUSED).",
};

export function placeLinkedErrorMessage(code?: string, details?: Record<string, unknown>): string | undefined {
  if (!code) return undefined;
  if (code === "PLACE_CLOSED") {
    const status = typeof details?.businessStatus === "string" ? details.businessStatus : undefined;
    if (status === "TEMPORARILY_CLOSED") {
      return "Địa điểm đang tạm đóng cửa nên không nhận bài Đánh giá mới; bạn vẫn có thể đăng bài Chia sẻ (PLACE_CLOSED).";
    }
    if (status === "PERMANENTLY_CLOSED") {
      return "Địa điểm đã đóng cửa vĩnh viễn và không nhận bài viết hoặc cập nhật mới (PLACE_CLOSED).";
    }
    // Comment/reaction/rating writes on a closed Place carry no businessStatus.
    return "Địa điểm đã đóng cửa nên không nhận bình luận, cảm xúc hay chỉnh sửa mới; nội dung cũ vẫn xem được (PLACE_CLOSED).";
  }
  if (code === "REVIEW_COOLDOWN") {
    const retryText = formatRetryAt(details?.retryAt);
    return retryText
      ? `Bạn đã đánh giá địa điểm này trong 30 ngày qua. Bạn có thể đánh giá lại sau ${retryText} hoặc đăng bài Chia sẻ (REVIEW_COOLDOWN).`
      : "Bạn đã đánh giá địa điểm này trong 30 ngày qua. Bạn vẫn có thể đăng bài Chia sẻ (REVIEW_COOLDOWN).";
  }
  return errorMessages[code];
}
