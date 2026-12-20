export const PLACE_SEARCH_PAGE_SIZE = 10;
export const PLACE_SEARCH_MAX_LENGTH = 200;

export type PlaceSearchItem = {
  id: string;
  name: string;
  primaryCategoryId?: string;
  businessStatus?: string;
  location?: { address?: string | null };
  coverImageUrl?: string | null;
};
export type PlaceSearchPage = {
  content: PlaceSearchItem[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  last: boolean;
};

/** Keyword as typed, trimmed and capped to what the backend accepts. */
export function cleanKeyword(raw: string | null | undefined): string {
  return [...(raw ?? "").trim().replace(/\s+/g, " ")].slice(0, PLACE_SEARCH_MAX_LENGTH).join("");
}

export function parsePage(raw: string | null | undefined): number {
  const page = Number(raw);
  return Number.isInteger(page) && page >= 0 ? page : 0;
}

/**
 * PB-26 P0 filters plus PB-67 price band and area, combined with AND by the backend.
 * A Place without a declared price level or area never matches those two filters.
 */
export type PlaceFilters = {
  categoryId: string;
  minRating: number | null;
  amenityIds: readonly string[];
  attributeIds: readonly string[];
  /** Inclusive price band 1 (₫) to 4 (₫₫₫₫); null when not chosen. */
  minPriceLevel: number | null;
  maxPriceLevel: number | null;
  areaId: string;
};

export const EMPTY_PLACE_FILTERS: PlaceFilters = Object.freeze({
  categoryId: "", minRating: null, amenityIds: Object.freeze([]), attributeIds: Object.freeze([]),
  minPriceLevel: null, maxPriceLevel: null, areaId: "",
});

/** Rating thresholds offered in the UI; they read the aggregated Place rating R. */
export const MIN_RATING_OPTIONS = [3, 3.5, 4, 4.5] as const;
/** PB-67 price levels: 1 is the cheapest band, 4 the most expensive. */
export const PRICE_LEVEL_OPTIONS = [1, 2, 3, 4] as const;
const MAX_FILTER_IDS = 20;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,255}$/;

type RawParam = string | readonly string[] | null | undefined;

function values(raw: RawParam): string[] {
  const list = raw == null ? [] : typeof raw === "string" ? [raw] : [...raw];
  return list.flatMap(value => value.split(",")).map(value => value.trim());
}

function idList(raw: RawParam): string[] {
  const unique = [...new Set(values(raw).filter(value => ID_PATTERN.test(value)))];
  return unique.slice(0, MAX_FILTER_IDS).sort();
}

/** Reads filters from the page URL, dropping anything the backend would reject. */
function priceLevel(raw: RawParam): number | null {
  const text = values(raw)[0] ?? "";
  const level = Number(text);
  return text !== "" && Number.isInteger(level) && (PRICE_LEVEL_OPTIONS as readonly number[]).includes(level)
    ? level : null;
}

export function parseFilters(params: {
  categoryId?: RawParam; minRating?: RawParam; amenityIds?: RawParam; attributeIds?: RawParam;
  minPriceLevel?: RawParam; maxPriceLevel?: RawParam; areaId?: RawParam;
}): PlaceFilters {
  const category = values(params.categoryId)[0] ?? "";
  const categoryId = ID_PATTERN.test(category) ? category : "";
  const rawRating = values(params.minRating)[0] ?? "";
  const rating = Number(rawRating);
  const area = values(params.areaId)[0] ?? "";
  let minPriceLevel = priceLevel(params.minPriceLevel);
  let maxPriceLevel = priceLevel(params.maxPriceLevel);
  // An inverted band is rejected by the backend, so it is dropped here instead of being sent.
  if (minPriceLevel !== null && maxPriceLevel !== null && minPriceLevel > maxPriceLevel) {
    minPriceLevel = null;
    maxPriceLevel = null;
  }
  return {
    categoryId,
    minRating: rawRating !== "" && Number.isFinite(rating) && rating >= 1 && rating <= 5 ? rating : null,
    amenityIds: idList(params.amenityIds),
    // Attributes belong to a category, so they only apply once a category is chosen.
    attributeIds: categoryId ? idList(params.attributeIds) : [],
    minPriceLevel,
    maxPriceLevel,
    areaId: ID_PATTERN.test(area) ? area : "",
  };
}

