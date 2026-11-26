/** Matches ApiError by shape so this module has no runtime imports (and runs in node tests). */
type ApiFailure = Error & { status: number; code?: string };
const isApiFailure = (value: unknown): value is ApiFailure =>
  value instanceof Error && value.name === "ApiError" && typeof (value as ApiFailure).status === "number";

/**
 * PB-64 AC6: the POST may or may not have been stored — the response was lost (network,
 * timeout) or the gateway answered 5xx. The UI must reload the list to compare instead of
 * reporting success, and must never send the POST again on its own.
 */
export function isOutcomeUnknown(failure: unknown): boolean {
  if (isApiFailure(failure)) return failure.status === 0 || failure.status >= 500;
  if (failure instanceof Error && (failure.name === "SessionChangedError" || failure.name === "AbortError")) return false;
  return true;
}

export const UNKNOWN_OUTCOME_MESSAGE =
  "Chưa xác nhận được bình luận do mất phản hồi mạng. Danh sách bình luận đã được tải lại để đối chiếu — kiểm tra trước khi gửi lại.";

/** Vietnamese message for a failed comment create/edit, by the backend's stable error code. */
export function commentErrorMessage(failure: unknown): string {
  if (isApiFailure(failure)) {
    if (failure.code === "PLACE_CLOSED") return "Địa điểm đã đóng cửa vĩnh viễn nên không thể bình luận mới. Bình luận cũ vẫn được giữ.";
    if (failure.code === "PERMISSION_DENIED" || failure.status === 403) return "Bạn không có quyền bình luận bài viết này.";
    if (failure.status === 404) return "Bài viết hoặc bình luận không còn tồn tại hoặc bạn không xem được.";
    if (isOutcomeUnknown(failure)) return UNKNOWN_OUTCOME_MESSAGE;
    return failure.message;
  }
  if (isOutcomeUnknown(failure)) return UNKNOWN_OUTCOME_MESSAGE;
  return failure instanceof Error ? failure.message : "Không gửi được bình luận.";
}

/** Owner of a Post for the existing comment request; legacy and place-linked shapes both work. */
export function commentTargetOwnerId(post: { authorId?: string | null; author?: { id?: string | null } | null }): string | undefined {
  return post.author?.id || post.authorId || undefined;
}
