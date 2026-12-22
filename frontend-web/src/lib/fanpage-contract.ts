import type { Locale } from "./i18n.ts";
import type { PlaceBusinessStatus, PlaceDetail } from "./place-contract.ts";
import { sanitizeUiError } from "./ui-error.ts";

export function pageInitials(name?: string | null): string {
  const cleaned = (name ?? "").trim();
  if (!cleaned) return "FP";
  const words = cleaned.split(/\s+/).filter(Boolean);
  const raw = words.length >= 2
    ? `${Array.from(words[0])[0] ?? ""}${Array.from(words[1])[0] ?? ""}`
    : Array.from(cleaned).slice(0, 2).join("");
  return (raw || "FP").toLocaleUpperCase("vi");
}

export type PageAdminRole = "OWNER" | "ADMIN" | "EDITOR";
export type AssignableAdminRole = "ADMIN" | "EDITOR";
export type EvidenceType = "SPACE" | "MENU" | "CATALOG" | "LICENSE" | "LEASE" | "OTHER";
export type VerificationStatus = "PENDING" | "APPROVED" | "REJECTED" | "CONFLICT";
export type DecisionAction = "APPROVE" | "REJECT";

export type EvidenceItem = {
  mediaId: string;
  type: EvidenceType;
};

export type FanpageDto = {
  id: string;
  name: string;
  category: string | null;
  description: string | null;
  avatarUrl: string | null;
  coverUrl: string | null;
  ownerId: string;
  followerCount: number;
  verified: boolean;
  officialPlaceId: string | null;
  verifiedAt: string | null;
  createdAt: string | null;
};

