import type { Locale } from "./i18n.ts";
import {
  PLACE_PRICE_LEVELS,
  parsePlaceAreaSummary,
  priceLevelLabel,
  priceLevelShortLabel,
  type PlaceAreaSummary,
  type PlacePriceLevel,
} from "./place-contract.ts";
import { CATEGORY_ATTRIBUTES } from "./place-post-contract.ts";
import { PROPOSAL_CATEGORIES } from "./proposal-contract.ts";

export const PLACE_RATING_THRESHOLDS = [3, 3.5, 4, 4.5] as const;
export type PlaceRatingThreshold = (typeof PLACE_RATING_THRESHOLDS)[number];

export type PlaceFilterQuery = {
  q?: string;
  categoryId?: string | null;
  minRating?: number | null;
  attributeIds?: readonly string[];
  amenityIds?: readonly string[];
  priceLevels?: readonly string[];
  areaIds?: readonly string[];
  page?: number;
  size?: number;
};

export type PlaceFilterCapabilities = {
  attributesEnabled: boolean;
  amenitiesEnabled: boolean;
  priceEnabled?: boolean;
  areaEnabled?: boolean;
};

export type AmenityDefinition = {
  id: string;
  name: string;
};

export const DEFAULT_PLACE_FILTER_CAPABILITIES: PlaceFilterCapabilities = {
  attributesEnabled: true,
  amenitiesEnabled: true,
  priceEnabled: true,
  areaEnabled: true,
};

export const CANONICAL_PRICE_OPTIONS: readonly {
  id: PlacePriceLevel;
  shortLabel: string;
  labelVi: string;
  labelEn: string;
}[] = PLACE_PRICE_LEVELS.map(id => ({
  id,
  shortLabel: priceLevelShortLabel(id),
  labelVi: priceLevelLabel(id, "vi"),
  labelEn: priceLevelLabel(id, "en"),
}));

export const CANONICAL_AREA_OPTIONS: readonly PlaceAreaSummary[] = [
  { id: "hcm-quan-1", name: "Quận 1", city: "TP.HCM" },
  { id: "hcm-quan-3", name: "Quận 3", city: "TP.HCM" },
  { id: "hcm-quan-5", name: "Quận 5", city: "TP.HCM" },
  { id: "hcm-quan-10", name: "Quận 10", city: "TP.HCM" },
  { id: "hcm-binh-thanh", name: "Bình Thạnh", city: "TP.HCM" },
  { id: "hcm-phu-nhuan", name: "Phú Nhuận", city: "TP.HCM" },
  { id: "hcm-thu-duc", name: "TP. Thủ Đức", city: "TP.HCM" },
  { id: "hn-hoan-kiem", name: "Hoàn Kiếm", city: "Hà Nội" },
  { id: "hn-hai-ba-trung", name: "Hai Bà Trưng", city: "Hà Nội" },
  { id: "hn-dong-da", name: "Đống Đa", city: "Hà Nội" },
  { id: "hn-cau-giay", name: "Cầu Giấy", city: "Hà Nội" },
  { id: "dl-da-lat", name: "TP. Đà Lạt", city: "Lâm Đồng" },
  { id: "dn-hai-chau", name: "Hải Châu", city: "Đà Nẵng" },
];

export const AREA_LABELS_EN: Record<string, string> = {
  "hcm-quan-1": "District 1 · HCMC",
  "hcm-quan-3": "District 3 · HCMC",
  "hcm-quan-5": "District 5 · HCMC",
  "hcm-quan-10": "District 10 · HCMC",
  "hcm-binh-thanh": "Binh Thanh · HCMC",
  "hcm-phu-nhuan": "Phu Nhuan · HCMC",
  "hcm-thu-duc": "Thu Duc City · HCMC",
  "hn-hoan-kiem": "Hoan Kiem · Hanoi",
  "hn-hai-ba-trung": "Hai Ba Trung · Hanoi",
  "hn-dong-da": "Dong Da · Hanoi",
  "hn-cau-giay": "Cau Giay · Hanoi",
  "dl-da-lat": "Da Lat · Lam Dong",
  "dn-hai-chau": "Hai Chau · Da Nang",
};

