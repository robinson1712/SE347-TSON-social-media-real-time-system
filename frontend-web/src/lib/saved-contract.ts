import { ApiError } from "./api-client.ts";
import { translate, type Locale } from "./i18n.ts";
import type { Post } from "./types.ts";

export interface SavedItemDto {
  id: string;
  targetType: string;
  targetId: string;
  createdAt?: string;
}

export interface ToggleSaveResult {
  saved: boolean;
}

export type SaveDenyReason = "UNAUTHENTICATED" | "ANONYMOUS_READ_ONLY" | "PLACE_CLOSED";

export interface SaveEligibility {
  allowed: boolean;
  action: "save" | "unsave";
  reasonCode?: SaveDenyReason;
}

export function parseSavedItem(raw: unknown): SavedItemDto | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id.trim() : "";
  const targetType = typeof record.targetType === "string" ? record.targetType.trim().toUpperCase() : "";
  const targetId = typeof record.targetId === "string" ? record.targetId.trim() : "";
  if (!id || targetType !== "POST" || !targetId) return null;
  const createdAt = typeof record.createdAt === "string" && record.createdAt.trim() ? record.createdAt.trim() : undefined;
  return createdAt ? { id, targetType: "POST", targetId, createdAt } : { id, targetType: "POST", targetId };
}

export function parseSavedItemList(raw: unknown): SavedItemDto[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (raw && typeof raw === "object") {
    const rec = raw as Record<string, unknown>;
    if (Array.isArray(rec.content)) list = rec.content;
    else if (Array.isArray(rec.items)) list = rec.items;
  }
  const seen = new Set<string>();
  const result: SavedItemDto[] = [];
  for (const entry of list) {
    const parsed = parseSavedItem(entry);
    if (!parsed || seen.has(parsed.targetId)) continue;
    seen.add(parsed.targetId);
    result.push(parsed);
  }
  return result;
}

export function canSavePost(input: {
  authenticated: boolean;
  isSaved: boolean;
  placeClosed?: boolean;
  anonymousReadOnly?: boolean;
}): SaveEligibility {
  const action: "save" | "unsave" = input.isSaved ? "unsave" : "save";
  if (!input.authenticated) {
    return { allowed: false, action, reasonCode: "UNAUTHENTICATED" };
  }
  if (input.anonymousReadOnly) {
    return { allowed: false, action, reasonCode: "ANONYMOUS_READ_ONLY" };
  }
  if (input.placeClosed && !input.isSaved) {
    return { allowed: false, action: "save", reasonCode: "PLACE_CLOSED" };
  }
  return { allowed: true, action };
}

export function orderSavedPosts<T extends Pick<Post, "id">>(
  savedIds: readonly string[],
  posts: readonly T[],
): T[] {
  const byId = new Map<string, T>();
  for (const post of posts) {
    if (post && typeof post.id === "string" && post.id) {
      byId.set(post.id, post);
    }
  }
  const seen = new Set<string>();
  const ordered: T[] = [];
  for (const rawId of savedIds) {
    if (typeof rawId !== "string" || !rawId || seen.has(rawId)) continue;
    const match = byId.get(rawId);
    if (!match) continue;
    seen.add(rawId);
    ordered.push(match);
  }
  return ordered;
}

export function mapSavedError(error: unknown, locale: Locale): string {
  const status =
    error instanceof ApiError
      ? error.status
      : typeof (error as { status?: unknown } | null)?.status === "number"
        ? ((error as { status: number }).status)
        : 0;
  const code =
    error instanceof ApiError
      ? error.code || ""
      : typeof (error as { code?: unknown } | null)?.code === "string"
        ? ((error as { code: string }).code)
        : "";
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";

  if (status === 401) {
    return translate(locale, "saved.errorUnauthorized");
  }
  if (status === 403) {
    return translate(locale, "saved.errorForbidden");
  }
  if (status === 404) {
    return translate(locale, "saved.errorNotFound");
  }
  if (status === 409 && (code === "PLACE_CLOSED" || /PLACE_CLOSED|đóng cửa|closed|relocated/i.test(message))) {
    return translate(locale, "saved.errorPlaceClosed");
  }
  return translate(locale, "saved.errorGeneric");
}
