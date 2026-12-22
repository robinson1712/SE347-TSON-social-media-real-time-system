"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type Context, type ReactNode } from "react";
import { motion, useAnimationControls } from "motion/react";
import { Modal as AntModal } from "antd";
import {
  BarChart3,
  Bot,
  ChevronDown,
  ChevronRight,
  Compass,
  Flag,
  Globe,
  Loader2,
  Mail,
  Users,
  Bell,
  Settings,
  Sun,
  Moon,
  ArrowLeft,
  Send,
  LogOut,
  MapPin,
  Menu,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Store,
  X,
} from "lucide-react";
import { Button } from "./ui/button";
import { AppShellSkeleton } from "./ui/skeleton";
import { useSocial } from "./social-provider";
import { Composer } from "./composer";
import { Viewers } from "./viewers";
import { SpatialMapRail } from "./spatial-map-rail";
import { decodeRoute } from "@/lib/route";
import { assetUrl } from "@/lib/adapters";
import { monogramAvatarDataUrl, resolveAvatarSrc } from "@/lib/avatar";
import { DEFAULT_LOCALE, resolveLocaleTools, translate, type CopyKey, type Locale } from "@/lib/i18n";
import { sanitizeUiError } from "@/lib/ui-error";
import { useProposalAdminAccess } from "./proposal-admin-access";
import { useSystemAdminAccess } from "./system-admin-access";
import { FanpageAdminNavItem } from "./fanpage-admin-nav";
import { AdminDashboardNavItem } from "./admin-dashboard-nav";

export type SpatialFocusValue = {
  activePlaceId: string | null;
  setActivePlaceId: (id: string | null) => void;
};

export const SpatialFocusContext: Context<SpatialFocusValue> =
  typeof createContext === "function"
    ? createContext<SpatialFocusValue>({
        activePlaceId: null,
        setActivePlaceId: () => {},
      })
    : ({
        Provider: ({ children }: { children?: ReactNode }) => children,
      } as unknown as Context<SpatialFocusValue>);

export function useSpatialFocus(): SpatialFocusValue {
  return useContext(SpatialFocusContext);
}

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

function safeAvatarSrc(avatar?: string, name?: string): string {
  if (typeof resolveAvatarSrc === "function") return resolveAvatarSrc(avatar, name);
  return typeof assetUrl === "function" ? assetUrl(avatar) : avatar || "";
}

function safeMonogramFallback(name?: string): string {
  if (typeof monogramAvatarDataUrl === "function") return monogramAvatarDataUrl(name);
  const label = (name || "VS").trim().slice(0, 2).toUpperCase() || "VS";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#383d5b"/><text x="50%" y="52%" dominant-baseline="central" text-anchor="middle" fill="#f4f5f8" font-family="system-ui,sans-serif" font-size="24" font-weight="700">${label}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function internalPath(path: string | null | undefined) {
  return path?.startsWith("/") && !path.startsWith("//") && !path.includes("\\")
    ? path
    : null;
}

export function isPublicPlacePath(pathname: string): boolean {
  const segments = pathname.split("/").filter(Boolean);
  if (segments[0] !== "places") return false;
  if (segments.length === 1) return true;
  return (
    segments.length === 2 &&
    decodeRoute(segments[1]).trim().length > 0
  );
}

const KNOWN_APP_SECTIONS = new Set([
  "",
  "places",
  "friends",
  "messages",
  "notifications",
  "settings",
  "profile",
  "post",
  "pages",
  "proposals",
  "admin",
  "assistant",
  "media",
]);

export function isKnownProtectedPath(pathname: string): boolean {
  const section = pathname.split("/")[1] || "";
  return KNOWN_APP_SECTIONS.has(section);
}

function safeErrorText(raw: string, fallback: string, locale: Locale): string {
  if (typeof sanitizeUiError === "function") return sanitizeUiError(raw, fallback, locale);
  return raw || fallback;
}

function useFallbackSystemAdminAccess(): { authorized: boolean; loading: boolean; error: string } {
  return { authorized: false, loading: false, error: "" };
}

const useSafeSystemAdminAccess: () => { authorized: boolean; loading: boolean; error: string } =
  typeof useSystemAdminAccess === "function" ? useSystemAdminAccess : useFallbackSystemAdminAccess;

const useSafeMemo: typeof useMemo =
  typeof useMemo === "function" ? useMemo : ((factory) => factory());

function detailRoute(path: string) {
  const [, section, segment] = path.split("/");
  return (
    section === "post" ||
    section === "profile" ||
    (section === "places" && !!segment) ||
    (section === "pages" && !!segment) ||
    (section === "messages" && !!segment)
  );
}

const socialDestinations: readonly (readonly [string, CopyKey, typeof Compass])[] = [
  ["", "nav.feed", Compass],
  ["places", "nav.places", MapPin],
  ["assistant", "nav.assistant", Bot],
  ["friends", "nav.friends", Users],
  ["pages", "nav.pages", Store],
  ["proposals", "nav.proposals", Flag],
];

function renderLocaleSwitch({
  locale,
  setLocale,
  ariaLabel,
}: {
  locale: Locale;
  setLocale: (next: Locale) => void;
  ariaLabel: string;
}) {
  return (
    <div
      data-testid="locale-toggle"
      role="group"
      aria-label={ariaLabel}
      className="inline-flex items-center rounded-full p-0.5 border shrink-0"
      style={{
        backgroundColor: "var(--surface-subtle)",
        borderColor: "var(--border-subtle)",
      }}
    >
      <button
        type="button"
        data-testid="locale-vi"
        aria-pressed={locale === "vi"}
        onClick={() => setLocale("vi")}
        className="px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-full text-[10.5px] sm:text-[11px] font-bold tabular-nums border-0 cursor-pointer"
        style={{
          backgroundColor: locale === "vi" ? "var(--accent-soft)" : "transparent",
          borderColor: locale === "vi" ? "var(--border-accent)" : "transparent",
          color: locale === "vi" ? "var(--text-main)" : "var(--text-sub)",
          transition: "background-color 0.2s var(--ease-spring), border-color 0.2s var(--ease-spring), color 0.2s var(--ease-spring)",
        }}
      >
        VI
      </button>
      <button
        type="button"
        data-testid="locale-en"
        aria-pressed={locale === "en"}
        onClick={() => setLocale("en")}
        className="px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-full text-[10.5px] sm:text-[11px] font-bold tabular-nums border cursor-pointer"
        style={{
          backgroundColor: locale === "en" ? "var(--accent-soft)" : "transparent",
          borderColor: locale === "en" ? "var(--border-accent)" : "transparent",
          color: locale === "en" ? "var(--text-main)" : "var(--text-sub)",
          transition: "background-color 0.2s var(--ease-spring), border-color 0.2s var(--ease-spring), color 0.2s var(--ease-spring)",
        }}
      >
        EN
      </button>
    </div>
  );
}

