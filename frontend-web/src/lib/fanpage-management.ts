/** PB-33: management of the Official Fanpage of a Place. Mirrors the fanpage-service and post-service rules. */
import type { VerificationDto } from "./fanpage-verification";

export const days = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"] as const;
export type Day = (typeof days)[number];
export const dayLabels: Record<Day, string> = {
  MON: "Thứ 2", TUE: "Thứ 3", WED: "Thứ 4", THU: "Thứ 5", FRI: "Thứ 6", SAT: "Thứ 7", SUN: "Chủ nhật",
};

export type OpeningSlot = { day: Day; open: string; close: string };
export type Amenity = { id: string; name: string };
export type SelfDeclaredDto = {
  placeId: string; declared: boolean; fanpageId?: string | null; openingHours: OpeningSlot[];
  menuMediaIds: string[]; photoMediaIds: string[]; amenities: Amenity[]; updatedAt?: string | null;
};
export type ManagedPlace = { pageId: string; pageName: string; placeId: string };

export const MAX_OPENING_SLOTS = 21;
export const MAX_MEDIA = 20;
export const MAX_AMENITIES = 20;
export const MAX_REPLY_LENGTH = 2000;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** AC2: the managed Place list only contains Places whose verification is APPROVED (official). */
export function officialPlacesOf(
  pages: readonly { id: string; name: string }[],
  verificationsByPage: Record<string, readonly VerificationDto[]>,
): ManagedPlace[] {
  return pages.flatMap(page => (verificationsByPage[page.id] ?? [])
    .filter(item => item.status === "APPROVED")
    .map(item => ({ pageId: page.id, pageName: page.name, placeId: item.placeId })));
}

/** AC2: validates opening hours the same way the backend does, so a bad form never reaches the API. */
export function normalizeOpeningHours(slots: readonly OpeningSlot[]): OpeningSlot[] {
  if (slots.length > MAX_OPENING_SLOTS) throw new Error(`Tối đa ${MAX_OPENING_SLOTS} khung giờ.`);
  const seen = new Set<string>();
  return slots.map(slot => {
    const open = slot.open.trim(), close = slot.close.trim();
    if (!days.includes(slot.day) || !TIME.test(open) || !TIME.test(close) || open === close) {
      throw new Error("Giờ mở cửa không hợp lệ: nhập giờ dạng HH:mm và giờ đóng khác giờ mở.");
    }
    if (seen.has(slot.day + open)) throw new Error("Không được trùng khung giờ mở cửa trong cùng một ngày.");
    seen.add(slot.day + open);
    return { day: slot.day, open, close };
  });
}

function uniqueIds(ids: readonly string[], max: number, label: string): string[] {
  const clean = ids.map(id => id.trim()).filter(Boolean);
  if (clean.length > max) throw new Error(`${label}: tối đa ${max} mục.`);
  if (new Set(clean).size !== clean.length) throw new Error(`${label}: có mục bị trùng.`);
  return clean;
}

/**
 * AC2: builds the only body a Fanpage may send. Canonical fields (name, address, coordinates,
 * category, rating, attributes) are never added, so the backend's 403 is not triggered by the UI.
 */
export function buildSelfDeclaredRequest(input: {
  openingHours: readonly OpeningSlot[]; menuMediaIds: readonly string[];
  photoMediaIds: readonly string[]; amenityIds: readonly string[];
}) {
  return {
    openingHours: normalizeOpeningHours(input.openingHours),
    menuMediaIds: uniqueIds(input.menuMediaIds, MAX_MEDIA, "Ảnh menu"),
    photoMediaIds: uniqueIds(input.photoMediaIds, MAX_MEDIA, "Ảnh không gian"),
    amenityIds: uniqueIds(input.amenityIds, MAX_AMENITIES, "Tiện ích"),
  };
}

/** AC3: an official reply is 1–2000 characters after trimming. */
export function replyRequest(content: string): { content: string } {
  const clean = content.trim();
  if (!clean) throw new Error("Nhập nội dung phản hồi.");
  if (clean.length > MAX_REPLY_LENGTH) throw new Error(`Phản hồi tối đa ${MAX_REPLY_LENGTH} ký tự.`);
  return { content: clean };
}

/** AC3: reply stored by the backend; names the Fanpage only, never the manager account. */
export type OfficialReply = { fanpageId?: string | null; content: string; createdAt?: string | null; updatedAt?: string | null };
export type ManagedReview = {
  id?: string; postId?: string; content?: string | null;
  accessMode?: string; authorDisplay?: string | null; authorId?: string | null;
  author?: { id?: string | null; displayName?: string | null } | null;
  permissions?: { canViewAuthor?: boolean } | null;
  officialReply?: OfficialReply | null;
};

export const ANONYMOUS_AUTHOR = "Người dùng ẩn danh";

/**
 * AC3: a REVIEW is anonymous only when the backend sends the anonymous projection
 * (ANONYMOUS_READ_ONLY / canViewAuthor=false / author=null). A FULL projection carries author.id/authorId
 * without authorDisplay, so the author is shown by name when present, otherwise by id with a profile link.
 */
