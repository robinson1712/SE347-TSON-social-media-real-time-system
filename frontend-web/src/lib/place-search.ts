export const PLACE_SEARCH_PAGE_SIZE = 10;
export const PLACE_SEARCH_MAX_LENGTH = 200;

export type PlaceSearchItem = {
  id: string;
  name: string;
  primaryCategoryId?: string;
  businessStatus?: string;
  location?: { address?: string | null };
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

/** Backend request: the keyword is matched only against Place name and address. */
export function placeSearchApiPath(keyword: string, page: number, size = PLACE_SEARCH_PAGE_SIZE): string {
  const params = new URLSearchParams({ page: String(page), size: String(size) });
  if (keyword) params.set("q", keyword);
  return `/api/places?${params.toString()}`;
}

/** Shareable page URL, so a refresh or the back button restores the same search. */
export function placeSearchHref(keyword: string, page = 0): string {
  const params = new URLSearchParams();
  if (keyword) params.set("q", keyword);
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

export function emptyResultMessage(keyword: string): string {
  return keyword ? `Không tìm thấy địa điểm nào có tên hoặc địa chỉ khớp “${keyword}”.` : "Chưa có địa điểm nào.";
}
