"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError, SessionChangedError } from "@/lib/api-client";
import type { PageDto } from "@/lib/backend";
import { statusLabels, type VerificationDto } from "@/lib/fanpage-verification";
import {
  buildSelfDeclaredRequest, dayLabels, days, draftFromDeclared, draftStorageKey, isSameAsSaved, nonOfficialVerifications,
  officialPlacesOf, parseStoredDrafts, replyRequest, reviewAuthor, saveFailureMessage, withOfficialReply,
  type Amenity, type BranchDraft, type Day, type ManagedPlace, type ManagedReview, type OfficialReply, type OpeningSlot,
  type SelfDeclaredDto, type StoredBranchDraft,
} from "@/lib/fanpage-management";
import { proposalImageTypes } from "@/lib/place-proposal";
import { useSocial } from "./social-provider";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";

type Fanpage = { id: string; name: string };
type Review = ManagedReview;
type ReviewPage = { content: Review[]; last: boolean };
type Draft = BranchDraft;

const emptyDraft: Draft = { openingHours: [], amenityIds: [], menuMediaIds: [], photoMediaIds: [] };

/** AC5: the account id the drafts belong to; drafts never cross accounts. */
const currentAccountId = () => api.getSession()?.accountId || "";

function readBranchDrafts(accountId: string): Record<string, StoredBranchDraft> {
  try { return parseStoredDrafts(localStorage.getItem(draftStorageKey(accountId))); } catch { return {}; }
}

/** Writes or removes the unsent draft of one branch; a failed write never blocks the screen. */
function writeBranchDraft(accountId: string, branch: string, entry: StoredBranchDraft | null) {
  try {
    const all = readBranchDrafts(accountId);
    if (entry) all[branch] = entry; else delete all[branch];
    if (Object.keys(all).length === 0) localStorage.removeItem(draftStorageKey(accountId));
    else localStorage.setItem(draftStorageKey(accountId), JSON.stringify(all));
  } catch { /* Storage is full or blocked: the draft is only lost on session expiry, as before. */ }
}
const key = (place: ManagedPlace) => `${place.pageId}:${place.placeId}`;
const reviewId = (review: Review) => review.id ?? review.postId;

/** PB-33: Official Fanpage console. Shows only APPROVED branches (AC1), edits declared info (AC2),
 *  replies to REVIEWs (AC3); the backend stays the authority and answers 403 for anything else (AC4). */
