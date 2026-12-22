import { PROPOSAL_CATEGORIES, isValidCoordinatePair } from "./proposal-contract.ts";
import type { Locale } from "./i18n.ts";

export type PlaceBusinessStatus =
  | "ACTIVE"
  | "TEMPORARILY_CLOSED"
  | "PERMANENTLY_CLOSED"
  | "RELOCATED";

export type PlaceRecordStatus = "ACTIVE" | "MERGED" | "ARCHIVED";

export type PlaceLocation = {
  address: string;
  latitude: number | null;
  longitude: number | null;
};

export const PLACE_PRICE_LEVELS = ["BUDGET", "MODERATE", "UPSCALE", "LUXURY"] as const;
export type PlacePriceLevel = (typeof PLACE_PRICE_LEVELS)[number];

export type PlaceAreaSummary = {
  id: string;
  name: string;
  city: string;
};

export type PlaceCategorySummary = {
  id: string;
  name: string;
};

export type PlaceDetail = {
  id: string;
  name: string;
  primaryCategoryId: string;
  secondaryCategoryIds: string[];
  businessStatus: PlaceBusinessStatus;
  recordStatus: PlaceRecordStatus;
  location: PlaceLocation;
  primaryCategory?: PlaceCategorySummary;
  secondaryCategories?: PlaceCategorySummary[];
  rating?: number | null;
  reviewCount?: number;
  mergedIntoPlaceId?: string | null;
  relocatedToPlaceId?: string | null;
  priceLevel?: PlacePriceLevel | null;
  area?: PlaceAreaSummary | null;
  coverImageUrl?: string | null;
};

export type PlaceRating = {
  placeId: string;
  rating: number | null;
  nReview: number;
  summaryVersion: number;
};

export type PlaceAttributeAdvantage = {
  attributeId: string;
  name: string;
  averageScore: number;
  respondents: number;
  positiveRatio: number;
};

export type PlaceAttributeDisadvantage = {
  attributeId: string;
  name: string;
  averageScore: number;
  respondents: number;
  negativeRatio: number;
};

export type PlaceAttributesSummary = {
  placeId: string;
  advantages: PlaceAttributeAdvantage[];
  disadvantages: PlaceAttributeDisadvantage[];
  hasMore: boolean;
};

export const DEFAULT_MAX_ADVANTAGES = 5;
export const DEFAULT_MAX_DISADVANTAGES = 2;

export type ReviewRatingSummary = {
  reviewId: string;
  authorScore: number;
  communityCount: number;
  communityAverage: number | null;
  reviewScore: number;
  weight: number;
  myScore?: number | null;
  summaryVersion: number;
};

export type PostPermissions = {
  canViewAuthor: boolean;
  canReact: boolean;
  canComment: boolean;
  canRate: boolean;
  canFanpageReply?: boolean;
};

export type FanpageReviewReply = {
  id: string;
  reviewId: string;
  placeId: string;
  fanpageId: string;
  fanpageName: string | null;
  official: boolean;
  content: string;
  createdAt: string;
  updatedAt: string;
};

export type PlacePostAuthor = {
  id: string;
  displayName?: string;
};

export type PlaceReviewAttribute = {
  attributeId: string;
  score: number;
};

export type PlaceReviewDetail = {
  authorScore: number;
  attributes?: PlaceReviewAttribute[];
};

export type PlacePostFull = {
  postId: string;
  postType: "SHARE" | "REVIEW";
  visibility: "PUBLIC" | "FRIENDS";
  placeId: string;
  publishStatus: "PUBLISHED";
  accessMode: "FULL";
  author: PlacePostAuthor;
  permissions: PostPermissions;
  content?: string;
  publishedAt?: string;
  mediaUrls?: string[];
  review?: PlaceReviewDetail;
  editCount?: number;
  version?: number;
  fanpageReplies?: FanpageReviewReply[];
};

