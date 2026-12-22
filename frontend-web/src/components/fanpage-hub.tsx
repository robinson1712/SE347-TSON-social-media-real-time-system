"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowRight,
  BadgeCheck,
  FileCheck2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
} from "lucide-react";
import "@/app/pages/fanpage.css";
import { Button as AntButton, Card as AntCard } from "antd";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  listFanpages,
  listMyFollowedFanpages,
  listMyManagedFanpages,
  listMyVerifications,
} from "@/lib/fanpage-api";
import {
  isSafeMediaUrl,
  mapFanpageError,
  pageInitials as sharedPageInitials,
  type FanpageDto,
  type VerificationDto,
  type VerificationStatus,
} from "@/lib/fanpage-contract";
import {
  DEFAULT_LOCALE,
  resolveLocaleTools,
  translate,
  type CopyKey,
  type Locale,
} from "@/lib/i18n";
import { categoryDisplayName } from "@/lib/place-contract";
import { sanitizeUiError } from "@/lib/ui-error";
import { FanpageCreateDialog } from "./fanpage-create-dialog";
import { SecureImage } from "./secure-media";
import { useSocial } from "./social-provider";
import { useSystemAdminAccess } from "./system-admin-access";

type HubTab = "discover" | "managed" | "followed" | "verifications";

function safeLocale(social: unknown): {
  locale: Locale;
  t: (key: CopyKey, params?: Record<string, string | number>) => string;
} {
  if (typeof resolveLocaleTools === "function") {
    return resolveLocaleTools(
      social as { locale?: unknown; setLocale?: (next: Locale) => void },
    );
  }
  return {
    locale: DEFAULT_LOCALE,
    t: (key, params) =>
      typeof translate === "function"
        ? translate(DEFAULT_LOCALE, key, params)
        : String(key),
  };
}

function sanitizeFanpageHubError(cause: unknown, mapped: string, locale: Locale): string {
  const status =
    typeof cause === "object" && cause !== null && "status" in cause
      ? Number((cause as { status?: unknown }).status)
      : NaN;
  const code =
    typeof cause === "object" && cause !== null && "code" in cause
      ? String((cause as { code?: unknown }).code ?? "")
      : "";
  const isKnownMediaUnavailable = status === 503 && code === "MEDIA_UNAVAILABLE";
  if (isKnownMediaUnavailable && mapped.trim()) {
    return mapped;
  }
  const fallback =
    locale === "en"
      ? "Could not load Fanpages right now. Please try again."
      : "Không thể tải danh sách Fanpage lúc này. Vui lòng thử lại.";
  return sanitizeUiError(
    Number.isFinite(status) ? { status, message: mapped } : mapped || cause,
    fallback,
    locale,
  );
}

function statusLabel(
  status: VerificationStatus,
  t: (key: CopyKey) => string,
): string {
  switch (status) {
    case "APPROVED":
      return t("fanpage.statusApproved");
    case "REJECTED":
      return t("fanpage.statusRejected");
    case "CONFLICT":
      return t("fanpage.statusConflict");
    default:
      return t("fanpage.statusPending");
  }
}