export type FanpagePage = {
  content: FanpageDto[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  last: boolean;
};

export type PageAdminDto = {
  id: string;
  pageId: string;
  userId: string;
  role: PageAdminRole;
  addedAt: string | null;
};

export type PageFollowerDto = {
  id: string;
  pageId: string;
  userId: string;
  createdAt: string | null;
};

export type PageFollowerPage = {
  content: PageFollowerDto[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  last: boolean;
};

export type VerificationDto = {
  id: string;
  fanpageId: string;
  placeId: string;
  applicantId: string;
  status: VerificationStatus;
  evidenceMediaIds: string[];
  businessCategory: string | null;
  businessRegistration: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  note: string | null;
  rejectionReason: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

export type VerificationPage = {
  content: VerificationDto[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  last: boolean;
};

export type FanpageMediaMetadata = {
  id: string;
  url: string;
  ownerId?: string | null;
  contentType?: string;
  purpose?: string;
  sizeBytes?: number;
  createdAt?: string;
};

export type CreateFanpageInput = {
  name: string;
  category?: string;
  description?: string;
};

export type SubmitVerificationInput = {
  placeId: string;
  businessCategory?: string;
  evidence: EvidenceItem[];
  businessRegistration?: string;
  contactPhone?: string;
  contactEmail?: string;
  note?: string;
};

export type FanpageSelfDeclaredInfo = {
  openingHours: string | null;
  photos: string[];
  menuOrCatalogUrls: string[];
  amenities: string[];
};

export type CanonicalPlaceChangeRequestView = {
  id: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  summary: string;
  createdAt: string;
};

export type FanpagePlaceInfoAdapter = {
  loadInfo: (
    page: FanpageDto,
    officialPlace: PlaceDetail | null,
  ) => Promise<{
    selfDeclared: FanpageSelfDeclaredInfo;
    pendingCanonicalRequest: CanonicalPlaceChangeRequestView | null;
    editableViaBackend: boolean;
  }>;
};

export type FanpageErrorContext =
  | "create_fanpage"
  | "follow_fanpage"
  | "unfollow_fanpage"
  | "manage_admins"
  | "owner_transfer"
  | "submit_verification"
  | "decide_verification"
  | "update_place_profile"
  | "reply_review"
  | "create_post"
  | "upload_media"
  | "manage_promotions"
  | "general";

export const OPENING_HOURS_KEYS = [
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
  "sun",
  "note",
] as const;
export type OpeningHoursKey = (typeof OPENING_HOURS_KEYS)[number];

export const FANPAGE_PROFILE_MAX_IMAGES_PER_SECTION = 20;
export const FANPAGE_PROFILE_MAX_ITEMS_PER_SECTION = 100;
export const FANPAGE_PROFILE_MAX_AMENITIES = 20;
export const FANPAGE_REPLY_MAX_CHARS = 2000;
export const FANPAGE_TRANSFER_REASON_MAX_CHARS = 500;

export const FORBIDDEN_CANONICAL_PLACE_FIELDS: readonly string[] = [
  "name",
  "placeName",
  "address",
  "location",
  "latitude",
  "longitude",
  "primaryCategoryId",
  "secondaryCategoryIds",
  "businessStatus",
  "recordStatus",
  "rating",
  "nReview",
  "attributes",
  "placeAttributes",
  "reviews",
  "authorScore",
  "communityRating",
  "ownerId",
  "placeId",
  "officialPlaceId",
  "officialVerified",
  "verified",
];

export type AmenityDefinitionDto = {
  id: string;
  name: string;
};

export const CANONICAL_AMENITIES_FALLBACK: readonly AmenityDefinitionDto[] = [
  { id: "wifi", name: "Wi-Fi" },
  { id: "parking", name: "Bãi đỗ xe" },
  { id: "air-conditioning", name: "Máy lạnh" },
  { id: "power-outlets", name: "Ổ cắm điện" },
  { id: "outdoor-seating", name: "Chỗ ngồi ngoài trời" },
  { id: "card-payment", name: "Thanh toán thẻ" },
  { id: "delivery", name: "Giao hàng" },
  { id: "takeaway", name: "Mang đi" },
  { id: "fitting-room", name: "Phòng thử đồ" },
  { id: "pet-friendly", name: "Thân thiện thú cưng" },
];

export type FanpagePlaceProfileImageDto = {
  mediaId: string;
  url: string;
};

export type FanpagePlaceProfileItemDto = {
  name: string;
  price: number | null;
  currency: string | null;
  description: string | null;
  mediaId: string | null;
  imageUrl: string | null;
};

export type FanpagePlaceProfileItemInput = {
  name: string;
  price?: number | null;
  currency?: string | null;
  description?: string | null;
  mediaId?: string | null;
};

export type FanpagePlaceProfileDto = {
  fanpageId: string;
  fanpageName: string | null;
  placeId: string;
  officialVerified: boolean;
  dataSource: "FANPAGE_SELF_DECLARED";
  openingHours: Record<string, string>;
  galleryImages: FanpagePlaceProfileImageDto[];
  menuImages: FanpagePlaceProfileImageDto[];
  catalogImages: FanpagePlaceProfileImageDto[];
  menuItems: FanpagePlaceProfileItemDto[];
  catalogItems: FanpagePlaceProfileItemDto[];
  amenities: AmenityDefinitionDto[];
  amenityIds: string[];
  updatedAt: string | null;
};

export type UpdateFanpagePlaceProfileInput = {
  openingHours: Record<string, string>;
  galleryImageIds: string[];
  menuImageIds: string[];
  catalogImageIds: string[];
  menuItems: FanpagePlaceProfileItemInput[];
  catalogItems: FanpagePlaceProfileItemInput[];
  amenityIds: string[];
};

export type FanpageOwnerTransferInput = {
  newOwnerUserId: string;
  demotePreviousOwnerTo?: AssignableAdminRole;
  reason?: string | null;
};

export type FanpageOwnerTransferResponse = {
  pageId: string;
  previousOwnerId: string;
  newOwnerId: string;
  previousOwnerNewRole: AssignableAdminRole;
  transferredBy: string;
  reason: string | null;
  transferredAt: string;
};

export const FANPAGE_EVIDENCE_MAX_FILES = 10;
export const FANPAGE_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const FANPAGE_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
] as const;
export const EVIDENCE_TYPES = [
  "SPACE",
  "MENU",
  "CATALOG",
  "LICENSE",
  "LEASE",
  "OTHER",
] as const;
export const ASSIGNABLE_ADMIN_ROLES = ["ADMIN", "EDITOR"] as const;

const PAGE_ADMIN_ROLES = new Set<PageAdminRole>(["OWNER", "ADMIN", "EDITOR"]);
const OPENING_HOURS_KEY_SET = new Set<string>(OPENING_HOURS_KEYS);
const VERIFICATION_STATUSES = new Set<VerificationStatus>([
  "PENDING",
  "APPROVED",
  "REJECTED",
  "CONFLICT",
]);
const ALLOWED_IMAGE_TYPES = new Set<string>(FANPAGE_IMAGE_TYPES);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonBlankString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function optionalNullableString(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === "string" ? value : undefined;
}

export function isSafeMediaUrl(url: unknown): url is string {
  if (!isNonBlankString(url)) return false;
  const trimmed = url.trim();
  if (trimmed.startsWith("/api/media/") || trimmed.startsWith("/media/")) {
    return !trimmed.startsWith("//");
  }
  return /^https?:\/\/\S+$/i.test(trimmed);
}

export function parseFanpage(value: unknown): FanpageDto | null {
  if (!isPlainObject(value)) return null;
  const { id, name, ownerId } = value;
  if (!isNonBlankString(id) || !isNonBlankString(name) || !isNonBlankString(ownerId)) {
    return null;
  }
  const category = optionalNullableString(value.category);
  const description = optionalNullableString(value.description);
  const avatarUrl = optionalNullableString(value.avatarUrl);
  const coverUrl = optionalNullableString(value.coverUrl);
  const officialPlaceId = optionalNullableString(value.officialPlaceId);
  const verifiedAt = optionalNullableString(value.verifiedAt);
  const createdAt = optionalNullableString(value.createdAt);
  if (
    category === undefined ||
    description === undefined ||
    avatarUrl === undefined ||
    coverUrl === undefined ||
    officialPlaceId === undefined ||
    verifiedAt === undefined ||
    createdAt === undefined
  ) {
    return null;
  }
  const followerCount =
    value.followerCount === undefined ? 0 : value.followerCount;
  if (!isNonNegativeInt(followerCount)) return null;
  const verified = value.verified === undefined ? false : value.verified;
  if (typeof verified !== "boolean") return null;

  return {
    id,
    name,
    category,
    description,
    avatarUrl,
    coverUrl,
    ownerId,
    followerCount,
    verified,
    officialPlaceId,
    verifiedAt,
    createdAt,
  };
}

function parsePageEnvelope<T>(
  value: unknown,
  itemParser: (item: unknown) => T | null,
): {
  content: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  last: boolean;
} | null {
  if (!isPlainObject(value)) return null;
  const { content, page, size, totalElements, totalPages, last } = value;
  if (
    !Array.isArray(content) ||
    !isNonNegativeInt(page) ||
    !isNonNegativeInt(size) ||
    !isNonNegativeInt(totalElements) ||
    !isNonNegativeInt(totalPages) ||
    typeof last !== "boolean"
  ) {
    return null;
  }
  const items: T[] = [];
  for (const raw of content) {
    const parsed = itemParser(raw);
    if (!parsed) return null;
    items.push(parsed);
  }
  return { content: items, page, size, totalElements, totalPages, last };
}

export function parseFanpagePage(value: unknown): FanpagePage | null {
  return parsePageEnvelope(value, parseFanpage);
}

export function parsePageAdmin(value: unknown): PageAdminDto | null {
  if (!isPlainObject(value)) return null;
  const { id, pageId, userId, role } = value;
  if (!isNonBlankString(id) || !isNonBlankString(pageId) || !isNonBlankString(userId)) {
    return null;
  }
  if (typeof role !== "string" || !PAGE_ADMIN_ROLES.has(role as PageAdminRole)) {
    return null;
  }
  const addedAt = optionalNullableString(value.addedAt);
  if (addedAt === undefined) return null;
  return {
    id,
    pageId,
    userId,
    role: role as PageAdminRole,
    addedAt,
  };
}

export function parsePageAdminList(value: unknown): PageAdminDto[] | null {
  if (!Array.isArray(value)) return null;
  const admins: PageAdminDto[] = [];
  for (const item of value) {
    const parsed = parsePageAdmin(item);
    if (!parsed) return null;
    admins.push(parsed);
  }
  return admins;
}

export function parseAmenityDefinition(value: unknown): AmenityDefinitionDto | null {
  if (!isPlainObject(value)) return null;
  const { id, name } = value;
  if (!isNonBlankString(id) || !isNonBlankString(name)) return null;
  return { id: id.trim(), name: name.trim() };
}

export function parseAmenityList(value: unknown): AmenityDefinitionDto[] | null {
  if (!Array.isArray(value)) return null;
  const items: AmenityDefinitionDto[] = [];
  for (const entry of value) {
    const parsed = parseAmenityDefinition(entry);
    if (!parsed) return null;
    items.push(parsed);
  }
  return items;
}

export function parseFanpageOwnerTransferResponse(
  value: unknown,
): FanpageOwnerTransferResponse | null {
  if (!isPlainObject(value)) return null;
  const { pageId, previousOwnerId, newOwnerId, previousOwnerNewRole, transferredBy, transferredAt } =
    value;
  if (
    !isNonBlankString(pageId) ||
    !isNonBlankString(previousOwnerId) ||
    !isNonBlankString(newOwnerId) ||
    !isNonBlankString(transferredBy) ||
    !isNonBlankString(transferredAt)
  ) {
    return null;
  }
  if (previousOwnerNewRole !== "ADMIN" && previousOwnerNewRole !== "EDITOR") {
    return null;
  }
  const reason = optionalNullableString(value.reason);
  if (reason === undefined) return null;
  return {
    pageId,
    previousOwnerId,
    newOwnerId,
    previousOwnerNewRole,
    transferredBy,
    reason,
    transferredAt,
  };
}

function parseProfileImageList(value: unknown): FanpagePlaceProfileImageDto[] | null {
  if (!Array.isArray(value)) return null;
  const result: FanpagePlaceProfileImageDto[] = [];
  for (const item of value) {
    if (!isPlainObject(item) || !isNonBlankString(item.mediaId) || !isSafeMediaUrl(item.url)) {
      return null;
    }
    result.push({ mediaId: item.mediaId.trim(), url: item.url.trim() });
  }
  return result;
}

function parseProfileItemList(value: unknown): FanpagePlaceProfileItemDto[] | null {
  if (!Array.isArray(value)) return null;
  const result: FanpagePlaceProfileItemDto[] = [];
  for (const item of value) {
    if (!isPlainObject(item) || !isNonBlankString(item.name)) return null;
    let price: number | null = null;
    if (item.price !== undefined && item.price !== null) {
      if (typeof item.price !== "number" || !Number.isFinite(item.price) || item.price < 0) {
        return null;
      }
      price = item.price;
    }
    const currency = optionalNullableString(item.currency);
    const description = optionalNullableString(item.description);
    const mediaId = optionalNullableString(item.mediaId);
    if (currency === undefined || description === undefined || mediaId === undefined) {
      return null;
    }
    let imageUrl: string | null = null;
    if (item.imageUrl !== undefined && item.imageUrl !== null) {
      if (!isSafeMediaUrl(item.imageUrl)) return null;
      imageUrl = item.imageUrl.trim();
    }
    result.push({
      name: item.name,
      price,
      currency,
      description,
      mediaId,
      imageUrl,
    });
  }
  return result;
}

export function parseFanpagePlaceProfile(value: unknown): FanpagePlaceProfileDto | null {
  if (!isPlainObject(value)) return null;
  const { fanpageId, placeId, officialVerified, dataSource, openingHours, amenityIds } = value;
  if (
    !isNonBlankString(fanpageId) ||
    !isNonBlankString(placeId) ||
    typeof officialVerified !== "boolean" ||
    dataSource !== "FANPAGE_SELF_DECLARED"
  ) {
    return null;
  }
  const fanpageName = optionalNullableString(value.fanpageName);
  const updatedAt = optionalNullableString(value.updatedAt);
  if (fanpageName === undefined || updatedAt === undefined) return null;

  if (!isPlainObject(openingHours)) return null;
  const parsedHours: Record<string, string> = {};
  for (const [key, rawVal] of Object.entries(openingHours)) {
    if (!OPENING_HOURS_KEY_SET.has(key) || typeof rawVal !== "string") return null;
    parsedHours[key] = rawVal;
  }

  const galleryImages = parseProfileImageList(value.galleryImages);
  const menuImages = parseProfileImageList(value.menuImages);
  const catalogImages = parseProfileImageList(value.catalogImages);
  const menuItems = parseProfileItemList(value.menuItems);
  const catalogItems = parseProfileItemList(value.catalogItems);
  const amenities = parseAmenityList(value.amenities);
  if (
    !galleryImages ||
    !menuImages ||
    !catalogImages ||
    !menuItems ||
    !catalogItems ||
    !amenities
  ) {
    return null;
  }
  if (!Array.isArray(amenityIds) || !amenityIds.every(isNonBlankString)) {
    return null;
  }

  return {
    fanpageId,
    fanpageName,
    placeId,
    officialVerified,
    dataSource,
    openingHours: parsedHours,
    galleryImages,
    menuImages,
    catalogImages,
    menuItems,
    catalogItems,
    amenities,
    amenityIds: [...amenityIds],
    updatedAt,
  };
}

export function parsePageFollower(value: unknown): PageFollowerDto | null {
  if (!isPlainObject(value)) return null;
  const { id, pageId, userId } = value;
  if (!isNonBlankString(id) || !isNonBlankString(pageId) || !isNonBlankString(userId)) {
    return null;
  }
  const createdAt = optionalNullableString(value.createdAt);
  if (createdAt === undefined) return null;
  return { id, pageId, userId, createdAt };
}

export function parsePageFollowerPage(value: unknown): PageFollowerPage | null {
  return parsePageEnvelope(value, parsePageFollower);
}

export function parseVerification(value: unknown): VerificationDto | null {
  if (!isPlainObject(value)) return null;
  const { id, fanpageId, placeId, applicantId, status, evidenceMediaIds } = value;
  if (
    !isNonBlankString(id) ||
    !isNonBlankString(fanpageId) ||
    !isNonBlankString(placeId) ||
    !isNonBlankString(applicantId)
  ) {
    return null;
  }
  if (
    typeof status !== "string" ||
    !VERIFICATION_STATUSES.has(status as VerificationStatus)
  ) {
    return null;
  }
  if (!Array.isArray(evidenceMediaIds) || !evidenceMediaIds.every(isNonBlankString)) {
    return null;
  }

  const businessCategory = optionalNullableString(value.businessCategory);
  const businessRegistration = optionalNullableString(value.businessRegistration);
  const contactPhone = optionalNullableString(value.contactPhone);
  const contactEmail = optionalNullableString(value.contactEmail);
  const note = optionalNullableString(value.note);
  const rejectionReason = optionalNullableString(value.rejectionReason);
  const reviewedBy = optionalNullableString(value.reviewedBy);
  const reviewedAt = optionalNullableString(value.reviewedAt);
  const createdAt = optionalNullableString(value.createdAt);
  const updatedAt = optionalNullableString(value.updatedAt);

  if (
    businessCategory === undefined ||
    businessRegistration === undefined ||
    contactPhone === undefined ||
    contactEmail === undefined ||
    note === undefined ||
    rejectionReason === undefined ||
    reviewedBy === undefined ||
    reviewedAt === undefined ||
    createdAt === undefined ||
    updatedAt === undefined
  ) {
    return null;
  }

  return {
    id,
    fanpageId,
    placeId,
    applicantId,
    status: status as VerificationStatus,
    evidenceMediaIds: [...evidenceMediaIds],
    businessCategory,
    businessRegistration,
    contactPhone,
    contactEmail,
    note,
    rejectionReason,
    reviewedBy,
    reviewedAt,
    createdAt,
    updatedAt,
  };
}

export function parseVerificationPage(value: unknown): VerificationPage | null {
  return parsePageEnvelope(value, parseVerification);
}

export function parseFanpageMediaMetadata(value: unknown): FanpageMediaMetadata | null {
  if (!isPlainObject(value)) return null;
  const { id, url, ownerId, contentType, purpose, sizeBytes, createdAt } = value;
  if (!isNonBlankString(id) || !isSafeMediaUrl(url)) return null;
  if (ownerId !== undefined && ownerId !== null && typeof ownerId !== "string") return null;
  if (contentType !== undefined && typeof contentType !== "string") return null;
  if (purpose !== undefined && typeof purpose !== "string") return null;
  if (sizeBytes !== undefined && !isNonNegativeInt(sizeBytes)) return null;
  if (createdAt !== undefined && typeof createdAt !== "string") return null;

  const parsed: FanpageMediaMetadata = { id, url: url.trim() };
  if (ownerId !== undefined) parsed.ownerId = ownerId;
  if (contentType !== undefined) parsed.contentType = contentType;
  if (purpose !== undefined) parsed.purpose = purpose;
  if (sizeBytes !== undefined) parsed.sizeBytes = sizeBytes;
  if (createdAt !== undefined) parsed.createdAt = createdAt;
  return parsed;
}

const FOOD_CATEGORY_RE = /(caf|food|quán|nhà hàng|ẩm thực)/i;
const FASHION_CATEGORY_RE = /(fashion|thời trang|quần áo)/i;

export function requiredEvidenceTypesForCategory(
  placeCategory?: string | null,
  businessCategory?: string | null,
): EvidenceType[] {
  const combined = [placeCategory ?? "", businessCategory ?? ""]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ");
  if (!combined) return [];
  const required: EvidenceType[] = [];
  const pushUnique = (type: EvidenceType) => {
    if (!required.includes(type)) required.push(type);
  };
  if (FOOD_CATEGORY_RE.test(combined)) {
    pushUnique("SPACE");
    pushUnique("MENU");
  }
  if (FASHION_CATEGORY_RE.test(combined)) {
    pushUnique("SPACE");
    pushUnique("CATALOG");
  }
  return required;
}

export function isVerifiablePlaceStatus(
  status?: PlaceBusinessStatus | string | null,
): boolean {
  if (!status) return true;
  return status !== "PERMANENTLY_CLOSED" && status !== "RELOCATED";
}

export function validateCreateFanpageInput(
  input: CreateFanpageInput,
  locale: Locale = "vi",
): string | null {
  if (!input.name || input.name.trim().length === 0) {
    return locale === "en"
      ? "Fanpage name is required."
      : "Vui lòng nhập tên Fanpage.";
  }
  return null;
}

export function validateFanpageImageFile(
  file: { type: string; size: number },
  locale: Locale = "vi",
): string | null {
  if (!ALLOWED_IMAGE_TYPES.has((file.type || "").toLowerCase())) {
    return locale === "en"
      ? "Only JPEG, PNG, GIF, or WebP images are supported."
      : "Chỉ hỗ trợ ảnh định dạng JPEG, PNG, GIF hoặc WebP.";
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return locale === "en"
      ? "Image file cannot be empty (0 bytes)."
      : "Tệp ảnh không được rỗng (0 byte).";
  }
  if (file.size > FANPAGE_IMAGE_MAX_BYTES) {
    return locale === "en"
      ? "Image exceeds the 10 MB maximum size."
      : "Ảnh vượt quá dung lượng tối đa 10 MB.";
  }
  return null;
}

export function validateVerificationDraft(
  draft: {
    placeId: string;
    placeBusinessStatus?: PlaceBusinessStatus | string | null;
    placeCategory?: string | null;
    businessCategory?: string | null;
    evidence: EvidenceItem[];
    contactEmail?: string;
    contactPhone?: string;
  },
  locale: Locale = "vi",
): string | null {
  if (!draft.placeId || draft.placeId.trim().length === 0) {
    return locale === "en"
      ? "Please select a branch Place to verify."
      : "Vui lòng chọn địa điểm chi nhánh cần xác minh.";
  }
  if (!isVerifiablePlaceStatus(draft.placeBusinessStatus)) {
    return locale === "en"
      ? "Cannot verify a permanently closed or relocated Place."
      : "Không thể gửi xác minh cho địa điểm đã đóng cửa vĩnh viễn hoặc đã chuyển địa điểm.";
  }
  if (!Array.isArray(draft.evidence) || draft.evidence.length === 0) {
    return locale === "en"
      ? "Please attach at least 1 evidence image."
      : "Vui lòng đính kèm ít nhất 1 ảnh minh chứng.";
  }
  if (draft.evidence.length > FANPAGE_EVIDENCE_MAX_FILES) {
    return locale === "en"
      ? `You can attach at most ${FANPAGE_EVIDENCE_MAX_FILES} evidence images.`
      : `Chỉ được đính kèm tối đa ${FANPAGE_EVIDENCE_MAX_FILES} ảnh minh chứng.`;
  }
  const required = requiredEvidenceTypesForCategory(
    draft.placeCategory,
    draft.businessCategory,
  );
  const present = new Set(draft.evidence.map((item) => item.type));
  const missing = required.filter((type) => !present.has(type));
  if (missing.length > 0) {
    const labels: Record<EvidenceType, { vi: string; en: string }> = {
      SPACE: { vi: "Không gian", en: "Space (SPACE)" },
      MENU: { vi: "Thực đơn", en: "Menu (MENU)" },
      CATALOG: { vi: "Danh mục", en: "Catalog (CATALOG)" },
      LICENSE: { vi: "Giấy phép kinh doanh", en: "License" },
      LEASE: { vi: "Hợp đồng thuê", en: "Lease" },
      OTHER: { vi: "Khác", en: "Other" },
    };
    const formatted = missing.map((type) => labels[type]?.[locale] ?? type).join(", ");
    return locale === "en"
      ? `Missing required evidence types: ${formatted}.`
      : `Thiếu loại ảnh minh chứng bắt buộc: ${formatted}.`;
  }
  if (draft.contactEmail && draft.contactEmail.trim().length > 0) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.contactEmail.trim())) {
      return locale === "en"
        ? "Contact email format is invalid."
        : "Email liên hệ không đúng định dạng.";
    }
  }
  if (draft.contactPhone && draft.contactPhone.trim().length > 0) {
    if (!/^[0-9+\-\s().]{7,20}$/.test(draft.contactPhone.trim())) {
      return locale === "en"
        ? "Contact phone number format is invalid."
        : "Số điện thoại liên hệ không hợp lệ.";
    }
  }
  return null;
}

