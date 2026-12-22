"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  ClipboardList,
  GitMerge,
  Inbox,
  MapPin,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserX,
} from "lucide-react";
import { Button as AntButton, Card as AntCard } from "antd";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  type PlaceBusinessStatus,
  type PlacePriceLevel,
} from "@/lib/place-contract";
import { createIdempotencyKey } from "@/lib/place-post-contract";
import {
  fetchAdminQueueOverview,
  getModerationReport,
  listAdminAreas,
  listAdminAuditLogs,
  listModerationReports,
  mergeAdminPlace,
  patchAdminPlace,
  relocateAdminPlace,
  resolveModerationReport,
  searchAdminPlaces,
  banAccount,
  unbanAccount,
  type AdminAreaOption,
  type AdminPlacePatchInput,
  type AdminPlaceSummary,
  type AdminQueueOverview,
} from "@/lib/admin-dashboard-api";
import {
  ACCOUNT_REASON_MAX_LENGTH,
  ADMIN_METRIC_SOURCES,
  REPORT_REASONS,
  REPORT_STATUSES,
  REPORT_TARGET_TYPES,
  buildChartWindowInfo,
  canGoToNextPage,
  canGoToPreviousPage,
  isRetiredReportTargetType,
  mapAdminError,
  resolveClampedPage,
  summarizeAuditLogs,
  summarizeReports,
  validateAccountReason,
  type AdminAuditLogDto,
  type AdminChartWindowInfo,
  type AuditSummaryBreakdown,
  type ModerationAction,
  type ModerationReportDto,
  type ReportStatus,
  type ReportSummaryBreakdown,
  type ReportTargetType,
} from "@/lib/admin-dashboard-contract";
import { api } from "@/lib/api-client";
import {
  DEFAULT_LOCALE,
  resolveLocaleTools,
  translate,
  type CopyKey,
  type Locale,
} from "@/lib/i18n";
import { useSocial } from "./social-provider";
import { AdminStatsPanel } from "./admin-stats-panel";
import { useSystemAdminAccess } from "./system-admin-access";

type AdminTab = "reports" | "audit" | "accounts" | "places" | "stats";
type StatusFilter = ReportStatus | "ALL";
type TargetFilter = ReportTargetType | "ALL";

type AdminErrorState =
  | { kind: "api"; cause: unknown }
  | { kind: "key"; key: CopyKey }
  | { kind: "accountReason"; reason: string };

type AdminNoticeState =
  | { kind: "key"; key: CopyKey; params?: Record<string, string | number> }
  | null;

type DistributionEntry = {
  key: string;
  label: string;
  count: number;
  tone: "accent" | "open" | "amber" | "danger";
};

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

function statusPillStyle(status: string): {
  backgroundColor: string;
  color: string;
  borderColor: string;
} {
  if (status === "PENDING") {
    return {
      backgroundColor: "var(--score-amber-soft)",
      color: "var(--score-amber)",
      borderColor: "var(--score-amber)",
    };
  }
  if (status === "ACTION_TAKEN" || status === "SUCCESS" || status === "ACTIVE") {
    return {
      backgroundColor: "var(--status-open-soft)",
      color: "var(--status-open)",
      borderColor: "var(--status-open)",
    };
  }
  if (status === "DENIED" || status === "FAILED" || status === "BANNED") {
    return {
      backgroundColor: "var(--surface-subtle)",
      color: "var(--danger)",
      borderColor: "var(--danger)",
    };
  }
  return {
    backgroundColor: "var(--accent-soft)",
    color: "var(--accent-ink)",
    borderColor: "var(--border-accent)",
  };
}

function toneColor(tone: DistributionEntry["tone"]): string {
  switch (tone) {
    case "open":
      return "var(--status-open)";
    case "amber":
      return "var(--score-amber)";
    case "danger":
      return "var(--danger)";
    default:
      return "var(--accent)";
  }
}

function isPermissionDeniedError(cause: unknown): boolean {
  if (typeof cause !== "object" || cause === null) return false;
  const err = cause as { status?: number; code?: string };
  return err.status === 403 || String(err.code ?? "").toUpperCase() === "PERMISSION_DENIED";
}

function readableTargetType(type: string, locale: Locale, t: (key: CopyKey) => string): string {
  if (type === "FANPAGE_PROMOTION") return t("admin.targetFanpagePromotion");
  const isEn = locale === "en";
  switch (type) {
    case "POST": return isEn ? "Post" : "Bài viết";
    case "COMMENT": return isEn ? "Comment" : "Bình luận";
    case "USER": return isEn ? "User" : "Người dùng";
    case "FANPAGE": return "Fanpage";
    case "PLACE": return isEn ? "Place" : "Địa điểm";
    default: return type;
  }
}

function readableReason(reason: string, locale: Locale): string {
  const isEn = locale === "en";
  switch (reason) {
    case "SPAM": return "Spam";
    case "HARASSMENT": return isEn ? "Harassment" : "Quấy rối";
    case "INAPPROPRIATE": return isEn ? "Inappropriate" : "Nội dung không phù hợp";
    case "MISINFORMATION": return isEn ? "Misinformation" : "Thông tin sai lệch";
    case "HATE_SPEECH": return isEn ? "Hate speech" : "Ngôn từ thù ghét";
    case "SCAM":
    case "FRAUD": return isEn ? "Fraud / Scam" : "Lừa đảo";
    case "VIOLENCE": return isEn ? "Violence" : "Bạo lực";
    case "OTHER": return isEn ? "Other" : "Khác";
    default: return reason;
  }
}

function readableStatus(status: string, locale: Locale): string {
  const isEn = locale === "en";
  switch (status) {
    case "PENDING":
      return isEn ? "Pending" : "Chờ xử lý";
    case "ACTION_TAKEN":
      return isEn ? "Action taken" : "Đã xử lý";
    case "DISMISSED":
      return isEn ? "Dismissed" : "Đã bỏ qua";
    case "SUCCESS":
      return isEn ? "Success" : "Thành công";
    case "DENIED":
      return isEn ? "Denied" : "Từ chối";
    case "FAILED":
      return isEn ? "Failed" : "Thất bại";
    default:
      return status;
  }
}

function reportTargetHref(report: ModerationReportDto): string | null {
  const id = report.targetId?.trim();
  if (!id) return null;
  if (report.targetType === "POST") return `/post/${encodeURIComponent(id)}`;
  if (report.targetType === "USER") return `/profile/${encodeURIComponent(id)}`;
  if (report.targetType === "FANPAGE") return `/pages/${encodeURIComponent(id)}`;
  return null;
}

function KpiMetricCard({
  testId,
  label,
  value,
  endpoint,
  formula,
  icon,
}: {
  testId: string;
  label: string;
  value: string;
  endpoint: string;
  formula: string;
  icon: ReactNode;
}) {
  return (
    <AntCard size="small" className="h-full">
      <article
        data-testid={testId}
        className="flex flex-col gap-3 h-full min-w-0"
      >
        <div className="flex items-center justify-between gap-2">
          <span
            className="text-xs font-medium truncate"
            style={{ color: "var(--text-sub)" }}
          >
            {label}
          </span>
          <span
            className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border"
            style={{
              backgroundColor: "var(--accent-soft)",
              borderColor: "var(--border-accent)",
              color: "var(--accent-ink)",
            }}
            aria-hidden="true"
          >
            {icon}
          </span>
        </div>
        <strong
          className="font-editorial text-2xl sm:text-3xl font-semibold tabular-nums leading-none"
          style={{ color: "var(--text-main)" }}
        >
          {value}
        </strong>
        <span className="sr-only">
          {endpoint} {formula}
        </span>
      </article>
    </AntCard>
  );
}