export function FanpageHub() {
  const social = useSocial();
  const { locale, t } = safeLocale(social);
  const { authorized: isSystemAdmin } = useSystemAdminAccess();

  const [activeTab, setActiveTab] = useState<HubTab>("discover");
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [discoverItems, setDiscoverItems] = useState<FanpageDto[]>([]);
  const [managedItems, setManagedItems] = useState<FanpageDto[]>([]);
  const [followedItems, setFollowedItems] = useState<FanpageDto[]>([]);
  const [verifications, setVerifications] = useState<VerificationDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorCause, setErrorCause] = useState<{ cause: unknown } | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      await Promise.resolve();
      if (!alive) return;
      setLoading(true);
      setErrorCause(null);
      try {
        if (activeTab === "discover") {
          const res = await listFanpages({ name: searchQuery || undefined, page: 0, size: 20 });
          if (alive) setDiscoverItems(res.content);
        } else if (activeTab === "managed") {
          const res = await listMyManagedFanpages(0, 20);
          if (alive) setManagedItems(res.content);
        } else if (activeTab === "followed") {
          const res = await listMyFollowedFanpages(0, 20);
          if (alive) setFollowedItems(res.content);
        } else {
          const res = await listMyVerifications(0, 20);
          if (alive) setVerifications(res.content);
        }
      } catch (cause) {
        if (alive) setErrorCause({ cause });
      } finally {
        if (alive) setLoading(false);
      }
    };
    void load();
    return () => {
      alive = false;
    };
  }, [activeTab, searchQuery, reloadTick]);

  const error = errorCause
    ? sanitizeFanpageHubError(
        errorCause.cause,
        mapFanpageError(errorCause.cause, "general", locale),
        locale,
      )
    : "";

  function handleSearchSubmit(event: FormEvent) {
    event.preventDefault();
    setActiveTab("discover");
    setSearchQuery(searchInput.trim());
  }

  const displayedPages =
    activeTab === "discover"
      ? discoverItems
      : activeTab === "managed"
        ? managedItems
        : followedItems;

  const tabs: { id: HubTab; label: string }[] = [
    { id: "discover", label: t("fanpage.tabDiscover") },
    { id: "managed", label: t("fanpage.tabManaged") },
    { id: "followed", label: t("fanpage.tabFollowed") },
    { id: "verifications", label: t("fanpage.tabVerifications") },
  ];

  const fanpageNameById = new Map<string, string>();
  for (const item of [...discoverItems, ...managedItems, ...followedItems]) {
    if (item?.id && item?.name) fanpageNameById.set(item.id, item.name);
  }

  function shortCode(rawId: string): string {
    const clean = rawId.trim();
    return clean.length > 8 ? `#${clean.slice(0, 8)}` : clean;
  }

  function pageInitials(name: string): string {
    if (typeof sharedPageInitials === "function") return sharedPageInitials(name);
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    return (name.trim().slice(0, 2) || "FP").toUpperCase();
  }

  return (
    <div className="flex flex-col gap-5 min-w-0 pb-8">
      <AntCard>
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex flex-col gap-1 min-w-0">
              <p
                className="m-0 text-sm fanpage-wrap"
                style={{ color: "var(--text-sub)" }}
              >
                {t("fanpage.hubSubtitle")}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isSystemAdmin && (
                <Link
                  href="/pages/verifications/admin"
                  data-testid="fanpage-hub-admin-link"
                  className="inline-flex items-center gap-1.5 rounded-full px-3.5 h-9 text-xs font-semibold border no-underline transition-colors hover:border-[var(--border-accent)]"
                  style={{
                    backgroundColor: "var(--surface-subtle)",
                    borderColor: "var(--border-accent)",
                    color: "var(--accent-ink)",
                  }}
                >
                  <ShieldCheck size={14} aria-hidden="true" />
                  <span>{t("fanpage.adminShortcut")}</span>
                </Link>
              )}
              <AntButton
                type="primary"
                shape="round"
                data-testid="fanpage-open-create"
                icon={<Plus size={15} aria-hidden="true" />}
                onClick={() => setCreateOpen(true)}
              >
                {t("fanpage.createButton")}
              </AntButton>
            </div>
          </div>

          <form
            data-form="fanpage-search"
            onSubmit={handleSearchSubmit}
            className="flex flex-wrap sm:flex-nowrap items-center gap-2.5"
          >
            <label htmlFor="fanpage-search-input" className="sr-only">
              {t("fanpage.searchPlaceholder")}
            </label>
            <div className="relative flex-1 min-w-[200px]">
              <Input
                id="fanpage-search-input"
                type="search"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder={t("fanpage.searchPlaceholder")}
                className="fanpage-input h-10 rounded-full px-4"
              />
            </div>
            <Button
              type="submit"
              variant="secondary"
              className="rounded-full h-10 px-4 shrink-0"
            >
              <Search size={14} aria-hidden="true" />
              <span>{t("fanpage.searchSubmit")}</span>
            </Button>
            {searchQuery && (
              <Button
                type="button"
                variant="ghost"
                className="rounded-full h-10 shrink-0"
                onClick={() => {
                  setSearchInput("");
                  setSearchQuery("");
                }}
              >
                {t("fanpage.searchClear")}
              </Button>
            )}
          </form>

          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div
              role="tablist"
              aria-label={t("nav.pages")}
              className="fanpage-tabs"
            >
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  data-tab={tab.id}
                  aria-selected={activeTab === tab.id}
                  className="fanpage-tab-btn"
                  onClick={() => setActiveTab(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </AntCard>

      {error && (
        <div
          role="alert"
          data-testid="fanpage-error-banner"
          className="fanpage-alert fanpage-wrap flex flex-wrap items-center justify-between gap-3"
        >
          <span className="min-w-0 flex-1">{error}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="fanpage-retry-btn"
            aria-busy={loading}
            disabled={loading}
            className="rounded-full h-8 px-3.5 text-xs font-semibold shrink-0"
            onClick={() => setReloadTick((tick) => tick + 1)}
          >
            <RefreshCw
              size={13}
              className={loading ? "animate-spin" : ""}
              aria-hidden="true"
            />
            <span>{t("shell.retry")}</span>
          </Button>
        </div>
      )}

      {loading && (
        <div
          role="status"
          aria-busy="true"
          data-testid="fanpage-loading-skeleton"
          className="grid grid-cols-1 md:grid-cols-2 gap-4 min-w-0"
        >
          <span className="sr-only">{t("fanpage.loading")}</span>
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              aria-hidden="true"
              className="rounded-2xl border overflow-hidden flex flex-col"
              style={{
                backgroundColor: "var(--surface-card)",
                borderColor: "var(--border-subtle)",
              }}
            >
              <Skeleton className="h-20 w-full rounded-none border-0 border-b" />
              <div className="px-4 pb-4 pt-0 flex flex-col gap-3">
                <div className="relative z-10 flex items-end gap-3 -mt-6">
                  <Skeleton className="w-12 h-12 rounded-2xl border-2 shrink-0" />
                  <div className="flex-1 pt-6 flex flex-col gap-2 min-w-0">
                    <Skeleton className="h-4 w-2/3 rounded-full" />
                    <Skeleton className="h-3 w-1/3 rounded-full" />
                  </div>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Skeleton className="h-3 w-full rounded-full" />
                  <Skeleton className="h-3 w-4/5 rounded-full" />
                </div>
                <div
                  className="flex items-center justify-between pt-3 border-t"
                  style={{ borderColor: "var(--border-subtle)" }}
                >
                  <Skeleton className="h-3.5 w-24 rounded-full" />
                  <Skeleton className="h-6 w-20 rounded-full" />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {!loading && (activeTab !== "verifications" ? (
        displayedPages.length === 0 && !loading && !error ? (
          <AntCard>
            <div
              className="py-6 text-center text-sm"
              style={{ color: "var(--text-sub)" }}
            >
              {activeTab === "discover"
                ? t("fanpage.emptyDiscover")
                : activeTab === "managed"
                  ? t("fanpage.emptyManaged")
                  : t("fanpage.emptyFollowed")}
            </div>
          </AntCard>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 min-w-0">
            {displayedPages.map((page) => (
              <AntCard
                key={page.id}
                styles={{ body: { padding: 0 } }}
                className="overflow-hidden transition-colors hover:border-[var(--border-accent)]"
              >
                <article
                  data-testid="fanpage-card"
                  className="flex flex-col justify-between h-full"
                >
                  {/* Mini Cover Strip */}
                  <div
                    className="relative h-20 w-full overflow-hidden border-b"
                    style={{
                      background: "linear-gradient(135deg, var(--surface-tray), var(--accent-soft))",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    {isSafeMediaUrl(page.coverUrl) ? (
                      <SecureImage
                        src={page.coverUrl}
                        alt={page.name}
                        className="w-full h-full object-cover block"
                      />
                    ) : (
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 400 80"
                        preserveAspectRatio="xMidYMid slice"
                        className="absolute inset-0 w-full h-full opacity-30 pointer-events-none"
                      >
                        <path d="M0 62 Q 110 34, 220 52 T 400 28" fill="none" stroke="var(--accent)" strokeWidth="1.2" />
                      </svg>
                    )}
                    <div className="absolute top-2.5 right-3">
                      {page.verified ? (
                        <span
                          data-testid="fanpage-verified-badge"
                          data-status="VERIFIED"
                          className="fanpage-status-pill backdrop-blur-md"
                        >
                          <BadgeCheck size={13} aria-hidden="true" />
                          {t("fanpage.officialBadge")}
                        </span>
                      ) : (
                        <span
                          data-testid="fanpage-unverified-badge"
                          data-status="UNVERIFIED"
                          className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border backdrop-blur-md"
                          style={{
                            backgroundColor: "var(--surface-glass-strong)",
                            borderColor: "var(--border-subtle)",
                            color: "var(--text-sub)",
                          }}
                        >
                          {locale === "en" ? "Unverified" : "Chưa xác minh"}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Body */}
                  <div className="px-4 pb-4 pt-0 flex flex-col justify-between gap-3 flex-1">
                    <div>
                      <div className="relative z-10 flex items-end gap-3 -mt-6 mb-2.5">
                        {isSafeMediaUrl(page.avatarUrl) ? (
                          <SecureImage
                            src={page.avatarUrl}
                            alt={page.name}
                            className="w-12 h-12 rounded-2xl object-cover shrink-0 border-2"
                            style={{ borderColor: "var(--surface-canvas)" }}
                          />
                        ) : (
                          <span
                            className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 font-bold text-sm border-2"
                            style={{
                              backgroundColor: "var(--accent-soft)",
                              borderColor: "var(--surface-canvas)",
                              color: "var(--accent-ink)",
                            }}
                            aria-hidden="true"
                          >
                            {pageInitials(page.name)}
                          </span>
                        )}
                        <div className="min-w-0 pt-6">
                          <Link
                            href={`/pages/${encodeURIComponent(page.id)}`}
                            className="font-editorial text-[16px] font-semibold no-underline fanpage-wrap block leading-snug hover:underline"
                            style={{ color: "var(--text-main)" }}
                          >
                            {page.name}
                          </Link>
                          {page.category && (
                            <span
                              className="inline-block text-xs font-medium mt-0.5"
                              style={{ color: "var(--text-sub)" }}
                            >
                              {typeof categoryDisplayName === "function"
                                ? categoryDisplayName(page.category, locale)
                                : page.category}
                            </span>
                          )}
                        </div>
                      </div>

                      {page.description && (
                        <p
                          className="m-0 text-xs sm:text-[13px] leading-relaxed fanpage-wrap line-clamp-2"
                          style={{ color: "var(--text-sub)" }}
                        >
                          {page.description}
                        </p>
                      )}
                    </div>

                    <div
                      className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t"
                      style={{ borderColor: "var(--border-subtle)" }}
                    >
                      <span
                        className="inline-flex items-center gap-1.5 text-xs font-medium tabular-nums"
                        style={{ color: "var(--text-sub)" }}
                      >
                        <Users size={13} aria-hidden="true" />
                        {t("fanpage.followersCount", { count: page.followerCount })}
                      </span>
                      <Link
                        href={`/pages/${encodeURIComponent(page.id)}`}
                        className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold no-underline transition-colors hover:bg-[var(--surface-tray)]"
                        style={{
                          backgroundColor: "var(--accent-soft)",
                          color: "var(--accent-ink)",
                        }}
                      >
                        <span>{t("fanpage.viewDetail")}</span>
                        <ArrowRight size={12} aria-hidden="true" />
                      </Link>
                    </div>
                  </div>
                </article>
              </AntCard>
            ))}
          </div>
        )
      ) : verifications.length === 0 && !loading && !error ? (
        <AntCard>
          <div
            className="py-6 text-center text-sm"
            style={{ color: "var(--text-sub)" }}
          >
            {t("fanpage.emptyVerifications")}
          </div>
        </AntCard>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 min-w-0">
          {verifications.map((item) => {
            const resolvedName =
              fanpageNameById.get(item.fanpageId) ||
              `${locale === "en" ? "Fanpage" : "Fanpage"} ${shortCode(item.fanpageId)}`;
            return (
              <AntCard key={item.id}>
                <article className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border"
                        style={{
                          backgroundColor: "var(--accent-soft)",
                          borderColor: "var(--border-accent)",
                          color: "var(--accent-ink)",
                        }}
                      >
                        <FileCheck2 size={16} aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <Link
                          href={`/pages/${encodeURIComponent(item.fanpageId)}`}
                          className="text-sm font-semibold no-underline fanpage-wrap block hover:underline"
                          style={{ color: "var(--text-main)" }}
                        >
                          {resolvedName}
                        </Link>
                        <span className="text-xs tabular-nums" style={{ color: "var(--text-sub)" }}>
                          {t("fanpage.verifyCardMeta", {
                            placeId: shortCode(item.placeId),
                            count: item.evidenceMediaIds.length,
                          })}
                        </span>
                      </div>
                    </div>
                    <span
                      className="fanpage-status-pill shrink-0"
                      data-status={item.status}
                    >
                      {statusLabel(item.status, t)}
                    </span>
                  </div>
                  {item.rejectionReason && (
                    <p
                      className="m-0 text-xs fanpage-wrap px-3 py-2 rounded-xl border"
                      style={{
                        color: "var(--danger)",
                        borderColor: "var(--danger)",
                        backgroundColor: "var(--surface-subtle)",
                      }}
                    >
                      {item.rejectionReason}
                    </p>
                  )}
                </article>
              </AntCard>
            );
          })}
        </div>
      ))}

      <FanpageCreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(created) => {
          setDiscoverItems((prev) => [created, ...prev.filter((p) => p.id !== created.id)]);
          setManagedItems((prev) => [created, ...prev.filter((p) => p.id !== created.id)]);
        }}
      />
    </div>
  );
}