export function validateAddAdminInput(
  userId: string,
  role: string,
  locale: Locale = "vi",
): string | null {
  if (!userId || userId.trim().length === 0) {
    return locale === "en"
      ? "Please enter or select a user ID."
      : "Vui lòng nhập hoặc chọn mã người dùng.";
  }
  if (role === "OWNER" || (role !== "ADMIN" && role !== "EDITOR")) {
    return locale === "en"
      ? "Only ADMIN or EDITOR roles may be assigned. Escalating to OWNER is forbidden."
      : "Chỉ được gán vai trò ADMIN hoặc EDITOR. Không thể gán hoặc nâng lên OWNER.";
  }
  return null;
}

export function validateDecisionInput(
  action: DecisionAction,
  rejectionReason?: string,
  locale: Locale = "vi",
): string | null {
  if (action === "REJECT" && (!rejectionReason || rejectionReason.trim().length === 0)) {
    return locale === "en"
      ? "Please provide a rejection reason."
      : "Vui lòng nhập lý do từ chối.";
  }
  return null;
}

export function validateOwnerTransferInput(
  input: { newOwnerUserId: string; demotePreviousOwnerTo?: string; reason?: string | null },
  currentOwnerId?: string | null,
  locale: Locale = "vi",
): string | null {
  const targetId = input.newOwnerUserId?.trim() ?? "";
  if (!targetId) {
    return locale === "en"
      ? "Please enter or select the new OWNER user ID."
      : "Vui lòng nhập hoặc chọn mã người dùng nhận quyền OWNER.";
  }
  if (currentOwnerId && targetId === currentOwnerId.trim()) {
    return locale === "en"
      ? "The new OWNER must be different from the current OWNER."
      : "Chủ sở hữu mới phải khác với OWNER hiện tại.";
  }
  const demoteRole = input.demotePreviousOwnerTo;
  if (demoteRole !== undefined && demoteRole !== "ADMIN" && demoteRole !== "EDITOR") {
    return locale === "en"
      ? "Previous OWNER can only be demoted to ADMIN or EDITOR."
      : "Vai trò sau chuyển nhượng của OWNER cũ chỉ có thể là ADMIN hoặc EDITOR.";
  }
  if (typeof input.reason === "string" && input.reason.trim().length > FANPAGE_TRANSFER_REASON_MAX_CHARS) {
    return locale === "en"
      ? `Transfer reason cannot exceed ${FANPAGE_TRANSFER_REASON_MAX_CHARS} characters.`
      : `Lý do chuyển quyền không được vượt quá ${FANPAGE_TRANSFER_REASON_MAX_CHARS} ký tự.`;
  }
  return null;
}

