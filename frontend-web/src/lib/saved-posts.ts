import type { SavedItemDto } from "./backend";
import type { Post } from "./types";

/** Matches ApiError by shape so this module has no runtime imports (and runs in node tests). */
type ApiFailure = Error & { status: number; code?: string };
const isApiFailure = (value: unknown): value is ApiFailure =>
  value instanceof Error && value.name === "ApiError" && typeof (value as ApiFailure).status === "number";

/**
 * Extract unique saved POST IDs in server order (newest saved first).
 */
export function extractSavedPostIds(items: readonly SavedItemDto[]): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const item of items) {
    if (!item || item.targetType !== "POST") continue;
    const id = typeof item.targetId === "string" ? item.targetId.trim() : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

/**
 * Reconcile saved IDs against posts actually returned as readable by the backend.
 * Any post revoked/deleted between /api/saved/mine and /api/posts/batch is omitted.
 */
export function reconcileSavedIds(
  savedIds: readonly string[],
  readablePosts: readonly { id: string }[],
): string[] {
  const readable = new Set(readablePosts.map((post) => post.id));
  const seen = new Set<string>();
  const result: string[] = [];
  for (const id of savedIds) {
    if (!readable.has(id) || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

/**
 * Apply a server-confirmed save/unsave state transition without duplicates.
 * Never call before the API confirms or reconciles the state (PB-66 AC5).
 */
export function applyConfirmedSavedState(
  currentIds: readonly string[],
  postId: string,
  saved: boolean,
): string[] {
  const rest = currentIds.filter((id) => id !== postId);
  return saved ? [postId, ...rest] : rest;
}

/** Fold Vietnamese diacritics (NFD + strip combining marks + đ/Đ -> d) for search matching. */
export function foldVietnamese(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase();
}

/** Case- and diacritic-insensitive match against saved post content, author, and place name. */
export function matchesSavedPostQuery(
  post: Pick<Post, "text" | "author" | "location">,
  query: string,
): boolean {
  const needle = foldVietnamese(query.trim());
  if (!needle) return true;
  const haystack = foldVietnamese(`${post.text || ""} ${post.author || ""} ${post.location || ""}`);
  return haystack.includes(needle);
}

/**
 * Project saved IDs into currently viewable Post cards in newest-saved-first order.
 */
export function selectVisibleSavedPosts(
  savedIds: readonly string[],
  posts: readonly Post[],
  canView: (post: Post) => boolean = () => true,
): Post[] {
  const byId = new Map(posts.map((post) => [post.id, post]));
  const seen = new Set<string>();
  const visible: Post[] = [];
  for (const id of savedIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const post = byId.get(id);
    if (!post) continue;
    if (!canView(post)) continue;
    visible.push(post);
  }
  return visible;
}

export function isSavedOutcomeUnknown(error: unknown): boolean {
  if (isApiFailure(error)) return error.status === 0 || error.status >= 500;
  if (error instanceof Error && (error.name === "SessionChangedError" || error.name === "AbortError")) return false;
  return true;
}

export function isSavedAccessRevoked(error: unknown): boolean {
  return isApiFailure(error) && (error.status === 403 || error.status === 404);
}

export function hasNextSavedPage(
  response: { last?: boolean; totalPages?: number; content?: readonly unknown[] } | null | undefined,
  requestedPage: number,
): boolean {
  if (!response) return false;
  if (typeof response.last === "boolean") return !response.last;
  if (typeof response.totalPages === "number") return requestedPage + 1 < response.totalPages;
  return false;
}

export function savedListErrorMessage(error: unknown): string {
  if (isApiFailure(error)) {
    if (error.status === 401) {
      return "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
    }
    if (error.status === 0 || error.status === 503 || error.status >= 500) {
      return "Chưa tải được danh sách đã lưu, vui lòng thử lại.";
    }
    if (error.message) return error.message;
  }
  if (
    error instanceof Error &&
    error.message &&
    !/^(Failed to fetch|NetworkError|Load failed)$/i.test(error.message)
  ) {
    return error.message;
  }
  return "Chưa tải được danh sách đã lưu, vui lòng thử lại.";
}

export function savedActionErrorMessage(error: unknown, desiredSaved: boolean): string {
  if (isApiFailure(error)) {
    if (error.status === 0 || (error.status >= 500 && /không trả JSON/i.test(error.message))) {
      return desiredSaved
        ? "Mất kết nối khi lưu bài viết. Chưa xác nhận lưu — hãy kiểm tra mạng rồi tải lại hoặc thử lại."
        : "Mất kết nối khi bỏ lưu bài viết. Chưa xác nhận bỏ lưu — hãy kiểm tra mạng rồi tải lại hoặc thử lại.";
    }
    if (error.status === 401) {
      return "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
    }
    if (error.status === 403 || error.code === "PERMISSION_DENIED") {
      return "Bạn không có quyền truy cập bài viết này nên không thể lưu.";
    }
    if (error.status === 404) {
      return "Bài viết không còn tồn tại hoặc đã bị gỡ.";
    }
    if (error.message) return error.message;
  }
  if (error instanceof Error && error.message) return error.message;
  return desiredSaved
    ? "Không thể lưu bài viết. Vui lòng thử lại."
    : "Không thể bỏ lưu bài viết. Vui lòng thử lại.";
}
