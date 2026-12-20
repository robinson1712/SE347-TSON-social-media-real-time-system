"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { motion, useAnimationControls } from "motion/react";
import { Card as AntCard } from "antd";
import {
  Compass,
  Mail,
  Users,
  Bell,
  Bookmark,
  Settings,
  Sun,
  Moon,
  ArrowLeft,
  Send,
  LogOut,
  MapPin,
  BadgeCheck,
  Store,
  Search,
  LayoutDashboard,
  Coffee,
  UtensilsCrossed,
  ShoppingBag,
  Star,
} from "lucide-react";
import { Button } from "./ui/button";
import { AppShellSkeleton } from "./ui/skeleton";
import { useSocial } from "./social-provider";
import { Composer } from "./composer";
import { Viewers } from "./viewers";
import { decodeRoute } from "@/lib/route";
import { rolesFromToken } from "@/lib/admin-dashboard";
import { assetUrl } from "@/lib/adapters";
import { isBlockedRelation } from "@/lib/relationships";
import { sanitizeUiError } from "@/lib/ui-error";

function internalPath(path: string | null | undefined) {
  return path?.startsWith("/") && !path.startsWith("//") && !path.includes("\\")
    ? path
    : null;
}

function detailRoute(path: string) {
  const [, section, segment] = path.split("/");
  return (
    section === "post" ||
    section === "profile" ||
    (section === "messages" && !!segment)
  );
}

const destinations = [
  ["", "News Feed", Compass],
  ["places", "Tìm địa điểm", Search],
  ["place-proposals/new", "Đề xuất địa điểm", MapPin],
  ["fanpage-verifications", "Xác minh Fanpage", BadgeCheck],
  ["fanpage-management", "Quản lý Fanpage", Store],
  ["messages", "Messages", Mail],
  ["friends", "Friends", Users],
  ["saved", "Đã lưu", Bookmark],
  ["notifications", "Notifications", Bell],
  ["settings", "Settings", Settings],
] as const;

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
        ease: [0.22, 0.61, 0.36, 1],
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