export function reviewAuthor(review: ManagedReview): { anonymous: boolean; id?: string; label: string } {
  const id = review.author?.id || review.authorId || undefined;
  const anonymous = review.accessMode === "ANONYMOUS_READ_ONLY"
    || review.permissions?.canViewAuthor === false
    || review.author === null
    || !id;
  if (anonymous) return { anonymous: true, label: review.authorDisplay || ANONYMOUS_AUTHOR };
  return { anonymous: false, id, label: review.authorDisplay || review.author?.displayName || id };
}

/** AC3: puts the reply returned by PUT /api/reviews/{id}/fanpage-reply on that REVIEW only. */
export function withOfficialReply<T extends ManagedReview>(reviews: readonly T[], reviewId: string, reply: OfficialReply): T[] {
  return reviews.map(review => ((review.id ?? review.postId) === reviewId ? { ...review, officialReply: reply } : review));
}

/** AC1: requests that do not grant management (PENDING, REJECTED, CONFLICT) are still listed with their status. */
export function nonOfficialVerifications(items: readonly VerificationDto[]): VerificationDto[] {
  return items.filter(item => item.status !== "APPROVED");
}

/** AC5: map a failed save to a message; a failure never reads as success. */
export function saveFailureMessage(status: number | undefined, code: string | undefined, fallback: string): string {
  if (status === 403 || code === "CANONICAL_FIELD_REQUIRES_ADMIN_REVIEW") return "Bạn không có quyền sửa mục này cho chi nhánh.";
  if (status === 409 && code === "PLACE_CLOSED") return "Chi nhánh đã đóng cửa vĩnh viễn; không thể cập nhật.";
  if (status === 422) return "Dữ liệu không hợp lệ: " + fallback;
  return fallback;
}

/** AC5: the editable working copy of one branch (what the manager is typing, not yet saved). */
export type BranchDraft = { openingHours: OpeningSlot[]; amenityIds: string[]; menuMediaIds: string[]; photoMediaIds: string[] };
/** AC5: unsent draft kept per account and per branch, so a session expiry does not lose the work. */
export type StoredBranchDraft = { draft: BranchDraft; replies: Record<string, string> };

export const draftStorageKey = (accountId: string) => `vibesocial.fanpage-drafts.${accountId}`;

/** The working copy a manager starts from: the branch data the backend has saved. */
export function draftFromDeclared(info: { openingHours: readonly OpeningSlot[]; amenities: readonly Amenity[];
  menuMediaIds: readonly string[]; photoMediaIds: readonly string[] }): BranchDraft {
  return {
    openingHours: info.openingHours.map(slot => ({ ...slot })),
    amenityIds: info.amenities.map(item => item.id),
    menuMediaIds: [...info.menuMediaIds],
    photoMediaIds: [...info.photoMediaIds],
  };
}

/** True when nothing differs from the saved branch data and no reply is half-written, so no draft is needed. */
export function isSameAsSaved(draft: BranchDraft, saved: BranchDraft, replies: Record<string, string>): boolean {
  const sameSet = (a: readonly string[], b: readonly string[]) => [...a].sort().join("|") === [...b].sort().join("|");
  const slotKey = (slot: OpeningSlot) => `${slot.day} ${slot.open} ${slot.close}`;
  const sameSlots = [...draft.openingHours].map(slotKey).sort().join("|") === [...saved.openingHours].map(slotKey).sort().join("|");
  return sameSlots
    && sameSet(draft.amenityIds, saved.amenityIds)
    && sameSet(draft.menuMediaIds, saved.menuMediaIds)
    && sameSet(draft.photoMediaIds, saved.photoMediaIds)
    && Object.values(replies).every(text => !text.trim());
}

const isText = (value: unknown): value is string => typeof value === "string";
const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every(isText);

/** Reads the per-branch drafts of one account; anything malformed is ignored rather than restored. */
export function parseStoredDrafts(raw: string | null): Record<string, StoredBranchDraft> {
  if (!raw) return {};
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return {}; }
  if (!data || typeof data !== "object" || Array.isArray(data)) return {};
  const result: Record<string, StoredBranchDraft> = {};
  for (const [branch, entry] of Object.entries(data as Record<string, unknown>)) {
    const value = entry as Partial<StoredBranchDraft> | null;
    const draft = value?.draft as Partial<BranchDraft> | undefined;
    if (!draft || !Array.isArray(draft.openingHours)) continue;
    const slotsOk = draft.openingHours.every(slot => slot && isText(slot.day) && isText(slot.open) && isText(slot.close));
    const repliesOk = value?.replies && typeof value.replies === "object" && Object.values(value.replies).every(isText);
    if (!slotsOk || !isStringList(draft.amenityIds) || !isStringList(draft.menuMediaIds)
      || !isStringList(draft.photoMediaIds) || !repliesOk) continue;
    result[branch] = { draft: draft as BranchDraft, replies: { ...(value?.replies as Record<string, string>) } };
  }
  return result;
}