export type PlaceAnonymousReview = {
  postId: string;
  postType: "REVIEW";
  visibility: "FRIENDS";
  placeId: string;
  publishStatus: "PUBLISHED";
  accessMode: "ANONYMOUS_READ_ONLY";
  author: null;
  authorDisplay: "Người dùng ẩn danh";
  permissions: {
    canViewAuthor: false;
    canReact: false;
    canComment: false;
    canRate: false;
    canFanpageReply?: false;
  };
  content?: string;
  fanpageReplies?: FanpageReviewReply[];
};

export type PlacePostRead = PlacePostFull | PlaceAnonymousReview;

export type PlacePostPage = {
  content: PlacePostRead[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  last: boolean;
};

const BUSINESS_STATUS_LABELS: Record<PlaceBusinessStatus, string> = {
  ACTIVE: "Đang hoạt động",
  TEMPORARILY_CLOSED: "Tạm đóng cửa",
  PERMANENTLY_CLOSED: "Đóng cửa vĩnh viễn",
  RELOCATED: "Đã chuyển địa điểm",
};

const BUSINESS_STATUS_LABELS_EN: Record<PlaceBusinessStatus, string> = {
  ACTIVE: "Active",
  TEMPORARILY_CLOSED: "Temporarily closed",
  PERMANENTLY_CLOSED: "Permanently closed",
  RELOCATED: "Relocated",
};

const RECORD_STATUSES = new Set<PlaceRecordStatus>(["ACTIVE", "MERGED", "ARCHIVED"]);

const ATTRIBUTE_LABELS_EN: Record<string, string> = {
  "drink-quality": "Drink quality",
  "quiet-space": "Quiet space",
  "study-work-friendly": "Study / work friendly",
  "service-quality": "Service quality",
  "food-quality": "Food quality",
  hygiene: "Hygiene",
  "comfortable-space": "Comfortable space",
  "staff-attitude": "Staff attitude",
  "style-variety": "Style variety",
  "value-for-money": "Value for money",
  "fitting-room": "Fitting room experience",
  "fashion-staff-attitude": "Staff attitude",
};

const ANONYMOUS_ALLOWED_KEYS = new Set([
  "postId",
  "postType",
  "visibility",
  "placeId",
  "publishStatus",
  "accessMode",
  "author",
  "authorDisplay",
  "permissions",
  "content",
  "fanpageReplies",
]);

const FANPAGE_REPLY_ALLOWED_KEYS = new Set([
  "id",
  "reviewId",
  "placeId",
  "fanpageId",
  "fanpageName",
  "official",
  "content",
  "createdAt",
  "updatedAt",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonBlankString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isUniqueNonBlankStrings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isNonBlankString) && new Set(value).size === value.length;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function formatCoordinate(value: number): string {
  if (!Number.isFinite(value)) return "";
  if (value === 0) return "0";
  const raw = String(value);
  if (!/[eE]/.test(raw)) return raw;
  const match = raw.toLowerCase().match(/^(-?)(\d+)(?:\.(\d+))?e([+-]?\d+)$/);
  if (!match) return raw;
  const [, sign, intPart, fracPart = "", expStr] = match;
  const digits = intPart + fracPart;
  const point = intPart.length + Number(expStr);
  if (point <= 0) {
    const trimmed = (`0.${"0".repeat(-point)}${digits}`).replace(/\.?0+$/, "");
    return trimmed === "0" ? "0" : `${sign}${trimmed}`;
  }
  if (point >= digits.length) {
    return `${sign}${digits}${"0".repeat(point - digits.length)}`;
  }
  const formatted = `${digits.slice(0, point)}.${digits.slice(point)}`.replace(/\.?0+$/, "");
  return `${sign}${formatted}`;
}

export function buildGoogleMapsDirectionsUrl(
  latitude: number | null | undefined,
  longitude: number | null | undefined,
): string | null {
  if (!isValidCoordinatePair(latitude, longitude)) return null;
  const destination = `${formatCoordinate(latitude as number)},${formatCoordinate(longitude as number)}`;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`;
}

const CATEGORY_LABELS_VI: Record<string, string> = {
  cafe: "Cà phê",
  "restaurant-food": "Nhà hàng / Ẩm thực",
  "fashion-store": "Cửa hàng thời trang",
};

export function categoryLabel(categoryId: string): string {
  return PROPOSAL_CATEGORIES.find(item => item.id === categoryId)?.label ?? categoryId;
}

export function categoryDisplayName(categoryId: string, locale: Locale = "vi", serverName?: string): string {
  if (locale === "en") {
    const knownEn = PROPOSAL_CATEGORIES.find(item => item.id === categoryId)?.label;
    if (knownEn) return knownEn;
  } else if (categoryId in CATEGORY_LABELS_VI) {
    return CATEGORY_LABELS_VI[categoryId];
  }
  return isNonBlankString(serverName) ? serverName.trim() : categoryId;
}

export function businessStatusLabel(status: PlaceBusinessStatus, locale: Locale = "vi"): string {
  return locale === "en" ? BUSINESS_STATUS_LABELS_EN[status] : BUSINESS_STATUS_LABELS[status];
}

export function attributeLabel(attributeId: string, fallbackName: string, locale: Locale = "vi"): string {
  return locale === "en" ? (ATTRIBUTE_LABELS_EN[attributeId] ?? fallbackName) : fallbackName;
}

export function isPlaceInteractionClosed(
  place: { businessStatus?: string; recordStatus?: string } | null | undefined,
): boolean {
  if (!place) return false;
  if (place.recordStatus && place.recordStatus !== "ACTIVE") return true;
  return place.businessStatus === "PERMANENTLY_CLOSED" || place.businessStatus === "RELOCATED";
}

export function parseReviewRatingSummary(value: unknown): ReviewRatingSummary | null {
  if (!isPlainObject(value)) return null;
  const { reviewId, authorScore, communityCount, communityAverage, reviewScore, weight, myScore, summaryVersion } = value;
  if (!isNonBlankString(reviewId)) return null;
  if (typeof authorScore !== "number" || !Number.isSafeInteger(authorScore) || authorScore < 1 || authorScore > 5) return null;
  if (!isNonNegativeInt(communityCount)) return null;
  if (communityCount === 0) {
    if (communityAverage !== null) return null;
  } else if (typeof communityAverage !== "number" || !Number.isFinite(communityAverage) || communityAverage < 1 || communityAverage > 5) {
    return null;
  }
  if (typeof reviewScore !== "number" || !Number.isFinite(reviewScore) || reviewScore < 1 || reviewScore > 5) return null;
  if (typeof weight !== "number" || !Number.isFinite(weight) || weight < 1) return null;
  if (!isNonNegativeInt(summaryVersion) || summaryVersion < 1) return null;
  const parsed: ReviewRatingSummary = {
    reviewId,
    authorScore,
    communityCount,
    communityAverage: communityCount === 0 ? null : (communityAverage as number),
    reviewScore,
    weight,
    summaryVersion,
  };
  if (myScore !== undefined) {
    if (myScore !== null && (typeof myScore !== "number" || !Number.isSafeInteger(myScore) || myScore < 1 || myScore > 5)) {
      return null;
    }
    parsed.myScore = myScore;
  }
  return parsed;
}

const PLACE_PRICE_LEVELS_SET = new Set<string>(PLACE_PRICE_LEVELS);

const PRICE_LEVEL_SHORT: Record<PlacePriceLevel, string> = {
  BUDGET: "$",
  MODERATE: "$$",
  UPSCALE: "$$$",
  LUXURY: "$$$$",
};

const PRICE_LEVEL_LABELS: Record<PlacePriceLevel, { vi: string; en: string }> = {
  BUDGET: { vi: "$ · Bình dân (< 50k)", en: "$ · Budget (< 50k)" },
  MODERATE: { vi: "$$ · Trung bình (50k–150k)", en: "$$ · Moderate (50k–150k)" },
  UPSCALE: { vi: "$$$ · Khá cao (150k–500k)", en: "$$$ · Upscale (150k–500k)" },
  LUXURY: { vi: "$$$$ · Cao cấp (> 500k)", en: "$$$$ · Luxury (> 500k)" },
};

export function priceLevelShortLabel(level: PlacePriceLevel): string {
  return PRICE_LEVEL_SHORT[level];
}

export function priceLevelLabel(level: PlacePriceLevel, locale: Locale = "vi"): string {
  return locale === "en" ? PRICE_LEVEL_LABELS[level].en : PRICE_LEVEL_LABELS[level].vi;
}

export function parsePlaceAreaSummary(value: unknown): PlaceAreaSummary | null {
  if (!isPlainObject(value) || !isNonBlankString(value.id) || !isNonBlankString(value.name)) return null;
  // post-service lists areas as {id, name}; the city is optional and filled from the canonical list for display.
  if (value.city !== undefined && !isNonBlankString(value.city)) return null;
  return { id: value.id.trim(), name: value.name.trim(), city: typeof value.city === "string" ? value.city.trim() : "" };
}

function parseCategorySummary(value: unknown): PlaceCategorySummary | null {
  if (!isPlainObject(value) || !isNonBlankString(value.id) || !isNonBlankString(value.name)) return null;
  return { id: value.id, name: value.name };
}

function isSafePlaceCoverImageUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048 || /[\u0000-\u001f\u007f\s]/.test(trimmed)) return false;
  if (trimmed.startsWith("/api/media/")) return true;
  return /^https?:\/\//i.test(trimmed);
}

export function resolveVisiblePlaceCoverImageUrl(
  coverImageUrl: string | null | undefined,
  authenticated = false,
): string | null {
  void authenticated;
  if (!isSafePlaceCoverImageUrl(coverImageUrl)) return null;
  const trimmed = coverImageUrl.trim();
  if (trimmed.startsWith("/api/media/")) {
    return /^\/api\/media\/[a-zA-Z0-9-]+\/content\/[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(trimmed)
      ? trimmed
      : null;
  }
  return trimmed;
}

export function parsePlaceDetail(value: unknown): PlaceDetail | null {
  if (!isPlainObject(value)) return null;
  const {
    id,
    name,
    primaryCategoryId,
    secondaryCategoryIds,
    businessStatus,
    recordStatus,
    location,
    primaryCategory,
    secondaryCategories,
    rating,
    reviewCount,
    mergedIntoPlaceId,
    relocatedToPlaceId,
    priceLevel,
    area,
    areaId,
    coverImageUrl,
  } = value;
  if (!isNonBlankString(id) || !isNonBlankString(name) || !isNonBlankString(primaryCategoryId)) {
    return null;
  }
  if (!isUniqueNonBlankStrings(secondaryCategoryIds) || secondaryCategoryIds.includes(primaryCategoryId)) {
    return null;
  }
  if (typeof businessStatus !== "string" || !(businessStatus in BUSINESS_STATUS_LABELS)) {
    return null;
  }
  if (typeof recordStatus !== "string" || !RECORD_STATUSES.has(recordStatus as PlaceRecordStatus)) {
    return null;
  }
  if (!isPlainObject(location) || !isNonBlankString(location.address)) {
    return null;
  }
  const { address, latitude, longitude } = location;
  const bothNull = latitude === null && longitude === null;
  if (!bothNull && !isValidCoordinatePair(latitude, longitude)) {
    return null;
  }

  const parsed: PlaceDetail = {
    id,
    name,
    primaryCategoryId,
    secondaryCategoryIds: [...secondaryCategoryIds],
    businessStatus: businessStatus as PlaceBusinessStatus,
    recordStatus: recordStatus as PlaceRecordStatus,
    location: {
      address,
      latitude: bothNull ? null : (latitude as number),
      longitude: bothNull ? null : (longitude as number),
    },
  };

  if (primaryCategory !== undefined) {
    const parsedPrimary = parseCategorySummary(primaryCategory);
    if (!parsedPrimary || parsedPrimary.id !== primaryCategoryId) return null;
    parsed.primaryCategory = parsedPrimary;
  }

  if (secondaryCategories !== undefined) {
    if (!Array.isArray(secondaryCategories) || secondaryCategories.length !== secondaryCategoryIds.length) {
      return null;
    }
    const parsedSecondary: PlaceCategorySummary[] = [];
    const seenIds = new Set<string>();
    const expectedIds = new Set(secondaryCategoryIds);
    for (const item of secondaryCategories) {
      const cat = parseCategorySummary(item);
      if (!cat || !expectedIds.has(cat.id) || seenIds.has(cat.id)) return null;
      seenIds.add(cat.id);
      parsedSecondary.push(cat);
    }
    parsed.secondaryCategories = parsedSecondary;
  }

  if (reviewCount !== undefined && !isNonNegativeInt(reviewCount)) {
    return null;
  }
  if (rating !== undefined) {
    if (rating === null) {
      if (reviewCount !== undefined && reviewCount !== 0) return null;
    } else if (typeof rating !== "number" || !Number.isFinite(rating) || rating < 1 || rating > 5) {
      return null;
    } else if (reviewCount === 0) {
      return null;
    }
    parsed.rating = rating;
  }
  if (reviewCount !== undefined) {
    if (reviewCount === 0 && rating !== undefined && rating !== null) return null;
    if (reviewCount > 0 && rating === null) return null;
    parsed.reviewCount = reviewCount;
  }
  if (priceLevel !== undefined) {
    // post-service sends the price level as an integer 1..4.
    const fromRank = typeof priceLevel === "number" && Number.isInteger(priceLevel) ? PLACE_PRICE_LEVELS[priceLevel - 1] : undefined;
    const level = fromRank ?? priceLevel;
    if (level !== null && (typeof level !== "string" || !PLACE_PRICE_LEVELS_SET.has(level))) {
      return null;
    }
    parsed.priceLevel = level as PlacePriceLevel | null;
  }
  if (area !== undefined) {
    if (area === null) {
      parsed.area = null;
    } else {
      const parsedArea = parsePlaceAreaSummary(area);
      if (!parsedArea) return null;
      parsed.area = parsedArea;
    }
  }
  if (area === undefined && isNonBlankString(areaId)) {
    // post-service sends only the area id; areaDisplayName() supplies the name from the canonical list.
    parsed.area = { id: areaId.trim(), name: "", city: "" };
  }
  if (mergedIntoPlaceId !== undefined) {
    if (mergedIntoPlaceId === null) {
      parsed.mergedIntoPlaceId = null;
    } else if (isNonBlankString(mergedIntoPlaceId)) {
      parsed.mergedIntoPlaceId = mergedIntoPlaceId.trim();
    } else {
      return null;
    }
  }
  if (relocatedToPlaceId !== undefined) {
    if (relocatedToPlaceId === null) {
      parsed.relocatedToPlaceId = null;
    } else if (isNonBlankString(relocatedToPlaceId)) {
      parsed.relocatedToPlaceId = relocatedToPlaceId.trim();
    } else {
      return null;
    }
  }
  if (coverImageUrl !== undefined) {
    if (coverImageUrl === null) {
      parsed.coverImageUrl = null;
    } else if (isSafePlaceCoverImageUrl(coverImageUrl)) {
      parsed.coverImageUrl = coverImageUrl.trim();
    } else {
      return null;
    }
  }

  return parsed;
}

export function parsePlaceRating(value: unknown): PlaceRating | null {
  if (!isPlainObject(value)) return null;
  const { placeId, rating, nReview, summaryVersion } = value;
  if (!isNonBlankString(placeId) || !isNonNegativeInt(nReview)) return null;
  if (!isNonNegativeInt(summaryVersion) || summaryVersion < 1) return null;
  if (nReview === 0) {
    if (rating !== null) return null;
    return { placeId, rating: null, nReview, summaryVersion };
  }
  if (typeof rating !== "number" || !Number.isFinite(rating) || rating < 1 || rating > 5) {
    return null;
  }
  return { placeId, rating, nReview, summaryVersion };
}

function parseAttributeItem(
  value: unknown,
  ratioKey: "positiveRatio" | "negativeRatio",
  seenIds: Set<string>,
):
  | { valid: false }
  | { valid: true; keep: false }
  | { valid: true; keep: true; item: { attributeId: string; name: string; averageScore: number; respondents: number; ratio: number } } {
  if (!isPlainObject(value)) return { valid: false };
  const { attributeId, name, averageScore, respondents, positiveRatio, negativeRatio } = value;
  if (!isNonBlankString(attributeId) || !isNonBlankString(name) || seenIds.has(attributeId)) {
    return { valid: false };
  }
  seenIds.add(attributeId);
  if (typeof averageScore !== "number" || !Number.isFinite(averageScore) || averageScore < 1 || averageScore > 5) {
    return { valid: false };
  }
  if (!isNonNegativeInt(respondents) || respondents < 1) {
    return { valid: false };
  }
  const ratio = ratioKey === "positiveRatio" ? positiveRatio : negativeRatio;
  const other = ratioKey === "positiveRatio" ? negativeRatio : positiveRatio;
  if (other !== undefined || typeof ratio !== "number" || !Number.isFinite(ratio) || ratio < 0 || ratio > 1) {
    return { valid: false };
  }
  // AT-27 defense-in-depth: strictly > 50% positive or negative; exact 0.5 ties stay excluded.
  if (ratio <= 0.5) return { valid: true, keep: false };
  return { valid: true, keep: true, item: { attributeId, name, averageScore, respondents, ratio } };
}

export function parsePlaceAttributes(
  value: unknown,
  options?: { expanded?: boolean },
): PlaceAttributesSummary | null {
  if (!isPlainObject(value)) return null;
  const { placeId, advantages: rawAdvantages, disadvantages: rawDisadvantages, hasMore } = value;
  if (
    !isNonBlankString(placeId) ||
    !Array.isArray(rawAdvantages) ||
    !Array.isArray(rawDisadvantages) ||
    typeof hasMore !== "boolean"
  ) {
    return null;
  }

  const seenIds = new Set<string>();
  const advantages: PlaceAttributeAdvantage[] = [];
  for (const entry of rawAdvantages) {
    const parsed = parseAttributeItem(entry, "positiveRatio", seenIds);
    if (!parsed.valid) return null;
    if (parsed.keep) {
      const { attributeId, name, averageScore, respondents, ratio } = parsed.item;
      advantages.push({ attributeId, name, averageScore, respondents, positiveRatio: ratio });
    }
  }

  const disadvantages: PlaceAttributeDisadvantage[] = [];
  for (const entry of rawDisadvantages) {
    const parsed = parseAttributeItem(entry, "negativeRatio", seenIds);
    if (!parsed.valid) return null;
    if (parsed.keep) {
      const { attributeId, name, averageScore, respondents, ratio } = parsed.item;
      disadvantages.push({ attributeId, name, averageScore, respondents, negativeRatio: ratio });
    }
  }

  const expanded = Boolean(options?.expanded);
  const overflowed =
    !expanded && (advantages.length > DEFAULT_MAX_ADVANTAGES || disadvantages.length > DEFAULT_MAX_DISADVANTAGES);
  return {
    placeId,
    advantages: expanded ? advantages : advantages.slice(0, DEFAULT_MAX_ADVANTAGES),
    disadvantages: expanded ? disadvantages : disadvantages.slice(0, DEFAULT_MAX_DISADVANTAGES),
    hasMore: expanded ? false : hasMore || overflowed,
  };
}

export function parseFanpageReviewReply(value: unknown): FanpageReviewReply | null {
  if (!isPlainObject(value)) return null;
  for (const key of Object.keys(value)) {
    if (!FANPAGE_REPLY_ALLOWED_KEYS.has(key)) return null;
  }
  const { id, reviewId, placeId, fanpageId, fanpageName, official, content, createdAt, updatedAt } = value;
  if (
    !isNonBlankString(id) ||
    !isNonBlankString(reviewId) ||
    !isNonBlankString(placeId) ||
    !isNonBlankString(fanpageId) ||
    !isNonBlankString(content) ||
    !isNonBlankString(createdAt) ||
    !isNonBlankString(updatedAt) ||
    typeof official !== "boolean"
  ) {
    return null;
  }
  if (fanpageName !== null && !isNonBlankString(fanpageName)) {
    return null;
  }
  return {
    id,
    reviewId,
    placeId,
    fanpageId,
    fanpageName,
    official,
    content,
    createdAt,
    updatedAt,
  };
}

export function parseFanpageReviewReplies(value: unknown): FanpageReviewReply[] | null {
  if (!Array.isArray(value)) return null;
  const replies: FanpageReviewReply[] = [];
  for (const item of value) {
    const parsed = parseFanpageReviewReply(item);
    if (!parsed) return null;
    replies.push(parsed);
  }
  return replies;
}

function parsePermissions(value: unknown): PostPermissions | null {
  if (!isPlainObject(value)) return null;
  const { canViewAuthor, canReact, canComment, canRate, canFanpageReply } = value;
  if (
    typeof canViewAuthor !== "boolean" ||
    typeof canReact !== "boolean" ||
    typeof canComment !== "boolean" ||
    typeof canRate !== "boolean"
  ) {
    return null;
  }
  if (canFanpageReply !== undefined && typeof canFanpageReply !== "boolean") {
    return null;
  }
  const result: PostPermissions = { canViewAuthor, canReact, canComment, canRate };
  if (canFanpageReply !== undefined) {
    result.canFanpageReply = canFanpageReply;
  }
  return result;
}

function parseReviewDetail(value: unknown): PlaceReviewDetail | null {
  if (!isPlainObject(value)) return null;
  const { authorScore, attributes } = value;
  if (typeof authorScore !== "number" || !Number.isSafeInteger(authorScore) || authorScore < 1 || authorScore > 5) {
    return null;
  }
  const result: PlaceReviewDetail = { authorScore };
  if (attributes !== undefined) {
    if (!Array.isArray(attributes)) return null;
    const parsedAttrs: PlaceReviewAttribute[] = [];
    for (const item of attributes) {
      if (!isPlainObject(item) || !isNonBlankString(item.attributeId)) return null;
      if (typeof item.score !== "number" || !Number.isSafeInteger(item.score) || item.score < 1 || item.score > 5) {
        return null;
      }
      parsedAttrs.push({ attributeId: item.attributeId, score: item.score });
    }
    result.attributes = parsedAttrs;
  }
  return result;
}

export function parsePlacePostRead(value: unknown): PlacePostRead | null {
  if (!isPlainObject(value)) return null;
  const { postId, postType, visibility, placeId, publishStatus, accessMode, permissions, content } = value;
  if (!isNonBlankString(postId) || !isNonBlankString(placeId) || publishStatus !== "PUBLISHED") {
    return null;
  }
  if (content !== undefined && typeof content !== "string") return null;
  const parsedPermissions = parsePermissions(permissions);
  if (!parsedPermissions) return null;

  if (accessMode === "ANONYMOUS_READ_ONLY") {
    for (const key of Object.keys(value)) {
      if (!ANONYMOUS_ALLOWED_KEYS.has(key)) return null;
    }
    if (postType !== "REVIEW" || visibility !== "FRIENDS") return null;
    if (value.author !== null || value.authorDisplay !== "Người dùng ẩn danh") return null;
    if (
      parsedPermissions.canViewAuthor ||
      parsedPermissions.canReact ||
      parsedPermissions.canComment ||
      parsedPermissions.canRate ||
      parsedPermissions.canFanpageReply === true
    ) {
      return null;
    }
    let parsedAnonReplies: FanpageReviewReply[] | undefined;
    if (value.fanpageReplies !== undefined) {
      const replies = parseFanpageReviewReplies(value.fanpageReplies);
      if (!replies || replies.some(r => r.reviewId !== postId || r.placeId !== placeId || r.official !== true)) {
        return null;
      }
      parsedAnonReplies = replies;
    }
    const parsed: PlaceAnonymousReview = {
      postId,
      postType: "REVIEW",
      visibility: "FRIENDS",
      placeId,
      publishStatus: "PUBLISHED",
      accessMode: "ANONYMOUS_READ_ONLY",
      author: null,
      authorDisplay: "Người dùng ẩn danh",
      permissions: {
        canViewAuthor: false,
        canReact: false,
        canComment: false,
        canRate: false,
        ...(parsedPermissions.canFanpageReply !== undefined ? { canFanpageReply: false as const } : {}),
      },
    };
    if (content !== undefined) parsed.content = content;
    if (parsedAnonReplies !== undefined) parsed.fanpageReplies = parsedAnonReplies;
    return parsed;
  }

  if (accessMode === "FULL") {
    if (postType !== "SHARE" && postType !== "REVIEW") return null;
    if (visibility !== "PUBLIC" && visibility !== "FRIENDS") return null;
    const { author, publishedAt, mediaUrls, review, editCount, version } = value;
    if (!isPlainObject(author) || !isNonBlankString(author.id)) return null;
    if (author.displayName !== undefined && !isNonBlankString(author.displayName)) return null;
    if (publishedAt !== undefined && !isNonBlankString(publishedAt)) return null;
    if (mediaUrls !== undefined) {
      if (!Array.isArray(mediaUrls) || !mediaUrls.every(isNonBlankString)) return null;
    }
    if (editCount !== undefined && (!isNonNegativeInt(editCount) || editCount > 2)) return null;
    if (version !== undefined && (!isNonNegativeInt(version) || version < 1)) return null;
    let parsedReview: PlaceReviewDetail | undefined;
    if (postType === "REVIEW") {
      const r = parseReviewDetail(review);
      if (!r) return null;
      parsedReview = r;
    } else if (review !== undefined) {
      return null;
    }
    let parsedReplies: FanpageReviewReply[] | undefined;
    if (value.fanpageReplies !== undefined) {
      if (postType !== "REVIEW") return null;
      const replies = parseFanpageReviewReplies(value.fanpageReplies);
      if (!replies || replies.some(r => r.reviewId !== postId || r.placeId !== placeId || r.official !== true)) {
        return null;
      }
      parsedReplies = replies;
    }
    const parsedAuthor: PlacePostAuthor = { id: author.id };
    if (author.displayName !== undefined) parsedAuthor.displayName = author.displayName;
    const parsed: PlacePostFull = {
      postId,
      postType,
      visibility,
      placeId,
      publishStatus: "PUBLISHED",
      accessMode: "FULL",
      author: parsedAuthor,
      permissions: parsedPermissions,
    };
    if (content !== undefined) parsed.content = content;
    if (publishedAt !== undefined) parsed.publishedAt = publishedAt;
    if (mediaUrls !== undefined) parsed.mediaUrls = [...mediaUrls];
    if (parsedReview !== undefined) parsed.review = parsedReview;
    if (editCount !== undefined) parsed.editCount = editCount;
    if (version !== undefined) parsed.version = version;
    if (parsedReplies !== undefined) parsed.fanpageReplies = parsedReplies;
    return parsed;
  }

  return null;
}

export function parsePlacePostPage(value: unknown): PlacePostPage | null {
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
  const items: PlacePostRead[] = [];
  for (const raw of content) {
    const parsed = parsePlacePostRead(raw);
    if (!parsed) return null;
    items.push(parsed);
  }
  return { content: items, page, size, totalElements, totalPages, last };
}

export type PlacePage = {
  content: PlaceDetail[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  last: boolean;
};

export function parsePlacePage(value: unknown): PlacePage | null {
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
  const items: PlaceDetail[] = [];
  for (const raw of content) {
    const parsed = parsePlaceDetail(raw);
    if (!parsed) return null;
    items.push(parsed);
  }
  return { content: items, page, size, totalElements, totalPages, last };
}
