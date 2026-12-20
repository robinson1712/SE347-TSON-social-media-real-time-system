"use client";

import { useCallback, useRef, useState, type FormEvent } from "react";
import { api, ApiError, SessionChangedError } from "@/lib/api-client";
import { buildPlaceProposal, isValidPin, placeCategories, proposalImageTypes, type PlacePin } from "@/lib/place-proposal";
import { userSafeError } from "@/lib/ui-error";
import { PlacePinMap } from "./place-pin-map";
import { useSocial } from "./social-provider";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

export function PlaceProposalForm() {
  const { uploadMedia, reportSessionInterruption } = useSocial();
  const [files, setFiles] = useState<File[]>([]);
  const [pin, setPin] = useState<PlacePin | null>(null);
  const latestPin = useRef<PlacePin | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const lastAttempt = useRef<{ body: string; key: string } | null>(null);

  const choosePin = useCallback((value: PlacePin | null) => {
    if (inFlight.current) return;
    latestPin.current = value;
    setPin(value);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || saved) return;
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get("name") ?? "").trim();
    const category = String(fields.get("category") ?? "");
    const address = String(fields.get("address") ?? "").trim();
    const selected = latestPin.current;
    setError("");
    if (!name || !placeCategories.some(([id]) => id === category)) {
      setError("Nhập tên địa điểm và chọn danh mục chính.");
      return;
    }
    if (!address && !selected) {
      setError("Nhập địa chỉ hoặc chọn vị trí trên bản đồ.");
      return;
    }
    if (selected && !isValidPin(selected)) {
      setError("Tọa độ ghim không hợp lệ. Hãy chọn lại vị trí.");
      return;
    }
    if (files.length < 1 || files.length > 20 || files.some(file => !proposalImageTypes.includes(file.type))) {
      setError("Chọn từ 1 đến 20 ảnh JPEG, PNG, GIF hoặc WebP.");
      return;
    }

    const version = api.getVersion();
    inFlight.current = true;
    setBusy(true);
    try {
      const imageIds: string[] = [];
      for (const file of files) {
        if (api.getVersion() !== version) throw new SessionChangedError();
        const image = await uploadMedia(file, "POST");
        if (!image.id) throw new Error("Ảnh đã tải lên thiếu mã. Hãy thử lại.");
        imageIds.push(image.id);
      }
      const body = buildPlaceProposal({ name, category, address, pin: selected, imageIds });
      const signature = JSON.stringify(body);
      if (lastAttempt.current?.body !== signature) {
        lastAttempt.current = { body: signature, key: crypto.randomUUID() };
      }
      if (api.getVersion() !== version) throw new SessionChangedError();
      await api.request("/api/place-proposals", {
        method: "POST", headers: { "Idempotency-Key": lastAttempt.current.key }, body,
      });
      setSaved(true);
    } catch (failure) {
      if (failure instanceof SessionChangedError) {
        reportSessionInterruption();
      } else if (failure instanceof ApiError) {
        if (failure.status === 409 && (failure.code === "IDEMPOTENCY_KEY_REUSED" || /idempotency/i.test(failure.message))) {
          lastAttempt.current = null;
        }
        if (failure.status === 422) {
          setError("Đề xuất chưa hợp lệ. Kiểm tra ảnh, danh mục và vị trí rồi thử lại.");
        } else if (failure.status === 400) {
          setError(failure.message || "Thông tin đề xuất chưa hợp lệ (HTTP 400). Dữ liệu đã nhập vẫn được giữ lại.");
        } else if (failure.status === 403) {
          setError("Bạn không có quyền gửi đề xuất địa điểm này (HTTP 403). Dữ liệu đã nhập vẫn được giữ lại.");
        } else if (failure.status === 409) {
          setError(failure.message || "Đề xuất xung đột với trạng thái hiện tại (HTTP 409). Hãy kiểm tra lại rồi gửi lại.");
        } else {
          setError(userSafeError(failure, "Không gửi được đề xuất. Hãy thử lại."));
        }
      } else {
        setError(userSafeError(failure, "Không gửi được đề xuất. Hãy thử lại."));
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <section lang="vi" className="mx-auto grid w-full min-w-0 max-w-2xl gap-5">
      <h1 className="text-2xl font-semibold leading-tight md:text-3xl">Đề xuất địa điểm</h1>
      {saved ? (
        <p role="status" id="proposal-saved" className="rounded-md border border-border bg-muted/40 p-4">
          Đã gửi đề xuất. Địa điểm đang chờ quản trị viên duyệt.
        </p>
      ) : (
        <form id="place-proposal-form" onSubmit={submit} className="grid min-w-0 gap-5" aria-busy={busy}>
          <fieldset className="grid min-w-0 gap-4" disabled={busy}>
            <label className="grid gap-2 font-medium" htmlFor="proposal-name">
              Tên địa điểm
              <Input id="proposal-name" name="name" required />
            </label>
            <label className="grid gap-2 font-medium" htmlFor="proposal-category">
              Danh mục chính
              <select id="proposal-category" name="category" required defaultValue=""
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring">
                <option value="" disabled>Chọn danh mục</option>
                {placeCategories.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </label>
            <label className="grid gap-2 font-medium" htmlFor="proposal-address">
              Địa chỉ
              <Input id="proposal-address" name="address" aria-describedby="proposal-address-help" />
            </label>
            <p id="proposal-address-help" className="-mt-2 text-sm text-muted-foreground">Nhập địa chỉ hoặc chọn vị trí trên bản đồ.</p>
            <label className="grid gap-2 font-medium" htmlFor="proposal-images">
              Ảnh địa điểm
              <Input id="proposal-images" name="images" type="file" multiple required
                accept={proposalImageTypes.join(",")} aria-describedby="proposal-images-help"
                onChange={event => setFiles(Array.from(event.currentTarget.files ?? []))} />
            </label>
            <p id="proposal-images-help" className="-mt-2 text-sm text-muted-foreground">Chọn từ 1 đến 20 ảnh.</p>
          </fieldset>
          <PlacePinMap pin={pin} onChange={choosePin} disabled={busy} />
          {error && <p id="proposal-error" role="alert" className="rounded-md border border-destructive/40 p-3 text-destructive">{error}</p>}
          <Button className="w-full sm:w-fit" type="submit" disabled={busy}>{busy ? "Đang gửi…" : "Gửi đề xuất"}</Button>
        </form>
      )}
    </section>
  );
}