function validateUniqueIdList(
  ids: readonly string[],
  maxCount: number,
  labelEn: string,
  labelVi: string,
  locale: Locale,
): string | null {
  if (ids.length > maxCount) {
    return locale === "en"
      ? `${labelEn} cannot exceed ${maxCount} entries.`
      : `${labelVi} không được vượt quá ${maxCount} mục.`;
  }
  const seen = new Set<string>();
  for (const id of ids) {
    const trimmed = typeof id === "string" ? id.trim() : "";
    if (!trimmed) {
      return locale === "en"
        ? `${labelEn} contains an empty ID.`
        : `${labelVi} chứa mã rỗng không hợp lệ.`;
    }
    if (seen.has(trimmed)) {
      return locale === "en"
        ? `${labelEn} contains duplicate entries.`
        : `${labelVi} chứa mục trùng lặp.`;
    }
    seen.add(trimmed);
  }
  return null;
}

function validateProfileItems(
  items: readonly FanpagePlaceProfileItemInput[],
  labelEn: string,
  labelVi: string,
  locale: Locale,
): string | null {
  if (items.length > FANPAGE_PROFILE_MAX_ITEMS_PER_SECTION) {
    return locale === "en"
      ? `${labelEn} cannot exceed ${FANPAGE_PROFILE_MAX_ITEMS_PER_SECTION} items.`
      : `${labelVi} không được vượt quá ${FANPAGE_PROFILE_MAX_ITEMS_PER_SECTION} mục.`;
  }
  for (const item of items) {
    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (!name) {
      return locale === "en"
        ? `Every item in ${labelEn} requires a name.`
        : `Mỗi mục trong ${labelVi} phải có tên.`;
    }
    if (name.length > 120) {
      return locale === "en"
        ? `Item name "${name.slice(0, 20)}…" exceeds 120 characters.`
        : `Tên mục "${name.slice(0, 20)}…" vượt quá 120 ký tự.`;
    }
    if (item.price !== undefined && item.price !== null) {
      if (typeof item.price !== "number" || !Number.isFinite(item.price) || item.price < 0) {
        return locale === "en"
          ? `Price for "${name}" must be a non-negative number.`
          : `Giá của "${name}" phải là số không âm.`;
      }
    }
    if (typeof item.currency === "string" && item.currency.trim().length > 10) {
      return locale === "en"
        ? `Currency for "${name}" cannot exceed 10 characters.`
        : `Đơn vị tiền tệ của "${name}" tối đa 10 ký tự.`;
    }
    if (typeof item.description === "string" && item.description.trim().length > 500) {
      return locale === "en"
        ? `Description for "${name}" cannot exceed 500 characters.`
        : `Mô tả của "${name}" tối đa 500 ký tự.`;
    }
  }
  return null;
}