function ShareFlightOverlay({
  flight,
  onComplete,
}: {
  flight: { id: number; from: { x: number; y: number } } | null;
  onComplete: (id: number) => void;
}) {
  const controls = useAnimationControls();

  useEffect(() => {
    if (!flight) return;
    const target = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-share-target="messages"]',
      ),
    ).find((element) => {
      const bounds = element.getBoundingClientRect();
      return (
        bounds.width > 0 &&
        bounds.height > 0 &&
        getComputedStyle(element).visibility !== "hidden"
      );
    });
    if (!target) {
      onComplete(flight.id);
      return () => controls.stop();
    }
    const bounds = target.getBoundingClientRect();
    const startX = flight.from.x - 12;
    const startY = flight.from.y - 12;
    const endX = bounds.left + bounds.width / 2 - 12;
    const endY = bounds.top + bounds.height / 2 - 12;
    const controlX = (startX + endX) / 2;
    const controlY = Math.min(startY, endY) - 56;
    void controls.start({
      x: [startX, controlX, endX],
      y: [startY, controlY, endY],
      opacity: [0, 1, 1, 0],
      scale: [0.65, 1.08, 0.82],
      rotate: [-18, 10, 0],
      transition: {
        duration: 0.72,
        ease: [0.32, 0.72, 0, 1],
      },
    });
    return () => controls.stop();
  }, [flight, controls, onComplete]);

  if (!flight) return null;
  return (
    <motion.div
      key={flight.id}
      className="share-flight"
      data-testid="share-flight"
      aria-hidden="true"
      initial={false}
      animate={controls}
      style={{ x: flight.from.x - 12, y: flight.from.y - 12, opacity: 0.65 }}
      onAnimationComplete={() => onComplete(flight.id)}
    >
      <Send size={18} strokeWidth={2.25} />
    </motion.div>
  );
}