export function AppShell({ children }: { children: ReactNode }) {
  const {
    self,
    people,
    feedPosts = [],
    placesById = {},
    following,
    blocked,
    relationships,
    toggleFollow,
    requests,
    conversations,
    notifications,
    theme,
    setTheme,
    toast,
    shareFlight,
    clearShareFlight,
    storageError,
    session,
    ready,
    loading,
    error,
    logout,
    refreshData,
    setToast,
  } = useSocial();
  const pathname = usePathname(),
    router = useRouter(),
    mainRef = useRef<HTMLElement>(null),
    currentPath = useRef(pathname),
    returning = useRef(false);
  const publicPlace = /^\/places(?:\/[^/]+)?\/?$/.test(pathname);
  const [returnPaths, setReturnPaths] = useState<Record<string, string>>({});
  const [pending, setPending] = useState("");
  const pendingRef = useRef(false);

  async function runAction(key: string, action: () => Promise<void>) {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(key);
    try {
      await action();
    } catch (cause) {
      setToast(
        sanitizeUiError(cause, "Yêu cầu thất bại. Vui lòng thử lại."),
        true,
      );
    } finally {
      pendingRef.current = false;
      setPending("");
    }
  }

  useEffect(() => {
    if (ready && !session && pathname !== "/login" && !publicPlace)
      router.replace("/login");
  }, [ready, session, pathname, router, publicPlace]);

  const returnSource = internalPath(returnPaths[pathname]);
  const section = pathname.split("/")[1];
  const isSelf =
    section === "profile" &&
    (!pathname.split("/")[2] ||
      decodeRoute(pathname.split("/")[2]) === self.id);
  const composerVisible = pathname === "/" || isSelf;
  const backHref = (() => {
    if (section === "post")
      return returnSource && !returnSource.startsWith("/post/")
        ? returnSource
        : "/";
    if (section === "profile")
      return isSelf
        ? "/"
        : returnSource && !returnSource.startsWith("/profile")
          ? returnSource
          : "/friends";
    if (section === "messages" && pathname !== "/messages") return "/messages";
    return null;
  })();

  const isAdmin = rolesFromToken(session?.accessToken).includes("ADMIN");
  const adminItems = isAdmin
    ? ([["admin/dashboard", "Bảng điều khiển", LayoutDashboard]] as const)
    : ([] as const);

  const active = isSelf
    ? null
    : section === "post"
      ? ""
      : section === "profile"
        ? "friends"
        : section === "place-proposals"
          ? "place-proposals/new"
          : pathname.startsWith("/admin/dashboard")
            ? "admin/dashboard"
            : section;

  const title = pathname.startsWith("/admin/dashboard")
    ? "Bảng điều khiển quản trị"
    : (
        {
          messages: "Messages",
          friends: "Friends",
          notifications: "Notifications",
          saved: "Đã lưu",
          settings: "Settings",
          profile: "Profile",
          post: "Post",
          places: "Địa điểm",
          "place-proposals": "Đề xuất địa điểm",
          "fanpage-verifications": "Xác minh Fanpage",
          "fanpage-management": "Quản lý Fanpage",
        } as Record<string, string>
      )[section] || "Page not found";

  useEffect(() => {
    mainRef.current?.focus({ preventScroll: true });
  }, [pathname]);

  useEffect(() => {
    if (currentPath.current !== pathname) {
      const source = currentPath.current;
      if (!returning.current)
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
      currentPath.current = pathname;
      returning.current = false;
    }
  }, [pathname]);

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
          event.target.closest(
            "input,textarea,select,[contenteditable=true],[role=dialog]",
          )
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

  const unread = Object.values(conversations).reduce(
    (total, c) => total + c.unread,
    0,
  );
  const unreadNotifications = notifications.filter((item) => item.unread).length;

  if (pathname === "/login")
    return (
      <main ref={mainRef} id="mainContent" tabIndex={-1} className="login-page">
        {children}
      </main>
    );

  if (ready && !session && publicPlace) {
    return (
      <div className="mx-auto flex min-h-dvh w-full max-w-5xl flex-col px-3 sm:px-5 py-3">
        <header className="pill-dock sticky top-3 z-40 mb-5 flex flex-wrap items-center justify-between gap-2 rounded-full px-3 sm:px-4 py-2">
          <Link
            href="/login"
            className="flex items-center gap-2 font-semibold no-underline shrink-0"
            style={{ color: "var(--text-main)" }}
          >
            <span
              className="w-8 h-8 rounded-full flex items-center justify-center shrink-0"
              style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}
            >
              <MapPin size={16} aria-hidden="true" />
            </span>
            <span className="text-sm font-bold">VibeSocial</span>
          </Link>
          <div className="flex items-center gap-1.5">
            <Button
              variant="ghost"
              className="theme-toggle rounded-full h-8 px-2.5 text-xs"
              aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
              onClick={() => setTheme(theme === "light" ? "dark" : "light")}
            >
              {theme === "light" ? <Moon size={15} /> : <Sun size={15} />}
            </Button>
            <Link
              href="/login"
              className="inline-flex items-center rounded-full px-3.5 py-1.5 text-xs font-semibold no-underline"
              style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}
            >
              Đăng nhập
            </Link>
          </div>
        </header>
        <main ref={mainRef} id="mainContent" tabIndex={-1} className="w-full min-w-0">
          {children}
        </main>
      </div>
    );
  }

  if (!ready || !session)
    return <AppShellSkeleton label={ready ? "Đang mở trang đăng nhập…" : "Đang khôi phục phiên…"} />;

  if (!self.id) {
    if (!error) {
      return <AppShellSkeleton label="Đang tải hồ sơ…" />;
    }
    return (
      <main id="mainContent" className="empty-state" role="status">
        <p role="alert">{error}</p>
        <Button
          onClick={() => void runAction("retry", refreshData)}
          disabled={!!pending}
        >
          Thử tải lại
        </Button>
        <Button
          variant="ghost"
          onClick={() => void runAction("logout", logout)}
          disabled={!!pending}
        >
          Đăng xuất
        </Button>
      </main>
    );
  }

  const primaryDestinations = destinations.filter(([path]) => path !== "settings");
  const isSettingsActive = active === "settings";

  return (
    <>
      {storageError && (
        <p role="alert" className="storage-warning">
          {storageError}
        </p>
      )}
      <a
        className="skip-link"
        href="#mainContent"
        onClick={(e) => {
          e.preventDefault();
          mainRef.current?.focus();
        }}
      >
        Skip to content
      </a>

      {/* Mobile Top Header (< 1024px) */}
      <header className="pill-dock lg:hidden sticky top-0 z-40 w-full">
        <div className="px-3.5 h-14 flex items-center justify-between gap-2 min-w-0">
          <Link
            href="/"
            className="flex items-center gap-2 py-1 rounded-lg no-underline shrink-0"
            style={{ color: "var(--text-main)" }}
          >
            <span
              className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 vibe-cta"
              style={{ background: "var(--vibe-gradient)", color: "var(--cta-fg)" }}
            >
              <MapPin size={16} aria-hidden="true" />
            </span>
            <span className="font-editorial text-[17.5px] font-semibold tracking-[-0.025em]" translate="no">
              VibeSocial
            </span>
          </Link>
          <div className="quick-nav flex flex-nowrap items-center gap-1.5 shrink-0">
            <Button
              variant="ghost"
              className="theme-toggle rounded-xl h-8 w-8 p-0"
              aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
              onClick={() => setTheme(theme === "light" ? "dark" : "light")}
            >
              {theme === "light" ? <Moon size={16} /> : <Sun size={16} />}
            </Button>
            <Link
              href="/profile"
              aria-label="My profile"
              className="vibe-avatar-ring inline-flex items-center no-underline shrink-0"
            >
              <img
                className="w-7 h-7 rounded-full object-cover block"
                width={28}
                height={28}
                src={assetUrl(self.avatar)}
                alt={self.name}
              />
            </Link>
          </div>
        </div>
      </header>

      {/* True 3-Column Social Network Shell (Enlarged Desktop Left Rail + Compact Right Rail) */}
      <div className="social-shell">
        <aside className="social-left-rail sidebar-left no-scrollbar" aria-label="Main navigation">
          {/* Brand Emblem */}
          <Link
            href="/"
            aria-label="VibeSocial"
            className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl no-underline shrink-0 mb-1"
            style={{ color: "var(--text-main)" }}
          >
            <span
              className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 vibe-cta"
              style={{ background: "var(--vibe-gradient)", color: "var(--cta-fg)" }}
            >
              <MapPin size={18} strokeWidth={2.2} aria-hidden="true" />
            </span>
            <span className="font-editorial text-[18px] font-semibold tracking-[-0.025em] truncate" translate="no">
              VibeSocial
            </span>
          </Link>

          {/* Enlarged Desktop Navigation (#navMenu) */}
          <nav
            className="nav-menu flex flex-col items-stretch gap-1 flex-1 min-w-0 w-full"
            aria-label="Main navigation"
            id="navMenu"
          >
            {primaryDestinations.map(([path, label, Icon]) => {
              const isActive = active === path;
              const showGroupDivider = path === "messages";
              return (
                <div key={path} className="flex flex-col items-stretch w-full min-w-0">
                  {showGroupDivider && (
                    <span
                      aria-hidden="true"
                      className="w-full h-px my-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: "var(--border-subtle)" }}
                    />
                  )}
                  <Link
                    className={`nav-item social-nav-link relative ${isActive ? "active" : ""}`}
                    href={`/${path}`}
                    aria-current={isActive ? "page" : undefined}
                    data-tab={path || "feed"}
                    data-share-target={path === "messages" ? "messages" : undefined}
                  >
                    <Icon
                      size={20}
                      strokeWidth={isActive ? 2.15 : 1.8}
                      className="nav-icon shrink-0 relative z-10"
                      style={isActive ? { color: "var(--accent-ink)" } : undefined}
                      aria-hidden="true"
                    />
                    <span className="nav-label">{label}</span>
                    {path === "messages" && unread > 0 && (
                      <span
                        className="badge tabular-nums"
                        id="messagesBadge"
                        style={{ background: "var(--vibe-gradient)", color: "var(--cta-fg)" }}
                      >
                        {unread}
                      </span>
                    )}
                    {path === "friends" && requests.length > 0 && (
                      <span
                        className="badge tabular-nums"
                        id="friendsBadge"
                        style={{ backgroundColor: "var(--status-open)", color: "var(--accent-fg)" }}
                      >
                        {requests.length}
                      </span>
                    )}
                    {path === "notifications" && unreadNotifications > 0 && (
                      <span
                        className="badge tabular-nums"
                        id="notificationsBadge"
                        style={{ backgroundColor: "var(--score-amber)", color: "#11100e" }}
                      >
                        {unreadNotifications}
                      </span>
                    )}
                  </Link>
                </div>
              );
            })}

            {adminItems.length > 0 && (
              <>
                <span
                  aria-hidden="true"
                  className="w-full h-px my-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: "var(--border-subtle)" }}
                />
                {adminItems.map(([path, label, Icon]) => {
                  const isActive = active === path;
                  return (
                    <Link
                      key={path}
                      className={`nav-item social-nav-link relative ${isActive ? "active" : ""}`}
                      href={`/${path}`}
                      aria-current={isActive ? "page" : undefined}
                      data-tab={path}
                    >
                      <Icon
                        size={20}
                        strokeWidth={isActive ? 2.15 : 1.8}
                        className="nav-icon shrink-0 relative z-10"
                        style={isActive ? { color: "var(--accent-ink)" } : undefined}
                        aria-hidden="true"
                      />
                      <span className="nav-label">{label}</span>
                    </Link>
                  );
                })}
              </>
            )}

            {/* Bottom Utility Anchor: Settings, Profile, Theme, Sign out */}
            <div className="left-rail-footer mt-auto w-full shrink-0" data-testid="left-rail-footer">
              <Link
                className={`nav-item social-nav-link relative ${isSettingsActive ? "active" : ""}`}
                href="/settings"
                aria-current={isSettingsActive ? "page" : undefined}
                data-tab="settings"
              >
                <Settings
                  size={20}
                  strokeWidth={isSettingsActive ? 2.15 : 1.8}
                  className="nav-icon shrink-0 relative z-10"
                  style={isSettingsActive ? { color: "var(--accent-ink)" } : undefined}
                  aria-hidden="true"
                />
                <span className="nav-label">Settings</span>
              </Link>

              <Link
                className="profile-header left-rail-profile no-underline"
                href="/profile"
                aria-label="My profile"
                aria-current={isSelf ? "page" : undefined}
              >
                <span className="vibe-avatar-ring inline-flex shrink-0">
                  <img
                    className="profile-photo w-8 h-8 rounded-full object-cover block shrink-0"
                    width={32}
                    height={32}
                    src={assetUrl(self.avatar)}
                    alt={self.name}
                  />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="profile-name block text-sm font-semibold truncate">{self.name}</span>
                  <span className="block text-xs truncate" style={{ color: "var(--text-sub)" }}>
                    Xem trang cá nhân
                  </span>
                </span>
              </Link>

              <div className="flex items-center gap-1.5 px-1">
                <Button
                  variant="ghost"
                  className="theme-toggle flex-1 h-9 px-2.5 rounded-xl flex items-center justify-center gap-2 text-xs"
                  aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
                  onClick={() => setTheme(theme === "light" ? "dark" : "light")}
                >
                  {theme === "light" ? <Moon size={16} /> : <Sun size={16} />}
                  <span>{theme === "light" ? "Nền tối" : "Nền sáng"}</span>
                </Button>
                <Button
                  variant="ghost"
                  className="sign-in-link h-9 w-9 p-0 rounded-xl flex items-center justify-center shrink-0"
                  aria-label="Sign out"
                  title="Đăng xuất"
                  disabled={!!pending}
                  onClick={() => void runAction("logout", logout)}
                >
                  <LogOut size={16} aria-hidden="true" />
                </Button>
              </div>
            </div>
          </nav>
        </aside>

        <main
          ref={mainRef}
          id="mainContent"
          tabIndex={-1}
          className={`social-center-col feed-column ${composerVisible ? "" : "without-composer"}`}
        >
          {pathname === "/" && loading && (
            <div role="status" className="mb-3 flex items-center gap-2 text-xs text-muted-foreground">
              <span
                aria-hidden="true"
                className="h-3.5 w-3.5 rounded-full border-2 border-[var(--border-strong)] border-t-[var(--accent)] animate-spin motion-reduce:animate-none shrink-0"
              />
              <span>Đang tải bảng tin…</span>
            </div>
          )}
          {pathname === "/" && error && (
            <div role="alert" className="mb-4 rounded-xl border p-3 text-sm">
              <p>{error}</p>
              <Button
                disabled={loading || !!pending}
                onClick={() => void runAction("refresh", refreshData)}
              >
                Thử tải lại
              </Button>
            </div>
          )}
          {pathname !== "/" && (
            <>
              <header className="feed-header">
                <h1 className="feed-title">{title}</h1>
              </header>
              {backHref && (
                <Link
                  className="back-link"
                  href={backHref}
                  data-testid="detail-back-link"
                  onNavigate={() => {
                    returning.current = true;
                  }}
                >
                  <ArrowLeft size={14} /> Back
                </Link>
              )}
            </>
          )}
          <div
            className={pathname === "/" ? "" : "screen-content"}
            id={pathname === "/" ? undefined : "screenContent"}
            data-testid="screen-content"
          >
            {children}
          </div>
          <Composer visible={composerVisible} />
        </main>

        <aside className="social-right-rail sidebar-right no-scrollbar" aria-label="Khám phá và gợi ý">
          {/* Compact Category Shortcuts */}
          <AntCard
            size="small"
            aria-label="Khám phá theo lĩnh vực"
            title={<span className="text-sm font-semibold">Khám phá theo lĩnh vực</span>}
            extra={
              <Link
                href="/places"
                className="text-xs font-semibold no-underline"
                style={{ color: "var(--accent-ink)" }}
              >
                Xem tất cả
              </Link>
            }
            styles={{ body: { padding: 12 } }}
          >
            <div className="grid grid-cols-3 gap-2">
              {([
                ["cafe", "Cà phê", Coffee],
                ["restaurant-food", "Ăn uống", UtensilsCrossed],
                ["fashion-store", "Mua sắm", ShoppingBag],
              ] as const).map(([catId, catLabel, CatIcon]) => (
                <Link
                  key={catId}
                  href={`/places?categoryId=${encodeURIComponent(catId)}`}
                  className="flex flex-col items-center gap-1.5 rounded-xl px-2 py-2.5 text-xs font-medium no-underline transition-colors hover:bg-[var(--surface-subtle)]"
                  style={{ color: "var(--text-main)", border: "1px solid var(--border-subtle)" }}
                >
                  <CatIcon size={16} style={{ color: "var(--accent-ink)" }} aria-hidden="true" />
                  <span className="truncate max-w-full">{catLabel}</span>
                </Link>
              ))}
            </div>
          </AntCard>

          {/* Compact Featured Places from Loaded Feed/Places */}
          {(() => {
            const featuredMap = new Map<string, { id: string; name: string; address: string; score: number | null; reviews: number }>();
            for (const post of feedPosts) {
              if (!post.placeId) continue;
              const info = placesById[post.placeId];
              if (info?.businessStatus === "PERMANENTLY_CLOSED" || info?.businessStatus === "RELOCATED") continue;
              const existing = featuredMap.get(post.placeId);
              const name = info?.name?.trim() || post.location?.trim() || "Địa điểm đã gắn";
              const address = info?.location?.address?.trim() || post.placeAddress?.trim() || "";
              const score = typeof info?.rating === "number" ? info.rating : (typeof post.score === "number" ? post.score : null);
              if (!existing) {
                featuredMap.set(post.placeId, { id: post.placeId, name, address, score, reviews: post.postType === "REVIEW" ? 1 : 0 });
              } else {
                if (post.postType === "REVIEW") existing.reviews += 1;
                if (existing.score === null && score !== null) existing.score = score;
              }
            }
            const featured = [...featuredMap.values()]
              .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.reviews - a.reviews)
              .slice(0, 4);
            return (
              <AntCard
                size="small"
                aria-label="Địa điểm nổi bật"
                title={<span className="text-sm font-semibold">Địa điểm nổi bật</span>}
                styles={{ body: { padding: 8 } }}
              >
                {featured.length === 0 ? (
                  <p data-testid="rail-places-empty" className="m-0 p-1.5 text-xs leading-relaxed" style={{ color: "var(--text-sub)" }}>
                    Chưa có địa điểm nào trên bảng tin.{" "}
                    <Link href="/place-proposals/new" className="font-semibold no-underline" style={{ color: "var(--accent-ink)" }}>
                      Đề xuất địa điểm
                    </Link>
                  </p>
                ) : (
                  <ul className="m-0 p-0 list-none flex flex-col">
                    {featured.map((spot) => (
                      <li key={spot.id}>
                        <Link
                          href={`/places/${encodeURIComponent(spot.id)}`}
                          data-testid={`rail-place-${spot.id}`}
                          className="flex items-center gap-2.5 min-h-[44px] rounded-xl px-2 py-1.5 no-underline transition-colors hover:bg-[var(--surface-subtle)]"
                        >
                          <MapPin size={15} className="shrink-0" style={{ color: "var(--accent-ink)" }} aria-hidden="true" />
                          <span className="min-w-0 flex-1">
                            <span className="block text-[13px] font-semibold truncate" style={{ color: "var(--text-main)" }}>
                              {spot.name}
                            </span>
                            {spot.address && (
                              <span className="block text-[11px] truncate" style={{ color: "var(--text-sub)" }}>
                                {spot.address}
                              </span>
                            )}
                          </span>
                          {spot.score !== null && (
                            <span
                              className="shrink-0 inline-flex items-center gap-0.5 text-xs font-bold tabular-nums"
                              style={{ color: "var(--score-amber)" }}
                            >
                              <Star size={11} fill="currentColor" aria-hidden="true" />
                              {spot.score.toFixed(1)}
                            </span>
                          )}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </AntCard>
            );
          })()}

          <section className="sidebar-section suggestions-section bento-card p-4">
            <h3 className="sidebar-section-title">Suggestions</h3>
            <div className="suggestions-list">
              {people
                .filter(
                  (person) =>
                    person.id &&
                    person.id !== self.id &&
                    !isBlockedRelation(person.id, blocked, relationships),
                )
                .slice(0, 5)
                .map((person) => (
                  <div key={person.id} className="suggestion-row">
                    <Link href={`/profile/${encodeURIComponent(person.id!)}`}>
                      <img
                        className="suggest-avatar"
                        src={assetUrl(person.avatar)}
                        alt={person.name}
                      />
                    </Link>
                    <Link
                      href={`/profile/${encodeURIComponent(person.id!)}`}
                      className="suggest-details"
                    >
                      {person.name.split(" ").map((name, i) => (
                        <span key={i} className={`name-line${i + 1}`}>
                          {name}
                        </span>
                      ))}
                    </Link>
                    <Button
                      variant="ghost"
                      className="follow-action-btn"
                      data-user={person.id}
                      aria-pressed={following.includes(person.id!)}
                      disabled={
                        !!pending ||
                        isBlockedRelation(person.id, blocked, relationships)
                      }
                      onClick={() =>
                        void runAction(person.id!, () => toggleFollow(person.id!))
                      }
                    >
                      {following.includes(person.id!) ? "Following" : "Follow"}
                    </Button>
                  </div>
                ))}
            </div>
            <Link className="see-all-link" href="/friends/suggestions">
              See all
            </Link>
          </section>
        </aside>
      </div>

      {/* Mobile Bottom Navigation (< 1024px) */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 flex items-center justify-around px-2 py-2 border-t backdrop-blur-xl"
        style={{
          backgroundColor: "var(--surface-glass)",
          borderColor: "var(--border-subtle)",
        }}
      >
        {primaryDestinations.slice(0, 5).map(([path, label, Icon]) => {
          const isActive = active === path;
          return (
            <Link
              key={path}
              href={`/${path}`}
              aria-label={label}
              aria-current={isActive ? "page" : undefined}
              className="relative flex flex-col items-center justify-center w-11 h-10 rounded-xl no-underline"
              style={{
                color: isActive ? "var(--accent-ink)" : "var(--text-sub)",
                backgroundColor: isActive ? "var(--accent-soft)" : "transparent",
              }}
            >
              <Icon size={20} strokeWidth={isActive ? 2.25 : 1.85} aria-hidden="true" />
            </Link>
          );
        })}
      </nav>

      <Viewers />
      <ShareFlightOverlay
        flight={shareFlight}
        onComplete={clearShareFlight}
      />
      {toast && (
        <div className="toast-container" role="status">
          <div className="toast">{toast}</div>
        </div>
      )}
    </>
  );
}