export function validatePlaceProfileInput(
  input: UpdateFanpagePlaceProfileInput,
  locale: Locale = "vi",
): string | null {
  for (const [key, val] of Object.entries(input.openingHours ?? {})) {
    if (!OPENING_HOURS_KEY_SET.has(key)) {
      return locale === "en"
        ? `Unsupported opening hours key: ${key}.`
        : `Khóa giờ mở cửa không hợp lệ: ${key}.`;
    }
    if (typeof val !== "string" || val.trim().length > 120) {
      return locale === "en"
        ? `Opening hours for "${key}" cannot exceed 120 characters.`
        : `Giờ mở cửa cho "${key}" tối đa 120 ký tự.`;
    }
  }
  const galleryErr = validateUniqueIdList(
    input.galleryImageIds ?? [],
    FANPAGE_PROFILE_MAX_IMAGES_PER_SECTION,
    "Gallery images",
    "Ảnh không gian",
    locale,
  );
  if (galleryErr) return galleryErr;
  const menuImgErr = validateUniqueIdList(
    input.menuImageIds ?? [],
    FANPAGE_PROFILE_MAX_IMAGES_PER_SECTION,
    "Menu images",
    "Ảnh thực đơn",
    locale,
  );
  if (menuImgErr) return menuImgErr;
  const catalogImgErr = validateUniqueIdList(
    input.catalogImageIds ?? [],
    FANPAGE_PROFILE_MAX_IMAGES_PER_SECTION,
    "Catalog images",
    "Ảnh danh mục",
    locale,
  );
  if (catalogImgErr) return catalogImgErr;
  const amenityErr = validateUniqueIdList(
    input.amenityIds ?? [],
    FANPAGE_PROFILE_MAX_AMENITIES,
    "Amenities",
    "Tiện ích",
    locale,
  );
  if (amenityErr) return amenityErr;
  const menuItemsErr = validateProfileItems(
    input.menuItems ?? [],
    "Menu items",
    "Mục thực đơn",
    locale,
  );
  if (menuItemsErr) return menuItemsErr;
  const catalogItemsErr = validateProfileItems(
    input.catalogItems ?? [],
    "Catalog items",
    "Mục danh mục",
    locale,
  );
  if (catalogItemsErr) return catalogItemsErr;
  return null;
}

export function validateFanpageReplyInput(
  content: string,
  locale: Locale = "vi",
): string | null {
  const trimmed = typeof content === "string" ? content.trim() : "";
  if (!trimmed) {
    return locale === "en"
      ? "Please enter a reply before submitting."
      : "Vui lòng nhập nội dung phản hồi.";
  }
  if (trimmed.length > FANPAGE_REPLY_MAX_CHARS) {
    return locale === "en"
      ? `Reply cannot exceed ${FANPAGE_REPLY_MAX_CHARS} characters.`
      : `Phản hồi không được vượt quá ${FANPAGE_REPLY_MAX_CHARS} ký tự.`;
  }
  return null;
}

type ErrorLike = {
  status?: number;
  code?: string;
  message?: string;
  details?: Record<string, unknown>;
};

function asErrorLike(error: unknown): ErrorLike {
  if (typeof error === "object" && error !== null) {
    return error as ErrorLike;
  }
  return { message: typeof error === "string" ? error : undefined };
}

export function isFanpagePlaceConflictError(error: unknown): boolean {
  const err = asErrorLike(error);
  if (err.status !== 409) return false;
  const code = (err.code ?? "").toUpperCase();
  const message = (err.message ?? "").toUpperCase();
  return code === "FANPAGE_PLACE_CONFLICT" || message.includes("FANPAGE_PLACE_CONFLICT");
}