function MobileAdminDrawerLinks({
  pathname,
  adminLabel,
  fanpageLabel,
  onClose,
}: {
  pathname: string;
  adminLabel: string;
  fanpageLabel: string;
  onClose: () => void;
}) {
  const { authorized } = useSafeSystemAdminAccess();
  if (!authorized) return null;
  return (
    <>
      <Link
        href="/admin"
        onClick={onClose}
        className="flex items-center gap-2.5 rounded-xl px-3 min-h-[44px] text-sm font-medium no-underline"
        style={{
          backgroundColor: pathname === "/admin" ? "var(--accent-soft)" : "transparent",
          color: pathname === "/admin" ? "var(--accent-ink)" : "var(--text-main)",
        }}
      >
        <BarChart3 size={17} aria-hidden="true" />
        <span>{adminLabel}</span>
      </Link>
      <Link
        href="/pages/verifications/admin"
        onClick={onClose}
        className="flex items-center gap-2.5 rounded-xl px-3 min-h-[44px] text-sm font-medium no-underline"
        style={{
          backgroundColor: pathname === "/pages/verifications/admin" ? "var(--accent-soft)" : "transparent",
          color: pathname === "/pages/verifications/admin" ? "var(--accent-ink)" : "var(--text-main)",
        }}
      >
        <ShieldCheck size={17} aria-hidden="true" />
        <span>{fanpageLabel}</span>
      </Link>
    </>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const proposalAdmin = useProposalAdminAccess();
  const systemAdmin = useSafeSystemAdminAccess();
  const social = useSocial();
  const { locale, setLocale, t } = safeLocale(social);
  const {
    self,
    people = [],
    requests,
    incomingChatRequests,
    conversations,
    fanpageConversations = {},
    fanpageProfiles = {},
    notifications,
    readNotifications,
    theme,
    setTheme,
    toast,
    toastId,
    shareFlight,
    clearShareFlight,
    storageError,
    session,
    ready,
    loading,
    error,
    logout,
    refreshData,
    openComposer,
    composerSignal,
    retryRegion,
  } = social;
  const conversationsStatus = social.regionStatus?.("conversations") ?? "ready";
  const notificationsStatus = social.regionStatus?.("notifications") ?? "ready";

  const pathname = usePathname(),
    router = useRouter(),
    mainRef = useRef<HTMLElement>(null),
    navRef = useRef<HTMLElement>(null),
    currentPath = useRef(pathname),
    returning = useRef(false);

  const [returnPaths, setReturnPaths] = useState<Record<string, string>>({});
  const [pending, setPending] = useState("");
  const [activePlaceId, setActivePlaceId] = useState<string | null>(null);
  const [mobileShowMap, setMobileShowMap] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [openTopMenu, setOpenTopMenu] = useState<null | "messages" | "notifications" | "account">(null);
  const [manualComposerOpen, setManualComposerOpen] = useState(false);
  const [dismissedComposerSignal, setDismissedComposerSignal] = useState(composerSignal ?? 0);
  const [failedAvatarUrls, setFailedAvatarUrls] = useState<Record<string, true>>({});
  const topMenusRef = useRef<HTMLDivElement>(null);
  const pendingRef = useRef(false);

  const resolveAvatar = (rawAvatar?: string, name?: string) => {
    const primary = safeAvatarSrc(rawAvatar, name);
    const failed = Boolean(primary && failedAvatarUrls[primary]);
    const src = failed ? safeMonogramFallback(name) : primary;
    const onError = () => {
      if (!primary || failedAvatarUrls[primary]) return;
      setFailedAvatarUrls((current) => (current[primary] ? current : { ...current, [primary]: true }));
    };
    return { src, onError };
  };

  const spatialFocus = useSafeMemo<SpatialFocusValue>(
    () => ({ activePlaceId, setActivePlaceId }),
    [activePlaceId],
  );

  async function runAction(key: string, action: () => Promise<void>) {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(key);
    try {
      await action();
    } catch {
      // Provider perform() already surfaces actionable error toast.
    } finally {
      pendingRef.current = false;
      setPending("");
    }
  }

  const isUnknownGuestRoute = !isPublicPlacePath(pathname) && !isKnownProtectedPath(pathname);

  useEffect(() => {
    if (
      ready &&
      !session &&
      pathname !== "/login" &&
      pathname !== "/register" &&
      !isPublicPlacePath(pathname) &&
      !isUnknownGuestRoute
    ) {
      router.replace("/login");
    }
  }, [ready, session, pathname, router, isUnknownGuestRoute]);

  const returnSource = internalPath(returnPaths[pathname]);
  const section = pathname.split("/")[1];
  const isEditProfile = pathname === "/profile/edit";
  const isSelf =
    section === "profile" &&
    !isEditProfile &&
    (!pathname.split("/")[2] ||
      decodeRoute(pathname.split("/")[2]) === self.id);
  const composerVisible = pathname === "/";
  const composerModalOpen =
    !composerVisible &&
    (manualComposerOpen || (composerSignal ?? 0) > dismissedComposerSignal);

  function closeComposerModal() {
    setManualComposerOpen(false);
    setDismissedComposerSignal(composerSignal ?? 0);
  }

  const backHref = (() => {
    if (section === "post")
      return returnSource && !returnSource.startsWith("/post/") ? returnSource : "/";
    if (section === "places" && pathname !== "/places")
      return returnSource && !returnSource.startsWith("/places/") ? returnSource : "/places";
    if (isEditProfile) return "/profile";
    if (section === "profile")
      return isSelf
        ? null
        : returnSource && !returnSource.startsWith("/profile")
          ? returnSource
          : "/friends";
    if (section === "pages" && pathname !== "/pages")
      return returnSource && !returnSource.startsWith("/pages/")
        ? returnSource
        : "/pages";
    return null;
  })();

  const active = isSelf || isEditProfile
    ? null
    : section === "post"
      ? ""
      : section === "profile"
        ? "friends"
        : pathname === "/proposals/admin"
          ? "proposals/admin"
          : pathname === "/pages/verifications/admin"
            ? "pages/verifications/admin"
            : section;

  const title =
    (
      {
        messages: t("messages.title"),
        friends: t("friends.title"),
        assistant: t("nav.assistant"),
        notifications: t("notifications.title"),
        settings: t("settings.title"),
        profile: isEditProfile
          ? t("profile.editProfile")
          : isSelf
            ? (locale === "en" ? "My profile" : "Trang cá nhân")
            : (locale === "en" ? "Profile" : "Hồ sơ"),
        post: t("nav.feed"),
        places: pathname === "/places" ? t("nav.places") : t("shell.guestPlaceHeading"),
        pages: pathname === "/pages/verifications/admin" ? t("fanpage.adminQueueTitle") : t("nav.pages"),
        proposals: pathname === "/proposals/admin" ? t("proposals.adminTitle") : t("proposals.pageTitle"),
        admin: t("admin.pageTitle"),
      } as Record<string, string>
    )[section] || t("nav.notFound");

  const isRestrictedAdminRoute =
    (pathname === "/admin" && !systemAdmin.authorized) ||
    (pathname === "/pages/verifications/admin" && !systemAdmin.authorized) ||
    (pathname === "/proposals/admin" && !proposalAdmin.authorized);

  useEffect(() => {
    mainRef.current?.focus({ preventScroll: true });
  }, [pathname]);

  useEffect(() => {
    navRef.current?.querySelector<HTMLElement>(".nav-item.active")?.scrollIntoView?.({
      inline: "nearest",
      block: "nearest",
    });
  }, [pathname, proposalAdmin.authorized]);

  useEffect(() => {
    if (currentPath.current !== pathname) {
      const source = currentPath.current;
      if (!returning.current) {
        setReturnPaths((current) => {
          if (detailRoute(source) && detailRoute(pathname)) {
            let parent: string | null = source;
            const visited = new Set<string>();
            while (parent && detailRoute(parent) && !visited.has(parent)) {
              if (parent === pathname) return current;
              visited.add(parent);
              parent = internalPath(current[parent]);
            }
          }
          return { ...current, [pathname]: source };
        });
      }
      currentPath.current = pathname;
      returning.current = false;
      if (pathname !== "/") setMobileShowMap(false);
      setOpenTopMenu(null);
    }
  }, [pathname]);

  useEffect(() => {
    if (!openTopMenu || typeof document === "undefined") return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (topMenusRef.current && target && !topMenusRef.current.contains(target)) {
        setOpenTopMenu(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenTopMenu(null);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [openTopMenu]);

  useEffect(() => {
    const markReturn = () => {
      returning.current = true;
    };
    window.addEventListener("popstate", markReturn);
    return () => window.removeEventListener("popstate", markReturn);
  }, []);

  useEffect(() => {
    if (pathname === "/login") return;
    function legacy() {
      const hash = location.hash.slice(1);
      if (!hash || hash === "mainContent") return;
      const [page, ...parts] = hash.split("/");
      router.replace(
        page === "forums"
          ? "/"
          : `/${page === "feed" ? "" : page}${parts.length ? "/" + parts.join("/") : ""}`,
      );
    }
    function keyboard(event: KeyboardEvent) {
      if (
        event.key.toLowerCase() === "t" &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !(
          event.target instanceof HTMLElement &&
          event.target.closest("input,textarea,select,[contenteditable=true],[role=dialog]")
        )
      ) {
        setTheme((current) => (current === "dark" ? "light" : "dark"));
      }
    }
    legacy();
    window.addEventListener("hashchange", legacy);
    window.addEventListener("keydown", keyboard);
    return () => {
      window.removeEventListener("hashchange", legacy);
      window.removeEventListener("keydown", keyboard);
    };
  }, [pathname, router, setTheme]);

  const personalUnread = Object.values(conversations).reduce((total, c) => total + (c.unread || 0), 0);
  const fanpageUnread = Object.values(fanpageConversations ?? {}).reduce(
    (total, inbox) =>
      total +
      Object.entries(inbox).reduce(
        (inner, [convKey, conv]) => inner + (conversations[convKey] ? 0 : (conv.unread || 0)),
        0,
      ),
    0,
  );
  const messageBadgeCount = personalUnread + fanpageUnread + (incomingChatRequests?.length ?? 0);
  const unreadNotifications = notifications.filter((item) => item.unread).length;

  const recentConversations = Object.entries(conversations)
    .map(([key, conv]) => {
      const last = conv.messages[conv.messages.length - 1];
      const fanpage = conv.fanpageId ? fanpageProfiles[conv.fanpageId] : undefined;
      const partner = !conv.fanpageId
        ? people.find((item) => item.id === (conv.participantId || key))
        : undefined;
      const fallbackName = conv.fanpageId
        ? "Fanpage"
        : locale === "en"
          ? "Conversation"
          : "Cuộc trò chuyện";
      const name = fanpage?.name || partner?.name || fallbackName;
      const avatar = fanpage?.avatarUrl || partner?.avatar || "";
      const preview = last
        ? last.text.trim() ||
          (last.mediaUrl
            ? (locale === "en" ? "Sent an attachment" : "Đã gửi tệp đính kèm")
            : (locale === "en" ? "Shared a post" : "Đã chia sẻ bài viết"))
        : conv.lastMessagePreview?.trim() ||
          (locale === "en" ? "No messages yet" : "Chưa có tin nhắn");
      const timestampRaw = last?.sentAt || conv.lastMessageAt;
      const time = timestampRaw ? new Date(timestampRaw).getTime() : 0;
      return { key, name, avatar, preview, unread: conv.unread, own: Boolean(last?.own), time };
    })
    .sort((a, b) => b.time - a.time)
    .slice(0, 6);

  const recentNotifications = notifications.slice(0, 7);
  const railAvatar = resolveAvatar(self.avatar, self.name);

  function triggerNewExperience() {
    if (!composerVisible) {
      openComposer?.();
      setManualComposerOpen(true);
      return;
    }
    const toggle = document.getElementById("composerToggle");
    const panel = document.getElementById("composerPanel");
    if (toggle && (!panel || panel.hidden)) {
      toggle.click();
    }
    const dock = document.getElementById("shareDock");
    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    dock?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" });
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => document.getElementById("shareTextInput")?.focus());
    } else {
      document.getElementById("shareTextInput")?.focus();
    }
  }

  if (pathname === "/login" || pathname === "/register") {
    return (
      <main ref={mainRef} id="mainContent" tabIndex={-1} className="login-page">
        {children}
      </main>
    );
  }

  if (ready && !session && (isPublicPlacePath(pathname) || isUnknownGuestRoute)) {
    return (
      <>
        {storageError && <p role="alert" className="storage-warning">{storageError}</p>}
        <a
          className="skip-link"
          href="#mainContent"
          onClick={(e) => {
            e.preventDefault();
            mainRef.current?.focus();
          }}
        >
          {locale === "en" ? "Skip to content" : "Chuyển đến nội dung chính"}
        </a>
        <div className="mx-auto flex min-h-screen w-full max-w-5xl flex-col px-3 sm:px-5 py-3">
          <header className="pill-dock sticky top-3 z-40 mb-5 flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-2.5">
            <Link
              href="/places"
              data-testid="guest-brand-link"
              className="flex items-baseline gap-2.5 no-underline shrink-0"
              style={{ color: "var(--text-main)" }}
            >
              <span className="font-editorial text-[19px] font-bold tracking-[-0.04em]" translate="no">
                vibe<span className="font-normal">social</span>
                <span style={{ color: "var(--accent)" }}>.</span>
              </span>
              <span className="hidden sm:inline text-xs" style={{ color: "var(--text-sub)" }}>
                {t("brand.tagline")}
              </span>
            </Link>
            <div className="flex items-center gap-1.5 flex-wrap">
              {renderLocaleSwitch({ locale, setLocale, ariaLabel: t("shell.languageSwitch") })}
              <Button
                variant="ghost"
                className="theme-toggle rounded-full h-8 px-2.5 text-xs"
                aria-label={t("shell.toggleTheme")}
                onClick={() => setTheme(theme === "light" ? "dark" : "light")}
              >
                {theme === "light" ? <Moon size={15} /> : <Sun size={15} />}
                <span className="hidden sm:inline">
                  {theme === "light" ? t("shell.themeDark") : t("shell.themeLight")}
                </span>
              </Button>
              <Link
                href="/login"
                className="inline-flex items-center rounded-full px-3.5 py-1.5 text-xs font-semibold no-underline"
                style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}
              >
                {t("shell.signIn")}
              </Link>
            </div>
          </header>
          <main
            ref={mainRef}
            id="mainContent"
            tabIndex={-1}
            className="w-full min-w-0 break-words [overflow-wrap:anywhere]"
          >
            {isPublicPlacePath(pathname) && <h1 className="sr-only">{t("shell.guestPlaceHeading")}</h1>}
            {children}
          </main>
        </div>
      </>
    );
  }

  if (!ready || !session) {
    return <AppShellSkeleton label={t("shell.sessionLoading")} />;
  }

  const isRetryingBoot = pending === "refresh" || pending === "retry" || loading;
  const retryLabel = t("shell.retry");

  if (!self.id) {
    if (!error || isRetryingBoot) {
      return <AppShellSkeleton label={t("shell.sessionLoading")} />;
    }
    return (
      <main
        id="mainContent"
        className="min-h-[100dvh] w-full flex flex-col items-center justify-center px-4 py-12"
        role="status"
        style={{ backgroundColor: "var(--surface-canvas)" }}
      >
        <div
          className="w-full max-w-md rounded-2xl border p-6 flex flex-col gap-4 items-center text-center"
          style={{ backgroundColor: "var(--surface-card)", borderColor: "var(--border-subtle)" }}
        >
          <p role="alert" className="m-0 text-sm" style={{ color: "var(--text-main)" }}>
            {safeErrorText(error, t("shell.loadFailed"), locale)}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button
              data-testid="shell-retry-btn"
              onClick={() => void runAction("retry", refreshData)}
            >
              <span>{retryLabel}</span>
            </Button>
            <Button variant="ghost" onClick={() => void runAction("logout", logout)} disabled={!!pending}>
              {t("shell.signOut")}
            </Button>
          </div>
        </div>
      </main>
    );
  }

  const isFeedRoute = pathname === "/";

  return (
    <SpatialFocusContext.Provider value={spatialFocus}>
      {storageError && <p role="alert" className="storage-warning">{storageError}</p>}
      <a
        className="skip-link"
        href="#mainContent"
        onClick={(e) => {
          e.preventDefault();
          mainRef.current?.focus();
        }}
      >
        {locale === "en" ? "Skip to content" : "Chuyển đến nội dung chính"}
      </a>

      {/* Persistent Global Top Header (Facebook / Modern Social Pattern: Wordmark | Search | Create + Messages + Notifications + Profile Menu) */}
      <header className="pill-dock app-top-bar sticky top-0 z-40 w-full">
        <div className="app-top-bar-inner max-w-[1440px] mx-auto px-2.5 sm:px-3.5 lg:px-5 h-14 flex items-center justify-between gap-2 sm:gap-3 min-w-0">
          {/* Left: Plain Typographic Wordmark */}
          <div className="flex items-center lg:w-[220px] shrink-0">
            <Link
              href="/"
              aria-label={t("brand.name")}
              className="flex items-baseline py-1 rounded-lg no-underline shrink-0"
              style={{ color: "var(--text-main)" }}
            >
              <span className="font-editorial text-[17px] sm:text-[19px] font-bold tracking-[-0.04em]" translate="no">
                vibe<span className="font-normal">social</span>
                <span style={{ color: "var(--accent)" }}>.</span>
              </span>
            </Link>
          </div>

          {/* Center: Global Place Search Entry (Desktop) */}
          <div className="hidden lg:flex flex-1 justify-center min-w-0 px-2">
            <Link
              href="/places"
              data-testid="top-search-places-link"
              className="top-search-pill flex items-center gap-2.5 w-full max-w-[440px] h-9 px-3.5 rounded-full border no-underline"
              style={{
                backgroundColor: "var(--surface-subtle)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-sub)",
              }}
            >
              <Search size={15} strokeWidth={1.85} className="shrink-0" style={{ color: "var(--text-sub)" }} aria-hidden="true" />
              <span className="text-[13px] truncate">
                {locale === "en"
                  ? "Search cafés, restaurants, places across HCMC…"
                  : "Tìm quán cà phê, ẩm thực, địa điểm…"}
              </span>
            </Link>
          </div>

          {/* Right: Create + Messages + Notifications (next to Profile) + Profile Avatar Dropdown */}
          <div className="quick-nav flex flex-nowrap items-center gap-1.5 sm:gap-2 shrink-0">
            {isFeedRoute && (
              <button
                type="button"
                onClick={() => setMobileShowMap(v => !v)}
                aria-label={mobileShowMap ? t("shell.showFeed") : t("shell.showMap")}
                aria-pressed={mobileShowMap}
                className="lg:hidden inline-flex items-center justify-center gap-1 rounded-xl h-8 sm:h-9 px-2 sm:px-2.5 text-xs font-semibold border cursor-pointer shrink-0"
                style={{
                  backgroundColor: mobileShowMap ? "var(--accent-soft)" : "var(--surface-subtle)",
                  borderColor: mobileShowMap ? "var(--border-accent)" : "var(--border-subtle)",
                  color: mobileShowMap ? "var(--accent-ink)" : "var(--text-main)",
                }}
              >
                <Compass size={14} aria-hidden="true" />
                <span className="hidden min-[380px]:inline">{mobileShowMap ? t("shell.showFeed") : t("shell.showMap")}</span>
              </button>
            )}

            <button
              type="button"
              data-testid="dock-new-experience"
              aria-label={t("shell.newExperience")}
              onClick={triggerNewExperience}
              className="top-create-btn inline-flex items-center justify-center gap-1 sm:gap-1.5 rounded-full h-8 sm:h-9 px-2.5 sm:px-3.5 text-xs sm:text-[13px] font-semibold border-0 cursor-pointer shrink-0"
              style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}
            >
              <Plus size={15} strokeWidth={2.2} aria-hidden="true" />
              <span>{t("shell.newShort")}</span>
            </button>

            <div ref={topMenusRef} className="relative flex flex-nowrap items-center gap-1.5 sm:gap-2 shrink-0">
              {/* Messages Toggle Button: 1st click opens popover, 2nd click hides */}
              <button
                type="button"
                data-testid="messages-menu-trigger"
                aria-label={t("nav.messages")}
                aria-haspopup="dialog"
                aria-expanded={openTopMenu === "messages"}
                data-tab="messages"
                data-share-target="messages"
                onClick={() => setOpenTopMenu(cur => (cur === "messages" ? null : "messages"))}
                className={`top-icon-btn hidden sm:inline-flex ${openTopMenu === "messages" || active === "messages" ? "active" : ""}`}
              >
                <Mail size={18} strokeWidth={openTopMenu === "messages" || active === "messages" ? 2.1 : 1.8} aria-hidden="true" />
                {messageBadgeCount > 0 && (
                  <span
                    className="top-icon-badge tabular-nums"
                    id="messagesBadge"
                    style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}
                  >
                    {messageBadgeCount}
                  </span>
                )}
              </button>

              {/* Notifications Toggle Button (immediately left of Profile Avatar): 1st click opens, 2nd click hides */}
              <button
                type="button"
                data-testid="notifications-menu-trigger"
                aria-label={t("nav.notifications")}
                aria-haspopup="dialog"
                aria-expanded={openTopMenu === "notifications"}
                data-tab="notifications"
                onClick={() => setOpenTopMenu(cur => (cur === "notifications" ? null : "notifications"))}
                className={`top-icon-btn inline-flex ${openTopMenu === "notifications" || active === "notifications" ? "active" : ""}`}
              >
                <Bell size={18} strokeWidth={openTopMenu === "notifications" || active === "notifications" ? 2.1 : 1.8} aria-hidden="true" />
                {unreadNotifications > 0 && (
                  <span
                    className="top-icon-badge tabular-nums"
                    id="notificationsBadge"
                    style={{ backgroundColor: "var(--danger)", color: "var(--danger-hover-text)" }}
                  >
                    {unreadNotifications}
                  </span>
                )}
              </button>

              {/* Profile Avatar Trigger: 1st click opens Account Menu, 2nd click hides */}
              {(() => {
                const selfAvatar = resolveAvatar(self.avatar, self.name);
                return (
                  <button
                    type="button"
                    data-testid="account-menu-trigger"
                    aria-haspopup="menu"
                    aria-expanded={openTopMenu === "account"}
                    aria-label={self.name || t("shell.viewProfile")}
                    onClick={() => setOpenTopMenu(cur => (cur === "account" ? null : "account"))}
                    className={`account-avatar-btn ${openTopMenu === "account" || isSelf || isEditProfile || active === "settings" ? "active" : ""}`}
                  >
                    <img
                      key={selfAvatar.src}
                      className="w-full h-full rounded-full object-cover block"
                      src={selfAvatar.src}
                      alt={self.name}
                      onError={selfAvatar.onError}
                    />
                    <span className="account-avatar-caret" aria-hidden="true">
                      <ChevronDown size={10} strokeWidth={2.5} />
                    </span>
                  </button>
                );
              })()}

              {/* Messages Popover */}
              {openTopMenu === "messages" && (
                <div
                  role="dialog"
                  data-testid="messages-popover"
                  aria-label={t("nav.messages")}
                  className="top-popover top-popover--wide"
                >
                  <div className="top-popover-head">
                    <span className="text-[15px] font-semibold" style={{ color: "var(--text-main)" }}>
                      {t("nav.messages")}
                    </span>
                    <Link
                      href="/messages"
                      onClick={() => setOpenTopMenu(null)}
                      className="top-popover-action-link"
                    >
                      {locale === "en" ? "Open inbox" : "Mở hộp thư"}
                    </Link>
                  </div>

                  {(incomingChatRequests?.length ?? 0) > 0 && (
                    <Link
                      href="/messages?tab=requests"
                      onClick={() => setOpenTopMenu(null)}
                      className="top-popover-banner"
                    >
                      <span>
                        {locale === "en"
                          ? `${incomingChatRequests?.length} message request(s)`
                          : `${incomingChatRequests?.length} tin nhắn đang chờ`}
                      </span>
                      <ChevronRight size={14} aria-hidden="true" />
                    </Link>
                  )}

                  <div className="top-popover-list">
                    {recentConversations.length > 0 ? (
                      recentConversations.map(item => {
                        const convAvatar = resolveAvatar(item.avatar, item.name);
                        return (
                        <Link
                          key={item.key}
                          href={`/messages/${encodeURIComponent(item.key)}`}
                          onClick={() => setOpenTopMenu(null)}
                          className={`top-popover-row ${item.unread > 0 ? "is-unread" : ""}`}
                        >
                          <img
                            key={convAvatar.src}
                            className="w-9 h-9 rounded-full object-cover block shrink-0 border"
                            style={{ borderColor: "var(--border-subtle)" }}
                            width={36}
                            height={36}
                            src={convAvatar.src}
                            alt={item.name}
                            onError={convAvatar.onError}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-[13.5px] font-semibold truncate" style={{ color: "var(--text-main)" }}>
                              {item.name}
                            </div>
                            <div className="text-[12px] truncate" style={{ color: item.unread > 0 ? "var(--text-main)" : "var(--text-sub)" }}>
                              {item.own ? `${locale === "en" ? "You: " : "Bạn: "}` : ""}
                              {item.preview}
                            </div>
                          </div>
                          {item.unread > 0 && (
                            <span
                              className="top-popover-pill tabular-nums"
                              style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}
                            >
                              {item.unread}
                            </span>
                          )}
                        </Link>
                        );
                      })
                    ) : (
                      <div className="top-popover-empty">
                        {conversationsStatus === "ready"
                          ? (locale === "en" ? "No conversations yet." : "Chưa có cuộc trò chuyện nào.")
                          : conversationsStatus === "loading"
                            ? t("load.loading")
                            : (
                              <>
                                <span role="alert">{t("load.failed.conversations")}</span>{" "}
                                <button type="button" className="underline" data-testid="popover-conversations-retry" onClick={() => void retryRegion?.("conversations")}>{t("shell.retry")}</button>
                              </>
                            )}
                      </div>
                    )}
                  </div>

                  <div className="top-popover-foot">
                    <Link
                      href="/messages"
                      onClick={() => setOpenTopMenu(null)}
                      className="top-popover-foot-link"
                    >
                      {locale === "en" ? "See all in Messages" : "Xem tất cả trong Tin nhắn"}
                    </Link>
                  </div>
                </div>
              )}

              {/* Notifications Popover */}
              {openTopMenu === "notifications" && (
                <div
                  role="dialog"
                  data-testid="notifications-popover"
                  aria-label={t("nav.notifications")}
                  className="top-popover top-popover--wide"
                >
                  <div className="top-popover-head">
                    <span className="text-[15px] font-semibold" style={{ color: "var(--text-main)" }}>
                      {t("nav.notifications")}
                    </span>
                    {unreadNotifications > 0 && typeof readNotifications === "function" && (
                      <button
                        type="button"
                        onClick={() => {
                          const ids = notifications.filter(n => n.unread).map(n => n.id);
                          if (ids.length) void readNotifications(ids);
                        }}
                        className="top-popover-action-btn"
                      >
                        {t("notifications.markAllRead")}
                      </button>
                    )}
                  </div>

                  <div className="top-popover-list">
                    {recentNotifications.length > 0 ? (
                      recentNotifications.map(item => {
                        const actor = people.find(p => p.id === item.actorId);
                        const isPlaceRec = item.type === "PLACE_RECOMMENDATION";
                        return (
                          <Link
                            key={item.id}
                            href={item.href}
                            onClick={() => {
                              setOpenTopMenu(null);
                              if (item.unread && typeof readNotifications === "function") {
                                void readNotifications([item.id]);
                              }
                            }}
                            className={`top-popover-row ${item.unread ? "is-unread" : ""}`}
                          >
                            {isPlaceRec ? (
                              <span className="top-popover-avatar-icon">
                                <MapPin size={16} aria-hidden="true" />
                              </span>
                            ) : (
                              (() => {
                                const actorAvatar = resolveAvatar(actor?.avatar, item.name);
                                return (
                                  <img
                                    key={actorAvatar.src}
                                    className="w-9 h-9 rounded-full object-cover block shrink-0 border"
                                    style={{ borderColor: "var(--border-subtle)" }}
                                    width={36}
                                    height={36}
                                    src={actorAvatar.src}
                                    alt={item.name}
                                    onError={actorAvatar.onError}
                                  />
                                );
                              })()
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="text-[13px] leading-snug line-clamp-2" style={{ color: "var(--text-main)" }}>
                                {!isPlaceRec && <strong>{item.name} </strong>}
                                {item.text}
                              </div>
                              {item.detail && (
                                <div className="text-[11.5px] truncate mt-0.5" style={{ color: "var(--text-sub)" }}>
                                  {item.detail}
                                </div>
                              )}
                            </div>
                            {item.unread && <span className="top-popover-dot" aria-hidden="true" />}
                          </Link>
                        );
                      })
                    ) : (
                      <div className="top-popover-empty">
                        {notificationsStatus === "ready"
                          ? t("notifications.empty")
                          : notificationsStatus === "loading"
                            ? t("load.loading")
                            : (
                              <>
                                <span role="alert">{t("load.failed.notifications")}</span>{" "}
                                <button type="button" className="underline" data-testid="popover-notifications-retry" onClick={() => void retryRegion?.("notifications")}>{t("shell.retry")}</button>
                              </>
                            )}
                      </div>
                    )}
                  </div>

                  <div className="top-popover-foot">
                    <Link
                      href="/notifications"
                      onClick={() => setOpenTopMenu(null)}
                      className="top-popover-foot-link"
                    >
                      {locale === "en" ? "See all notifications" : "Xem tất cả thông báo"}
                    </Link>
                  </div>
                </div>
              )}

              {/* Account Dropdown Menu */}
              {openTopMenu === "account" && (
                <div
                  role="menu"
                  data-testid="account-menu"
                  aria-label={locale === "en" ? "Account menu" : "Menu tài khoản"}
                  className="account-dropdown"
                >
                  <Link
                    href="/profile"
                    role="menuitem"
                    onClick={() => setOpenTopMenu(null)}
                    className="account-dropdown-profile"
                  >
                    {(() => {
                      const menuAvatar = resolveAvatar(self.avatar, self.name);
                      return (
                        <img
                          key={menuAvatar.src}
                          className="w-10 h-10 rounded-full object-cover block shrink-0 border"
                          style={{ borderColor: "var(--border-strong)" }}
                          width={40}
                          height={40}
                          src={menuAvatar.src}
                          alt={self.name}
                          onError={menuAvatar.onError}
                        />
                      );
                    })()}
                    <div className="min-w-0 flex-1">
                      <div className="text-[14px] font-semibold truncate" style={{ color: "var(--text-main)" }}>
                        {self.name || t("shell.viewProfile")}
                      </div>
                      <div className="text-[12px] truncate" style={{ color: "var(--text-sub)" }}>
                        {locale === "en" ? "View your profile" : "Xem trang cá nhân"}
                      </div>
                    </div>
                    <ChevronRight size={16} className="shrink-0" style={{ color: "var(--text-sub)" }} aria-hidden="true" />
                  </Link>

                  <div className="account-dropdown-divider" role="separator" />

                  <Link
                    href="/profile/edit"
                    role="menuitem"
                    data-tab="profile-edit"
                    onClick={() => setOpenTopMenu(null)}
                    className="account-dropdown-item"
                  >
                    <span className="account-dropdown-icon">
                      <Pencil size={15} strokeWidth={1.85} aria-hidden="true" />
                    </span>
                    <span className="flex-1 text-left truncate">
                      {t("profile.editProfile")}
                    </span>
                    <ChevronRight size={15} className="shrink-0" style={{ color: "var(--text-sub)" }} aria-hidden="true" />
                  </Link>

                  <Link
                    href="/settings"
                    role="menuitem"
                    data-tab="settings"
                    onClick={() => setOpenTopMenu(null)}
                    className="account-dropdown-item"
                  >
                    <span className="account-dropdown-icon">
                      <Settings size={16} strokeWidth={1.85} aria-hidden="true" />
                    </span>
                    <span className="flex-1 text-left truncate">
                      {locale === "en" ? "Settings & privacy" : "Cài đặt & quyền riêng tư"}
                    </span>
                    <ChevronRight size={15} className="shrink-0" style={{ color: "var(--text-sub)" }} aria-hidden="true" />
                  </Link>

                  <Link
                    href="/proposals"
                    role="menuitem"
                    onClick={() => setOpenTopMenu(null)}
                    className="account-dropdown-item"
                  >
                    <span className="account-dropdown-icon">
                      <Flag size={16} strokeWidth={1.85} aria-hidden="true" />
                    </span>
                    <span className="flex-1 text-left truncate">
                      {locale === "en" ? "My place proposals" : "Đề xuất địa điểm của tôi"}
                    </span>
                    <ChevronRight size={15} className="shrink-0" style={{ color: "var(--text-sub)" }} aria-hidden="true" />
                  </Link>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
                    className="account-dropdown-item"
                  >
                    <span className="account-dropdown-icon">
                      {theme === "dark" ? <Moon size={16} strokeWidth={1.85} aria-hidden="true" /> : <Sun size={16} strokeWidth={1.85} aria-hidden="true" />}
                    </span>
                    <span className="flex-1 text-left truncate">
                      {locale === "en" ? "Appearance" : "Giao diện"}
                    </span>
                    <span className="account-dropdown-pill">
                      {theme === "dark" ? t("shell.themeDark") : t("shell.themeLight")}
                    </span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => setLocale(locale === "vi" ? "en" : "vi")}
                    className="account-dropdown-item"
                  >
                    <span className="account-dropdown-icon">
                      <Globe size={16} strokeWidth={1.85} aria-hidden="true" />
                    </span>
                    <span className="flex-1 text-left truncate">
                      {locale === "en" ? "Language" : "Ngôn ngữ"}
                    </span>
                    <span className="account-dropdown-pill">
                      {locale === "vi" ? "Tiếng Việt" : "English"}
                    </span>
                  </button>

                  <div className="account-dropdown-divider" role="separator" />

                  <button
                    type="button"
                    role="menuitem"
                    disabled={!!pending}
                    onClick={() => {
                      setOpenTopMenu(null);
                      void runAction("logout", logout);
                    }}
                    className="account-dropdown-item account-dropdown-item--danger"
                  >
                    <span className="account-dropdown-icon">
                      <LogOut size={16} strokeWidth={1.85} aria-hidden="true" />
                    </span>
                    <span className="flex-1 text-left truncate">{t("shell.signOut")}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* True 3-Column Social Network Shell (Grouped Left Sidebar | Center Stream | Right Discovery) */}
      <div className="social-shell">
        <aside className="social-left-rail no-scrollbar" aria-label={t("nav.primaryLabel")}>
          {/* Primary Navigation (#navMenu) — Grouped by Mental Model */}
          <nav
            ref={navRef}
            id="navMenu"
            aria-label={t("nav.primaryLabel")}
            className="flex flex-col gap-1 flex-1 min-w-0 w-full"
          >
            {/* Group 1: Core Social & Places */}
            <div className="nav-section-label">
              {locale === "en" ? "Explore & Community" : "Khám phá & Cộng đồng"}
            </div>
            {socialDestinations.map(([path, labelKey, Icon]) => {
              const isActive = active === path;
              return (
                <Link
                  key={path}
                  className={`nav-item social-nav-link relative ${isActive ? "active" : ""}`}
                  href={`/${path}`}
                  aria-current={isActive ? "page" : undefined}
                  data-tab={path || "feed"}
                >
                  <Icon
                    size={20}
                    strokeWidth={isActive ? 2.1 : 1.75}
                    className="shrink-0"
                    style={isActive ? { color: "var(--accent-ink)" } : undefined}
                    aria-hidden="true"
                  />
                  <span className="nav-label">{t(labelKey)}</span>
                  {path === "friends" && requests.length > 0 && (
                    <span
                      className="badge tabular-nums rounded-full font-semibold text-center"
                      id="friendsBadge"
                      style={{ backgroundColor: "var(--status-open)", color: "var(--accent-fg)" }}
                    >
                      {requests.length}
                    </span>
                  )}
                </Link>
              );
            })}

            {(systemAdmin.authorized || proposalAdmin.authorized) && (
              <div
                aria-hidden="true"
                className="w-full h-px my-2.5"
                style={{ backgroundColor: "var(--border-subtle)" }}
              />
            )}

            {/* Group 2: Conditional Admin Tools */}
            <div className={`flex flex-col gap-1 w-full min-w-0 ${systemAdmin.authorized || proposalAdmin.authorized ? "pt-2" : ""}`}>
              <FanpageAdminNavItem
                active={pathname === "/pages/verifications/admin"}
                label={t("nav.fanpageAdmin")}
              />
              <AdminDashboardNavItem
                active={pathname === "/admin"}
                label={t("nav.adminDashboard")}
              />
              {proposalAdmin.authorized && (
                <Link
                  className={`nav-item social-nav-link ${pathname === "/proposals/admin" ? "active" : ""}`}
                  href="/proposals/admin"
                  aria-current={pathname === "/proposals/admin" ? "page" : undefined}
                >
                  <Flag size={20} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
                  <span className="nav-label">{t("nav.proposalsAdmin")}</span>
                </Link>
              )}
            </div>
          </nav>

          <div className="left-rail-footer" data-testid="left-rail-footer">
            <Link
              href="/profile"
              className="left-rail-profile"
              aria-current={isSelf ? "page" : undefined}
            >
              <img
                src={railAvatar.src}
                onError={railAvatar.onError}
                alt=""
                width={36}
                height={36}
                className="w-9 h-9 rounded-full object-cover shrink-0"
              />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold truncate">{self.name}</span>
                <span className="block text-xs" style={{ color: "var(--text-sub)" }}>
                  {t("shell.viewProfile")}
                </span>
              </span>
            </Link>
            <button type="button" className="left-rail-create" onClick={triggerNewExperience}>
              <Plus size={18} strokeWidth={2.2} aria-hidden="true" />
              <span>{t("shell.newExperience")}</span>
            </button>
          </div>
        </aside>

        {/* Center Stream + Right Discovery Rail */}
        <div className="spatial-workbench" data-split={isFeedRoute ? "true" : "false"}>
          <main
            ref={mainRef}
            id="mainContent"
            tabIndex={-1}
            className={`min-w-0 w-full flex flex-col gap-5 ${
              isFeedRoute && mobileShowMap ? "hidden lg:flex" : "flex"
            } ${pathname.startsWith("/post/") ? "max-w-[680px] mx-auto" : pathname === "/settings" || pathname === "/profile/edit" ? "max-w-3xl mx-auto" : !isFeedRoute ? "max-w-5xl mx-auto" : ""}`}
          >
          {isFeedRoute && error && (
            <div
              role="alert"
              data-testid="shell-boot-error-banner"
              className="bento-core p-4 flex flex-wrap items-center justify-between gap-3 border"
              style={{ borderColor: "var(--border-strong)" }}
            >
              <p className="m-0 text-sm">{safeErrorText(error, t("shell.loadFailed"), locale)}</p>
              <Button
                data-testid="shell-retry-btn"
                aria-busy={isRetryingBoot}
                disabled={isRetryingBoot}
                onClick={() => void runAction("refresh", refreshData)}
              >
                {isRetryingBoot && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
                <span>{retryLabel}</span>
              </Button>
            </div>
          )}

          {!isFeedRoute && !isRestrictedAdminRoute && section !== "assistant" && (
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-3 min-w-0">
                {backHref && (
                  <Link
                    className="back-link inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium border no-underline shrink-0 backdrop-blur-xl hover:bg-[var(--surface-tray)] hover:border-[var(--border-strong)] transition-[background-color,border-color,transform] duration-150"
                    style={{
                      backgroundColor: "var(--surface-translucent)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-main)",
                    }}
                    href={backHref}
                    data-testid="detail-back-link"
                    onNavigate={() => {
                      returning.current = true;
                    }}
                  >
                    <ArrowLeft size={14} /> {backHref === "/" ? t("post.backToFeed") : locale === "en" ? "Back" : "Quay lại"}
                  </Link>
                )}
                <h1 className="font-editorial text-2xl sm:text-[26px] font-semibold tracking-[-0.02em] m-0 break-words" style={{ color: "var(--text-main)" }}>
                  {title}
                </h1>
              </div>
            </div>
          )}

          {composerVisible && <Composer visible={composerVisible} />}

          <div
            className={isFeedRoute ? "min-w-0" : "screen-content min-w-0"}
            id={isFeedRoute ? undefined : "screenContent"}
            data-testid="screen-content"
          >
            {children}
          </div>
        </main>

        {isFeedRoute && (
          <div className={mobileShowMap ? "block min-w-0" : "hidden lg:block min-w-0"}>
            <SpatialMapRail />
          </div>
        )}
        </div>
      </div>

      {/* Mobile Bottom Tab Bar (< 1024px) — eliminates horizontal topbar overflow & ensures 44px+ touch targets */}
      <nav
        aria-label={locale === "en" ? "Mobile navigation" : "Điều hướng di động"}
        data-testid="mobile-bottom-nav"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 border-t"
        style={{
          backgroundColor: "var(--surface-solid)",
          borderColor: "var(--border-subtle)",
          paddingBottom: "env(safe-area-inset-bottom, 0px)",
        }}
      >
        <div className="grid grid-cols-5 items-center max-w-lg mx-auto">
          {(
            [
              ["", "nav.feed", Compass],
              ["places", "nav.places", MapPin],
              ["pages", "nav.pages", Store],
              ["messages", "nav.messages", Mail],
            ] as readonly (readonly [string, CopyKey, typeof Compass])[]
          ).map(([path, labelKey, Icon]) => {
            const isActive = active === path;
            return (
              <Link
                key={`mobile-${path || "feed"}`}
                href={`/${path}`}
                onClick={() => setMobileMoreOpen(false)}
                aria-current={isActive ? "page" : undefined}
                className="relative flex flex-col items-center justify-center gap-0.5 min-h-[52px] px-1 text-[11px] font-medium no-underline"
                style={{ color: isActive ? "var(--accent-ink)" : "var(--text-sub)" }}
              >
                {isActive && (
                  <motion.div
                    layoutId="mobile-nav-active-bar"
                    aria-hidden="true"
                    className="absolute top-0 inset-x-4 h-[2.5px] rounded-full pointer-events-none"
                    style={{ background: "var(--vibe-gradient)" }}
                    transition={{ type: "spring", stiffness: 440, damping: 32 }}
                  />
                )}
                <Icon size={18} aria-hidden="true" />
                <span className="truncate max-w-full">{t(labelKey)}</span>
                {path === "messages" && messageBadgeCount > 0 && (
                  <span
                    className="absolute top-1.5 right-3 tabular-nums rounded-full px-1.5 text-[10px] font-bold leading-4"
                    style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}
                  >
                    {messageBadgeCount}
                  </span>
                )}
              </Link>
            );
          })}

          <button
            type="button"
            aria-expanded={mobileMoreOpen}
            aria-label={locale === "en" ? "More menu" : "Thêm mục"}
            onClick={() => setMobileMoreOpen(open => !open)}
            className="relative flex flex-col items-center justify-center gap-0.5 min-h-[52px] px-1 text-[11px] font-medium border-0 bg-transparent cursor-pointer"
            style={{ color: mobileMoreOpen ? "var(--accent-ink)" : "var(--text-sub)" }}
          >
            {mobileMoreOpen ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
            <span>{locale === "en" ? "More" : "Thêm"}</span>
            {(unreadNotifications > 0 || requests.length > 0) && (
              <span
                className="absolute top-2 right-4 w-2 h-2 rounded-full"
                style={{ backgroundColor: "var(--score-amber)" }}
              />
            )}
          </button>
        </div>
      </nav>

      {mobileMoreOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex flex-col justify-end"
          style={{ backgroundColor: "rgba(0, 0, 0, 0.36)" }}
          onClick={() => setMobileMoreOpen(false)}
        >
          <div
            role="dialog"
            aria-label={locale === "en" ? "More destinations" : "Menu mở rộng"}
            className="rounded-t-2xl border-t p-3.5 space-y-1 max-h-[85dvh] overflow-y-auto"
            style={{
              backgroundColor: "var(--surface-solid)",
              borderColor: "var(--border-subtle)",
              overscrollBehavior: "contain",
              paddingBottom: "calc(72px + env(safe-area-inset-bottom, 0px))",
            }}
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2 border-b" style={{ borderColor: "var(--border-subtle)" }}>
              <span className="text-sm font-semibold" style={{ color: "var(--text-main)" }}>
                {locale === "en" ? "Menu" : "Danh mục khác"}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label={locale === "en" ? "Close menu" : "Đóng menu"}
                  onClick={() => setMobileMoreOpen(false)}
                  className="inline-flex items-center justify-center w-9 h-9 rounded-lg border-0 bg-transparent cursor-pointer"
                  style={{ color: "var(--text-sub)" }}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="px-3 pt-2.5 pb-1 text-[11px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--text-sub)" }}>
              {locale === "en" ? "More" : "Mở rộng"}
            </div>
            {(
              [
                ["assistant", "nav.assistant", Bot, 0],
                ["friends", "nav.friends", Users, requests.length],
                ["notifications", "nav.notifications", Bell, unreadNotifications],
                ["proposals", "nav.proposals", Flag, 0],
                ["settings", "nav.settings", Settings, 0],
              ] as readonly (readonly [string, CopyKey, typeof Users, number])[]
            ).map(([path, labelKey, Icon, count]) => (
              <Link
                key={`drawer-${path}`}
                href={`/${path}`}
                onClick={() => setMobileMoreOpen(false)}
                className="flex items-center justify-between rounded-xl px-3 min-h-[44px] text-sm font-medium no-underline"
                style={{
                  backgroundColor: active === path ? "var(--accent-soft)" : "transparent",
                  color: active === path ? "var(--accent-ink)" : "var(--text-main)",
                }}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Icon size={17} aria-hidden="true" />
                  <span>{t(labelKey)}</span>
                </span>
                {count > 0 && (
                  <span
                    className="tabular-nums rounded-full px-2 py-0.5 text-xs font-semibold"
                    style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}
                  >
                    {count}
                  </span>
                )}
              </Link>
            ))}

            <MobileAdminDrawerLinks
              pathname={pathname}
              adminLabel={t("nav.adminDashboard")}
              fanpageLabel={t("nav.fanpageAdmin")}
              onClose={() => setMobileMoreOpen(false)}
            />

            {proposalAdmin.authorized && (
              <Link
                href="/proposals/admin"
                onClick={() => setMobileMoreOpen(false)}
                className="flex items-center gap-2.5 rounded-xl px-3 min-h-[44px] text-sm font-medium no-underline"
                style={{ color: "var(--text-main)" }}
              >
                <MapPin size={17} aria-hidden="true" />
                <span>{t("nav.proposalsAdmin")}</span>
              </Link>
            )}

            <button
              type="button"
              disabled={!!pending}
              onClick={() => {
                setMobileMoreOpen(false);
                void runAction("logout", logout);
              }}
              className="w-full flex items-center gap-2.5 rounded-xl px-3 min-h-[44px] text-sm font-medium border-0 bg-transparent cursor-pointer"
              style={{ color: "var(--danger)" }}
            >
              <LogOut size={17} aria-hidden="true" />
              <span>{t("shell.signOut")}</span>
            </button>
          </div>
        </div>
      )}

      <AntModal
        open={composerModalOpen}
        onCancel={closeComposerModal}
        footer={null}
        centered
        width={600}
        zIndex={70}
        destroyOnHidden
        title={<span className="font-editorial text-base font-semibold">{t("composer.title")}</span>}
      >
        {composerModalOpen && (
          <div data-testid="composer-modal" className="pt-2">
            <Composer visible initialExpanded modal onPublished={closeComposerModal} />
          </div>
        )}
      </AntModal>

      <Viewers />
      <ShareFlightOverlay flight={shareFlight} onComplete={clearShareFlight} />
      {toast && (
        <div className="toast-container" role="status">
          <div key={toastId ?? toast} className="toast">{toast}</div>
        </div>
      )}
    </SpatialFocusContext.Provider>
  );
}