const VALID_PRICE_LEVEL_SET = new Set<string>(PLACE_PRICE_LEVELS);

export const AMENITY_SEAM_OPTIONS: readonly { id: string; labelVi: string; labelEn: string }[] = [
  { id: "wifi", labelVi: "Wi-Fi miễn phí", labelEn: "Free Wi-Fi" },
  { id: "parking", labelVi: "Chỗ đỗ xe", labelEn: "Parking" },
  { id: "air-conditioning", labelVi: "Máy lạnh", labelEn: "Air conditioning" },
  { id: "power-outlets", labelVi: "Ổ cắm điện", labelEn: "Power outlets" },
  { id: "outdoor-seating", labelVi: "Chỗ ngồi ngoài trời", labelEn: "Outdoor seating" },
  { id: "card-payment", labelVi: "Thanh toán thẻ / QR", labelEn: "Card / QR payment" },
  { id: "delivery", labelVi: "Giao hàng", labelEn: "Delivery" },
  { id: "takeaway", labelVi: "Mang đi", labelEn: "Takeaway" },
  { id: "fitting-room", labelVi: "Phòng thử đồ", labelEn: "Fitting room" },
  { id: "pet-friendly", labelVi: "Thân thiện thú cưng", labelEn: "Pet-friendly" },
];

export const CANONICAL_AMENITY_OPTIONS = AMENITY_SEAM_OPTIONS;

const AMENITY_LABELS_VI: Record<string, string> = Object.fromEntries(
  CANONICAL_AMENITY_OPTIONS.map(option => [option.id, option.labelVi]),
);

const AMENITY_LABELS_EN: Record<string, string> = Object.fromEntries(
  CANONICAL_AMENITY_OPTIONS.map(option => [option.id, option.labelEn]),
);