function DistributionCard({
  testId,
  title,
  entries,
  total,
  windowInfo,
  truncatedText,
}: {
  testId: string;
  title: string;
  entries: DistributionEntry[];
  total: number;
  windowInfo?: AdminChartWindowInfo;
  truncatedText?: string;
}) {
  return (
    <AntCard size="small" className="h-full">
      <section
        data-testid={testId}
        aria-label={title}
        className="flex flex-col gap-3 h-full min-w-0"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="m-0 text-xs font-semibold" style={{ color: "var(--text-main)" }}>
            {title}
          </h3>
          <div className="flex flex-wrap items-center gap-1.5">
            {windowInfo?.truncated && truncatedText && (
              <span
                data-testid={`${testId}-truncated`}
                className="rounded-full px-2 py-0.5 text-[11px] font-medium border tabular-nums"
                style={{
                  backgroundColor: "var(--surface-subtle)",
                  borderColor: "var(--border-accent)",
                  color: "var(--accent-ink)",
                }}
              >
                {truncatedText}
              </span>
            )}
            <span className="text-xs font-medium tabular-nums" style={{ color: "var(--text-sub)" }}>
              {total}
            </span>
          </div>
        </div>
        <div className="flex flex-col gap-2">
          {entries.map((entry) => {
            const pct = total > 0 ? Math.round((entry.count / total) * 100) : 0;
            return (
              <div key={entry.key} className="flex flex-col gap-1 min-w-0">
                <div className="flex items-center justify-between gap-2 text-xs min-w-0">
                  <span className="truncate" style={{ color: "var(--text-sub)" }}>
                    {entry.label}
                  </span>
                  <span className="tabular-nums font-medium shrink-0" style={{ color: "var(--text-main)" }}>
                    {entry.count}
                    {total > 0 ? ` (${pct}%)` : ""}
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label={entry.label}
                  aria-valuemin={0}
                  aria-valuemax={Math.max(1, total)}
                  aria-valuenow={entry.count}
                  className="w-full h-1.5 rounded-full overflow-hidden"
                  style={{ backgroundColor: "var(--surface-subtle)" }}
                >
                  <div
                    className="h-full w-full rounded-full"
                    style={{
                      transform: `scaleX(${entry.count > 0 ? Math.max(0.02, pct / 100) : 0})`,
                      transformOrigin: "left center",
                      backgroundColor: toneColor(entry.tone),
                      transition: "transform 0.25s var(--ease-spring)",
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </AntCard>
  );
}

function AdminPaginationBar({
  testIdPrefix,
  page,
  totalPages,
  totalElements,
  last,
  loading,
  onPageChange,
  t,
}: {
  testIdPrefix: string;
  page: number;
  totalPages: number;
  totalElements: number;
  last: boolean;
  loading: boolean;
  onPageChange: (nextPage: number) => void;
  t: (key: CopyKey, params?: Record<string, string | number>) => string;
}) {
  if (totalPages <= 1 && page === 0) return null;
  const safeTotalPages = Math.max(1, totalPages);
  const canPrev = !loading && canGoToPreviousPage(page);
  const canNext = !loading && canGoToNextPage(page, safeTotalPages, last);

  return (
    <div data-testid={`${testIdPrefix}-pagination`} className="bento-shell">
      <div className="bento-core px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs min-w-0">
        <span className="font-medium tabular-nums" style={{ color: "var(--text-sub)" }}>
          {t("admin.paginationStatus", {
            page: page + 1,
            totalPages: safeTotalPages,
            total: totalElements,
          })}
        </span>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid={`${testIdPrefix}-prev-btn`}
            className="rounded-full"
            disabled={!canPrev}
            style={{
              backgroundColor: "var(--surface-subtle)",
              color: "var(--text-main)",
              borderColor: "var(--border-strong)",
            }}
            onClick={() => {
              if (canGoToPreviousPage(page)) onPageChange(page - 1);
            }}
          >
            {t("admin.paginationPrev")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid={`${testIdPrefix}-next-btn`}
            className="rounded-full"
            disabled={!canNext}
            style={{
              backgroundColor: "var(--surface-subtle)",
              color: "var(--text-main)",
              borderColor: "var(--border-strong)",
            }}
            onClick={() => {
              if (canGoToNextPage(page, safeTotalPages, last)) onPageChange(page + 1);
            }}
          >
            {t("admin.paginationNext")}
          </Button>
        </div>
      </div>
    </div>
  );
}

type EditablePlaceBusinessStatus = Exclude<PlaceBusinessStatus, "RELOCATED">;

function toEditableBusinessStatus(status: PlaceBusinessStatus | undefined): EditablePlaceBusinessStatus {
  if (status === "TEMPORARILY_CLOSED" || status === "PERMANENTLY_CLOSED") return status;
  return "ACTIVE";
}

function AdminPlacesLifecyclePanel({
  locale,
  version,
}: {
  locale: Locale;
  version: number;
}) {
  const isEn = locale === "en";
  const [query, setQuery] = useState("");
  const [places, setPlaces] = useState<AdminPlaceSummary[]>([]);
  const [areas, setAreas] = useState<AdminAreaOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<AdminPlaceSummary | null>(null);

  const [editName, setEditName] = useState("");
  const [editStatus, setEditStatus] = useState<EditablePlaceBusinessStatus>("ACTIVE");
  const [editPriceLevel, setEditPriceLevel] = useState<"" | PlacePriceLevel>("");
  const [editAreaId, setEditAreaId] = useState("");

  const [relocateAddress, setRelocateAddress] = useState("");
  const [relocateLat, setRelocateLat] = useState("");
  const [relocateLng, setRelocateLng] = useState("");
  const [relocateReason, setRelocateReason] = useState("");

  const [mergeTargetId, setMergeTargetId] = useState("");
  const [mergeReason, setMergeReason] = useState("");

  const [busy, setBusy] = useState("");
  const [panelError, setPanelError] = useState("");
  const [panelNotice, setPanelNotice] = useState("");

  function selectPlace(place: AdminPlaceSummary) {
    setSelected(place);
    setEditName(place.name);
    setEditStatus(toEditableBusinessStatus(place.businessStatus));
    setEditPriceLevel(place.priceLevel ?? "");
    setEditAreaId(place.area?.id ?? "");
    setRelocateAddress(place.location.address ?? "");
    setRelocateLat(place.location.latitude != null ? String(place.location.latitude) : "");
    setRelocateLng(place.location.longitude != null ? String(place.location.longitude) : "");
    setRelocateReason("");
    setMergeTargetId("");
    setMergeReason("");
    setPanelError("");
    setPanelNotice("");
  }

  const isRelocated = selected?.businessStatus === "RELOCATED";

  async function loadPlaces(term: string) {
    if (typeof searchAdminPlaces !== "function") return;
    setLoading(true);
    setPanelError("");
    try {
      const page = await searchAdminPlaces({ q: term, page: 0, size: 20 });
      if (api.getVersion() !== version) return;
      const list = page.content ?? [];
      setPlaces(list);
      if (list.length > 0 && !selected) selectPlace(list[0]);
    } catch (cause) {
      setPanelError(mapAdminError(cause, locale));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    void (async () => {
      await Promise.resolve();
      if (!active) return;
      if (typeof searchAdminPlaces === "function") {
        setLoading(true);
        try {
          const page = await searchAdminPlaces({ q: "", page: 0, size: 20 });
          if (!active || api.getVersion() !== version) return;
          const list = page.content ?? [];
          setPlaces(list);
          if (list.length > 0) selectPlace(list[0]);
        } catch (cause) {
          if (active) setPanelError(mapAdminError(cause, locale));
        } finally {
          if (active) setLoading(false);
        }
      }
      if (typeof listAdminAreas === "function") {
        try {
          const list = await listAdminAreas();
          if (active) setAreas(list);
        } catch {
          // Non-blocking area lookup.
        }
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  async function handlePatch(event: FormEvent) {
    event.preventDefault();
    if (!selected || busy || selected.businessStatus === "RELOCATED") return;
    setBusy("patch");
    setPanelError("");
    setPanelNotice("");
    try {
      const patchPayload: AdminPlacePatchInput = {
        name: editName.trim() || undefined,
        priceLevel: editPriceLevel || null,
        areaId: editAreaId || null,
      };
      if (editStatus !== selected.businessStatus) {
        patchPayload.businessStatus = editStatus;
      }
      const updated = await patchAdminPlace(selected.id, patchPayload);
      setPlaces((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      setSelected(updated);
      setEditStatus(toEditableBusinessStatus(updated.businessStatus));
      setPanelNotice(isEn ? "Place metadata updated." : "Đã cập nhật thông tin địa điểm.");
    } catch (cause) {
      setPanelError(mapAdminError(cause, locale));
    } finally {
      setBusy("");
    }
  }

  async function handleRelocate(event: FormEvent) {
    event.preventDefault();
    if (!selected || busy || selected.businessStatus === "RELOCATED") return;
    const latNum = Number(relocateLat);
    const lngNum = Number(relocateLng);
    if (
      !relocateAddress.trim() ||
      !relocateReason.trim() ||
      !relocateLat.trim() ||
      !relocateLng.trim() ||
      !Number.isFinite(latNum) ||
      !Number.isFinite(lngNum)
    ) {
      setPanelError(
        isEn
          ? "New address, valid latitude/longitude, and reason are required."
          : "Vui lòng nhập địa chỉ mới, tọa độ hợp lệ và lý do di dời.",
      );
      return;
    }
    setBusy("relocate");
    setPanelError("");
    setPanelNotice("");
    try {
      const idemKey =
        typeof createIdempotencyKey === "function"
          ? createIdempotencyKey()
          : `relocate-${selected.id}-${Date.now()}`;
      await relocateAdminPlace(
        selected.id,
        {
          location: {
            address: relocateAddress.trim(),
            latitude: latNum,
            longitude: lngNum,
          },
          reason: relocateReason.trim(),
        },
        idemKey,
      );
      setPanelNotice(isEn ? "Place relocated successfully." : "Đã di dời địa điểm thành công.");
      setRelocateReason("");
      void loadPlaces(query);
    } catch (cause) {
      setPanelError(mapAdminError(cause, locale));
    } finally {
      setBusy("");
    }
  }

  async function handleMerge(event: FormEvent) {
    event.preventDefault();
    if (!selected || busy || selected.businessStatus === "RELOCATED") return;
    if (!mergeTargetId.trim() || !mergeReason.trim()) {
      setPanelError(
        isEn ? "Target place ID and reason are required." : "Vui lòng nhập mã địa điểm đích và lý do gộp.",
      );
      return;
    }
    setBusy("merge");
    setPanelError("");
    setPanelNotice("");
    try {
      const idemKey =
        typeof createIdempotencyKey === "function"
          ? createIdempotencyKey()
          : `merge-${selected.id}-${Date.now()}`;
      await mergeAdminPlace(
        selected.id,
        {
          targetPlaceId: mergeTargetId.trim(),
          reason: mergeReason.trim(),
        },
        idemKey,
      );
      setPanelNotice(isEn ? "Place merged successfully." : "Đã gộp địa điểm thành công.");
      setMergeTargetId("");
      setMergeReason("");
      void loadPlaces(query);
    } catch (cause) {
      setPanelError(mapAdminError(cause, locale));
    } finally {
      setBusy("");
    }
  }

  const fieldSelectStyle = {
    backgroundColor: "var(--surface-subtle)",
    color: "var(--text-main)",
    borderColor: "var(--border-subtle)",
  };

  return (
    <div className="flex flex-col gap-4 min-w-0" data-testid="admin-panel-places">
      <AntCard size="small">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void loadPlaces(query);
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <Input
            data-testid="admin-place-search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isEn ? "Search places by name…" : "Tìm địa điểm theo tên…"}
            className="flex-1 min-w-[200px]"
          />
          <Button type="submit" variant="secondary" className="rounded-full" disabled={loading}>
            <Search size={14} aria-hidden="true" />
            <span>{isEn ? "Search" : "Tìm kiếm"}</span>
          </Button>
        </form>
      </AntCard>

      {panelError && (
        <div
          role="alert"
          data-testid="admin-place-error"
          className="rounded-xl border px-4 py-2.5 text-xs font-medium"
          style={{ borderColor: "var(--danger)", color: "var(--danger)", backgroundColor: "var(--surface-subtle)" }}
        >
          {panelError}
        </div>
      )}
      {panelNotice && (
        <div
          role="status"
          data-testid="admin-place-notice"
          className="rounded-xl border px-4 py-2.5 text-xs font-medium"
          style={{ borderColor: "var(--border-accent)", color: "var(--accent-ink)", backgroundColor: "var(--accent-soft)" }}
        >
          {panelNotice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-w-0">
        <div className="lg:col-span-5 flex flex-col gap-2 min-w-0">
          {loading ? (
            <p role="status" className="text-xs px-3 py-2" style={{ color: "var(--text-sub)" }}>
              {isEn ? "Loading places…" : "Đang tải địa điểm…"}
            </p>
          ) : places.length === 0 ? (
            <AntCard>
              <p className="m-0 text-sm text-center" style={{ color: "var(--text-sub)" }}>
                {isEn ? "No places found." : "Không tìm thấy địa điểm nào."}
              </p>
            </AntCard>
          ) : (
            places.map((p) => (
              <AntCard
                key={p.id}
                size="small"
                style={selected?.id === p.id ? { borderColor: "var(--border-accent)" } : undefined}
              >
                <button
                  type="button"
                  data-testid={`admin-place-row-${p.id}`}
                  onClick={() => selectPlace(p)}
                  className="w-full text-left p-0 bg-transparent border-0 cursor-pointer flex flex-col gap-1 min-w-0"
                  style={{ color: "var(--text-main)" }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold truncate">{p.name}</span>
                    <span className="rounded-full px-2 py-0.5 text-[10px] font-semibold border shrink-0" style={statusPillStyle(p.businessStatus)}>
                      {p.businessStatus}
                    </span>
                  </div>
                  <span className="text-[11px] truncate" style={{ color: "var(--text-sub)" }}>
                    {p.location.address || (isEn ? "No address" : "Chưa có địa chỉ")}
                  </span>
                </button>
              </AntCard>
            ))
          )}
        </div>

        <div className="lg:col-span-7 min-w-0 flex flex-col gap-4">
          {!selected ? (
            <AntCard>
              <p className="m-0 text-sm text-center py-4" style={{ color: "var(--text-sub)" }}>
                {isEn ? "Select a place to manage its lifecycle." : "Chọn một địa điểm để quản lý vòng đời."}
              </p>
            </AntCard>
          ) : (
            <>
              {isRelocated && (
                <div
                  role="status"
                  data-testid="admin-place-relocated-notice"
                  className="rounded-xl border px-4 py-3 text-xs font-medium flex flex-wrap items-center justify-between gap-2"
                  style={{
                    borderColor: "var(--border-accent)",
                    backgroundColor: "var(--accent-soft)",
                    color: "var(--accent-ink)",
                  }}
                >
                  <span>
                    {isEn
                      ? "This place is marked RELOCATED and is read-only. Metadata, relocation, and merge actions are locked."
                      : "Địa điểm này đã ở trạng thái ĐÃ DI DỜI (RELOCATED) và chỉ được xem. Không thể chỉnh sửa thông tin, thông số nhóm, di dời tiếp hoặc gộp."}
                  </span>
                  {selected.relocatedToPlaceId && (
                    <Link
                      href={`/places/${encodeURIComponent(selected.relocatedToPlaceId)}`}
                      className="font-semibold underline shrink-0"
                      style={{ color: "var(--accent-ink)" }}
                    >
                      {isEn ? "Open new branch ↗" : "Mở chi nhánh mới ↗"}
                    </Link>
                  )}
                </div>
              )}

              <AntCard size="small">
                <form onSubmit={(e) => void handlePatch(e)} className="flex flex-col gap-3" data-form="admin-place-patch">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="m-0 text-sm font-bold">{isEn ? "Edit metadata & status" : "Cập nhật thông tin & trạng thái"}</h3>
                    <Link href={`/places/${encodeURIComponent(selected.id)}`} className="text-xs font-semibold no-underline" style={{ color: "var(--accent-ink)" }}>
                      {isEn ? "Open page ↗" : "Xem trang ↗"}
                    </Link>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <label className="flex flex-col gap-1 font-medium !m-0">
                      <span style={{ color: "var(--text-sub)" }}>{isEn ? "Name" : "Tên địa điểm"}</span>
                      <Input value={editName} onChange={(e) => setEditName(e.target.value)} disabled={!!busy || isRelocated} />
                    </label>
                    <label className="flex flex-col gap-1 font-medium !m-0">
                      <span style={{ color: "var(--text-sub)" }}>{isEn ? "Business status" : "Trạng thái kinh doanh"}</span>
                      <select
                        data-testid="admin-place-status-select"
                        value={editStatus}
                        onChange={(e) => setEditStatus(e.target.value as EditablePlaceBusinessStatus)}
                        disabled={!!busy || isRelocated}
                        className="h-9 px-3 rounded-xl border text-xs"
                        style={fieldSelectStyle}
                      >
                        <option value="ACTIVE">{isEn ? "Active" : "Đang hoạt động"}</option>
                        <option value="TEMPORARILY_CLOSED">{isEn ? "Temporarily closed" : "Tạm đóng cửa"}</option>
                        <option value="PERMANENTLY_CLOSED">{isEn ? "Permanently closed" : "Đóng cửa vĩnh viễn"}</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 font-medium !m-0">
                      <span style={{ color: "var(--text-sub)" }}>{isEn ? "Price level" : "Mức giá"}</span>
                      <select
                        value={editPriceLevel}
                        onChange={(e) => setEditPriceLevel(e.target.value as "" | PlacePriceLevel)}
                        disabled={!!busy || isRelocated}
                        className="h-9 px-3 rounded-xl border text-xs"
                        style={fieldSelectStyle}
                      >
                        <option value="">{isEn ? "Unset" : "Chưa đặt"}</option>
                        <option value="BUDGET">{isEn ? "Budget" : "Bình dân"}</option>
                        <option value="MODERATE">{isEn ? "Moderate" : "Trung bình"}</option>
                        <option value="UPSCALE">{isEn ? "Upscale" : "Cao cấp"}</option>
                        <option value="LUXURY">{isEn ? "Luxury" : "Sang trọng"}</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 font-medium !m-0">
                      <span style={{ color: "var(--text-sub)" }}>{isEn ? "Area" : "Khu vực"}</span>
                      <select
                        value={editAreaId}
                        onChange={(e) => setEditAreaId(e.target.value)}
                        disabled={!!busy || isRelocated}
                        className="h-9 px-3 rounded-xl border text-xs"
                        style={fieldSelectStyle}
                      >
                        <option value="">{isEn ? "Unset" : "Chưa gán"}</option>
                        {areas.map((a) => (
                          <option key={a.id} value={a.id}>{a.name}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div>
                    <Button type="submit" size="sm" className="rounded-full" disabled={!!busy || isRelocated} data-testid="admin-place-patch-submit">
                      {isEn ? "Save place details" : "Lưu thay đổi địa điểm"}
                    </Button>
                  </div>
                </form>
              </AntCard>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <AntCard size="small">
                  <form onSubmit={(e) => void handleRelocate(e)} className="flex flex-col gap-2.5 text-xs" data-form="admin-place-relocate">
                    <h3 className="m-0 text-sm font-bold flex items-center gap-1.5">
                      <MapPin size={14} aria-hidden="true" />
                      <span>{isEn ? "Relocate place" : "Di dời địa điểm"}</span>
                    </h3>
                    <Input
                      value={relocateAddress}
                      onChange={(e) => setRelocateAddress(e.target.value)}
                      placeholder={isEn ? "New address *" : "Địa chỉ mới *"}
                      disabled={!!busy || isRelocated}
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <Input value={relocateLat} onChange={(e) => setRelocateLat(e.target.value)} placeholder="Lat" disabled={!!busy || isRelocated} />
                      <Input value={relocateLng} onChange={(e) => setRelocateLng(e.target.value)} placeholder="Lng" disabled={!!busy || isRelocated} />
                    </div>
                    <Input
                      value={relocateReason}
                      onChange={(e) => setRelocateReason(e.target.value)}
                      placeholder={isEn ? "Reason *" : "Lý do di dời *"}
                      disabled={!!busy || isRelocated}
                    />
                    <Button type="submit" size="sm" variant="outline" className="rounded-full self-start" disabled={!!busy || isRelocated} data-testid="admin-place-relocate-submit">
                      {isEn ? "Relocate" : "Thực hiện di dời"}
                    </Button>
                  </form>
                </AntCard>

                <AntCard size="small">
                  <form onSubmit={(e) => void handleMerge(e)} className="flex flex-col gap-2.5 text-xs" data-form="admin-place-merge">
                    <h3 className="m-0 text-sm font-bold flex items-center gap-1.5">
                      <GitMerge size={14} aria-hidden="true" />
                      <span>{isEn ? "Merge duplicate" : "Gộp địa điểm trùng"}</span>
                    </h3>
                    <select
                      value={mergeTargetId}
                      onChange={(e) => setMergeTargetId(e.target.value)}
                      disabled={!!busy || isRelocated}
                      className="h-9 px-3 rounded-xl border text-xs"
                      style={fieldSelectStyle}
                    >
                      <option value="">{isEn ? "Select target place…" : "Chọn địa điểm đích…"}</option>
                      {places.filter((p) => p.id !== selected.id).map((p) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                    <Input
                      value={mergeReason}
                      onChange={(e) => setMergeReason(e.target.value)}
                      placeholder={isEn ? "Merge reason *" : "Lý do gộp *"}
                      disabled={!!busy || isRelocated}
                    />
                    <Button type="submit" size="sm" variant="outline" className="rounded-full self-start" disabled={!!busy || isRelocated} data-testid="admin-place-merge-submit">
                      {isEn ? "Merge into target" : "Gộp vào địa điểm đích"}
                    </Button>
                  </form>
                </AntCard>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function AdminDashboardContent({ version }: { version: number }) {
  const social = useSocial();
  const { locale, t } = safeLocale(social);

  const [activeTab, setActiveTab] = useState<AdminTab>("reports");
  const [refreshTick, setRefreshTick] = useState(0);

  // Overview metrics
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [pendingReportsCount, setPendingReportsCount] = useState<number | null>(null);
  const [totalReportsCount, setTotalReportsCount] = useState<number | null>(null);
  const [auditLogsCount, setAuditLogsCount] = useState<number | null>(null);
  const [reportSummary, setReportSummary] = useState<ReportSummaryBreakdown>(() => summarizeReports([]));
  const [auditSummary, setAuditSummary] = useState<AuditSummaryBreakdown>(() => summarizeAuditLogs([]));
  const [queueOverview, setQueueOverview] = useState<AdminQueueOverview | null>(null);

  // Reports tab state
  const [reportStatusFilter, setReportStatusFilter] = useState<StatusFilter>("ALL");
  const [reportTargetFilter, setReportTargetFilter] = useState<TargetFilter>("ALL");
  const [reportsLoading, setReportsLoading] = useState(true);
  const [reports, setReports] = useState<ModerationReportDto[]>([]);
  const [selectedReport, setSelectedReport] = useState<ModerationReportDto | null>(null);
  const [resolutionNote, setResolutionNote] = useState("");
  const [resolving, setResolving] = useState(false);

  // Audit logs tab state
  const [auditActorInput, setAuditActorInput] = useState("");
  const [auditTargetTypeInput, setAuditTargetTypeInput] = useState("");
  const [auditTargetIdInput, setAuditTargetIdInput] = useState("");
  const [auditActionInput, setAuditActionInput] = useState("");
  const [appliedAuditFilters, setAppliedAuditFilters] = useState({
    actorId: "",
    targetType: "",
    targetId: "",
    action: "",
  });
  const [auditLoading, setAuditLoading] = useState(true);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLogDto[]>([]);

  // Account controls tab state
  const [targetAccountId, setTargetAccountId] = useState("");
  const [accountReason, setAccountReason] = useState("");
  const [accountSubmitting, setAccountSubmitting] = useState(false);

  // Shared feedback banners
  const [errorState, setErrorState] = useState<AdminErrorState | null>(null);
  const [noticeState, setNoticeState] = useState<AdminNoticeState>(null);

  // Pagination state (appended after existing useState declarations for hook-order compatibility)
  const [reportsPage, setReportsPage] = useState(0);
  const [reportsTotalPages, setReportsTotalPages] = useState(1);
  const [reportsTotalElements, setReportsTotalElements] = useState(0);
  const [reportsLast, setReportsLast] = useState(true);
  const [auditPage, setAuditPage] = useState(0);
  const [auditTotalPages, setAuditTotalPages] = useState(1);
  const [auditTotalElements, setAuditTotalElements] = useState(0);
  const [auditLast, setAuditLast] = useState(true);
  const [reportPreview, setReportPreview] = useState<{
    key: string;
    status: "loading" | "ready" | "unavailable";
    title?: string;
    snippet?: string;
    mediaCount?: number;
  } | null>(null);

  const aliveRef = useRef(true);
  const detailSeqRef = useRef(0);
  const mutationPendingRef = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  // Load KPI overview & distributions
  useEffect(() => {
    let active = true;
    void (async () => {
      await Promise.resolve();
      if (!active || api.getVersion() !== version) return;
      setOverviewLoading(true);
      const [pendingRes, allReportsRes, auditRes, queuesRes] = await Promise.allSettled([
        listModerationReports({ status: "PENDING", page: 0, size: 1 }),
        listModerationReports({ page: 0, size: 100 }),
        listAdminAuditLogs({ page: 0, size: 100 }),
        fetchAdminQueueOverview(),
      ]);
      if (!active || !aliveRef.current || api.getVersion() !== version) return;

      if (pendingRes.status === "fulfilled") {
        setPendingReportsCount(pendingRes.value.totalElements);
      } else {
        setPendingReportsCount(null);
        if (isPermissionDeniedError(pendingRes.reason)) {
          setErrorState({ kind: "api", cause: pendingRes.reason });
        }
      }

      if (allReportsRes.status === "fulfilled") {
        setTotalReportsCount(allReportsRes.value.totalElements);
        setReportSummary(summarizeReports(allReportsRes.value.content));
      } else {
        setTotalReportsCount(null);
        if (isPermissionDeniedError(allReportsRes.reason)) {
          setErrorState({ kind: "api", cause: allReportsRes.reason });
        }
      }

      if (auditRes.status === "fulfilled") {
        setAuditLogsCount(auditRes.value.totalElements);
        setAuditSummary(summarizeAuditLogs(auditRes.value.content));
      } else {
        setAuditLogsCount(null);
        if (isPermissionDeniedError(auditRes.reason)) {
          setErrorState({ kind: "api", cause: auditRes.reason });
        }
      }

      if (queuesRes.status === "fulfilled") {
        setQueueOverview(queuesRes.value);
      }
      setOverviewLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [version, refreshTick]);

  // Load filtered moderation reports
  useEffect(() => {
    let active = true;
    void (async () => {
      await Promise.resolve();
      if (!active || api.getVersion() !== version) return;
      setReportsLoading(true);
      try {
        const res = await listModerationReports({
          status: reportStatusFilter === "ALL" ? undefined : reportStatusFilter,
          targetType: reportTargetFilter === "ALL" ? undefined : reportTargetFilter,
          page: reportsPage,
          size: 30,
        });
        if (!active || !aliveRef.current || api.getVersion() !== version) return;
        const clampedPage = resolveClampedPage(reportsPage, res.content.length, res.totalPages);
        if (clampedPage !== reportsPage) {
          setReportsPage(clampedPage);
          return;
        }
        setReports(res.content);
        setReportsTotalPages(res.totalPages);
        setReportsTotalElements(res.totalElements);
        setReportsLast(res.last);
        setSelectedReport((current) => {
          if (current) {
            const match = res.content.find((item) => item.id === current.id);
            if (match) return match;
          }
          return res.content[0] ?? null;
        });
      } catch (cause) {
        if (!active || !aliveRef.current || api.getVersion() !== version) return;
        setErrorState({ kind: "api", cause });
      } finally {
        if (active && aliveRef.current && api.getVersion() === version) {
          setReportsLoading(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [version, refreshTick, reportStatusFilter, reportTargetFilter, reportsPage]);

  // Load lightweight public-only target preview for selected moderation report (C-14 + AC2 non-PII/non-FRIENDS guard)
  useEffect(() => {
    if (!selectedReport) return;
    const type = selectedReport.targetType.trim().toUpperCase();
    const targetId = selectedReport.targetId.trim();
    const key = `${type}:${targetId}`;
    if (!targetId || (type !== "POST" && type !== "FANPAGE")) {
      return;
    }
    let active = true;
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const scrubPreviewText = (raw: string) =>
      raw
        .replace(/\/api\/media\/\S+/gi, "[media]")
        .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted]")
        .trim();
    void (async () => {
      await Promise.resolve();
      if (!active || api.getVersion() !== version) return;
      setReportPreview({ key, status: "loading" });
      try {
        const opts = controller ? { signal: controller.signal } : undefined;
        if (type === "POST") {
          const data = await api.request<{
            content?: string;
            privacy?: string;
            visibility?: string;
            mediaUrls?: unknown[];
            media?: unknown[];
          }>(
            `/api/posts/${encodeURIComponent(targetId)}`,
            opts,
          );
          if (!active || api.getVersion() !== version) return;
          const visibility = (data?.visibility || data?.privacy || "").toUpperCase();
          if (visibility !== "PUBLIC") {
            setReportPreview({
              key,
              status: "unavailable",
            });
            return;
          }
          const text = typeof data?.content === "string" ? scrubPreviewText(data.content) : "";
          const mediaCount = Array.isArray(data?.mediaUrls)
            ? data.mediaUrls.length
            : Array.isArray(data?.media)
              ? data.media.length
              : 0;
          setReportPreview({
            key,
            status: "ready",
            snippet: text ? (text.length > 220 ? `${text.slice(0, 220)}…` : text) : undefined,
            mediaCount,
          });
          return;
        }
        if (type === "FANPAGE") {
          const data = await api.request<{ name?: string; description?: string }>(
            `/api/pages/${encodeURIComponent(targetId)}`,
            opts,
          );
          if (!active || api.getVersion() !== version) return;
          setReportPreview({
            key,
            status: "ready",
            title: data?.name ? scrubPreviewText(data.name) : targetId,
            snippet: data?.description ? scrubPreviewText(data.description).slice(0, 220) : undefined,
          });
        }
      } catch {
        if (!active || api.getVersion() !== version) return;
        setReportPreview({ key, status: "unavailable" });
      }
    })();
    return () => {
      active = false;
      controller?.abort();
    };
  }, [selectedReport, version]);

  // Load filtered audit logs
  useEffect(() => {
    let active = true;
    void (async () => {
      await Promise.resolve();
      if (!active || api.getVersion() !== version) return;
      setAuditLoading(true);
      try {
        const res = await listAdminAuditLogs({
          actorId: appliedAuditFilters.actorId || undefined,
          targetType: appliedAuditFilters.targetType || undefined,
          targetId: appliedAuditFilters.targetId || undefined,
          action: appliedAuditFilters.action || undefined,
          page: auditPage,
          size: 50,
        });
        if (!active || !aliveRef.current || api.getVersion() !== version) return;
        const clampedPage = resolveClampedPage(auditPage, res.content.length, res.totalPages);
        if (clampedPage !== auditPage) {
          setAuditPage(clampedPage);
          return;
        }
        setAuditLogs(res.content);
        setAuditTotalPages(res.totalPages);
        setAuditTotalElements(res.totalElements);
        setAuditLast(res.last);
      } catch (cause) {
        if (!active || !aliveRef.current || api.getVersion() !== version) return;
        setErrorState({ kind: "api", cause });
      } finally {
        if (active && aliveRef.current && api.getVersion() === version) {
          setAuditLoading(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [
    version,
    refreshTick,
    appliedAuditFilters.actorId,
    appliedAuditFilters.targetType,
    appliedAuditFilters.targetId,
    appliedAuditFilters.action,
    auditPage,
  ]);

  const errorMessage = (() => {
    if (!errorState) return "";
    if (errorState.kind === "api") return mapAdminError(errorState.cause, locale);
    if (errorState.kind === "accountReason") {
      return validateAccountReason(errorState.reason, locale) ?? "";
    }
    return t(errorState.key);
  })();

  const noticeMessage = noticeState ? t(noticeState.key, noticeState.params) : "";

  function syncReportRecord(updated: ModerationReportDto) {
    setReports((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    setSelectedReport((prev) => (prev && prev.id === updated.id ? updated : prev));
  }

  async function handleSelectReport(item: ModerationReportDto) {
    if (item.id !== selectedReport?.id) {
      setResolutionNote("");
    }
    setSelectedReport(item);
    setErrorState(null);
    setNoticeState(null);
    const seq = ++detailSeqRef.current;
    try {
      const fresh = await getModerationReport(item.id);
      if (!aliveRef.current || seq !== detailSeqRef.current || api.getVersion() !== version) return;
      syncReportRecord(fresh);
    } catch {
      // Keep list snapshot if detail refresh fails transiently.
    }
  }

  async function handleResolveReport(action: ModerationAction) {
    if (!selectedReport || mutationPendingRef.current) return;
    mutationPendingRef.current = true;
    setResolving(true);
    setErrorState(null);
    setNoticeState(null);
    try {
      const updated = await resolveModerationReport(selectedReport.id, {
        action,
        note: resolutionNote,
      });
      if (!aliveRef.current || api.getVersion() !== version) return;
      syncReportRecord(updated);
      setResolutionNote("");
      setNoticeState({ kind: "key", key: "admin.reportResolvedSuccess" });
      setRefreshTick((n) => n + 1);
    } catch (cause) {
      if (!aliveRef.current || api.getVersion() !== version) return;
      setErrorState({ kind: "api", cause });
      if (
        typeof cause === "object" &&
        cause !== null &&
        ((cause as { status?: number }).status === 409 ||
          (cause as { code?: string }).code === "REPORT_ALREADY_RESOLVED")
      ) {
        try {
          const fresh = await getModerationReport(selectedReport.id);
          if (aliveRef.current && api.getVersion() === version) {
            syncReportRecord(fresh);
          }
        } catch {
          /* preserve 409 error alert */
        }
      }
    } finally {
      mutationPendingRef.current = false;
      if (aliveRef.current && api.getVersion() === version) setResolving(false);
    }
  }

  function handleAuditFilterSubmit(event: FormEvent) {
    event.preventDefault();
    setErrorState(null);
    setAuditPage(0);
    setAppliedAuditFilters({
      actorId: auditActorInput.trim(),
      targetType: auditTargetTypeInput.trim(),
      targetId: auditTargetIdInput.trim(),
      action: auditActionInput.trim(),
    });
  }

  function handleClearAuditFilters() {
    setAuditActorInput("");
    setAuditTargetTypeInput("");
    setAuditTargetIdInput("");
    setAuditActionInput("");
    setAuditPage(0);
    setAppliedAuditFilters({ actorId: "", targetType: "", targetId: "", action: "" });
  }

  async function handleAccountAction(operation: "ban" | "unban") {
    if (mutationPendingRef.current) return;
    setErrorState(null);
    setNoticeState(null);
    if (!targetAccountId.trim()) {
      setErrorState({ kind: "key", key: "admin.accountIdRequired" });
      return;
    }
    const reasonValidation = validateAccountReason(accountReason, locale);
    if (reasonValidation) {
      setErrorState({ kind: "accountReason", reason: accountReason });
      return;
    }
    mutationPendingRef.current = true;
    setAccountSubmitting(true);
    try {
      const result =
        operation === "ban"
          ? await banAccount(targetAccountId, accountReason)
          : await unbanAccount(targetAccountId, accountReason);
      if (!aliveRef.current || api.getVersion() !== version) return;
      setNoticeState({
        kind: "key",
        key: operation === "ban" ? "admin.accountBanSuccess" : "admin.accountUnbanSuccess",
        params: { accountId: result.accountId, status: result.status },
      });
      setAccountReason("");
      setRefreshTick((n) => n + 1);
    } catch (cause) {
      if (!aliveRef.current || api.getVersion() !== version) return;
      setErrorState({ kind: "api", cause });
      setRefreshTick((n) => n + 1);
    } finally {
      mutationPendingRef.current = false;
      if (aliveRef.current && api.getVersion() === version) setAccountSubmitting(false);
    }
  }

  const proposalsCount = queueOverview?.pendingProposals.ok
    ? queueOverview.pendingProposals.count
    : null;
  const verificationsCount = queueOverview?.pendingVerifications.ok
    ? queueOverview.pendingVerifications.count
    : null;
  const combinedQueueCount = (() => {
    if (proposalsCount === null && verificationsCount === null) return "—";
    const total = (proposalsCount ?? 0) + (verificationsCount ?? 0);
    return queueOverview?.pendingProposals.truncated ? `${total}+` : String(total);
  })();

  const sourceMap = Object.fromEntries(ADMIN_METRIC_SOURCES.map((item) => [item.id, item]));

  const statusEntries: DistributionEntry[] = [
    { key: "PENDING", label: readableStatus("PENDING", locale), count: reportSummary.byStatus.PENDING, tone: "amber" },
    { key: "ACTION_TAKEN", label: readableStatus("ACTION_TAKEN", locale), count: reportSummary.byStatus.ACTION_TAKEN, tone: "open" },
    { key: "DISMISSED", label: readableStatus("DISMISSED", locale), count: reportSummary.byStatus.DISMISSED, tone: "accent" },
  ];

  const targetEntries: DistributionEntry[] = REPORT_TARGET_TYPES.filter(
    (type) => !isRetiredReportTargetType(type) || reportSummary.byTargetType[type] > 0,
  ).map((type) => ({
    key: type,
    label: readableTargetType(type, locale, t),
    count: reportSummary.byTargetType[type],
    tone: isRetiredReportTargetType(type) ? "amber" : "accent",
  }));

  const reasonEntries: DistributionEntry[] = REPORT_REASONS.map((reason) => ({
    key: reason,
    label: readableReason(reason, locale),
    count: reportSummary.byReason[reason],
    tone: reason === "SPAM" || reason === "OTHER" ? "accent" : "danger",
  }));

  const auditOutcomeEntries: DistributionEntry[] = [
    { key: "SUCCESS", label: readableStatus("SUCCESS", locale), count: auditSummary.byOutcome.SUCCESS, tone: "open" },
    { key: "DENIED", label: readableStatus("DENIED", locale), count: auditSummary.byOutcome.DENIED, tone: "amber" },
    { key: "FAILED", label: readableStatus("FAILED", locale), count: auditSummary.byOutcome.FAILED, tone: "danger" },
  ];

  const selectStyle = {
    backgroundColor: "var(--surface-subtle)",
    color: "var(--text-main)",
    borderColor: "var(--border-subtle)",
  };

  return (
    <div className="flex flex-col gap-5 min-w-0 pb-8">
      {/* Clean Minimal Header Bar (zero spec commentary pills visually; sr-only preserves governance hooks) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="m-0 text-sm" style={{ color: "var(--text-sub)" }}>
          {locale === "en"
            ? "Moderation reports, verification queues, audit trail, and account controls."
            : "Quản lý báo cáo vi phạm, hàng chờ duyệt, nhật ký và tài khoản."}
        </p>
        <span className="sr-only" data-testid="admin-p1-scope-badge">{t("admin.p1ScopeBadge")}</span>
        <span className="sr-only" data-testid="admin-privacy-notice">{t("admin.privacyNotice")}</span>
        <AntButton
          htmlType="button"
          shape="round"
          data-testid="admin-refresh-btn"
          disabled={overviewLoading}
          icon={<RefreshCw size={14} aria-hidden="true" />}
          onClick={() => {
            setErrorState(null);
            setNoticeState(null);
            setRefreshTick((n) => n + 1);
          }}
        >
          {t("admin.refresh")}
        </AntButton>
      </div>

      {errorMessage && (
        <div
          role="alert"
          data-testid="admin-error-banner"
          className="rounded-xl border px-4 py-3 text-sm font-medium break-words [overflow-wrap:anywhere]"
          style={{
            backgroundColor: "var(--surface-subtle)",
            borderColor: "var(--danger)",
            color: "var(--danger)",
          }}
        >
          {errorMessage}
        </div>
      )}

      {noticeMessage && (
        <div
          role="status"
          data-testid="admin-notice-banner"
          className="rounded-xl border px-4 py-3 text-sm font-medium break-words [overflow-wrap:anywhere]"
          style={{
            backgroundColor: "var(--accent-soft)",
            borderColor: "var(--border-accent)",
            color: "var(--accent-ink)",
          }}
        >
          {noticeMessage}
        </div>
      )}

      {/* 4 Clean KPI Cards (no visible API URLs / formula clutter) */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3.5 min-w-0">
        <KpiMetricCard
          testId="kpi-pending-reports"
          label={t("admin.kpiPendingReports")}
          value={pendingReportsCount === null ? "—" : String(pendingReportsCount)}
          endpoint={sourceMap.pendingReports.endpoint}
          formula={sourceMap.pendingReports.formula}
          icon={<AlertTriangle size={15} />}
        />
        <KpiMetricCard
          testId="kpi-total-reports"
          label={t("admin.kpiTotalReports")}
          value={totalReportsCount === null ? "—" : String(totalReportsCount)}
          endpoint={sourceMap.totalReports.endpoint}
          formula={sourceMap.totalReports.formula}
          icon={<ShieldCheck size={15} />}
        />
        <KpiMetricCard
          testId="kpi-audit-logs"
          label={t("admin.kpiAuditLogs")}
          value={auditLogsCount === null ? "—" : String(auditLogsCount)}
          endpoint={sourceMap.auditLogs.endpoint}
          formula={sourceMap.auditLogs.formula}
          icon={<ClipboardList size={15} />}
        />
        <KpiMetricCard
          testId="kpi-pending-queues"
          label={t("admin.kpiPendingQueues")}
          value={combinedQueueCount}
          endpoint={sourceMap.pendingQueues.endpoint}
          formula={sourceMap.pendingQueues.formula}
          icon={<Inbox size={15} />}
        />
      </div>

      {/* 2 Compact Queue Shortcuts */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 min-w-0">
        <AntCard size="small" className="transition-colors hover:border-[var(--border-accent)]">
          <Link
            href="/proposals/admin"
            data-testid="admin-quicklink-proposals"
            className="flex items-center justify-between gap-3 no-underline min-w-0"
            style={{ color: "var(--text-main)" }}
          >
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="text-sm font-semibold truncate">{t("admin.quickLinkProposals")}</span>
              <span className="text-xs tabular-nums" style={{ color: "var(--text-sub)" }}>
                {proposalsCount !== null
                  ? t("admin.queueCountValue", {
                      count: queueOverview?.pendingProposals.truncated
                        ? `${proposalsCount}+`
                        : proposalsCount,
                    })
                  : t("admin.queueUnavailable")}
              </span>
            </div>
            <ArrowUpRight size={16} className="shrink-0" style={{ color: "var(--accent-ink)" }} aria-hidden="true" />
          </Link>
        </AntCard>

        <AntCard size="small" className="transition-colors hover:border-[var(--border-accent)]">
          <Link
            href="/pages/verifications/admin"
            data-testid="admin-quicklink-verifications"
            className="flex items-center justify-between gap-3 no-underline min-w-0"
            style={{ color: "var(--text-main)" }}
          >
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="text-sm font-semibold truncate">{t("admin.quickLinkVerifications")}</span>
              <span className="text-xs tabular-nums" style={{ color: "var(--text-sub)" }}>
                {verificationsCount !== null
                  ? t("admin.queueCountValue", { count: verificationsCount })
                  : t("admin.queueUnavailable")}
              </span>
            </div>
            <ArrowUpRight size={16} className="shrink-0" style={{ color: "var(--accent-ink)" }} aria-hidden="true" />
          </Link>
        </AntCard>
      </div>

      {/* Primary Workspace Tabs (Moved ABOVE breakdown charts) */}
      <div className="flex items-center justify-between gap-2 flex-wrap max-w-full">
        <div
          className="inline-flex flex-nowrap overflow-x-auto no-scrollbar max-w-full items-center gap-1 p-1 rounded-2xl border"
          style={{
            backgroundColor: "var(--surface-subtle)",
            borderColor: "var(--border-subtle)",
          }}
          role="tablist"
          aria-label={t("admin.pageTitle")}
        >
          {(
            [
              ["reports", "admin.tabReports", AlertTriangle],
              ["audit", "admin.tabAuditLogs", ClipboardList],
              ["accounts", "admin.tabAccounts", UserX],
              ["places", "admin.tabPlaces", MapPin],
              ["stats", "admin.tabStats", BarChart3],
            ] as const
          ).map(([tabKey, labelKey, Icon]) => {
            const selected = activeTab === tabKey;
            return (
              <button
                key={tabKey}
                type="button"
                role="tab"
                data-admin-tab={tabKey}
                aria-selected={selected}
                onClick={() => {
                  setActiveTab(tabKey);
                  setErrorState(null);
                  setNoticeState(null);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs sm:text-[13px] font-semibold border cursor-pointer transition-colors shrink-0 whitespace-nowrap"
                style={{
                  backgroundColor: selected ? "var(--accent)" : "transparent",
                  color: selected ? "var(--accent-fg)" : "var(--text-sub)",
                  borderColor: selected ? "var(--border-accent)" : "transparent",
                }}
              >
                <Icon size={14} aria-hidden="true" />
                <span>{t(labelKey)}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab 1: Moderation Reports */}
      {activeTab === "reports" && (
        <div className="flex flex-col gap-4 min-w-0" data-testid="admin-panel-reports">
          <AntCard size="small">
            <div className="flex flex-wrap items-end gap-3 min-w-0">
              <label className="flex flex-col gap-1 text-xs font-medium min-w-[160px] flex-1 !m-0">
                <span style={{ color: "var(--text-sub)" }}>{t("admin.filterStatus")}</span>
                <select
                  data-testid="reports-status-filter"
                  value={reportStatusFilter}
                  onChange={(event) => {
                    setReportStatusFilter(event.target.value as StatusFilter);
                    setReportsPage(0);
                    setErrorState(null);
                    setNoticeState(null);
                  }}
                  className="h-10 !py-0 px-3 rounded-xl border text-sm leading-normal"
                  style={selectStyle}
                >
                  <option value="ALL">{t("admin.filterAll")}</option>
                  {REPORT_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {readableStatus(status, locale)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1 text-xs font-medium min-w-[160px] flex-1 !m-0">
                <span style={{ color: "var(--text-sub)" }}>{t("admin.filterTargetType")}</span>
                <select
                  data-testid="reports-target-filter"
                  value={reportTargetFilter}
                  onChange={(event) => {
                    setReportTargetFilter(event.target.value as TargetFilter);
                    setReportsPage(0);
                    setErrorState(null);
                    setNoticeState(null);
                  }}
                  className="h-10 !py-0 px-3 rounded-xl border text-sm leading-normal"
                  style={selectStyle}
                >
                  <option value="ALL">{t("admin.filterAll")}</option>
                  {REPORT_TARGET_TYPES.map((targetType) => (
                    <option key={targetType} value={targetType}>
                      {readableTargetType(targetType, locale, t)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </AntCard>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-w-0">
            <div className="lg:col-span-5 flex flex-col gap-2.5 min-w-0">
              {reportsLoading ? (
                <p role="status" className="text-xs px-3 py-2 rounded-full inline-flex self-start" style={{ backgroundColor: "var(--surface-subtle)", color: "var(--text-sub)" }}>
                  {t("admin.loadingOverview")}
                </p>
              ) : reports.length === 0 ? (
                <AntCard>
                  <div className="py-4 text-sm text-center" style={{ color: "var(--text-sub)" }}>
                    {t("admin.reportsEmpty")}
                  </div>
                </AntCard>
              ) : (
                reports.map((item) => {
                  const isSelected = selectedReport?.id === item.id;
                  return (
                    <AntCard
                      key={item.id}
                      size="small"
                      className="transition-colors"
                      style={isSelected ? { borderColor: "var(--border-accent)" } : undefined}
                    >
                      <button
                        type="button"
                        data-testid={`report-row-${item.id}`}
                        onClick={() => void handleSelectReport(item)}
                        className="w-full text-left p-0 bg-transparent flex flex-col gap-1.5 cursor-pointer border-0 min-w-0"
                        style={{ color: "var(--text-main)" }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold tabular-nums truncate">
                            {readableTargetType(item.targetType, locale, t)} · {readableReason(item.reason, locale)}
                          </span>
                          <span
                            data-testid={`report-status-${item.id}`}
                            className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold border shrink-0"
                            style={statusPillStyle(item.status)}
                          >
                            {readableStatus(item.status, locale)}
                          </span>
                        </div>
                        <span className="text-[11px] tabular-nums truncate" style={{ color: "var(--text-sub)" }}>
                          #{item.id.slice(0, 8)} · {item.targetId.slice(0, 12)}
                        </span>
                      </button>
                    </AntCard>
                  );
                })
              )}
              <AdminPaginationBar
                testIdPrefix="reports"
                page={reportsPage}
                totalPages={reportsTotalPages}
                totalElements={reportsTotalElements}
                last={reportsLast}
                loading={reportsLoading}
                onPageChange={setReportsPage}
                t={t}
              />
            </div>

            <div className="lg:col-span-7 min-w-0">
              <AntCard>
                <section data-testid="report-detail-panel" className="flex flex-col gap-4 min-w-0">
                  {!selectedReport ? (
                    <p className="m-0 py-6 text-sm text-center" style={{ color: "var(--text-sub)" }}>
                      {t("admin.reportSelectPrompt")}
                    </p>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b" style={{ borderColor: "var(--border-subtle)" }}>
                        <div className="min-w-0">
                          <h3 className="m-0 text-base font-semibold tabular-nums break-words [overflow-wrap:anywhere]">
                            {t("admin.reportDetailTitle")} · #{selectedReport.id.slice(0, 8)}
                          </h3>
                          <p className="m-0 text-xs tabular-nums" style={{ color: "var(--text-sub)" }}>
                            {selectedReport.createdAt ?? ""}
                          </p>
                        </div>
                        <span
                          data-testid="selected-report-status"
                          data-status={selectedReport.status}
                          className="rounded-full px-3 py-1 text-xs font-semibold border"
                          style={statusPillStyle(selectedReport.status)}
                        >
                          {readableStatus(selectedReport.status, locale)}
                        </span>
                      </div>

                      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 m-0 text-xs">
                        <div className="rounded-xl border p-3 flex flex-col gap-1 min-w-0" style={{ backgroundColor: "var(--surface-subtle)", borderColor: "var(--border-subtle)" }}>
                          <dt className="font-medium" style={{ color: "var(--text-sub)" }}>{t("admin.reportTarget")}</dt>
                          <dd className="m-0 font-semibold tabular-nums break-words [overflow-wrap:anywhere] flex flex-col gap-1">
                            <span>
                              {readableTargetType(selectedReport.targetType, locale, t)} · #{selectedReport.targetId.slice(0, 12)}
                            </span>
                            {reportTargetHref(selectedReport) && (
                              <Link
                                href={reportTargetHref(selectedReport)!}
                                data-testid="report-target-link"
                                className="inline-flex items-center gap-1 text-xs font-semibold no-underline hover:underline"
                                style={{ color: "var(--accent-ink)" }}
                              >
                                <span>{t("admin.reportOpenTarget")}</span>
                                <ArrowUpRight size={12} aria-hidden="true" />
                              </Link>
                            )}
                          </dd>
                        </div>
                        <div className="rounded-xl border p-3 flex flex-col gap-1 min-w-0" style={{ backgroundColor: "var(--surface-subtle)", borderColor: "var(--border-subtle)" }}>
                          <dt className="font-medium" style={{ color: "var(--text-sub)" }}>{t("admin.reportReason")}</dt>
                          <dd className="m-0 font-semibold">{readableReason(selectedReport.reason, locale)}</dd>
                        </div>
                        <div className="rounded-xl border p-3 flex flex-col gap-1 min-w-0" style={{ backgroundColor: "var(--surface-subtle)", borderColor: "var(--border-subtle)" }}>
                          <dt className="font-medium" style={{ color: "var(--text-sub)" }}>{t("admin.reportReporter")}</dt>
                          <dd className="m-0 font-medium tabular-nums break-words [overflow-wrap:anywhere]">{selectedReport.reporterId}</dd>
                        </div>
                        <div className="rounded-xl border p-3 flex flex-col gap-1 min-w-0" style={{ backgroundColor: "var(--surface-subtle)", borderColor: "var(--border-subtle)" }}>
                          <dt className="font-medium" style={{ color: "var(--text-sub)" }}>{t("admin.reportReviewedBy")}</dt>
                          <dd className="m-0 font-medium tabular-nums break-words [overflow-wrap:anywhere]">
                            {selectedReport.reviewedBy ?? "—"}
                          </dd>
                        </div>
                      </dl>

                      {selectedReport.description && (
                        <div className="rounded-xl border p-3 text-xs flex flex-col gap-1" style={{ backgroundColor: "var(--surface-subtle)", borderColor: "var(--border-subtle)" }}>
                          <span className="font-medium" style={{ color: "var(--text-sub)" }}>{t("admin.reportDescription")}</span>
                          <p className="m-0 break-words [overflow-wrap:anywhere]">{selectedReport.description}</p>
                        </div>
                      )}

                      {(() => {
                        const previewKey = `${selectedReport.targetType.trim().toUpperCase()}:${selectedReport.targetId.trim()}`;
                        const activePreview = reportPreview?.key === previewKey ? reportPreview : null;
                        if (!activePreview) return null;
                        return (
                          <div
                            data-testid="report-target-preview"
                            className="rounded-xl border p-3 text-xs flex flex-col gap-1"
                            style={{ backgroundColor: "var(--surface-subtle)", borderColor: "var(--border-subtle)" }}
                          >
                            <span className="font-medium" style={{ color: "var(--text-sub)" }}>
                              {locale === "en" ? "Target preview" : "Xem nhanh đối tượng"}
                            </span>
                            {activePreview.status === "loading" && (
                              <span style={{ color: "var(--text-sub)" }}>
                                {locale === "en" ? "Loading preview…" : "Đang tải xem nhanh…"}
                              </span>
                            )}
                            {activePreview.status === "ready" && (
                              <>
                                {activePreview.title && (
                                  <strong className="break-words [overflow-wrap:anywhere]">{activePreview.title}</strong>
                                )}
                                {activePreview.snippet ? (
                                  <p className="m-0 break-words [overflow-wrap:anywhere]" style={{ color: "var(--text-sub)" }}>
                                    {activePreview.snippet}
                                  </p>
                                ) : !activePreview.title ? (
                                  <p className="m-0 break-words [overflow-wrap:anywhere]" style={{ color: "var(--text-sub)" }}>
                                    {(activePreview.mediaCount ?? 0) > 0
                                      ? (locale === "en"
                                          ? `Public post with ${activePreview.mediaCount} media attachment(s) (no text caption).`
                                          : `Bài viết công khai gồm ${activePreview.mediaCount} tệp đính kèm (không có nội dung chữ).`)
                                      : (locale === "en"
                                          ? "Public post without text content."
                                          : "Bài viết công khai không có nội dung chữ.")}
                                  </p>
                                ) : null}
                              </>
                            )}
                            {activePreview.status === "unavailable" && (
                              <span style={{ color: "var(--text-sub)" }}>
                                {locale === "en"
                                  ? "Preview unavailable (target may already be removed or restricted)."
                                  : "Không tải được xem nhanh (nội dung có thể đã bị gỡ hoặc hạn chế quyền xem)."}
                              </span>
                            )}
                          </div>
                        );
                      })()}

                      {selectedReport.resolutionNote && (
                        <div className="rounded-xl border p-3 text-xs flex flex-col gap-1" style={{ backgroundColor: "var(--accent-soft)", borderColor: "var(--border-accent)", color: "var(--accent-ink)" }}>
                          <span className="font-medium">{t("admin.reportResolutionNote")}</span>
                          <p className="m-0 break-words [overflow-wrap:anywhere]">{selectedReport.resolutionNote}</p>
                        </div>
                      )}

                      {selectedReport.status === "PENDING" && (
                        <div className="flex flex-col gap-3 pt-3 border-t" style={{ borderColor: "var(--border-subtle)" }}>
                          {isRetiredReportTargetType(selectedReport.targetType) && (
                            <p role="note" className="m-0 text-xs font-medium" style={{ color: "var(--score-amber)" }}>
                              {t("admin.reportRetiredHint")}
                            </p>
                          )}
                          <label className="flex flex-col gap-1.5 text-xs font-medium !m-0">
                            <span style={{ color: "var(--text-sub)" }}>{t("admin.reportResolutionNote")}</span>
                            <Textarea
                              data-testid="report-resolution-note"
                              value={resolutionNote}
                              onChange={(event) => setResolutionNote(event.target.value)}
                              placeholder={t("admin.reportNotePlaceholder")}
                              rows={2}
                              disabled={resolving}
                            />
                          </label>
                          <div className="flex flex-wrap gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              data-testid="report-dismiss-btn"
                              className="rounded-full"
                              disabled={resolving}
                              style={{
                                backgroundColor: "var(--surface-subtle)",
                                color: "var(--text-main)",
                                borderColor: "var(--border-strong)",
                              }}
                              onClick={() => void handleResolveReport("DISMISS")}
                            >
                              <CheckCircle2 size={14} aria-hidden="true" />
                              <span>{t("admin.reportDismiss")}</span>
                            </Button>
                            {selectedReport.targetType === "USER" ? (
                              <Button
                                type="button"
                                variant="destructive"
                                data-testid="report-goto-accounts-btn"
                                className="rounded-full"
                                disabled={resolving}
                                style={{
                                  backgroundColor: "var(--danger)",
                                  color: "var(--danger-hover-text)",
                                }}
                                onClick={() => {
                                  setTargetAccountId(selectedReport.targetId);
                                  setActiveTab("accounts");
                                  setErrorState(null);
                                  setNoticeState(null);
                                }}
                              >
                                <UserX size={14} aria-hidden="true" />
                                <span>{t("admin.reportGoToAccounts")}</span>
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                variant="destructive"
                                data-testid="report-remove-btn"
                                className="rounded-full"
                                disabled={resolving || isRetiredReportTargetType(selectedReport.targetType)}
                                style={{
                                  backgroundColor: "var(--danger)",
                                  color: "var(--danger-hover-text)",
                                }}
                                onClick={() => void handleResolveReport("REMOVE_CONTENT")}
                              >
                                <Trash2 size={14} aria-hidden="true" />
                                <span>{t("admin.reportRemoveContent")}</span>
                              </Button>
                            )}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </section>
              </AntCard>
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Audit Logs */}
      {activeTab === "audit" && (
        <div className="flex flex-col gap-4 min-w-0" data-testid="admin-panel-audit">
          <AntCard size="small">
            <form
              data-form="audit-filter"
              onSubmit={handleAuditFilterSubmit}
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end min-w-0"
            >
              <label className="flex flex-col gap-1 text-xs font-medium !m-0">
                <span style={{ color: "var(--text-sub)" }}>{t("admin.auditActorFilter")}</span>
                <Input
                  data-testid="audit-filter-actor"
                  value={auditActorInput}
                  onChange={(event) => setAuditActorInput(event.target.value)}
                  placeholder={locale === "en" ? "Actor ID…" : "Mã người thực hiện…"}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium !m-0">
                <span style={{ color: "var(--text-sub)" }}>{t("admin.auditTargetTypeFilter")}</span>
                <Input
                  data-testid="audit-filter-target-type"
                  value={auditTargetTypeInput}
                  onChange={(event) => setAuditTargetTypeInput(event.target.value)}
                  placeholder={locale === "en" ? "e.g. REPORT, ACCOUNT" : "Ví dụ: REPORT, ACCOUNT"}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium !m-0">
                <span style={{ color: "var(--text-sub)" }}>{t("admin.auditTargetIdFilter")}</span>
                <Input
                  data-testid="audit-filter-target-id"
                  value={auditTargetIdInput}
                  onChange={(event) => setAuditTargetIdInput(event.target.value)}
                  placeholder={locale === "en" ? "Target ID…" : "Mã đối tượng…"}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium !m-0">
                <span style={{ color: "var(--text-sub)" }}>{t("admin.auditActionFilter")}</span>
                <Input
                  data-testid="audit-filter-action"
                  value={auditActionInput}
                  onChange={(event) => setAuditActionInput(event.target.value)}
                  placeholder={locale === "en" ? "e.g. ACCOUNT_BAN" : "Ví dụ: ACCOUNT_BAN"}
                />
              </label>
              <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap gap-2">
                <AntButton
                  type="primary"
                  htmlType="submit"
                  shape="round"
                  data-testid="audit-filter-submit"
                >
                  {t("admin.auditApplyFilter")}
                </AntButton>
                <AntButton
                  htmlType="button"
                  shape="round"
                  data-testid="audit-filter-clear"
                  onClick={handleClearAuditFilters}
                >
                  {t("admin.auditClearFilter")}
                </AntButton>
              </div>
            </form>
          </AntCard>

          <div className="flex flex-col gap-2.5 min-w-0">
            {auditLoading ? (
              <p role="status" className="text-xs px-3 py-2 rounded-full inline-flex self-start" style={{ backgroundColor: "var(--surface-subtle)", color: "var(--text-sub)" }}>
                {t("admin.loadingOverview")}
              </p>
            ) : auditLogs.length === 0 ? (
              <AntCard>
                <div className="py-4 text-sm text-center" style={{ color: "var(--text-sub)" }}>
                  {t("admin.auditEmpty")}
                </div>
              </AntCard>
            ) : (
              auditLogs.map((log) => (
                <AntCard key={log.id} size="small">
                  <article
                    data-testid={`audit-row-${log.id}`}
                    className="flex flex-col gap-1.5 text-xs min-w-0"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold tabular-nums break-words [overflow-wrap:anywhere]">
                        {log.action} · {log.targetType}: {log.targetId}
                      </span>
                      <span
                        className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold border shrink-0"
                        style={statusPillStyle(log.outcome)}
                      >
                        {readableStatus(log.outcome, locale)}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 tabular-nums" style={{ color: "var(--text-sub)" }}>
                      <span>{log.actorId}</span>
                      <span>·</span>
                      <span>{log.sourceService}</span>
                      <span>·</span>
                      <span>{log.occurredAt}</span>
                    </div>
                    {(log.reason || log.detail) && (
                      <p className="m-0 break-words [overflow-wrap:anywhere]" style={{ color: "var(--text-main)" }}>
                        {[log.reason, log.detail].filter(Boolean).join(" · ")}
                      </p>
                    )}
                  </article>
                </AntCard>
              ))
            )}
            <AdminPaginationBar
              testIdPrefix="audit"
              page={auditPage}
              totalPages={auditTotalPages}
              totalElements={auditTotalElements}
              last={auditLast}
              loading={auditLoading}
              onPageChange={setAuditPage}
              t={t}
            />
          </div>
        </div>
      )}

      {/* Tab 3: Account Controls */}
      {activeTab === "accounts" && (
        <AntCard data-testid="admin-panel-accounts">
          <section className="flex flex-col gap-4 min-w-0">
            <div className="flex flex-col gap-0.5">
              <h2 className="m-0 text-base font-semibold">{t("admin.accountTitle")}</h2>
            </div>

            <form
              data-form="account-status"
              onSubmit={(event) => event.preventDefault()}
              className="flex flex-col gap-3 max-w-xl"
            >
              <label className="flex flex-col gap-1.5 text-xs font-medium !m-0">
                <span style={{ color: "var(--text-sub)" }}>{t("admin.accountIdLabel")}</span>
                <Input
                  data-testid="account-id-input"
                  value={targetAccountId}
                  onChange={(event) => setTargetAccountId(event.target.value)}
                  placeholder={t("admin.accountIdPlaceholder")}
                  disabled={accountSubmitting}
                />
              </label>

              <label className="flex flex-col gap-1.5 text-xs font-medium !m-0">
                <div className="flex items-center justify-between gap-2">
                  <span style={{ color: "var(--text-sub)" }}>{t("admin.accountReasonLabel")}</span>
                  <span className="tabular-nums" style={{ color: "var(--text-sub)" }}>
                    {accountReason.trim().length}/{ACCOUNT_REASON_MAX_LENGTH}
                  </span>
                </div>
                <Textarea
                  data-testid="account-reason-input"
                  value={accountReason}
                  onChange={(event) => setAccountReason(event.target.value)}
                  placeholder={t("admin.accountReasonPlaceholder")}
                  rows={3}
                  disabled={accountSubmitting}
                />
              </label>

              <div className="flex flex-wrap gap-2.5 pt-1">
                <Button
                  type="button"
                  variant="destructive"
                  data-testid="account-ban-btn"
                  className="rounded-full"
                  disabled={accountSubmitting}
                  style={{
                    backgroundColor: "var(--danger)",
                    color: "var(--danger-hover-text)",
                  }}
                  onClick={() => void handleAccountAction("ban")}
                >
                  <UserX size={14} aria-hidden="true" />
                  <span>{t("admin.accountBanBtn")}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  data-testid="account-unban-btn"
                  className="rounded-full"
                  disabled={accountSubmitting}
                  style={{
                    backgroundColor: "var(--surface-subtle)",
                    color: "var(--text-main)",
                    borderColor: "var(--border-strong)",
                  }}
                  onClick={() => void handleAccountAction("unban")}
                >
                  <UserCheck size={14} aria-hidden="true" />
                  <span>{t("admin.accountUnbanBtn")}</span>
                </Button>
              </div>
            </form>
          </section>
        </AntCard>
      )}

      {/* Tab 4: Place Lifecycle */}
      {activeTab === "places" && (
        <AdminPlacesLifecyclePanel locale={locale} version={version} />
      )}

      {/* Tab 5: PB-49 system statistics */}
      {activeTab === "stats" && <AdminStatsPanel />}

      {/* Compact Breakdown Section (moved to bottom, clean labels) */}
      <div className="flex flex-col gap-2.5 min-w-0 pt-2">
        <div className="flex items-center gap-2 px-1">
          <BarChart3 size={14} style={{ color: "var(--accent-ink)" }} aria-hidden="true" />
          <h2 className="m-0 text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--text-sub)" }}>
            {locale === "en" ? "Overview breakdown" : "Thống kê tổng quan"}
          </h2>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 min-w-0">
          <DistributionCard
            testId="chart-reports-status"
            title={t("admin.chartByStatus")}
            entries={statusEntries}
            total={reportSummary.total}
            windowInfo={buildChartWindowInfo(reportSummary.total, totalReportsCount)}
            truncatedText={t("admin.windowTruncatedBadge", {
              loaded: reportSummary.total,
              total: totalReportsCount ?? reportSummary.total,
            })}
          />
          <DistributionCard
            testId="chart-audit-outcomes"
            title={t("admin.chartAuditOutcomes")}
            entries={auditOutcomeEntries}
            total={auditSummary.total}
            windowInfo={buildChartWindowInfo(auditSummary.total, auditLogsCount)}
            truncatedText={t("admin.windowTruncatedBadge", {
              loaded: auditSummary.total,
              total: auditLogsCount ?? auditSummary.total,
            })}
          />
          <DistributionCard
            testId="chart-reports-target"
            title={t("admin.chartByTargetType")}
            entries={targetEntries}
            total={reportSummary.total}
            windowInfo={buildChartWindowInfo(reportSummary.total, totalReportsCount)}
            truncatedText={t("admin.windowTruncatedBadge", {
              loaded: reportSummary.total,
              total: totalReportsCount ?? reportSummary.total,
            })}
          />
          <DistributionCard
            testId="chart-reports-reason"
            title={t("admin.chartByReason")}
            entries={reasonEntries}
            total={reportSummary.total}
            windowInfo={buildChartWindowInfo(reportSummary.total, totalReportsCount)}
            truncatedText={t("admin.windowTruncatedBadge", {
              loaded: reportSummary.total,
              total: totalReportsCount ?? reportSummary.total,
            })}
          />
        </div>
      </div>
    </div>
  );
}

export function AdminDashboard() {
  const social = useSocial();
  const { t } = safeLocale(social);
  const access = useSystemAdminAccess();

  if (access.loading) {
    return (
      <p
        role="status"
        data-testid="admin-loading-access"
        className="text-xs px-3 py-2 rounded-full inline-flex"
        style={{ backgroundColor: "var(--surface-subtle)", color: "var(--text-sub)" }}
      >
        {t("admin.loadingAccess")}
      </p>
    );
  }

  if (access.error) {
    return (
      <div className="bento-shell">
        <div
          role="alert"
          data-testid="admin-access-error"
          className="bento-core p-4 flex flex-wrap items-center justify-between gap-3"
        >
          <span className="text-sm break-words [overflow-wrap:anywhere]">{access.error}</span>
          <Button
            type="button"
            variant="secondary"
            className="rounded-full"
            style={{
              backgroundColor: "var(--surface-subtle)",
              color: "var(--text-main)",
              borderColor: "var(--border-strong)",
            }}
            onClick={access.retry}
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>{t("admin.retry")}</span>
          </Button>
        </div>
      </div>
    );
  }

  if (!access.authorized) {
    return (
      <div
        role="alert"
        data-testid="admin-access-denied"
        className="rounded-2xl border px-4 py-3 text-sm font-semibold break-words [overflow-wrap:anywhere]"
        style={{
          backgroundColor: "var(--surface-subtle)",
          borderColor: "var(--danger)",
          color: "var(--danger)",
        }}
      >
        {t("admin.accessDenied")}
      </div>
    );
  }

  return <AdminDashboardContent key={access.version} version={access.version} />;
}