export function mapFanpageError(
  error: unknown,
  context: FanpageErrorContext,
  locale: Locale = "vi",
): string {
  const err = asErrorLike(error);
  const status = err.status;
  const code = (err.code ?? "").toUpperCase();
  const rawMessage = typeof err.message === "string" ? err.message.trim() : "";

  if (isFanpagePlaceConflictError(err)) {
    return locale === "en"
      ? "Conflict: This Place already has an active Official Fanpage. The request status has been updated to Conflict."
      : "Xung đột: Địa điểm này đã có Official Fanpage đang hoạt động. Trạng thái hồ sơ đã được cập nhật.";
  }

    if (status === 409 && (code === "PLACE_CLOSED" || /PLACE_CLOSED/i.test(rawMessage))) {
    if (context === "manage_promotions") {
      return locale === "en"
        ? "This Place is permanently closed or relocated and cannot manage promotions."
        : "Địa điểm này đã đóng cửa vĩnh viễn hoặc đã chuyển địa điểm nên không thể quản lý ưu đãi/sự kiện.";
    }
    if (context === "reply_review") {
      return locale === "en"
        ? "This Place is permanently closed or relocated and cannot receive new official replies."
        : "Địa điểm này đã đóng cửa vĩnh viễn hoặc đã chuyển địa điểm nên không thể gửi phản hồi chính thức.";
    }
    return locale === "en"
      ? "This Place is permanently closed or relocated and cannot be verified."
      : "Địa điểm này đã đóng cửa vĩnh viễn hoặc đã chuyển địa điểm nên không thể xác minh.";
  }

  if (status === 409 && (code === "PROMOTION_MODERATION_REMOVED" || /PROMOTION_MODERATION_REMOVED/i.test(rawMessage))) {
    return locale === "en"
      ? "This promotion was removed by moderation and cannot be modified or resumed."
      : "Quảng bá/ưu đãi này đã bị kiểm duyệt gỡ bỏ và không thể chỉnh sửa hoặc khôi phục.";
  }

  if (status === 409 && (code === "PROMOTION_EXPIRED" || /PROMOTION_EXPIRED/i.test(rawMessage))) {
    return locale === "en"
      ? "This promotion has already expired. Update endAt into the future before resuming."
      : "Ưu đãi/sự kiện này đã hết hạn. Vui lòng gia hạn thời gian kết thúc trước khi tiếp tục.";
  }

  if (status === 409 && (code === "INVALID_PROMOTION_STATE" || /INVALID_PROMOTION_STATE/i.test(rawMessage))) {
    return rawMessage || (locale === "en"
      ? "This promotion action is not valid for its current status."
      : "Thao tác không hợp lệ với trạng thái hiện tại của ưu đãi/sự kiện.");
  }

  if (status === 409 && (code === "IDEMPOTENCY_KEY_REUSED" || /IDEMPOTENCY_KEY_REUSED/i.test(rawMessage))) {
    return locale === "en"
      ? "This request conflicted with a previous submission. Please retry."
      : "Yêu cầu gửi trùng lặp với nội dung trước đó. Vui lòng thử lại.";
  }

  if (status === 409) {
    if (context === "follow_fanpage") {
      return locale === "en"
        ? "You are already following this Fanpage."
        : "Bạn đã theo dõi Fanpage này rồi.";
    }
    if (context === "submit_verification") {
      return locale === "en"
        ? "A pending verification or active official verification already exists for this Fanpage and Place."
        : "Fanpage này đã có hồ sơ xác minh đang chờ duyệt hoặc đã là Official Fanpage của địa điểm này.";
    }
  }

  if (status === 403) {
    if (
      code === "OWNER_ESCALATION_FORBIDDEN" ||
      code === "OWNER_MODIFICATION_FORBIDDEN" ||
      /OWNER_ESCALATION_FORBIDDEN|OWNER_MODIFICATION_FORBIDDEN/i.test(rawMessage)
    ) {
      return locale === "en"
        ? "Cannot assign or modify the OWNER role via admin management."
        : "Không thể gán mới hoặc thay đổi vai trò OWNER qua quản lý quản trị viên.";
    }
    if (code === "CANONICAL_PLACE_FIELD_FORBIDDEN" || /CANONICAL_PLACE_FIELD_FORBIDDEN/i.test(rawMessage)) {
      const fields = Array.isArray(err.details?.forbiddenFields)
        ? err.details.forbiddenFields.filter((f): f is string => typeof f === "string")
        : [];
      const suffix = fields.length > 0 ? ` (${fields.join(", ")})` : "";
      return locale === "en"
        ? `Canonical Place fields cannot be edited via Fanpage profile${suffix}.`
        : `Không thể chỉnh sửa trường dữ liệu chuẩn của Địa điểm qua hồ sơ Fanpage${suffix}.`;
    }
    if (code === "FANPAGE_NOT_VERIFIED" || /FANPAGE_NOT_VERIFIED/i.test(rawMessage)) {
      return locale === "en"
        ? "Only a verified Official Fanpage can manage a self-declared branch profile or promotions."
        : "Chỉ Official Fanpage đã được duyệt xác minh chi nhánh mới có thể quản lý thông tin tự khai hoặc ưu đãi/sự kiện.";
    }
    if (code === "PLACE_SCOPE_MISMATCH" || /PLACE_SCOPE_MISMATCH/i.test(rawMessage)) {
      return locale === "en"
        ? "Promotions must target the Fanpage's verified official Place branch."
        : "Bài quảng bá/ưu đãi chỉ được phép gắn với chi nhánh Địa điểm chính thức đã xác minh của Fanpage.";
    }
    if (context === "manage_promotions") {
      return locale === "en"
        ? "Only managers (OWNER, ADMIN, EDITOR) of a verified Official Fanpage can manage promotions."
        : "Chỉ quản trị viên (OWNER, ADMIN, EDITOR) của Official Fanpage đã xác minh mới được quản lý quảng bá, ưu đãi và sự kiện.";
    }
    if (context === "manage_admins") {
      return locale === "en"
        ? "Only the Fanpage owner (OWNER) can manage admins, and assigning OWNER is forbidden."
        : "Chỉ chủ sở hữu (OWNER) mới được quản lý quản trị viên và không thể gán vai trò OWNER.";
    }
    if (context === "owner_transfer") {
      return locale === "en"
        ? "Only a System ADMIN (Platform Admin) can transfer Fanpage ownership."
        : "Chỉ Quản trị hệ thống (System ADMIN) mới được chuyển quyền OWNER cho Fanpage.";
    }
    if (context === "submit_verification") {
      return locale === "en"
        ? "Only the Fanpage owner (OWNER) can submit branch verification."
        : "Chỉ chủ sở hữu (OWNER) mới có quyền gửi hồ sơ xác minh chi nhánh.";
    }
    if (context === "decide_verification") {
      return locale === "en"
        ? "System ADMIN permission is required to review Fanpage verifications."
        : "Cần quyền Quản trị hệ thống (System ADMIN) để duyệt hồ sơ xác minh Fanpage.";
    }
    if (context === "update_place_profile") {
      return locale === "en"
        ? "Only managers (OWNER, ADMIN, EDITOR) of a verified Official Fanpage can edit self-declared branch info."
        : "Chỉ quản trị viên (OWNER, ADMIN, EDITOR) của Official Fanpage đã xác minh mới được cập nhật thông tin tự khai.";
    }
    if (context === "reply_review") {
      return locale === "en"
        ? "You do not have Official Fanpage reply permission for this review (or a block exists)."
        : "Bạn không có quyền phản hồi với tư cách Official Fanpage cho đánh giá này (hoặc đang có chặn giữa hai tài khoản).";
    }
    if (context === "create_post") {
      return locale === "en"
        ? "Only Fanpage managers (OWNER, ADMIN, EDITOR) can publish posts on this page."
        : "Chỉ quản trị viên Fanpage (OWNER, ADMIN, EDITOR) mới được đăng bài cho trang này.";
    }
  }

  if (status === 422) {
    if (code === "INVALID_AMENITY" || /INVALID_AMENITY/i.test(rawMessage)) {
      const invalidIds = Array.isArray(err.details?.invalidAmenityIds)
        ? err.details.invalidAmenityIds.filter((x): x is string => typeof x === "string")
        : [];
      const suffix = invalidIds.length > 0 ? `: ${invalidIds.join(", ")}` : "";
      return locale === "en"
        ? `Invalid amenity selection${suffix}.`
        : `Danh sách tiện ích không hợp lệ${suffix}.`;
    }
    if (code === "INVALID_MEDIA" || /INVALID_MEDIA/i.test(rawMessage)) {
      return locale === "en"
        ? "One or more attached images are invalid or unavailable."
        : "Một hoặc nhiều tệp ảnh đính kèm không hợp lệ hoặc không khả dụng.";
    }
  }

  if (status === 503 && (code === "MEDIA_UNAVAILABLE" || /MEDIA_UNAVAILABLE/i.test(rawMessage))) {
    return locale === "en"
      ? "Media service is temporarily unavailable. Please try again shortly."
      : "Dịch vụ lưu trữ ảnh (media) tạm thời gián đoạn. Vui lòng thử lại sau.";
  }

  if (status === 404) {
    if (context === "unfollow_fanpage") {
      return locale === "en"
        ? "You are not currently following this Fanpage."
        : "Bạn hiện chưa theo dõi Fanpage này.";
    }
    return rawMessage || (locale === "en"
      ? "Requested Fanpage resource was not found."
      : "Không tìm thấy tài nguyên Fanpage được yêu cầu.");
  }

  const fallback =
    locale === "en"
      ? "Action failed. Please check your input and try again."
      : "Thao tác thất bại. Vui lòng kiểm tra lại thông tin và thử lại.";

  if (status === 400 && rawMessage) {
    return sanitizeUiError({ status, message: rawMessage }, fallback, locale);
  }

  if (rawMessage) {
    return sanitizeUiError({ status, message: rawMessage }, fallback, locale);
  }

  return fallback;
}

export const PROMOTION_TYPES = ["PROMOTION", "OFFER", "EVENT"] as const;
export type PromotionType = (typeof PROMOTION_TYPES)[number];

export const PROMOTION_AUDIENCES = ["PUBLIC", "FOLLOWERS_ONLY"] as const;
export type PromotionAudience = (typeof PROMOTION_AUDIENCES)[number];

