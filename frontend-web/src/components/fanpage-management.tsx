"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError, SessionChangedError } from "@/lib/api-client";
import type { PageDto } from "@/lib/backend";
import type { VerificationDto } from "@/lib/fanpage-verification";
import {
  buildSelfDeclaredRequest, dayLabels, days, officialPlacesOf, replyRequest, saveFailureMessage,
  type Amenity, type Day, type ManagedPlace, type OpeningSlot, type SelfDeclaredDto,
} from "@/lib/fanpage-management";
import { proposalImageTypes } from "@/lib/place-proposal";
import { useSocial } from "./social-provider";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";

type Fanpage = { id: string; name: string };
type Review = { id?: string; postId?: string; content?: string | null; authorDisplay?: string };
type ReviewPage = { content: Review[]; last: boolean };
type Draft = { openingHours: OpeningSlot[]; amenityIds: string[]; menuMediaIds: string[]; photoMediaIds: string[] };

const emptyDraft: Draft = { openingHours: [], amenityIds: [], menuMediaIds: [], photoMediaIds: [] };
const key = (place: ManagedPlace) => `${place.pageId}:${place.placeId}`;

/** PB-33: Official Fanpage console. Shows only APPROVED branches (AC1), edits declared info (AC2),
 *  replies to REVIEWs (AC3); the backend stays the authority and answers 403 for anything else (AC4). */