const ATTRIBUTE_LABELS_EN: Record<string, string> = {
  "drink-quality": "Drink quality",
  "quiet-space": "Quiet space",
  "study-work-friendly": "Study & work friendly",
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

const ALL_CATEGORY_DISAMBIGUATED_ATTRS: Record<string, { vi: string; en: string }> = {
  "staff-attitude": {
    vi: "Thái độ nhân viên (Ẩm thực)",
    en: "Staff attitude (Food)",
  },
  "fashion-staff-attitude": {
    vi: "Thái độ nhân viên (Thời trang)",
    en: "Staff attitude (Fashion)",
  },
};

const MAX_QUERY_CODE_POINTS = 200;
const MAX_QUERY_KEYWORDS = 10;
const MAX_FILTER_IDS = 20;
const UNICODE_WHITESPACE_RE = /[\s\p{Z}]+/u;

export function parseAmenityList(value: unknown): AmenityDefinition[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const seen = new Set<string>();
  const result: AmenityDefinition[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return null;
    const rawId = (item as { id?: unknown }).id;
    const rawName = (item as { name?: unknown }).name;
    if (typeof rawId !== "string" || typeof rawName !== "string") return null;
    const id = rawId.trim().toLowerCase();
    const name = rawName.trim();
    if (!id || !name) return null;
    if (seen.has(id)) continue;
    seen.add(id);
    result.push({ id, name });
  }
  return result.length > 0 ? result : null;
}

export function amenityDisplayName(id: string, serverName: string | undefined, locale: Locale): string {
  const normalizedId = id.trim().toLowerCase();
  const trimmedServer = serverName?.trim();
  if (locale === "en") {
    return AMENITY_LABELS_EN[normalizedId] ?? (trimmedServer || normalizedId);
  }
  return trimmedServer || AMENITY_LABELS_VI[normalizedId] || normalizedId;
}

export function parseAreaList(value: unknown): PlaceAreaSummary[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const seen = new Set<string>();
  const result: PlaceAreaSummary[] = [];
  for (const item of value) {
    const parsed = parsePlaceAreaSummary(item);
    if (!parsed) return null;
    const id = parsed.id.toLowerCase();
    if (seen.has(id)) continue;
    seen.add(id);
    result.push({ id, name: parsed.name, city: parsed.city });
  }
  return result.length > 0 ? result : null;
}

export function areaDisplayName(area: { id: string; name?: string; city?: string }, locale: Locale = "vi"): string {
  const normalizedId = area.id.trim().toLowerCase();
  if (locale === "en" && normalizedId in AREA_LABELS_EN) {
    return AREA_LABELS_EN[normalizedId];
  }
  const canonical = CANONICAL_AREA_OPTIONS.find(option => option.id === normalizedId);
  const name = area.name?.trim() || canonical?.name;
  const city = area.city?.trim() || canonical?.city;
  if (name && city) return `${name} · ${city}`;
  return name || normalizedId;
}

export function priceLevelDisplayLabel(id: string, locale: Locale = "vi"): string {
  const normalized = id.trim().toUpperCase();
  if (VALID_PRICE_LEVEL_SET.has(normalized)) {
    return priceLevelLabel(normalized as PlacePriceLevel, locale);
  }
  return id;
}

export function attributeSeamOptionsForCategory(
  categoryId: string | null | undefined,
  locale: Locale,
): { id: string; label: string }[] {
  const isAll = !categoryId || categoryId === "all" || !(categoryId in CATEGORY_ATTRIBUTES);
  const source = isAll
    ? PROPOSAL_CATEGORIES.flatMap(category => CATEGORY_ATTRIBUTES[category.id] ?? [])
    : CATEGORY_ATTRIBUTES[categoryId];
  return source.map(attr => {
    if (isAll && attr.id in ALL_CATEGORY_DISAMBIGUATED_ATTRS) {
      const labels = ALL_CATEGORY_DISAMBIGUATED_ATTRS[attr.id];
      return { id: attr.id, label: locale === "en" ? labels.en : labels.vi };
    }
    return {
      id: attr.id,
      label: locale === "en" ? ATTRIBUTE_LABELS_EN[attr.id] ?? attr.label : attr.label,
    };
  });
}

export const attributeOptionsForCategory = attributeSeamOptionsForCategory;

export function pruneAttributeIdsForCategory(selected: readonly string[], categoryId: string): string[] {
  if (!categoryId || categoryId === "all" || !(categoryId in CATEGORY_ATTRIBUTES)) {
    return [...selected];
  }
  const allowed = new Set(CATEGORY_ATTRIBUTES[categoryId].map(attr => attr.id));
  return selected.filter(id => allowed.has(id));
}

export function toggleFilterId(selected: readonly string[], id: string): string[] {
  return selected.includes(id) ? selected.filter(item => item !== id) : [...selected, id];
}

export function validatePlaceSearchQuery(q: string, locale: Locale = "vi"): string | null {
  if ([...q].length > MAX_QUERY_CODE_POINTS) {
    return locale === "en"
      ? `Search query must be at most ${MAX_QUERY_CODE_POINTS} characters.`
      : `Từ khóa tìm kiếm tối đa ${MAX_QUERY_CODE_POINTS} ký tự.`;
  }
  const trimmed = q.trim();
  if (!trimmed) return null;
  const uniqueWords = new Set(trimmed.split(UNICODE_WHITESPACE_RE).filter(Boolean));
  if (uniqueWords.size > MAX_QUERY_KEYWORDS) {
    return locale === "en"
      ? `Search query supports at most ${MAX_QUERY_KEYWORDS} distinct keywords.`
      : `Tìm kiếm hỗ trợ tối đa ${MAX_QUERY_KEYWORDS} từ khóa khác nhau.`;
  }
  return null;
}

export function hasActivePlaceFilters(
  filter: Pick<PlaceFilterQuery, "q" | "categoryId" | "minRating" | "attributeIds" | "amenityIds" | "priceLevels" | "areaIds">,
): boolean {
  if (typeof filter.q === "string" && filter.q.trim().length > 0) return true;
  if (typeof filter.categoryId === "string" && filter.categoryId.trim().length > 0 && filter.categoryId !== "all") {
    return true;
  }
  if (filter.minRating !== undefined && filter.minRating !== null) return true;
  if (uniqueNonBlank(filter.attributeIds).length > 0) return true;
  if (uniqueNonBlank(filter.amenityIds, true).length > 0) return true;
  if (uniqueNonBlank(filter.priceLevels).length > 0) return true;
  if (uniqueNonBlank(filter.areaIds, true).length > 0) return true;
  return false;
}

function uniqueNonBlank(values?: readonly string[], lowercase = false): string[] {
  if (!values?.length) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of values) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const normalized = lowercase ? trimmed.toLowerCase() : trimmed;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

function normalizeTokenListWithLimit(
  values: readonly string[] | undefined,
  name: string,
  transform: (token: string) => string,
): string[] {
  if (!values?.length) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  let rawTokenCount = 0;
  for (const item of values) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    rawTokenCount += 1;
    if (rawTokenCount > MAX_FILTER_IDS) {
      throw new RangeError(`${name} must have at most ${MAX_FILTER_IDS} items`);
    }
    const normalized = transform(trimmed);
    if (!seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }
  return result;
}

export function buildPlaceSearchPath(
  filter: PlaceFilterQuery,
  capabilities: PlaceFilterCapabilities = DEFAULT_PLACE_FILTER_CAPABILITIES,
): string {
  const page = filter.page ?? 0;
  const size = filter.size ?? 12;
  if (!Number.isSafeInteger(page) || page < 0) {
    throw new RangeError("page must be a non-negative integer");
  }
  if (!Number.isSafeInteger(size) || size < 1 || size > 100) {
    throw new RangeError("size must be an integer between 1 and 100");
  }
  if (filter.minRating !== undefined && filter.minRating !== null) {
    if (typeof filter.minRating !== "number" || !Number.isFinite(filter.minRating) || filter.minRating < 1 || filter.minRating > 5) {
      throw new RangeError("minRating must be a finite number between 1 and 5");
    }
  }

  const pairs: string[] = [];
  const q = typeof filter.q === "string" ? filter.q.trim() : "";
  if (q) {
    pairs.push(`q=${encodeURIComponent(q)}`);
  }
  const categoryId = typeof filter.categoryId === "string" ? filter.categoryId.trim() : "";
  if (categoryId && categoryId !== "all") {
    pairs.push(`categoryId=${encodeURIComponent(categoryId)}`);
  }
  if (filter.minRating !== undefined && filter.minRating !== null) {
    pairs.push(`minRating=${encodeURIComponent(String(filter.minRating))}`);
  }
  if (capabilities.attributesEnabled) {
    const attrs = uniqueNonBlank(filter.attributeIds);
    if (attrs.length > MAX_FILTER_IDS) {
      throw new RangeError(`attributeIds must have at most ${MAX_FILTER_IDS} items`);
    }
    for (const id of attrs) {
      pairs.push(`attributeIds=${encodeURIComponent(id)}`);
    }
  }
  if (capabilities.amenitiesEnabled) {
    const amens = uniqueNonBlank(filter.amenityIds, true);
    if (amens.length > MAX_FILTER_IDS) {
      throw new RangeError(`amenityIds must have at most ${MAX_FILTER_IDS} items`);
    }
    for (const id of amens) {
      pairs.push(`amenityIds=${encodeURIComponent(id)}`);
    }
  }
  if (capabilities.priceEnabled ?? true) {
    const prices = normalizeTokenListWithLimit(filter.priceLevels, "priceLevels", token => {
      const upper = token.toUpperCase();
      if (!VALID_PRICE_LEVEL_SET.has(upper)) {
        throw new RangeError(`Unsupported priceLevel: ${token}`);
      }
      return upper;
    });
    // post-service filters by an inclusive 1..4 range; the screen re-checks the exact selection on the page it gets.
    const ranks = prices.map(level => PLACE_PRICE_LEVELS.indexOf(level as PlacePriceLevel) + 1);
    if (ranks.length > 0) {
      pairs.push(`minPriceLevel=${Math.min(...ranks)}`, `maxPriceLevel=${Math.max(...ranks)}`);
    }
  }
  if (capabilities.areaEnabled ?? true) {
    const areas = normalizeTokenListWithLimit(filter.areaIds, "areaIds", token => token.toLowerCase());
    // post-service takes a single areaId; with several areas the screen filters the page itself.
    if (areas.length === 1) pairs.push(`areaId=${encodeURIComponent(areas[0])}`);
  }
  pairs.push(`page=${page}`, `size=${size}`);
  return `/api/places?${pairs.join("&")}`;
}