export const PROMOTION_STATUSES = [
  "DRAFT",
  "SCHEDULED",
  "ACTIVE",
  "PAUSED",
  "ENDED",
  "EXPIRED",
  "REMOVED",
] as const;
export type PromotionStatus = (typeof PROMOTION_STATUSES)[number];

export const PROMOTION_STATUS_ACTIONS = [
  "PUBLISH",
  "PAUSE",
  "RESUME",
  "END",
] as const;
export type PromotionStatusAction = (typeof PROMOTION_STATUS_ACTIONS)[number];

export const PROMOTION_MAX_MEDIA = 5;

export const FORBIDDEN_PROMOTION_FIELDS: readonly string[] = [
  "postType",
  ...FORBIDDEN_CANONICAL_PLACE_FIELDS.filter((field) => field !== "placeId"),
];

export type FanpagePromotionDto = {
  id: string;
  fanpageId: string;
  fanpageName: string;
  placeId: string;
  type: PromotionType;
  title: string;
  summary: string;
  audience: PromotionAudience;
  status: PromotionStatus;
  media: FanpagePlaceProfileImageDto[];
  startAt: string | null;
  endAt: string | null;
  ctaLabel: string | null;
  ctaUrl: string | null;
  discountLabel: string | null;
  voucherCode: string | null;
  offerTerms: string | null;
  maxRedemptions: number | null;
  eventStartAt: string | null;
  eventEndAt: string | null;
  eventLocationNote: string | null;
  eventCapacity: number | null;
  createdBy: string | null;
  updatedBy: string | null;
  moderationReason: string | null;
  moderatedAt: string | null;
  publishedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  version: number | null;
};

export type FanpagePromotionPage = {
  content: FanpagePromotionDto[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  last: boolean;
};

export type CreateFanpagePromotionInput = {
  placeId?: string;
  type: PromotionType;
  title: string;
  summary: string;
  audience?: PromotionAudience;
  mediaIds?: string[];
  startAt?: string | null;
  endAt?: string | null;
  ctaLabel?: string | null;
  ctaUrl?: string | null;
  discountLabel?: string | null;
  voucherCode?: string | null;
  offerTerms?: string | null;
  maxRedemptions?: number | null;
  eventStartAt?: string | null;
  eventEndAt?: string | null;
  eventLocationNote?: string | null;
  eventCapacity?: number | null;
  publishNow?: boolean;
};

export type UpdateFanpagePromotionInput = Partial<Omit<CreateFanpagePromotionInput, "type" | "publishNow">> & {
  type?: PromotionType;
};

const PROMOTION_TYPE_SET = new Set<string>(PROMOTION_TYPES);
const PROMOTION_AUDIENCE_SET = new Set<string>(PROMOTION_AUDIENCES);
const PROMOTION_STATUS_SET = new Set<string>(PROMOTION_STATUSES);
const FORBIDDEN_PROMOTION_FIELD_SET = new Set<string>(FORBIDDEN_PROMOTION_FIELDS);
const VOUCHER_CODE_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

function optionalNullableInt(value: unknown): number | null | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === "number" && Number.isSafeInteger(value) ? value : undefined;
}

export function parseFanpagePromotion(value: unknown): FanpagePromotionDto | null {
  if (!isPlainObject(value)) return null;
  if (
    !isNonBlankString(value.id) ||
    !isNonBlankString(value.fanpageId) ||
    !isNonBlankString(value.placeId) ||
    !isNonBlankString(value.title) ||
    !isNonBlankString(value.summary)
  ) {
    return null;
  }
  if (
    typeof value.type !== "string" ||
    !PROMOTION_TYPE_SET.has(value.type) ||
    typeof value.audience !== "string" ||
    !PROMOTION_AUDIENCE_SET.has(value.audience) ||
    typeof value.status !== "string" ||
    !PROMOTION_STATUS_SET.has(value.status)
  ) {
    return null;
  }

  const fanpageName =
    typeof value.fanpageName === "string" && value.fanpageName.trim()
      ? value.fanpageName.trim()
      : value.fanpageId.trim();

  const mediaRaw = Array.isArray(value.media) ? value.media : [];
  const media: FanpagePlaceProfileImageDto[] = [];
  for (const item of mediaRaw) {
    if (!isPlainObject(item) || !isNonBlankString(item.mediaId) || !isSafeMediaUrl(item.url)) {
      return null;
    }
    media.push({ mediaId: item.mediaId.trim(), url: item.url.trim() });
  }

  const ctaUrl = optionalNullableString(value.ctaUrl);
  if (ctaUrl === undefined) return null;
  if (ctaUrl !== null && ctaUrl.trim() !== "" && !isSafeHttpUrl(ctaUrl.trim())) {
    return null;
  }

  const startAt = optionalNullableString(value.startAt);
  const endAt = optionalNullableString(value.endAt);
  const ctaLabel = optionalNullableString(value.ctaLabel);
  const discountLabel = optionalNullableString(value.discountLabel);
  const voucherCode = optionalNullableString(value.voucherCode);
  const offerTerms = optionalNullableString(value.offerTerms);
  const eventStartAt = optionalNullableString(value.eventStartAt);
  const eventEndAt = optionalNullableString(value.eventEndAt);
  const eventLocationNote = optionalNullableString(value.eventLocationNote);
  const createdBy = optionalNullableString(value.createdBy);
  const updatedBy = optionalNullableString(value.updatedBy);
  const moderationReason = optionalNullableString(value.moderationReason);
  const moderatedAt = optionalNullableString(value.moderatedAt);
  const publishedAt = optionalNullableString(value.publishedAt);
  const createdAt = optionalNullableString(value.createdAt);
  const updatedAt = optionalNullableString(value.updatedAt);
  const maxRedemptions = optionalNullableInt(value.maxRedemptions);
  const eventCapacity = optionalNullableInt(value.eventCapacity);
  const version = optionalNullableInt(value.version);

  if (
    startAt === undefined ||
    endAt === undefined ||
    ctaLabel === undefined ||
    discountLabel === undefined ||
    voucherCode === undefined ||
    offerTerms === undefined ||
    eventStartAt === undefined ||
    eventEndAt === undefined ||
    eventLocationNote === undefined ||
    createdBy === undefined ||
    updatedBy === undefined ||
    moderationReason === undefined ||
    moderatedAt === undefined ||
    publishedAt === undefined ||
    createdAt === undefined ||
    updatedAt === undefined ||
    maxRedemptions === undefined ||
    eventCapacity === undefined ||
    version === undefined
  ) {
    return null;
  }

  return {
    id: value.id.trim(),
    fanpageId: value.fanpageId.trim(),
    fanpageName,
    placeId: value.placeId.trim(),
    type: value.type as PromotionType,
    title: value.title.trim(),
    summary: value.summary.trim(),
    audience: value.audience as PromotionAudience,
    status: value.status as PromotionStatus,
    media,
    startAt,
    endAt,
    ctaLabel,
    ctaUrl: ctaUrl?.trim() ? ctaUrl.trim() : null,
    discountLabel,
    voucherCode,
    offerTerms,
    maxRedemptions,
    eventStartAt,
    eventEndAt,
    eventLocationNote,
    eventCapacity,
    createdBy,
    updatedBy,
    moderationReason,
    moderatedAt,
    publishedAt,
    createdAt,
    updatedAt,
    version,
  };
}

export function parseFanpagePromotionPage(value: unknown): FanpagePromotionPage | null {
  if (!isPlainObject(value) || !Array.isArray(value.content)) return null;
  if (
    !isNonNegativeInt(value.page) ||
    !isNonNegativeInt(value.size) ||
    !isNonNegativeInt(value.totalElements) ||
    !isNonNegativeInt(value.totalPages) ||
    typeof value.last !== "boolean"
  ) {
    return null;
  }
  const content: FanpagePromotionDto[] = [];
  for (const item of value.content) {
    const parsed = parseFanpagePromotion(item);
    if (!parsed) return null;
    content.push(parsed);
  }
  return {
    content,
    page: value.page,
    size: value.size,
    totalElements: value.totalElements,
    totalPages: value.totalPages,
    last: value.last,
  };
}