export function hasActiveFilters(filters: PlaceFilters): boolean {
  return !!filters.categoryId || filters.minRating !== null || filters.amenityIds.length > 0
    || filters.attributeIds.length > 0 || filters.minPriceLevel != null || filters.maxPriceLevel != null
    || !!filters.areaId;
}

/** Changing the category drops attributes that do not belong to the new one. */
export function withCategory(filters: PlaceFilters, categoryId: string,
  allowedAttributeIds: readonly string[] = []): PlaceFilters {
  const allowed = new Set(allowedAttributeIds);
  return { ...filters, categoryId, attributeIds: categoryId ? filters.attributeIds.filter(id => allowed.has(id)) : [] };
}

export function toggleId(list: readonly string[], id: string): string[] {
  return list.includes(id) ? list.filter(value => value !== id) : [...list, id].sort();
}

function appendFilters(params: URLSearchParams, filters: PlaceFilters) {
  if (filters.categoryId) params.set("categoryId", filters.categoryId);
  if (filters.minRating !== null) params.set("minRating", String(filters.minRating));
  for (const id of filters.amenityIds) params.append("amenityIds", id);
  if (filters.categoryId) for (const id of filters.attributeIds) params.append("attributeIds", id);
  if (filters.minPriceLevel != null) params.set("minPriceLevel", String(filters.minPriceLevel));
  if (filters.maxPriceLevel != null) params.set("maxPriceLevel", String(filters.maxPriceLevel));
  if (filters.areaId) params.set("areaId", filters.areaId);
}

/** Backend request: the keyword is matched only against Place name and address. */
export function placeSearchApiPath(keyword: string, page: number, filters: PlaceFilters = EMPTY_PLACE_FILTERS,
  size = PLACE_SEARCH_PAGE_SIZE): string {
  const params = new URLSearchParams({ page: String(page), size: String(size) });
  if (keyword) params.set("q", keyword);
  appendFilters(params, filters);
  return `/api/places?${params.toString()}`;
}

/** Shareable page URL, so a refresh or the back button restores the same search and filters. */
export function placeSearchHref(keyword: string, page = 0, filters: PlaceFilters = EMPTY_PLACE_FILTERS): string {
  const params = new URLSearchParams();
  if (keyword) params.set("q", keyword);
  appendFilters(params, filters);
  if (page > 0) params.set("page", String(page));
  const query = params.toString();
  return query ? `/places?${query}` : "/places";
}

/** De-duplicates by ID defensively; the backend order is already stable. */
export function uniquePlaces(items: PlaceSearchItem[]): PlaceSearchItem[] {
  const seen = new Set<string>();
  return items.filter(item => !seen.has(item.id) && !!seen.add(item.id));
}

export function businessStatusLabel(status?: string): string | null {
  return ({ TEMPORARILY_CLOSED: "Tạm đóng cửa", PERMANENTLY_CLOSED: "Đã đóng cửa vĩnh viễn", RELOCATED: "Đã chuyển địa điểm" } as Record<string, string>)[status ?? ""] ?? null;
}

export function isSafePlaceCoverImageUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048 || /[\u0000-\u001f\u007f\s]/.test(trimmed)) return false;
  if (trimmed.startsWith("/api/media/")) return true;
  return /^https?:\/\//i.test(trimmed);
}

export function resolveVisiblePlaceCoverImageUrl(
  coverImageUrl: string | null | undefined,
  authenticated: boolean,
): string | null {
  if (!isSafePlaceCoverImageUrl(coverImageUrl)) return null;
  const trimmed = coverImageUrl.trim();
  if (trimmed.startsWith("/api/media/")) {
    return authenticated ? trimmed : null;
  }
  return trimmed;
}

export function emptyResultMessage(keyword: string, filtered = false): string {
  if (filtered) return "Không có địa điểm nào thỏa tất cả bộ lọc đã chọn. Hãy bỏ bớt một bộ lọc hoặc xóa bộ lọc.";
  return keyword ? `Không tìm thấy địa điểm nào có tên hoặc địa chỉ khớp “${keyword}”.` : "Chưa có địa điểm nào.";
}
