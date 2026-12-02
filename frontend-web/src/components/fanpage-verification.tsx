"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError, SessionChangedError } from "@/lib/api-client";
import type { PageDto } from "@/lib/backend";
import {
  buildVerificationRequest, evidenceLabels, missingEvidence, rejectReason, requiredEvidence, statusLabels,
  type EvidenceKind, type VerificationDto,
} from "@/lib/fanpage-verification";
import { proposalImageTypes } from "@/lib/place-proposal";
import { useSocial } from "./social-provider";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

type Fanpage = { id: string; name: string };
type Place = { id: string; name: string; primaryCategoryId: string };
const kinds: EvidenceKind[] = ["SPACE", "MENU", "CATALOG"];

/** PB-31: request Official Fanpage status for one branch, follow the result, and (admins) decide. */
export function FanpageVerificationScreen() {
  const { uploadMedia, reportSessionInterruption } = useSocial();
  const [pages, setPages] = useState<Fanpage[]>([]);
  const [pageId, setPageId] = useState("");
  const [placeId, setPlaceId] = useState("");
  const [place, setPlace] = useState<Place | null>(null);
  const [files, setFiles] = useState<Record<EvidenceKind, File[]>>({ SPACE: [], MENU: [], CATALOG: [] });
  const [mine, setMine] = useState<VerificationDto[]>([]);
  const [queue, setQueue] = useState<VerificationDto[] | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const inFlight = useRef(false);

  const loadMine = useCallback(async (id: string) => {
    if (!id) return setMine([]);
    const result = await api.request<PageDto<VerificationDto>>(`/api/pages/${encodeURIComponent(id)}/verifications`);
    setMine(result.content);
  }, []);

  const loadQueue = useCallback(async () => {
    try {
      const result = await api.request<PageDto<VerificationDto>>("/api/pages/verifications?status=PENDING");
      setQueue(result.content);
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 403) setQueue(null); // not an admin
      else throw failure;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    api.request<PageDto<Fanpage>>("/api/pages/me/managed").then(result => {
      if (cancelled) return;
      setPages(result.content);
      if (result.content[0]) setPageId(current => current || result.content[0].id);
    }).catch(() => undefined);
    api.request<PageDto<VerificationDto>>("/api/pages/verifications?status=PENDING")
      .then(result => { if (!cancelled) setQueue(result.content); })
      .catch(() => undefined); // 403 for non-admins: the queue stays hidden
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!pageId) return;
    let cancelled = false;
    api.request<PageDto<VerificationDto>>(`/api/pages/${encodeURIComponent(pageId)}/verifications`)
      .then(result => { if (!cancelled) setMine(result.content); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [pageId]);

  async function findPlace() {
    if (inFlight.current || !placeId.trim()) return;
    inFlight.current = true; setBusy(true);
    setError(""); setPlace(null);
    try {
      setPlace(await api.request<Place>(`/api/places/${encodeURIComponent(placeId.trim())}`));
    } catch {
      setError("Không tìm thấy chi nhánh với mã này.");
    } finally {
      inFlight.current = false; setBusy(false);
    }
  }

  const required = requiredEvidence(place?.primaryCategoryId);
  const missing = missingEvidence(required, kinds.filter(kind => files[kind].length > 0));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || !place || !pageId) return;
    setError(""); setMessage("");
    const version = api.getVersion();
    inFlight.current = true; setBusy(true);
    try {
      const evidence: { kind: EvidenceKind; mediaId: string }[] = [];
      for (const kind of kinds) {
        for (const file of files[kind]) {
          if (!proposalImageTypes.includes(file.type)) throw new Error("Chỉ nhận ảnh JPEG, PNG, GIF hoặc WebP.");
          if (api.getVersion() !== version) throw new SessionChangedError();
          const media = await uploadMedia(file, "POST");
          if (!media.id) throw new Error("Ảnh đã tải lên thiếu mã. Hãy thử lại.");
          evidence.push({ kind, mediaId: media.id });
        }
      }
      await api.request(`/api/pages/${encodeURIComponent(pageId)}/verifications`, {
        method: "POST", body: buildVerificationRequest(place.id, evidence),
      });
      setMessage("Đã gửi hồ sơ. Fanpage chưa có quyền Official cho tới khi quản trị viên duyệt.");
      setFiles({ SPACE: [], MENU: [], CATALOG: [] });
      await loadMine(pageId);
    } catch (failure) {
      if (failure instanceof SessionChangedError) reportSessionInterruption();
      else setError(failure instanceof Error ? failure.message : "Không gửi được hồ sơ.");
    } finally {
      inFlight.current = false; setBusy(false);
    }
  }

  async function decide(id: string, approve: boolean) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true);
    setError(""); setMessage("");
    try {
      if (approve) {
        await api.request(`/api/pages/verifications/${encodeURIComponent(id)}/approve`, { method: "POST" });
        setMessage("Đã duyệt hồ sơ.");
      } else {
        await api.request(`/api/pages/verifications/${encodeURIComponent(id)}/reject`, {
          method: "POST", body: { reason: rejectReason(reasons[id] ?? "") },
        });
        setMessage("Đã từ chối hồ sơ.");
      }
      await loadQueue().catch(() => undefined);
    } catch (failure) {
      setError(failure instanceof ApiError && failure.status === 409
        ? "Chi nhánh đã có Fanpage chính thức; hồ sơ được đánh dấu xung đột."
        : failure instanceof Error ? failure.message : "Thao tác thất bại.");
      await loadQueue().catch(() => undefined);
    } finally {
      inFlight.current = false; setBusy(false);
    }
  }

  return (
    <section lang="vi" className="mx-auto grid w-full min-w-0 max-w-2xl gap-6">
      <h1 className="text-2xl font-semibold leading-tight md:text-3xl">Xác minh Fanpage theo chi nhánh</h1>
      {pages.length === 0 ? (
        <p className="text-muted-foreground">Bạn chưa quản lý Fanpage nào.</p>
      ) : (
        <form id="fanpage-verification-form" onSubmit={submit} className="grid gap-4" aria-busy={busy}>
          <fieldset className="grid min-w-0 gap-4" disabled={busy}>
            <label className="grid gap-2 font-medium" htmlFor="verify-page">
              Fanpage
              <select id="verify-page" value={pageId} onChange={event => setPageId(event.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
                {pages.map(page => <option key={page.id} value={page.id}>{page.name}</option>)}
              </select>
            </label>
            <label className="grid gap-2 font-medium" htmlFor="verify-place">
              Mã chi nhánh (Place)
              <span className="flex gap-2">
                <Input id="verify-place" value={placeId} onChange={event => { setPlaceId(event.target.value); setPlace(null); }} />
                <Button type="button" variant="outline" onClick={findPlace} disabled={!placeId.trim()}>Kiểm tra</Button>
              </span>
            </label>
            {place && (
              <p data-testid="verify-place-name" className="text-sm">
                Chi nhánh: <strong>{place.name}</strong>. Hồ sơ chỉ gắn với chi nhánh này.
              </p>
            )}
            {place && required.length === 0 && <p role="alert" className="text-destructive">Lĩnh vực của chi nhánh này chưa hỗ trợ xác minh.</p>}
            {place && required.map(kind => (
              <label key={kind} className="grid gap-2 font-medium" htmlFor={`verify-${kind}`}>
                {evidenceLabels[kind]} (bắt buộc)
                <Input id={`verify-${kind}`} type="file" multiple accept={proposalImageTypes.join(",")}
                  onChange={event => { const chosen = Array.from(event.currentTarget.files ?? []); setFiles(current => ({ ...current, [kind]: chosen })); }} />
              </label>
            ))}
            {place && missing.length > 0 && (
              <p className="text-sm text-muted-foreground">
                Còn thiếu: {missing.map(kind => evidenceLabels[kind]).join(", ")}. Thiếu bằng chứng thì hồ sơ không thể được duyệt.
              </p>
            )}
          </fieldset>
          <Button className="w-full sm:w-fit" type="submit" disabled={busy || !place || required.length === 0}>
            {busy ? "Đang gửi…" : "Gửi hồ sơ xác minh"}
          </Button>
        </form>
      )}
      {message && <p role="status" className="rounded-md border border-border bg-muted/40 p-3">{message}</p>}
      {error && <p role="alert" className="rounded-md border border-destructive/40 p-3 text-destructive">{error}</p>}

      {mine.length > 0 && (
        <div className="grid gap-2">
          <h2 className="text-lg font-semibold">Hồ sơ của Fanpage</h2>
          <ul className="grid gap-2">
            {mine.map(item => (
              <li key={item.id} data-status={item.status} className="rounded-md border border-border p-3 text-sm">
                <div>Chi nhánh <code>{item.placeId}</code>: <strong>{statusLabels[item.status]}</strong></div>
                {item.decisionReason && <div>Lý do: {item.decisionReason}</div>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {queue && (
        <div className="grid gap-2">
          <h2 className="text-lg font-semibold">Hàng đợi duyệt (quản trị viên)</h2>
          {queue.length === 0 && <p className="text-muted-foreground">Không có hồ sơ đang chờ.</p>}
          <ul className="grid gap-3">
            {queue.map(item => (
              <li key={item.id} className="grid gap-2 rounded-md border border-border p-3 text-sm">
                <div>Fanpage <code>{item.fanpageId}</code> → chi nhánh <code>{item.placeId}</code></div>
                <div>
                  Bằng chứng: {item.evidence.map(e => evidenceLabels[e.kind]).join(", ") || "chưa có"}
                  {!item.evidenceComplete && <strong className="text-destructive"> — thiếu {missingEvidence(item.requiredEvidence, item.evidence.map(e => e.kind)).map(k => evidenceLabels[k]).join(", ")}</strong>}
                </div>
                <Input aria-label="Lý do từ chối" placeholder="Lý do từ chối" value={reasons[item.id] ?? ""}
                  onChange={event => { const value = event.target.value; setReasons(current => ({ ...current, [item.id]: value })); }} />
                <span className="flex flex-wrap gap-2">
                  <Button type="button" disabled={busy || !item.evidenceComplete} onClick={() => decide(item.id, true)}>Duyệt</Button>
                  <Button type="button" variant="outline" disabled={busy} onClick={() => decide(item.id, false)}>Từ chối</Button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