export function FanpageManagementScreen() {
  const { uploadMedia, reportSessionInterruption } = useSocial();
  const [places, setPlaces] = useState<ManagedPlace[] | null>(null);
  const [pending, setPending] = useState<VerificationDto[]>([]);
  const [selectedKey, setSelectedKey] = useState("");
  const [declared, setDeclared] = useState<SelfDeclaredDto | null>(null);
  const [amenityDefs, setAmenityDefs] = useState<Amenity[]>([]);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const inFlight = useRef(false);

  const selected = places?.find(place => key(place) === selectedKey) ?? null;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [managed, amenities] = await Promise.all([
          api.request<PageDto<Fanpage>>("/api/pages/me/managed"),
          api.request<Amenity[]>("/api/places/amenities").catch(() => [] as Amenity[]),
        ]);
        const byPage: Record<string, VerificationDto[]> = {};
        const pendingItems: VerificationDto[] = [];
        await Promise.all(managed.content.map(async page => {
          const result = await api.request<PageDto<VerificationDto>>(`/api/pages/${encodeURIComponent(page.id)}/verifications`)
            .catch(() => ({ content: [] as VerificationDto[] }));
          byPage[page.id] = result.content;
          pendingItems.push(...result.content.filter(item => item.status === "PENDING"));
        }));
        if (cancelled) return;
        setPlaces(officialPlacesOf(managed.content, byPage));
        setPending(pendingItems);
        setAmenityDefs(amenities);
      } catch (failure) {
        if (!cancelled) setError(failure instanceof Error ? failure.message : "Không tải được danh sách Fanpage.");
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const loadPlace = useCallback(async (place: ManagedPlace) => {
    const fanpageHeader = { "X-Fanpage-Id": place.pageId };
    const [info, page] = await Promise.all([
      api.request<SelfDeclaredDto>(`/api/places/${encodeURIComponent(place.placeId)}/self-declared`),
      api.request<ReviewPage>(`/api/places/${encodeURIComponent(place.placeId)}/posts?postType=REVIEW&size=20&page=0`, { headers: fanpageHeader }),
    ]);
    setDeclared(info);
    setDraft({
      openingHours: info.openingHours,
      amenityIds: info.amenities.map(item => item.id),
      menuMediaIds: info.menuMediaIds,
      photoMediaIds: info.photoMediaIds,
    });
    setReviews(page.content);
    setReplies({});
  }, []);

  /** Loads one branch when the manager picks it (event handler, not an effect). */
  function selectPlace(nextKey: string) {
    setSelectedKey(nextKey); setDeclared(null); setMessage(""); setError("");
    const next = places?.find(place => key(place) === nextKey);
    if (!next) return;
    loadPlace(next).catch(failure => {
      setError(failure instanceof Error ? failure.message : "Không tải được chi nhánh.");
    });
  }

  async function uploadInto(field: "menuMediaIds" | "photoMediaIds", files: FileList | null) {
    if (!files || files.length === 0) return;
    setError("");
    try {
      const ids: string[] = [];
      for (const file of Array.from(files)) {
        if (!proposalImageTypes.includes(file.type)) throw new Error("Chỉ nhận ảnh JPEG, PNG, GIF hoặc WebP.");
        const media = await uploadMedia(file, "POST");
        if (!media.id) throw new Error("Ảnh đã tải lên thiếu mã. Hãy thử lại.");
        ids.push(media.id);
      }
      setDraft(current => ({ ...current, [field]: [...current[field], ...ids] }));
    } catch (failure) {
      if (failure instanceof SessionChangedError) reportSessionInterruption();
      else setError(failure instanceof Error ? failure.message : "Không tải được ảnh.");
    }
  }

  function updateSlot(index: number, patch: Partial<OpeningSlot>) {
    setDraft(current => ({
      ...current,
      openingHours: current.openingHours.map((slot, i) => (i === index ? { ...slot, ...patch } : slot)),
    }));
  }

  function toggleAmenity(id: string) {
    setDraft(current => ({
      ...current,
      amenityIds: current.amenityIds.includes(id) ? current.amenityIds.filter(item => item !== id) : [...current.amenityIds, id],
    }));
  }

  /** AC5: success is shown only after the API accepts the update; on failure the draft stays. */
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || !selected) return;
    setError(""); setMessage("");
    inFlight.current = true; setBusy(true);
    try {
      const body = buildSelfDeclaredRequest(draft);
      const saved = await api.request<SelfDeclaredDto>(`/api/places/${encodeURIComponent(selected.placeId)}/self-declared`, {
        method: "PUT", body, headers: { "X-Fanpage-Id": selected.pageId },
      });
      setDeclared(saved);
      setMessage("Đã lưu thông tin chi nhánh.");
    } catch (failure) {
      if (failure instanceof SessionChangedError) reportSessionInterruption();
      else if (failure instanceof ApiError) setError(saveFailureMessage(failure.status, failure.code, failure.message));
      else setError(failure instanceof Error ? failure.message : "Chưa lưu được. Dữ liệu vẫn được giữ, hãy thử lại.");
    } finally {
      inFlight.current = false; setBusy(false);
    }
  }

  /** AC3: official reply as the Fanpage; the REVIEW and its rating/attributes are never touched. */
  async function reply(review: Review) {
    const id = review.id ?? review.postId;
    if (!id || !selected || inFlight.current) return;
    setError(""); setMessage("");
    let body: { content: string };
    try {
      body = replyRequest(replies[id] ?? "");
    } catch (failure) {
      return setError(failure instanceof Error ? failure.message : "Phản hồi không hợp lệ.");
    }
    inFlight.current = true; setBusy(true);
    try {
      await api.request(`/api/reviews/${encodeURIComponent(id)}/fanpage-reply`, {
        method: "PUT", body, headers: { "X-Fanpage-Id": selected.pageId },
      });
      setMessage("Đã gửi phản hồi chính thức.");
      setReplies(current => ({ ...current, [id]: "" }));
    } catch (failure) {
      if (failure instanceof SessionChangedError) reportSessionInterruption();
      else if (failure instanceof ApiError) setError(saveFailureMessage(failure.status, failure.code, failure.message));
      else setError("Chưa gửi được phản hồi. Nội dung vẫn được giữ, hãy thử lại.");
    } finally {
      inFlight.current = false; setBusy(false);
    }
  }

  return (
    <section lang="vi" className="mx-auto grid w-full max-w-3xl gap-6">
      <h1 className="text-2xl font-semibold leading-tight md:text-3xl">Quản lý Fanpage chính thức</h1>

      {places && places.length === 0 && (
        <p className="text-muted-foreground">
          Chưa có chi nhánh nào được duyệt là Fanpage chính thức. Hồ sơ đang chờ duyệt không có quyền quản lý.
        </p>
      )}

      {pending.length > 0 && (
        <div className="grid gap-1 text-sm text-muted-foreground" data-testid="pending-verifications">
          {pending.map(item => <p key={item.id}>Hồ sơ chi nhánh <code>{item.placeId}</code> đang chờ duyệt, chưa có quyền Official.</p>)}
        </div>
      )}

      {places && places.length > 0 && (
        <label className="grid gap-2 font-medium" htmlFor="manage-place">
          Chi nhánh
          <select id="manage-place" value={selectedKey} onChange={event => selectPlace(event.target.value)}
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
            <option value="">Chọn chi nhánh…</option>
            {places.map(place => <option key={key(place)} value={key(place)}>{place.pageName} — {place.placeId}</option>)}
          </select>
        </label>
      )}

      {message && <p role="status" className="rounded-md border border-border bg-muted/40 p-3">{message}</p>}
      {error && <p role="alert" className="rounded-md border border-destructive/40 p-3 text-destructive">{error}</p>}

      {selected && declared && (
        <form onSubmit={save} className="grid gap-4" aria-busy={busy} data-testid="declared-form">
          <h2 className="text-lg font-semibold">Thông tin khai báo</h2>
          <p className="text-sm text-muted-foreground">
            Tên, địa chỉ và tọa độ là dữ liệu chuẩn của chi nhánh và do quản trị viên duyệt; không sửa ở đây.
          </p>
          <fieldset className="grid min-w-0 gap-4" disabled={busy}>
            <div className="grid gap-2">
              <span className="font-medium">Giờ mở cửa</span>
              {draft.openingHours.map((slot, index) => (
                <div key={index} className="grid grid-cols-[1fr_auto_auto_auto] items-center gap-2">
                  <select aria-label="Thứ" value={slot.day} onChange={event => updateSlot(index, { day: event.target.value as Day })}
                    className="h-9 rounded-md border border-input bg-background px-2 text-sm">
                    {days.map(day => <option key={day} value={day}>{dayLabels[day]}</option>)}
                  </select>
                  <Input aria-label="Giờ mở" type="time" value={slot.open} onChange={event => updateSlot(index, { open: event.target.value })} />
                  <Input aria-label="Giờ đóng" type="time" value={slot.close} onChange={event => updateSlot(index, { close: event.target.value })} />
                  <Button type="button" variant="outline" onClick={() => setDraft(current => ({
                    ...current, openingHours: current.openingHours.filter((_, i) => i !== index),
                  }))}>Xóa</Button>
                </div>
              ))}
              <Button type="button" variant="outline" className="w-fit"
                disabled={draft.openingHours.length >= 21}
                onClick={() => setDraft(current => ({ ...current, openingHours: [...current.openingHours, { day: "MON", open: "08:00", close: "17:00" }] }))}>
                Thêm khung giờ
              </Button>
            </div>

            <div className="grid gap-2">
              <span className="font-medium">Tiện ích</span>
              {amenityDefs.length === 0 && <p className="text-sm text-muted-foreground">Chưa tải được danh sách tiện ích.</p>}
              <div className="grid gap-2 sm:grid-cols-2">
                {amenityDefs.map(amenity => (
                  <label key={amenity.id} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={draft.amenityIds.includes(amenity.id)} onChange={() => toggleAmenity(amenity.id)} />
                    {amenity.name}
                  </label>
                ))}
              </div>
            </div>

            <label className="grid gap-2 font-medium" htmlFor="manage-photos">
              Thêm ảnh không gian ({draft.photoMediaIds.length} ảnh)
              <Input id="manage-photos" type="file" multiple accept={proposalImageTypes.join(",")}
                onChange={event => { void uploadInto("photoMediaIds", event.currentTarget.files); event.currentTarget.value = ""; }} />
            </label>
            <label className="grid gap-2 font-medium" htmlFor="manage-menu">
              Thêm ảnh menu / catalog ({draft.menuMediaIds.length} ảnh)
              <Input id="manage-menu" type="file" multiple accept={proposalImageTypes.join(",")}
                onChange={event => { void uploadInto("menuMediaIds", event.currentTarget.files); event.currentTarget.value = ""; }} />
            </label>
          </fieldset>
          <Button className="w-full sm:w-fit" type="submit" disabled={busy}>{busy ? "Đang lưu…" : "Lưu thông tin"}</Button>
        </form>
      )}

      {selected && (
        <div className="grid gap-3" data-testid="manage-reviews">
          <h2 className="text-lg font-semibold">Đánh giá của khách hàng</h2>
          <p className="text-sm text-muted-foreground">Chỉ phản hồi được gửi. Sao và thuộc tính của khách hàng không thể sửa.</p>
          {reviews.length === 0 && <p className="text-muted-foreground">Chưa có đánh giá.</p>}
          <ul className="grid gap-3">
            {reviews.map((review, index) => {
              const id = review.id ?? review.postId ?? String(index);
              return (
                <li key={id} className="grid gap-2 rounded-md border border-border p-3 text-sm">
                  <p className="font-medium">{review.authorDisplay || "Người dùng ẩn danh"}</p>
                  <p className="whitespace-pre-wrap break-words">{review.content?.trim() || "Đánh giá có ảnh."}</p>
                  <Textarea aria-label="Phản hồi chính thức" placeholder="Phản hồi chính thức của Fanpage"
                    maxLength={2000} value={replies[id] ?? ""} disabled={busy}
                    onChange={event => { const value = event.target.value; setReplies(current => ({ ...current, [id]: value })); }} />
                  <Button type="button" className="w-fit" disabled={busy || !(replies[id] ?? "").trim()} onClick={() => reply(review)}>
                    Gửi phản hồi
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
