"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { MapPin, Search, X } from "lucide-react";
import { api } from "@/lib/api-client";
import {
  businessStatusLabel, cleanKeyword, EMPTY_PLACE_FILTERS, emptyResultMessage, hasActiveFilters, MIN_RATING_OPTIONS,
  PRICE_LEVEL_OPTIONS, placeSearchApiPath, placeSearchHref, PLACE_SEARCH_MAX_LENGTH, resolveVisiblePlaceCoverImageUrl,
  toggleId, uniquePlaces, withCategory, type PlaceFilters, type PlaceSearchPage,
} from "@/lib/place-search";
import { SecureImage } from "./secure-media";
import { useSocial } from "./social-provider";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

type Result = { key: string; page?: PlaceSearchPage; failed?: boolean };
type Option = { id: string; name: string };
type Catalog = { categories: Option[]; amenities: Option[]; areas: Option[]; failed?: boolean };

const selectClass = "h-9 max-w-full min-w-0 rounded-md border border-border bg-background px-2 text-sm";

export function PlaceSearch({ keyword, page, filters = EMPTY_PLACE_FILTERS }: {
  keyword: string; page: number; filters?: PlaceFilters;
}) {
  const { session } = useSocial();
  const router = useRouter();
  const [draft, setDraft] = useState(keyword);
  const [result, setResult] = useState<Result | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [attributeCatalogs, setAttributeCatalogs] = useState<Record<string, Option[]>>({});
  const apiPath = placeSearchApiPath(keyword, page, filters);
  const requestKey = `${apiPath}\u0000${attempt}`;
  const filtered = hasActiveFilters(filters);

  useEffect(() => {
    const controller = new AbortController();
    void api.request<PlaceSearchPage>(apiPath, { anonymous: !session, signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setResult({ key: requestKey, page: value }); })
      .catch(() => { if (!controller.signal.aborted) setResult({ key: requestKey, failed: true }); });
    return () => controller.abort();
  }, [apiPath, session, requestKey]);

  // Filter options come from the backend so the UI never offers an unsupported filter.
  useEffect(() => {
    const controller = new AbortController();
    const options = { anonymous: !session, signal: controller.signal };
    void Promise.all([
      api.request<Option[]>("/api/categories", options),
      api.request<Option[]>("/api/places/amenities", options),
      api.request<Option[]>("/api/places/areas", options),
    ]).then(([categories, amenities, areas]) => {
      if (!controller.signal.aborted) setCatalog({ categories, amenities, areas });
    }).catch(() => {
      if (!controller.signal.aborted) setCatalog({ categories: [], amenities: [], areas: [], failed: true });
    });
    return () => controller.abort();
  }, [session]);

  const categoryId = filters.categoryId;
  useEffect(() => {
    if (!categoryId || attributeCatalogs[categoryId]) return;
    const controller = new AbortController();
    void api.request<Option[]>(`/api/categories/${encodeURIComponent(categoryId)}/attributes`,
      { anonymous: !session, signal: controller.signal })
      .then(items => { if (!controller.signal.aborted) setAttributeCatalogs(prev => ({ ...prev, [categoryId]: items })); })
      .catch(() => { if (!controller.signal.aborted) setAttributeCatalogs(prev => ({ ...prev, [categoryId]: [] })); });
    return () => controller.abort();
  }, [categoryId, attributeCatalogs, session]);

  /** Any filter change restarts at the first page; the URL is the single source of truth. */
  function applyFilters(next: PlaceFilters) {
    router.push(placeSearchHref(keyword, 0, next));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    router.push(placeSearchHref(cleanKeyword(draft), 0, filters));
  }

  async function changeCategory(next: string) {
    let allowed: Option[] = [];
    if (next) {
      allowed = attributeCatalogs[next] ?? await api.request<Option[]>(
        `/api/categories/${encodeURIComponent(next)}/attributes`, { anonymous: !session }).catch(() => []);
    }
    applyFilters(withCategory(filters, next, allowed.map(item => item.id)));
  }

  const current = result?.key === requestKey ? result : null;
  const items = current?.page ? uniquePlaces(current.page.content) : [];
  const totalPages = current?.page?.totalPages ?? 0;
  const attributes = categoryId ? attributeCatalogs[categoryId] : undefined;

  return (
    <section lang="vi" className="mx-auto grid w-full min-w-0 max-w-2xl gap-5" aria-labelledby="place-search-title">
      <header className="grid min-w-0 gap-3">
        <h1 id="place-search-title" className="text-2xl font-semibold leading-tight">Tìm địa điểm</h1>
        <form role="search" className="flex min-w-0 gap-2" onSubmit={submit}>
          <label htmlFor="place-search-input" className="sr-only">Tên hoặc địa chỉ địa điểm</label>
          <Input id="place-search-input" className="min-w-0 flex-1" type="search" value={draft} maxLength={PLACE_SEARCH_MAX_LENGTH}
            placeholder="Tên hoặc địa chỉ, ví dụ: Cà phê Sóc, Lê Lợi" autoComplete="off"
            onChange={event => setDraft(event.target.value)} />
          <Button id="place-search-submit" className="shrink-0" type="submit"><Search size={16} aria-hidden="true" /> Tìm</Button>
        </form>
        <p className="text-sm text-muted-foreground">Chỉ tìm theo tên và địa chỉ của từng chi nhánh, không phân biệt dấu và chữ hoa.</p>
      </header>

      <fieldset id="place-filters" className="grid min-w-0 gap-3 rounded-md border border-border p-3">
        <legend className="px-1 text-sm font-medium">Bộ lọc</legend>
        {catalog?.failed && <p role="alert" className="text-sm text-destructive">Không tải được danh sách bộ lọc.</p>}
        <div className="flex min-w-0 flex-wrap gap-3">
          <label className="grid min-w-0 max-w-full gap-1 text-sm [overflow-wrap:anywhere]">
            <span>Khu vực</span>
            <select id="place-filter-area" className={selectClass} value={filters.areaId}
              onChange={event => applyFilters({ ...filters, areaId: event.target.value })}>
              <option value="">Mọi khu vực</option>
              {catalog?.areas.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              {filters.areaId && catalog && !catalog.areas.some(item => item.id === filters.areaId) && (
                <option value={filters.areaId}>{filters.areaId}</option>
              )}
            </select>
          </label>
          <label className="grid min-w-0 max-w-full gap-1 text-sm [overflow-wrap:anywhere]">
            <span>Giá từ</span>
            <select id="place-filter-price-min" className={selectClass}
              value={filters.minPriceLevel === null ? "" : String(filters.minPriceLevel)}
              onChange={event => applyFilters({ ...filters, minPriceLevel: event.target.value ? Number(event.target.value) : null })}>
              <option value="">Mọi mức giá</option>
              {PRICE_LEVEL_OPTIONS.map(level => <option key={level} value={String(level)}>{"₫".repeat(level)}</option>)}
            </select>
          </label>
          <label className="grid min-w-0 max-w-full gap-1 text-sm [overflow-wrap:anywhere]">
            <span>Đến</span>
            <select id="place-filter-price-max" className={selectClass}
              value={filters.maxPriceLevel === null ? "" : String(filters.maxPriceLevel)}
              onChange={event => applyFilters({ ...filters, maxPriceLevel: event.target.value ? Number(event.target.value) : null })}>
              <option value="">Mọi mức giá</option>
              {PRICE_LEVEL_OPTIONS.map(level => <option key={level} value={String(level)}>{"₫".repeat(level)}</option>)}
            </select>
          </label>
          <label className="grid min-w-0 max-w-full gap-1 text-sm [overflow-wrap:anywhere]">
            <span>Danh mục</span>
            <select id="place-filter-category" className={selectClass} value={categoryId}
              onChange={event => void changeCategory(event.target.value)}>
              <option value="">Tất cả danh mục</option>
              {catalog?.categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              {categoryId && catalog && !catalog.categories.some(item => item.id === categoryId) && (
                <option value={categoryId}>{categoryId}</option>
              )}
            </select>
          </label>
          <label className="grid min-w-0 max-w-full gap-1 text-sm [overflow-wrap:anywhere]">
            <span>Điểm địa điểm</span>
            <select id="place-filter-rating" className={selectClass}
              value={filters.minRating === null ? "" : String(filters.minRating)}
              onChange={event => applyFilters({ ...filters, minRating: event.target.value ? Number(event.target.value) : null })}>
              <option value="">Mọi mức điểm</option>
              {MIN_RATING_OPTIONS.map(value => (
                <option key={value} value={String(value)}>Từ {value.toLocaleString("vi-VN")}★ trở lên</option>
              ))}
              {filters.minRating !== null && !(MIN_RATING_OPTIONS as readonly number[]).includes(filters.minRating) && (
                <option value={String(filters.minRating)}>Từ {filters.minRating.toLocaleString("vi-VN")}★ trở lên</option>
              )}
            </select>
          </label>
        </div>

        <div className="grid gap-1">
          <span className="text-sm">Tiện ích <span className="text-muted-foreground">(do địa điểm khai báo)</span></span>
          <div id="place-filter-amenities" className="flex flex-wrap gap-x-4 gap-y-1">
            {catalog?.amenities.map(item => (
              <label key={item.id} className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" value={item.id} checked={filters.amenityIds.includes(item.id)}
                  onChange={() => applyFilters({ ...filters, amenityIds: toggleId(filters.amenityIds, item.id) })} />
                {item.name}
              </label>
            ))}
          </div>
        </div>

        <div className="grid gap-1">
          <span className="text-sm">Ưu điểm <span className="text-muted-foreground">(theo đánh giá của cộng đồng)</span></span>
          {!categoryId && <p className="text-sm text-muted-foreground">Chọn một danh mục để lọc theo ưu điểm.</p>}
          {categoryId && !attributes && <p className="text-sm text-muted-foreground">Đang tải thuộc tính…</p>}
          {attributes && (
            <div id="place-filter-attributes" className="flex flex-wrap gap-x-4 gap-y-1">
              {attributes.map(item => (
                <label key={item.id} className="flex items-center gap-1.5 text-sm">
                  <input type="checkbox" value={item.id} checked={filters.attributeIds.includes(item.id)}
                    onChange={() => applyFilters({ ...filters, attributeIds: toggleId(filters.attributeIds, item.id) })} />
                  {item.name}
                </label>
              ))}
            </div>
          )}
        </div>

        {filtered && (
          <div>
            <Button id="place-filter-reset" type="button" variant="outline" size="sm"
              onClick={() => applyFilters(EMPTY_PLACE_FILTERS)}>
              <X size={14} aria-hidden="true" /> Xóa bộ lọc
            </Button>
          </div>
        )}
      </fieldset>

      {!current && <p id="place-search-status" role="status">Đang tìm địa điểm…</p>}
      {current?.failed && (
        <div id="place-search-error" role="alert" className="grid justify-items-start gap-2">
          <p>Không tải được kết quả tìm kiếm.</p>
          <Button type="button" variant="outline" onClick={() => setAttempt(value => value + 1)}>Thử lại</Button>
        </div>
      )}
      {current?.page && items.length === 0 && (
        <p id="place-search-empty" role="status" className="text-muted-foreground">
          {page > 0 && current.page.totalElements > 0 ? "Trang này không còn kết quả." : emptyResultMessage(keyword, filtered)}
        </p>
      )}
      {items.length > 0 && (
        <>
          <p id="place-search-summary" role="status" className="text-sm text-muted-foreground">
            {current?.page?.totalElements.toLocaleString("vi-VN")} địa điểm{keyword ? ` khớp “${keyword}”` : ""}
            {filtered ? " theo bộ lọc đã chọn" : ""}
          </p>
          <ul id="place-search-results" className="grid min-w-0 gap-3">
            {items.map(place => {
              const status = businessStatusLabel(place.businessStatus);
              const coverUrl = resolveVisiblePlaceCoverImageUrl(place.coverImageUrl, Boolean(session));
              return (
                <li key={place.id} data-place-id={place.id} className="min-w-0">
                  <Link href={`/places/${encodeURIComponent(place.id)}`}
                    className="grid min-w-0 overflow-hidden rounded-md border border-border transition-colors hover:bg-muted/50 focus-visible:outline-2">
                    {coverUrl && (
                      <div
                        data-testid={`place-card-cover-${place.id}`}
                        className="relative h-40 w-full overflow-hidden border-b border-border bg-muted/40"
                      >
                        {coverUrl.startsWith("/api/media/") ? (
                          <SecureImage src={coverUrl} alt={place.name} className="h-40 w-full object-cover" />
                        ) : (
                          <img src={coverUrl} alt={place.name} loading="lazy" className="h-40 w-full object-cover" />
                        )}
                      </div>
                    )}
                    <div className="grid min-w-0 gap-1 p-3">
                      <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{place.name}</span>
                      <span className="flex min-w-0 items-start gap-2 text-sm text-muted-foreground">
                        <MapPin className="mt-0.5 shrink-0" size={14} aria-hidden="true" />
                        <span className="min-w-0 [overflow-wrap:anywhere]">{place.location?.address || "Chưa có địa chỉ"}</span>
                      </span>
                      {status && <span className="text-xs font-medium text-destructive">{status}</span>}
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {current?.page && totalPages > 1 && (
        <nav aria-label="Phân trang kết quả" className="flex items-center justify-between gap-3">
          <Button id="place-search-prev" type="button" variant="outline" disabled={page === 0}
            onClick={() => router.push(placeSearchHref(keyword, page - 1, filters))}>Trang trước</Button>
          <span id="place-search-page" className="text-sm">Trang {Math.min(page + 1, totalPages)}/{totalPages}</span>
          <Button id="place-search-next" type="button" variant="outline" disabled={current.page.last}
            onClick={() => router.push(placeSearchHref(keyword, page + 1, filters))}>Trang sau</Button>
        </nav>
      )}
    </section>
  );
}
