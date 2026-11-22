"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError } from "@/lib/api-client";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "./ui/dialog";

export function PasswordResetDialog({ initialEmail }: { initialEmail: string }) {
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button type="button" variant="link" className="login-help">Quên mất rồi?</Button></DialogTrigger>
    <DialogContent className="login-help-dialog" lang="vi">
      <DialogTitle>Đặt lại mật khẩu</DialogTitle>
      <DialogDescription>Nhận mã xác nhận qua email để tạo mật khẩu mới.</DialogDescription>
      <ResetForm initialEmail={initialEmail} close={() => setOpen(false)} />
    </DialogContent>
  </Dialog>;
}
function ResetForm({ initialEmail, close }: { initialEmail: string; close: () => void }) {
  const [email, setEmail] = useState(initialEmail);
  const [otp, setOtp] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [sent, setSent] = useState(false);
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); event.stopPropagation();
    if (inFlight.current) return;
    inFlight.current = true; setPending(true); setError("");
    try {
      if (sent) {
        await api.confirmPasswordReset(email.trim(), otp, newPassword);
        if (alive.current) { setOtp(""); setNewPassword(""); setDone(true); }
      } else {
        await api.requestPasswordReset(email.trim());
        if (alive.current) setSent(true);
      }
    } catch (cause) {
      if (alive.current) setError(cause instanceof ApiError && cause.status === 429
        ? "Đã vượt số lần nhập sai. Hãy đợi mã hết hạn rồi yêu cầu mã mới."
        : cause instanceof Error ? cause.message : "Không xử lý được yêu cầu. Hãy thử lại.");
    } finally { inFlight.current = false; if (alive.current) setPending(false); }
  }
  if (done) return <><p role="status">Mật khẩu đã đổi. Bạn có thể đăng nhập bằng mật khẩu mới.</p><Button type="button" onClick={close}>Về đăng nhập</Button></>;
  return <form className="login-form" onSubmit={submit} aria-busy={pending}>
    <div className="login-field"><label htmlFor="reset-email">Email tài khoản</label>
      <Input id="reset-email" type="email" autoComplete="email" required maxLength={254} value={email}
        disabled={pending || sent} onChange={e => setEmail(e.target.value)} /></div>
    {sent && <>
      <p role="status">Nếu tài khoản hợp lệ, yêu cầu gửi mã sẽ được xử lý. Kiểm tra cả thư rác; mã mới chỉ được gửi khi mã trước hết hạn.</p>
      <div className="login-field"><label htmlFor="reset-otp">Mã OTP gồm 6 chữ số</label>
        <Input id="reset-otp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6}
          required value={otp} disabled={pending} onChange={e => setOtp(e.target.value)} /></div>
      <div className="login-field"><label htmlFor="reset-password">Mật khẩu mới</label>
        <Input id="reset-password" type="password" autoComplete="new-password" minLength={8} maxLength={72} required
          value={newPassword} disabled={pending} onChange={e => setNewPassword(e.target.value)} /></div>
    </>}
    {error && <p className="login-error" role="alert">{error}</p>}
    <Button type="submit" disabled={pending}>{pending ? "Đang xử lý..." : sent ? "Đổi mật khẩu" : "Gửi mã OTP"}</Button>
    {sent && <Button type="button" variant="ghost" disabled={pending} onClick={() => { setSent(false); setOtp(""); setNewPassword(""); setError(""); }}>Quay lại nhập email</Button>}
  </form>;
}
