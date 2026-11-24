/** PB-16: every new Post is a SHARE or REVIEW linked to exactly one Place or pending Proposal. */
export type PostKind = "SHARE" | "REVIEW";
export type PlaceTarget = { kind: "place" | "proposal"; id: string; name: string; detail?: string };
export type PlaceLinkedCreated = {
  postId: string;
  postType: PostKind;
  placeId?: string;
  placeProposalId?: string;
  publishStatus: "PUBLISHED" | "PENDING_PLACE" | string;
};

export const postKinds: [PostKind, string][] = [["SHARE", "Chia sẻ"], ["REVIEW", "Đánh giá"]];
export const composerAudiences = ["Public", "Friends"] as const;

/**
 * Place-linked Posts only allow PUBLIC or FRIENDS. Any narrower legacy preference
 * (Only Me, Custom) falls back to FRIENDS so a draft is never widened to PUBLIC.
 */
export function placeAudience(audience?: string | null): (typeof composerAudiences)[number] {
  return audience === "Public" ? "Public" : "Friends";
}

export function buildPlaceLinkedPost({
  postType, target, text, mediaIds, audience, score,
}: {
  postType: PostKind;
  target?: PlaceTarget | null;
  text: string;
  mediaIds: string[];
  audience?: string | null;
  score?: number | null;
}) {
  if (!target?.id) throw new Error("Chọn địa điểm hoặc đề xuất đang chờ duyệt cho bài viết.");
  const content = text.trim();
  if (!content && !mediaIds.length) throw new Error("Nhập nội dung hoặc đính kèm ảnh/video.");
  if (mediaIds.length > 20 || mediaIds.some(id => !id) || new Set(mediaIds).size !== mediaIds.length) {
    throw new Error("Tệp đính kèm chưa được tải lên. Hãy thử lại.");
  }
  if (postType === "REVIEW" && !(Number.isInteger(score) && score! >= 1 && score! <= 5)) {
    throw new Error("Chọn điểm đánh giá từ 1 đến 5.");
  }
  return {
    postType,
    ...(target.kind === "place" ? { placeId: target.id } : { placeProposalId: target.id }),
    visibility: placeAudience(audience) === "Public" ? "PUBLIC" : "FRIENDS",
    ...(content ? { content } : {}),
    ...(mediaIds.length ? { mediaIds } : {}),
    // A SHARE never carries an author score (AC2a / AC5).
    ...(postType === "REVIEW" ? { review: { authorScore: score! } } : {}),
  };
}

const errorMessages: Record<string, string> = {
  INVALID_PLACE_REFERENCE: "Bài viết phải gắn đúng một địa điểm hoặc một đề xuất đang chờ duyệt.",
  INVALID_REVIEW_SCORE: "Bài đánh giá cần điểm từ 1 đến 5.",
  INVALID_VISIBILITY: "Bài gắn địa điểm chỉ hỗ trợ chế độ Công khai hoặc Bạn bè.",
  INVALID_POST_PAYLOAD: "Nội dung bài viết chưa hợp lệ. Kiểm tra lại rồi thử lại.",
  PLACE_NOT_FOUND: "Địa điểm không còn tồn tại. Hãy chọn địa điểm khác.",
  PLACE_CLOSED: "Địa điểm này hiện không nhận loại bài viết bạn chọn.",
  REVIEW_COOLDOWN: "Bạn đã đánh giá địa điểm này trong 30 ngày qua. Bạn vẫn có thể đăng bài Chia sẻ.",
  PROPOSAL_ALREADY_DECIDED: "Đề xuất đã được xử lý. Hãy chọn lại địa điểm.",
  RESOURCE_NOT_FOUND: "Không tìm thấy đề xuất. Hãy chọn lại địa điểm.",
};

export function placeLinkedErrorMessage(code?: string): string | undefined {
  return code ? errorMessages[code] : undefined;
}
