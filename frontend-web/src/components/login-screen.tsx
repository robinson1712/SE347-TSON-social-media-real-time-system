"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Eye,
  EyeOff,
  LockKeyhole,
  Mail,
  Moon,
  Phone,
  ShieldCheck,
  Sun,
  User,
} from "lucide-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { PasswordResetDialog } from "./password-reset-dialog";
import { VibeSocialHeroStage } from "./stageshow/vibesocial-hero-stage";
import { DEFAULT_LOCALE, resolveLocaleTools, translate, type CopyKey, type Locale } from "@/lib/i18n";
import { userSafeError } from "@/lib/ui-error";
import { useSocial } from "./social-provider";

function safeLocale(social: unknown): {
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: (key: CopyKey, params?: Record<string, string | number>) => string;
} {
  if (typeof resolveLocaleTools === "function") {
    return resolveLocaleTools(social as { locale?: unknown; setLocale?: (next: Locale) => void });
  }
  return {
    locale: DEFAULT_LOCALE,
    setLocale: () => {},
    t: (key, params) => (typeof translate === "function" ? translate(DEFAULT_LOCALE, key, params) : String(key)),
  };
}

export function LoginScreen() {
  const router = useRouter();
  const social = useSocial();
  const { locale, setLocale, t } = safeLocale(social);
  const { login, register, session, ready, theme, setTheme } = social;
  const isEn = locale === "en";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [registering, setRegistering] = useState(() => {
    if (typeof window === "undefined") return false;
    return new URLSearchParams(window.location.search).get("mode") === "register";
  });
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [isPending, setPending] = useState(false);
  const submitting = useRef(false);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (new URLSearchParams(window.location.search).get("mode") !== "register") return;
    const timer = window.setTimeout(() => setRegistering(true), 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.title = registering
      ? isEn
        ? "Create account · VibeSocial"
        : "Đăng ký · VibeSocial"
      : isEn
        ? "Sign in · VibeSocial"
        : "Đăng nhập · VibeSocial";
  }, [registering, isEn]);

  useEffect(() => {
    if (ready && session) router.replace("/");
  }, [ready, session, router]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setPending(true);
    setError("");
    try {
      if (registering) {
        await register({
          email: email.trim(),
          password,
          fullName: fullName.trim(),
          phone: phone.trim(),
        });
      } else {
        await login(email.trim(), password);
      }
      setPassword("");
      router.replace("/");
    } catch (cause) {
      const raw = cause instanceof Error ? cause.message : "";
      const fallback = registering
        ? isEn
          ? "Could not create your account. Please check your details and try again."
          : "Không thể đăng ký lúc này. Vui lòng kiểm tra thông tin và thử lại."
        : isEn
          ? "Could not sign in. Please try again."
          : "Không thể đăng nhập lúc này. Vui lòng thử lại.";
      const localized = /invalid credentials|bad credentials|unauthorized/i.test(raw)
        ? isEn
          ? "Incorrect email or password. Please check and try again."
          : "Email hoặc mật khẩu chưa đúng. Vui lòng kiểm tra lại."
        : userSafeError(cause, fallback, locale);
      setError(localized);
      passwordRef.current?.focus();
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return (
    <div className="login-layout" lang={locale}>
      <section className="login-world" aria-labelledby="world-title">
        <div className="world-top">
          <Link className="login-brand" href={session ? "/" : "/places"} aria-label="VibeSocial">
            vibe<span>social</span>
            <span className="brand-period">.</span>
          </Link>
        </div>

        <div className="world-content">
          <h2 id="world-title">
            {isEn ? (
              <>
                Real places.
                <br />
                Honest <em>reviews.</em>
              </>
            ) : (
              <>
                Địa điểm thật.
                <br />
                Đánh giá <em>chọn lọc.</em>
              </>
            )}
          </h2>
          <p className="world-intro">
            {isEn
              ? "Verified places, clear attribute ratings, and group picks with friends."
              : "Địa điểm có tọa độ thật, điểm theo tiêu chí rõ ràng, chọn chỗ cùng bạn bè."}
          </p>

          <div className="world-stage-wrap">
            <VibeSocialHeroStage theme={theme === "light" ? "light" : "dark"} locale={isEn ? "en" : "vi"} />
          </div>
        </div>

        <div className="world-footer">
          <p>
            {isEn
              ? "Location-verified reviews across Ho Chi Minh City."
              : "Dữ liệu địa điểm và đánh giá xác thực tại TP. Hồ Chí Minh."}
          </p>
        </div>
      </section>

      <section className="login-form-side" aria-labelledby="login-title">
        <div className="login-guest-link flex-wrap">
          <div
            data-testid="locale-toggle"
            role="group"
            aria-label={t("shell.languageSwitch")}
            className="inline-flex items-center rounded-full p-0.5 border"
            style={{ backgroundColor: "var(--surface-subtle)", borderColor: "var(--border-subtle)" }}
          >
            <button
              type="button"
              data-testid="locale-vi"
              aria-pressed={locale === "vi"}
              onClick={() => setLocale("vi")}
              className="px-2 py-0.5 rounded-full text-[11px] font-semibold border-0 cursor-pointer"
              style={{
                backgroundColor: locale === "vi" ? "var(--accent)" : "transparent",
                color: locale === "vi" ? "var(--accent-fg)" : "var(--text-sub)",
              }}
            >
              VI
            </button>
            <button
              type="button"
              data-testid="locale-en"
              aria-pressed={locale === "en"}
              onClick={() => setLocale("en")}
              className="px-2 py-0.5 rounded-full text-[11px] font-semibold border-0 cursor-pointer"
              style={{
                backgroundColor: locale === "en" ? "var(--accent)" : "transparent",
                color: locale === "en" ? "var(--accent-fg)" : "var(--text-sub)",
              }}
            >
              EN
            </button>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="theme-toggle h-8 w-8 rounded-full"
            aria-label={t("shell.toggleTheme")}
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          >
            {theme === "dark" ? <Sun size={15} aria-hidden="true" /> : <Moon size={15} aria-hidden="true" />}
          </Button>
          <Link href="/places">
            {isEn ? "Explore places" : "Khám phá trước"} <ArrowUpRight aria-hidden="true" />
          </Link>
        </div>

        <div className="login-form-content">
          <h1 id="login-title">
            {registering ? t("login.createAccount") : t("login.welcomeBack")}
            <span>.</span>
          </h1>

          <div
            className="login-mode-tabs"
            role="tablist"
            aria-label={isEn ? "Authentication mode" : "Chế độ tài khoản"}
          >
            <button
              type="button"
              role="tab"
              aria-selected={!registering}
              disabled={isPending}
              onClick={() => {
                setRegistering(false);
                setError("");
              }}
            >
              {t("login.submitSignIn")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={registering}
              disabled={isPending}
              onClick={() => {
                setRegistering(true);
                setError("");
              }}
            >
              {t("login.submitRegister")}
            </button>
          </div>

          <form onSubmit={submit} className="login-form" aria-busy={isPending}>
            {registering && (
              <div className="login-field">
                <label htmlFor="login-full-name">{t("login.fullNameLabel")}</label>
                <div className="login-input-wrap">
                  <User aria-hidden="true" />
                  <Input
                    id="login-full-name"
                    name="fullName"
                    autoComplete="name"
                    placeholder={isEn ? "Nguyen Van An" : "Nguyễn Văn An"}
                    required
                    maxLength={100}
                    value={fullName}
                    disabled={isPending}
                    onChange={event => setFullName(event.target.value)}
                  />
                </div>
              </div>
            )}
            {registering && (
              <div className="login-field">
                <label htmlFor="login-phone">{t("login.phoneLabel")}</label>
                <div className="login-input-wrap">
                  <Phone aria-hidden="true" />
                  <Input
                    id="login-phone"
                    name="phone"
                    type="tel"
                    autoComplete="tel"
                    inputMode="tel"
                    placeholder="0901234567"
                    required
                    pattern="\+?[0-9 .\-]{8,20}"
                    maxLength={20}
                    value={phone}
                    disabled={isPending}
                    onChange={event => {
                      setPhone(event.target.value);
                      setError("");
                    }}
                  />
                </div>
              </div>
            )}
            <div className="login-field">
              <label htmlFor="login-email">{t("login.emailLabel")}</label>
              <div className="login-input-wrap">
                <Mail aria-hidden="true" />
                <Input
                  id="login-email"
                  name="email"
                  type="email"
                  autoComplete="username"
                  placeholder={isEn ? "you@example.com" : "ban@vidu.com"}
                  required
                  maxLength={254}
                  value={email}
                  disabled={isPending}
                  aria-invalid={!!error}
                  aria-describedby={error ? "login-error" : undefined}
                  onChange={event => {
                    setEmail(event.target.value);
                    setError("");
                  }}
                />
              </div>
            </div>
            <div className="login-field">
              <div className="login-password-label">
                <label htmlFor="login-password">{t("login.passwordLabel")}</label>
                {!registering && <PasswordResetDialog initialEmail={email} locale={locale} />}
              </div>
              <div className="login-input-wrap">
                <LockKeyhole aria-hidden="true" />
                <Input
                  ref={passwordRef}
                  id="login-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={registering ? "new-password" : "current-password"}
                  required
                  minLength={registering ? 8 : undefined}
                  maxLength={128}
                  value={password}
                  disabled={isPending}
                  aria-invalid={!!error}
                  aria-describedby={error ? "login-error login-demo-note" : "login-demo-note"}
                  onChange={event => {
                    setPassword(event.target.value);
                    setError("");
                  }}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="login-eye-toggle"
                  aria-label={showPassword ? t("login.hidePassword") : t("login.showPassword")}
                  aria-pressed={showPassword}
                  onPointerDown={event => {
                    if (event.button === 0) event.preventDefault();
                  }}
                  onClick={() => setShowPassword(visible => !visible)}
                >
                  {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                </Button>
              </div>
            </div>
            {error && (
              <p className="login-error" id="login-error" role="alert">
                {error}
              </p>
            )}
            <Button type="submit" className="login-submit" disabled={isPending}>
              {isPending ? t("login.submitting") : registering ? t("login.submitRegister") : t("login.submitSignIn")}
              <ArrowRight aria-hidden="true" />
            </Button>
          </form>

          <p className="login-demo-note" id="login-demo-note">
            <ShieldCheck aria-hidden="true" />
            {isEn
              ? "Your session is securely verified by VibeSocial."
              : "Phiên đăng nhập được xác thực qua tài khoản VibeSocial."}
          </p>
        </div>

        <footer className="login-footer">
          <span>© 2026 VibeSocial</span>
          <span>{isEn ? "Ho Chi Minh City" : "TP. Hồ Chí Minh"}</span>
        </footer>
      </section>
    </div>
  );
}