export function validatePromotionInput(
  input: (CreateFanpagePromotionInput | UpdateFanpagePromotionInput) & Record<string, unknown>,
  locale: Locale = "vi",
): string | null {
  if (!isPlainObject(input)) {
    return locale === "en" ? "Promotion payload is required." : "Dữ liệu quảng bá không hợp lệ.";
  }

  const forbidden = Object.keys(input).filter(
    (key) => FORBIDDEN_PROMOTION_FIELD_SET.has(key) && input[key] !== undefined,
  );
  if (forbidden.length > 0) {
    const list = forbidden.sort().join(", ");
    return locale === "en"
      ? `Canonical Place or review/rating fields are forbidden (${list}).`
      : `Không được gửi trường dữ liệu chuẩn của Địa điểm hoặc đánh giá cộng đồng (${list}).`;
  }

  const type = input.type;
  if (!type || !PROMOTION_TYPE_SET.has(type)) {
    return locale === "en" ? "Select a valid promotion type." : "Vui lòng chọn loại nội dung hợp lệ.";
  }

  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title || title.length > 160) {
    return locale === "en"
      ? "Title must be between 1 and 160 characters."
      : "Tiêu đề phải từ 1 đến 160 ký tự.";
  }

  const summary = typeof input.summary === "string" ? input.summary.trim() : "";
  if (!summary || summary.length > 2000) {
    return locale === "en"
      ? "Summary must be between 1 and 2000 characters."
      : "Mô tả phải từ 1 đến 2000 ký tự.";
  }

  if (typeof input.ctaLabel === "string" && input.ctaLabel.trim().length > 60) {
    return locale === "en"
      ? "CTA label must not exceed 60 characters."
      : "Nhãn nút CTA không được vượt quá 60 ký tự.";
  }

  const ctaUrl = typeof input.ctaUrl === "string" ? input.ctaUrl.trim() : "";
  if (ctaUrl) {
    if (ctaUrl.length > 500 || !isSafeHttpUrl(ctaUrl)) {
      return locale === "en"
        ? "CTA URL must be a valid http:// or https:// link."
        : "Liên kết CTA phải là URL http:// hoặc https:// hợp lệ.";
    }
  }

  if (Array.isArray(input.mediaIds) && input.mediaIds.length > PROMOTION_MAX_MEDIA) {
    return locale === "en"
      ? `At most ${PROMOTION_MAX_MEDIA} images can be attached.`
      : `Chỉ được đính kèm tối đa ${PROMOTION_MAX_MEDIA} ảnh.`;
  }

  const startMs = input.startAt ? Date.parse(input.startAt) : NaN;
  const endMs = input.endAt ? Date.parse(input.endAt) : NaN;
  if (input.startAt && Number.isNaN(startMs)) {
    return locale === "en" ? "Start time is invalid." : "Thời gian bắt đầu không hợp lệ.";
  }
  if (input.endAt && Number.isNaN(endMs)) {
    return locale === "en" ? "End time is invalid." : "Thời gian kết thúc không hợp lệ.";
  }
  if (input.startAt && input.endAt && endMs <= startMs) {
    return locale === "en"
      ? "End time must be after start time."
      : "Thời gian kết thúc phải sau thời gian bắt đầu.";
  }

  const hasOfferFields = Boolean(
    (typeof input.discountLabel === "string" && input.discountLabel.trim()) ||
      (typeof input.voucherCode === "string" && input.voucherCode.trim()) ||
      (typeof input.offerTerms === "string" && input.offerTerms.trim()) ||
      input.maxRedemptions != null,
  );
  const hasEventFields = Boolean(
    input.eventStartAt ||
      input.eventEndAt ||
      (typeof input.eventLocationNote === "string" && input.eventLocationNote.trim()) ||
      input.eventCapacity != null,
  );

  if (type === "PROMOTION" && (hasOfferFields || hasEventFields)) {
    return locale === "en"
      ? "PROMOTION cannot include Offer or Event specific fields."
      : "Bài quảng bá (PROMOTION) không được chứa trường riêng của Ưu đãi hoặc Sự kiện.";
  }

  if (type === "OFFER") {
    if (hasEventFields) {
      return locale === "en"
        ? "OFFER cannot include Event specific fields."
        : "Ưu đãi (OFFER) không được chứa trường riêng của Sự kiện.";
    }
    const discount = typeof input.discountLabel === "string" ? input.discountLabel.trim() : "";
    if (!discount || discount.length > 80) {
      return locale === "en"
        ? "Discount label is required for offers (1–80 chars)."
        : "Nhãn ưu đãi là bắt buộc (1–80 ký tự).";
    }
    if ((input as CreateFanpagePromotionInput).publishNow && !input.endAt) {
      return locale === "en"
        ? "End time is required when publishing an offer."
        : "Thời gian kết thúc là bắt buộc khi xuất bản ưu đãi.";
    }
    const voucher = typeof input.voucherCode === "string" ? input.voucherCode.trim() : "";
    if (voucher && !VOUCHER_CODE_PATTERN.test(voucher)) {
      return locale === "en"
        ? "Voucher code may only contain letters, digits, '-' or '_' (max 40 chars)."
        : "Mã voucher chỉ gồm chữ, số, '-' hoặc '_' (tối đa 40 ký tự).";
    }
    if (typeof input.offerTerms === "string" && input.offerTerms.trim().length > 1000) {
      return locale === "en"
        ? "Offer terms must not exceed 1000 characters."
        : "Điều kiện áp dụng không được vượt quá 1000 ký tự.";
    }
    if (
      input.maxRedemptions != null &&
      (!Number.isSafeInteger(input.maxRedemptions) || input.maxRedemptions < 1 || input.maxRedemptions > 1_000_000)
    ) {
      return locale === "en"
        ? "Max redemptions must be between 1 and 1,000,000."
        : "Số lượt tối đa phải từ 1 đến 1.000.000.";
    }
  }

  if (type === "EVENT") {
    if (hasOfferFields) {
      return locale === "en"
        ? "EVENT cannot include Offer specific fields."
        : "Sự kiện (EVENT) không được chứa trường riêng của Ưu đãi.";
    }
    if (!input.eventStartAt || !input.eventEndAt) {
      return locale === "en"
        ? "Event start and end times are required."
        : "Thời gian bắt đầu và kết thúc sự kiện là bắt buộc.";
    }
    const evStart = Date.parse(input.eventStartAt);
    const evEnd = Date.parse(input.eventEndAt);
    if (Number.isNaN(evStart) || Number.isNaN(evEnd) || evEnd <= evStart) {
      return locale === "en"
        ? "Event end time must be strictly after event start time."
        : "Thời gian kết thúc sự kiện phải sau thời gian bắt đầu sự kiện.";
    }
    if (typeof input.eventLocationNote === "string" && input.eventLocationNote.trim().length > 255) {
      return locale === "en"
        ? "Event location note must not exceed 255 characters."
        : "Ghi chú vị trí sự kiện không được vượt quá 255 ký tự.";
    }
    if (
      input.eventCapacity != null &&
      (!Number.isSafeInteger(input.eventCapacity) || input.eventCapacity < 1 || input.eventCapacity > 100_000)
    ) {
      return locale === "en"
        ? "Event capacity must be between 1 and 100,000."
        : "Sức chứa sự kiện phải từ 1 đến 100.000.";
    }
  }

  return null;
}
