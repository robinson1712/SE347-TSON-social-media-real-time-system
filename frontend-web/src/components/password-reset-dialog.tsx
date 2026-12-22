"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError } from "@/lib/api-client";
import { sanitizeUiError } from "@/lib/ui-error";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "./ui/dialog";
import { DEFAULT_LOCALE, normalizeLocale, type Locale } from "@/lib/i18n";

export function PasswordResetDialog({ initialEmail, locale }: { initialEmail: string; locale?: Locale }) {
  const safeLoc: Locale = typeof normalizeLocale === "function" ? normalizeLocale(locale) : DEFAULT_LOCALE;
  const isEn = safeLoc === "en";
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button type="button" variant="link" className="login-help">{isEn ? "Forgot password?" : "Quên mất rồi?"}</Button></DialogTrigger>
    <DialogContent className="login-help-dialog" lang={safeLoc}>
      <DialogTitle>{isEn ? "Reset password" : "Đặt lại mật khẩu"}</DialogTitle>
      <DialogDescription>{isEn ? "Receive a verification code via email to set a new password." : "Nhận mã xác nhận qua email để tạo mật khẩu mới."}</DialogDescription>
      <ResetForm initialEmail={initialEmail} close={() => setOpen(false)} isEn={isEn} />
    </DialogContent>
  </Dialog>;
}
function ResetForm({ initialEmail, close, isEn }: { initialEmail: string; close: () => void; isEn: boolean }) {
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
      if (alive.current) {
        if (cause instanceof ApiError && cause.status === 429) {
          setError(
            isEn
              ? "Too many incorrect attempts. Wait for the code to expire before requesting a new one."
              : "Đã vượt số lần nhập sai. Hãy đợi mã hết hạn rồi yêu cầu mã mới.",
          );
        } else {
          const fallback = isEn
            ? "Could not process your request. Please try again."
            : "Không xử lý được yêu cầu. Hãy thử lại.";
          setError(sanitizeUiError(cause, fallback, isEn ? "en" : "vi"));
        }
      }
    } finally { inFlight.current = false; if (alive.current) setPending(false); }
  }
  if (done) return <><p role="status">{isEn ? "Password updated. You can sign in with your new password." : "Mật khẩu đã đổi. Bạn có thể đăng nhập bằng mật khẩu mới."}</p><Button type="button" onClick={close}>{isEn ? "Back to sign in" : "Về đăng nhập"}</Button></>;
  return <form className="login-form" onSubmit={submit} aria-busy={pending}>
    <div className="login-field"><label htmlFor="reset-email">{isEn ? "Account email" : "Email tài khoản"}</label>
      <Input id="reset-email" type="email" autoComplete="email" required maxLength={254} value={email}
        disabled={pending || sent} onChange={e => setEmail(e.target.value)} /></div>
    {sent && <>
      <p role="status">{isEn ? "If the account is valid, a verification code is on its way. Check spam as well." : "Nếu tài khoản hợp lệ, yêu cầu gửi mã sẽ được xử lý. Kiểm tra cả thư rác; mã mới chỉ được gửi khi mã trước hết hạn."}</p>
      <div className="login-field"><label htmlFor="reset-otp">{isEn ? "6-digit OTP code" : "Mã OTP gồm 6 chữ số"}</label>
        <Input id="reset-otp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6}
          required value={otp} disabled={pending} onChange={e => setOtp(e.target.value)} /></div>
      <div className="login-field"><label htmlFor="reset-password">{isEn ? "New password" : "Mật khẩu mới"}</label>
        <Input id="reset-password" type="password" autoComplete="new-password" minLength={8} maxLength={72} required
          value={newPassword} disabled={pending} onChange={e => setNewPassword(e.target.value)} /></div>
    </>}
    {error && <p className="login-error" role="alert">{error}</p>}
    <Button type="submit" disabled={pending}>{pending ? (isEn ? "Working…" : "Đang xử lý...") : sent ? (isEn ? "Update password" : "Đổi mật khẩu") : (isEn ? "Send OTP code" : "Gửi mã OTP")}</Button>
    {sent && <Button type="button" variant="ghost" disabled={pending} onClick={() => { setSent(false); setOtp(""); setNewPassword(""); setError(""); }}>{isEn ? "Back to email" : "Quay lại nhập email"}</Button>}
  </form>;
}
