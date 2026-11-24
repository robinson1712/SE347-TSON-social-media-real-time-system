"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError } from "@/lib/api-client";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

/** Passwords live only in component state and are cleared after every successful change. */
export function ChangePasswordForm() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const inFlight = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    setStatus("");
    if (next !== confirm) { setError("Mật khẩu xác nhận không khớp."); return; }
    if (next === current) { setError("Mật khẩu mới phải khác mật khẩu hiện tại."); return; }
    inFlight.current = true; setPending(true); setError("");
    try {
      await api.changePassword(current, next);
      if (alive.current) {
        setCurrent(""); setNext(""); setConfirm("");
        setStatus("Đã đổi mật khẩu. Các thiết bị khác cần đăng nhập lại bằng mật khẩu mới.");
      }
    } catch (cause) {
      if (alive.current) setError(cause instanceof ApiError && cause.status === 429
        ? "Đã nhập sai mật khẩu hiện tại quá số lần cho phép. Hãy thử lại sau."
        : cause instanceof Error ? cause.message : "Không đổi được mật khẩu. Hãy thử lại.");
    } finally { inFlight.current = false; if (alive.current) setPending(false); }
  }

  return <form data-form="change-password" className="settings-form" onSubmit={submit} aria-busy={pending} lang="vi">
    <section className="settings-section">
      <h2>Đổi mật khẩu</h2>
      <p className="muted">Sau khi đổi, các phiên đăng nhập khác sẽ bị thu hồi.</p>
      <label>Mật khẩu hiện tại
        <Input id="change-current-password" type="password" autoComplete="current-password" required maxLength={72}
          value={current} disabled={pending} onChange={e => setCurrent(e.target.value)} /></label>
      <label>Mật khẩu mới
        <Input id="change-new-password" type="password" autoComplete="new-password" required minLength={8} maxLength={72}
          value={next} disabled={pending} onChange={e => setNext(e.target.value)} /></label>
      <label>Nhập lại mật khẩu mới
        <Input id="change-confirm-password" type="password" autoComplete="new-password" required minLength={8} maxLength={72}
          value={confirm} disabled={pending} onChange={e => setConfirm(e.target.value)} /></label>
    </section>
    <div className="settings-footer">
      {error && <p role="alert">{error}</p>}
      {status && <p data-change-password-status role="status">{status}</p>}
      <Button type="submit" className="primary-btn h-auto" disabled={pending}>{pending ? "Đang xử lý..." : "Đổi mật khẩu"}</Button>
    </div>
  </form>;
}