export function FanpageManagementScreen() {
  const { uploadMedia, reportSessionInterruption } = useSocial();
  const [places, setPlaces] = useState<ManagedPlace[] | null>(null);
  const [requests, setRequests] = useState<VerificationDto[]>([]);
  const [selectedKey, setSelectedKey] = useState("");
  const [declared, setDeclared] = useState<SelfDeclaredDto | null>(null);
  const [amenityDefs, setAmenityDefs] = useState<Amenity[]>([]);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  /** Number of image uploads still running; while any runs the branch cannot be switched (AC2). */
  const [uploads, setUploads] = useState(0);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  /** Bumped on every branch switch so a late response of the previous branch is ignored. */
  const loadSeq = useRef(0);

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
        const requestItems: VerificationDto[] = [];
        await Promise.all(managed.content.map(async page => {
          const result = await api.request<PageDto<VerificationDto>>(`/api/pages/${encodeURIComponent(page.id)}/verifications`)
            .catch(() => ({ content: [] as VerificationDto[] }));
          byPage[page.id] = result.content;
          requestItems.push(...nonOfficialVerifications(result.content));
        }));
        if (cancelled) return;
        setPlaces(officialPlacesOf(managed.content, byPage));
        setRequests(requestItems);
        setAmenityDefs(amenities);
      } catch (failure) {
        if (!cancelled) setError(failure instanceof Error ? failure.message : "Không tải được danh sách Fanpage.");
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const loadPlace = useCallback(async (place: ManagedPlace, seq: number) => {
    const fanpageHeader = { "X-Fanpage-Id": place.pageId };
    const [info, page] = await Promise.all([
      api.request<SelfDeclaredDto>(`/api/places/${encodeURIComponent(place.placeId)}/self-declared`),
      api.request<ReviewPage>(`/api/places/${encodeURIComponent(place.placeId)}/posts?postType=REVIEW&size=20&page=0`, { headers: fanpageHeader }),
    ]);
    if (seq !== loadSeq.current) return;
    // AC5: an unsent draft of this account and branch replaces the saved data, so re-login keeps the work.
    const accountId = currentAccountId();
    const stored = accountId ? readBranchDrafts(accountId)[key(place)] : undefined;
    setDeclared(info);
    setDraft(stored ? stored.draft : draftFromDeclared(info));
    setReplies(stored ? stored.replies : {});
    setReviews(page.content);
    if (stored) setMessage("Đã khôi phục nháp chưa gửi của chi nhánh này.");
  }, []);

  /** AC5: keeps unsent work per account and branch; once it matches the saved data nothing is kept. */
  useEffect(() => {
    const accountId = currentAccountId();
    if (!accountId || !selectedKey || !declared) return;
    const unchanged = isSameAsSaved(draft, draftFromDeclared(declared), replies);
    writeBranchDraft(accountId, selectedKey, unchanged ? null : { draft, replies });
  }, [draft, replies, declared, selectedKey]);

  /** Loads one branch when the manager picks it (event handler, not an effect). */
  function selectPlace(nextKey: string) {
    const seq = ++loadSeq.current;
    setSelectedKey(nextKey); setDeclared(null); setReviews([]); setReplies({}); setMessage(""); setError("");
    const next = places?.find(place => key(place) === nextKey);
    if (!next) return;
    loadPlace(next, seq).catch(failure => {
      if (seq !== loadSeq.current) return;
      if (isSessionFailure(failure)) reportSessionInterruption();
      else setError(failure instanceof Error ? failure.message : "Không tải được chi nhánh.");
    });
  }

  function isSessionFailure(failure: unknown) {
    return failure instanceof SessionChangedError || (failure instanceof ApiError && failure.status === 401);
  }

  /** AC2: an upload is attached only to the branch that was selected when it started. */
  async function uploadInto(field: "menuMediaIds" | "photoMediaIds", files: FileList | null) {
    if (!files || files.length === 0) return;
    const seq = loadSeq.current;
    setError(""); setUploads(count => count + 1);
    try {
      const ids: string[] = [];
      for (const file of Array.from(files)) {
        if (!proposalImageTypes.includes(file.type)) throw new Error("Chỉ nhận ảnh JPEG, PNG, GIF hoặc WebP.");
        const media = await uploadMedia(file, "POST");
        if (!media.id) throw new Error("Ảnh đã tải lên thiếu mã. Hãy thử lại.");
        ids.push(media.id);
      }
      if (seq !== loadSeq.current) {
        setError("Ảnh vừa tải lên thuộc chi nhánh trước đó nên chưa được thêm vào chi nhánh đang chọn. Hãy chọn lại ảnh.");
        return;
      }
      setDraft(current => ({ ...current, [field]: [...current[field], ...ids] }));
    } catch (failure) {
      if (isSessionFailure(failure)) reportSessionInterruption();
      else setError(failure instanceof Error ? failure.message : "Không tải được ảnh.");
    } finally {
      setUploads(count => count - 1);
    }
  }

  function updateSlot(index: number, patch: Partial<OpeningSlot>) {
    setDraft(current => ({
      ...current,
      openingHours: current.openingHours.map((slot, i) => (i === index ? { ...slot, ...patch } : slot)),
    }));
  }

  function removeMedia(field: "menuMediaIds" | "photoMediaIds", index: number) {
    setDraft(current => ({ ...current, [field]: current[field].filter((_, i) => i !== index) }));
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
      if (isSessionFailure(failure)) reportSessionInterruption();
      else if (failure instanceof ApiError) setError(saveFailureMessage(failure.status, failure.code, failure.message));
      else setError(failure instanceof Error ? failure.message : "Chưa lưu được. Dữ liệu vẫn được giữ, hãy thử lại.");
    } finally {
      inFlight.current = false; setBusy(false);
    }
  }

  /** AC3: official reply as the Fanpage; the REVIEW and its rating/attributes are never touched. */
  async function reply(review: Review) {
    const id = reviewId(review);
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
      const saved = await api.request<OfficialReply>(`/api/reviews/${encodeURIComponent(id)}/fanpage-reply`, {
        method: "PUT", body, headers: { "X-Fanpage-Id": selected.pageId },
      });
      setReviews(current => withOfficialReply(current, id, saved ?? body));
      setMessage("Đã gửi phản hồi chính thức.");
      setReplies(current => ({ ...current, [id]: "" }));
    } catch (failure) {
      if (isSessionFailure(failure)) reportSessionInterruption();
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

      {requests.length > 0 && (
        <div className="grid gap-2 text-sm" data-testid="verification-requests">
          <h2 className="text-base font-semibold">Hồ sơ chưa có quyền quản lý</h2>
          <ul className="grid gap-1 text-muted-foreground">
            {requests.map(item => (
              <li key={item.id} data-status={item.status}>
                Chi nhánh <code>{item.placeId}</code>: {statusLabels[item.status] ?? item.status}
                {item.status !== "PENDING" && item.decisionReason ? ` — Lý do: ${item.decisionReason}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}

      {places && places.length > 0 && (
        <label className="grid gap-2 font-medium" htmlFor="manage-place">
          Chi nhánh
          <select id="manage-place" value={selectedKey} onChange={event => selectPlace(event.target.value)} disabled={uploads > 0}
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
            <MediaList label="Ảnh không gian" ids={draft.photoMediaIds} onRemove={index => removeMedia("photoMediaIds", index)} />
            <label className="grid gap-2 font-medium" htmlFor="manage-menu">
              Thêm ảnh menu / catalog ({draft.menuMediaIds.length} ảnh)
              <Input id="manage-menu" type="file" multiple accept={proposalImageTypes.join(",")}
                onChange={event => { void uploadInto("menuMediaIds", event.currentTarget.files); event.currentTarget.value = ""; }} />
            </label>
            <MediaList label="Ảnh menu / catalog" ids={draft.menuMediaIds} onRemove={index => removeMedia("menuMediaIds", index)} />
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
              const id = reviewId(review) ?? String(index);
              const author = reviewAuthor(review);
              return (
                <li key={id} className="grid gap-2 rounded-md border border-border p-3 text-sm"
                  data-access-mode={author.anonymous ? "ANONYMOUS_READ_ONLY" : "FULL"}>
                  {author.anonymous || !author.id ? (
                    <p className="font-medium">{author.label}</p>
                  ) : (
                    <Link className="w-fit font-medium underline-offset-4 hover:underline" href={`/profile/${encodeURIComponent(author.id)}`}>
                      {author.label}
                    </Link>
                  )}
                  <p className="whitespace-pre-wrap break-words">{review.content?.trim() || "Đánh giá có ảnh."}</p>
                  {review.officialReply?.content && (
                    <div className="grid gap-1 rounded-md border-l-4 border-primary bg-muted/40 p-2" data-testid="official-reply">
                      <p className="text-xs font-semibold">Phản hồi chính thức từ {selected.pageName}</p>
                      <p className="whitespace-pre-wrap break-words">{review.officialReply.content}</p>
                    </div>
                  )}
                  <Textarea aria-label="Phản hồi chính thức"
                    placeholder={review.officialReply ? "Nhập nội dung mới để thay phản hồi đã gửi" : "Phản hồi chính thức của Fanpage"}
                    maxLength={2000} value={replies[id] ?? ""} disabled={busy}
                    onChange={event => { const value = event.target.value; setReplies(current => ({ ...current, [id]: value })); }} />
                  <Button type="button" className="w-fit" disabled={busy || !(replies[id] ?? "").trim()} onClick={() => reply(review)}>
                    {review.officialReply ? "Cập nhật phản hồi" : "Gửi phản hồi"}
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

function MediaList({ label, ids, onRemove }: { label: string; ids: readonly string[]; onRemove: (index: number) => void }) {
  if (ids.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2 text-sm" aria-label={label}>
      {ids.map((id, index) => (
        <li key={id} className="flex items-center gap-1 rounded-md border border-border px-2 py-1">
          <span>{label} {index + 1}</span>
          <Button type="button" variant="ghost" aria-label={`Gỡ ${label.toLowerCase()} ${index + 1}`} onClick={() => onRemove(index)}>
            Gỡ
          </Button>
        </li>
      ))}
    </ul>
  );
}
