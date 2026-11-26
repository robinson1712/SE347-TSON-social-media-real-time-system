"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { MapPin, Search } from "lucide-react";
import { api } from "@/lib/api-client";
import {
  businessStatusLabel, cleanKeyword, emptyResultMessage, placeSearchApiPath, placeSearchHref,
  PLACE_SEARCH_MAX_LENGTH, uniquePlaces, type PlaceSearchPage,
} from "@/lib/place-search";
import { useSocial } from "./social-provider";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

type Result = { key: string; page?: PlaceSearchPage; failed?: boolean };

export function PlaceSearch({ keyword, page }: { keyword: string; page: number }) {
  const { session } = useSocial();
  const router = useRouter();
  const [draft, setDraft] = useState(keyword);
  const [result, setResult] = useState<Result | null>(null);
  const [attempt, setAttempt] = useState(0);
  const requestKey = `${keyword}\u0000${page}\u0000${attempt}`;

  useEffect(() => {
    const controller = new AbortController();
    void api.request<PlaceSearchPage>(placeSearchApiPath(keyword, page), { anonymous: !session, signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setResult({ key: requestKey, page: value }); })
      .catch(() => { if (!controller.signal.aborted) setResult({ key: requestKey, failed: true }); });
    return () => controller.abort();
  }, [keyword, page, session, requestKey]);

  function submit(event: FormEvent) {
    event.preventDefault();
    router.push(placeSearchHref(cleanKeyword(draft)));
  }

  const current = result?.key === requestKey ? result : null;
  const items = current?.page ? uniquePlaces(current.page.content) : [];
  const totalPages = current?.page?.totalPages ?? 0;

  return (
    <section lang="vi" className="mx-auto grid w-full max-w-2xl gap-5" aria-labelledby="place-search-title">
      <header className="grid gap-3">
        <h1 id="place-search-title" className="text-2xl font-semibold leading-tight">Tìm địa điểm</h1>
        <form role="search" className="flex gap-2" onSubmit={submit}>
          <label htmlFor="place-search-input" className="sr-only">Tên hoặc địa chỉ địa điểm</label>
          <Input id="place-search-input" type="search" value={draft} maxLength={PLACE_SEARCH_MAX_LENGTH}
            placeholder="Tên hoặc địa chỉ, ví dụ: Cà phê Sóc, Lê Lợi" autoComplete="off"
            onChange={event => setDraft(event.target.value)} />
          <Button id="place-search-submit" type="submit"><Search size={16} aria-hidden="true" /> Tìm</Button>
        </form>
        <p className="text-sm text-muted-foreground">Chỉ tìm theo tên và địa chỉ của từng chi nhánh, không phân biệt dấu và chữ hoa.</p>
      </header>

      {!current && <p id="place-search-status" role="status">Đang tìm địa điểm…</p>}
      {current?.failed && (
        <div id="place-search-error" role="alert" className="grid justify-items-start gap-2">
          <p>Không tải được kết quả tìm kiếm.</p>
          <Button type="button" variant="outline" onClick={() => setAttempt(value => value + 1)}>Thử lại</Button>
        </div>
      )}
      {current?.page && items.length === 0 && (
        <p id="place-search-empty" role="status" className="text-muted-foreground">
          {page > 0 && current.page.totalElements > 0 ? "Trang này không còn kết quả." : emptyResultMessage(keyword)}
        </p>
      )}
      {items.length > 0 && (
        <>
          <p id="place-search-summary" role="status" className="text-sm text-muted-foreground">
            {current?.page?.totalElements.toLocaleString("vi-VN")} địa điểm{keyword ? ` khớp “${keyword}”` : ""}
          </p>
          <ul id="place-search-results" className="grid gap-3">
            {items.map(place => {
              const status = businessStatusLabel(place.businessStatus);
              return (
                <li key={place.id} data-place-id={place.id}>
                  <Link href={`/places/${encodeURIComponent(place.id)}`}
                    className="grid gap-1 rounded-md border border-border p-3 transition-colors hover:bg-muted/50 focus-visible:outline-2">
                    <span className="font-medium">{place.name}</span>
                    <span className="flex items-start gap-2 text-sm text-muted-foreground">
                      <MapPin className="mt-0.5 shrink-0" size={14} aria-hidden="true" />
                      {place.location?.address || "Chưa có địa chỉ"}
                    </span>
                    {status && <span className="text-xs font-medium text-destructive">{status}</span>}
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
            onClick={() => router.push(placeSearchHref(keyword, page - 1))}>Trang trước</Button>
          <span id="place-search-page" className="text-sm">Trang {Math.min(page + 1, totalPages)}/{totalPages}</span>
          <Button id="place-search-next" type="button" variant="outline" disabled={current.page.last}
            onClick={() => router.push(placeSearchHref(keyword, page + 1))}>Trang sau</Button>
        </nav>
      )}
    </section>
  );
}
