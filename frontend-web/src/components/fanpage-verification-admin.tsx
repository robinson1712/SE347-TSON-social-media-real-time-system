"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  CheckCircle2,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Store,
  XCircle,
} from "lucide-react";
import "@/app/pages/fanpage.css";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api-client";
import {
  decideVerification,
  getFanpage,
  getMediaMetadata,
  getOfficialPlace,
  getVerification,
  listAdminVerifications,
} from "@/lib/fanpage-api";
import {
  isFanpagePlaceConflictError,
  mapFanpageError,
  validateDecisionInput,
  type FanpageDto,
  type FanpageMediaMetadata,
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
import type { PlaceDetail } from "@/lib/place-contract";
import { SecureImage } from "./secure-media";
import { useSocial } from "./social-provider";
import { useSystemAdminAccess } from "./system-admin-access";

type QueueFilter = VerificationStatus | "ALL";
type QueueError =
  | { kind: "api"; cause: unknown }
  | { kind: "validation"; action: "REJECT" };

const QUEUE_FILTERS: readonly QueueFilter[] = [
  "PENDING",
  "APPROVED",
  "REJECTED",
  "CONFLICT",
  "ALL",
];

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

function statusLabel(
  status: QueueFilter,
  t: (key: CopyKey) => string,
): string {
  switch (status) {
    case "PENDING":
      return t("fanpage.statusPending");
    case "APPROVED":
      return t("fanpage.statusApproved");
    case "REJECTED":
      return t("fanpage.statusRejected");
    case "CONFLICT":
      return t("fanpage.statusConflict");
    default:
      return t("fanpage.adminFilterAll");
  }
}

export function FanpageVerificationQueue({ version }: { version: number }) {
  const social = useSocial();
  const { locale, t } = safeLocale(social);

  const [statusFilter, setStatusFilter] = useState<QueueFilter>("PENDING");
  const [items, setItems] = useState<VerificationDto[]>([]);
  const [selected, setSelected] = useState<VerificationDto | null>(null);
  const [fanpageInfo, setFanpageInfo] = useState<FanpageDto | null>(null);
  const [placeInfo, setPlaceInfo] = useState<PlaceDetail | null>(null);
  const [mediaItems, setMediaItems] = useState<FanpageMediaMetadata[]>([]);
  const [mediaFailed, setMediaFailed] = useState(false);
  const [rejectionReason, setRejectionReason] = useState("");
  const [loading, setLoading] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const [errorState, setErrorState] = useState<QueueError | null>(null);
  const [notice, setNotice] = useState("");

  const aliveRef = useRef(true);
  const pendingRef = useRef(false);
  const mediaRequestSeqRef = useRef(0);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      await Promise.resolve();
      if (!active || api.getVersion() !== version) return;
      setLoading(true);
      setErrorState(null);
      try {
        const res = await listAdminVerifications({
          status: statusFilter === "ALL" ? undefined : statusFilter,
          page: 0,
          size: 30,
        });
        if (!active || api.getVersion() !== version) return;
        setItems(res.content);
        setSelected((current) => {
          if (current) {
            const match = res.content.find((item) => item.id === current.id);
            if (match) return match;
          }
          return res.content[0] ?? null;
        });
      } catch (cause) {
        if (!active || api.getVersion() !== version) return;
        setErrorState({ kind: "api", cause });
      } finally {
        if (active && api.getVersion() === version) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [statusFilter, version]);

  const selectedId = selected?.id ?? "";
  const selectedFanpageId = selected?.fanpageId ?? "";
  const selectedPlaceId = selected?.placeId ?? "";
  const selectedMediaKey = selected?.evidenceMediaIds.join(",") ?? "";

  useEffect(() => {
    const seq = ++mediaRequestSeqRef.current;
    let active = true;

    void (async () => {
      await Promise.resolve();
      if (!active || !aliveRef.current || seq !== mediaRequestSeqRef.current) {
        return;
      }
      setFanpageInfo(null);
      setPlaceInfo(null);
      setMediaItems([]);
      setMediaFailed(false);
      if (!selectedId) return;

      const mediaIds = selectedMediaKey ? selectedMediaKey.split(",") : [];
      const [pageRes, placeRes, mediaRes] = await Promise.all([
        getFanpage(selectedFanpageId).catch(() => null),
        getOfficialPlace(selectedPlaceId).catch(() => null),
        Promise.allSettled(
          mediaIds.map((mediaId) => getMediaMetadata(mediaId)),
        ),
      ]);
      if (
        !active ||
        !aliveRef.current ||
        seq !== mediaRequestSeqRef.current ||
        api.getVersion() !== version
      ) {
        return;
      }
      setFanpageInfo(pageRes);
      setPlaceInfo(placeRes);
      const resolvedMedia: FanpageMediaMetadata[] = [];
      let failedCount = 0;
      for (const entry of mediaRes) {
        if (entry.status === "fulfilled") resolvedMedia.push(entry.value);
        else failedCount++;
      }
      setMediaItems(resolvedMedia);
      setMediaFailed(failedCount > 0);
    })();

    return () => {
      active = false;
    };
  }, [selectedId, selectedFanpageId, selectedPlaceId, selectedMediaKey, version]);

  const error =
    errorState && typeof errorState === "object"
      ? errorState.kind === "api"
        ? mapFanpageError(errorState.cause, "decide_verification", locale)
        : (validateDecisionInput(errorState.action, "", locale) ?? "")
      : "";
  const mediaWarning = mediaFailed ? t("fanpage.adminMediaFailed") : "";

  function syncRecord(updated: VerificationDto) {
    setItems((prev) =>
      prev.map((item) => (item.id === updated.id ? updated : item)),
    );
    setSelected((prev) => (prev && prev.id === updated.id ? updated : prev));
  }

  async function handleApprove() {
    if (!selected || pendingRef.current) return;
    pendingRef.current = true;
    setDeciding(true);
    setErrorState(null);
    setNotice("");
    try {
      const updated = await decideVerification(selected.id, {
        action: "APPROVE",
      });
      if (!aliveRef.current || api.getVersion() !== version) return;
      syncRecord(updated);
      setNotice(t("fanpage.adminApprovedOk"));
    } catch (cause) {
      if (!aliveRef.current || api.getVersion() !== version) return;
      setErrorState({ kind: "api", cause });
      if (isFanpagePlaceConflictError(cause)) {
        try {
          const synced = await getVerification(selected.id);
          if (aliveRef.current && api.getVersion() === version) {
            syncRecord(synced);
          }
        } catch {
          /* preserve error alert if conflict reload fails */
        }
      }
    } finally {
      pendingRef.current = false;
      if (aliveRef.current && api.getVersion() === version) {
        setDeciding(false);
      }
    }
  }

  async function handleReject(event: FormEvent) {
    event.preventDefault();
    if (!selected || pendingRef.current) return;
    setErrorState(null);
    setNotice("");
    const validation = validateDecisionInput("REJECT", rejectionReason, locale);
    if (validation) {
      setErrorState({ kind: "validation", action: "REJECT" });
      return;
    }
    pendingRef.current = true;
    setDeciding(true);
    try {
      const updated = await decideVerification(selected.id, {
        action: "REJECT",
        rejectionReason: rejectionReason.trim(),
      });
      if (!aliveRef.current || api.getVersion() !== version) return;
      syncRecord(updated);
      setRejectionReason("");
      setNotice(t("fanpage.adminRejectedOk"));
    } catch (cause) {
      if (!aliveRef.current || api.getVersion() !== version) return;
      setErrorState({ kind: "api", cause });
    } finally {
      pendingRef.current = false;
      if (aliveRef.current && api.getVersion() === version) {
        setDeciding(false);
      }
    }
  }

  return (
    <div className="flex flex-col gap-4 min-w-0">
      <div className="bento-shell">
        <div className="bento-core p-4 flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label={t("fanpage.adminQueueTitle")}
            className="fanpage-tabs"
          >
            {QUEUE_FILTERS.map((filter) => (
              <button
                key={filter}
                type="button"
                role="tab"
                data-status-filter={filter}
                aria-selected={statusFilter === filter}
                className="fanpage-tab-btn"
                onClick={() => {
                  setStatusFilter(filter);
                  setNotice("");
                  setErrorState(null);
                }}
              >
                {statusLabel(filter, t)}
              </button>
            ))}
          </div>
          <span className="fanpage-status-pill" data-status="APPROVED">
            <ShieldCheck size={13} aria-hidden="true" />
            {t("proposals.adminBadge")}
          </span>
        </div>
      </div>

      {error && (
        <div role="alert" className="fanpage-alert fanpage-wrap">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="fanpage-status-banner fanpage-wrap">
          {notice}
        </div>
      )}

      {loading && (
        <p
          role="status"
          className="text-xs px-3 py-2 rounded-full inline-flex self-start"
          style={{
            backgroundColor: "var(--surface-subtle)",
            color: "var(--text-sub)",
          }}
        >
          {t("fanpage.loading")}
        </p>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-w-0">
        {/* Queue List */}
        <div className="lg:col-span-5 flex flex-col gap-2.5 min-w-0">
          {items.length === 0 && !loading ? (
            <div className="bento-shell">
              <div
                className="bento-core p-5 text-sm text-center"
                style={{ color: "var(--text-sub)" }}
              >
                {t("fanpage.adminEmptyQueue")}
              </div>
            </div>
          ) : (
            items.map((item) => {
              const isSelected = selected?.id === item.id;
              return (
                <div
                  key={item.id}
                  className={`bento-shell ${isSelected ? "is-active" : ""}`}
                >
                  <button
                    type="button"
                    data-testid={`admin-verification-item-${item.id}`}
                    onClick={() => {
                      setSelected(item);
                      setErrorState(null);
                      setNotice("");
                    }}
                    className="bento-core w-full text-left p-3.5 flex flex-col gap-1.5 cursor-pointer border-0"
                    style={{ color: "var(--text-main)" }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-bold tabular-nums fanpage-wrap">
                        {item.id}
                      </span>
                      <span
                        className="fanpage-status-pill"
                        data-status={item.status}
                      >
                        {statusLabel(item.status, t)}
                      </span>
                    </div>
                    <span
                      className="text-xs fanpage-wrap tabular-nums"
                      style={{ color: "var(--text-sub)" }}
                    >
                      {t("fanpage.adminQueueItemMeta", { fanpageId: item.fanpageId, placeId: item.placeId })}
                    </span>
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Inspector & Decision Panel */}
        <div className="lg:col-span-7 min-w-0">
          <div className="bento-shell">
            <section
              data-testid="fanpage-admin-detail"
              className="bento-core p-4 sm:p-5 flex flex-col gap-4"
            >
              {!selected ? (
                <p
                  className="m-0 text-sm"
                  style={{ color: "var(--text-sub)" }}
                >
                  {t("fanpage.adminSelectPrompt")}
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b" style={{ borderColor: "var(--border-subtle)" }}>
                    <div className="min-w-0">
                      <h2 className="m-0 text-base font-bold fanpage-wrap">
                        {fanpageInfo?.name ?? selected.fanpageId}
                      </h2>
                      <p
                        className="m-0 text-xs tabular-nums fanpage-wrap"
                        style={{ color: "var(--text-sub)" }}
                      >
                        {t("fanpage.adminRequestMeta", { id: selected.id, applicantId: selected.applicantId })}
                      </p>
                    </div>
                    <span
                      data-testid="admin-selected-status"
                      className="fanpage-status-pill"
                      data-status={selected.status}
                    >
                      {statusLabel(selected.status, t)}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div
                      className="rounded-2xl border p-3 flex flex-col gap-1 min-w-0"
                      style={{
                        backgroundColor: "var(--surface-subtle)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      <span
                        className="font-semibold uppercase flex items-center gap-1"
                        style={{ color: "var(--text-sub)" }}
                      >
                        <Store size={12} aria-hidden="true" />
                        Fanpage
                      </span>
                      <Link
                        href={`/pages/${encodeURIComponent(selected.fanpageId)}`}
                        className="font-bold no-underline hover:underline fanpage-wrap"
                        style={{ color: "var(--accent-ink)" }}
                      >
                        {fanpageInfo?.name ?? selected.fanpageId}
                      </Link>
                    </div>

                    <div
                      className="rounded-2xl border p-3 flex flex-col gap-1 min-w-0"
                      style={{
                        backgroundColor: "var(--surface-subtle)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      <span
                        className="font-semibold uppercase flex items-center gap-1"
                        style={{ color: "var(--text-sub)" }}
                      >
                        <MapPin size={12} aria-hidden="true" />
                        {t("fanpage.adminPlaceHeading")}
                      </span>
                      <Link
                        href={`/places/${encodeURIComponent(selected.placeId)}`}
                        className="font-bold no-underline hover:underline fanpage-wrap"
                        style={{ color: "var(--accent-ink)" }}
                      >
                        {placeInfo?.name ?? selected.placeId}
                      </Link>
                    </div>
                  </div>

                  {selected.rejectionReason && (
                    <div
                      role="status"
                      className="rounded-2xl border p-3 text-xs fanpage-wrap"
                      style={{
                        borderColor: "var(--danger)",
                        color: "var(--danger)",
                        backgroundColor: "var(--surface-subtle)",
                      }}
                    >
                      {selected.rejectionReason}
                    </div>
                  )}

                  {/* Evidence Media Gallery */}
                  <div className="flex flex-col gap-2">
                    <h3
                      className="m-0 text-xs font-bold uppercase tracking-wide"
                      style={{ color: "var(--text-sub)" }}
                    >
                      {t("fanpage.adminEvidenceHeading")} (
                      {selected.evidenceMediaIds.length})
                    </h3>
                    {mediaWarning && (
                      <p role="status" className="m-0 text-xs" style={{ color: "var(--score-amber)" }}>
                        {mediaWarning}
                      </p>
                    )}
                    {mediaItems.length > 0 && (
                      <div className="fanpage-evidence-grid">
                        {mediaItems.map((media) => (
                          <div
                            key={media.id}
                            className="rounded-2xl border p-2 flex flex-col gap-1.5 min-w-0"
                            style={{
                              backgroundColor: "var(--surface-subtle)",
                              borderColor: "var(--border-subtle)",
                            }}
                          >
                            <SecureImage
                              src={media.url}
                              alt={t("fanpage.adminEvidenceAlt", { id: media.id })}
                              className="w-full h-28 object-cover rounded-xl block"
                            />
                            <span
                              className="text-[11px] tabular-nums fanpage-wrap"
                              style={{ color: "var(--text-sub)" }}
                            >
                              {media.id}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Decision Actions */}
                  {selected.status === "PENDING" && (
                    <div
                      className="flex flex-col gap-3 pt-3 border-t"
                      style={{ borderColor: "var(--border-subtle)" }}
                    >
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          data-testid="fanpage-admin-approve"
                          className="rounded-full"
                          disabled={deciding}
                          onClick={() => void handleApprove()}
                          style={{
                            backgroundColor: "var(--status-open)",
                            color: "var(--accent-fg)",
                          }}
                        >
                          <CheckCircle2 size={14} aria-hidden="true" />
                          <span>{t("fanpage.adminApprove")}</span>
                        </Button>
                      </div>

                      <form
                        data-form="fanpage-admin-reject"
                        onSubmit={handleReject}
                        className="flex flex-col gap-2.5"
                      >
                        <label
                          htmlFor="fanpage-admin-reject-reason"
                          className="text-xs font-semibold uppercase tracking-wide"
                          style={{ color: "var(--text-sub)" }}
                        >
                          {t("fanpage.adminRejectReasonLabel")}
                        </label>
                        <Textarea
                          id="fanpage-admin-reject-reason"
                          data-testid="fanpage-admin-reject-reason"
                          value={rejectionReason}
                          onChange={(event) =>
                            setRejectionReason(event.target.value)
                          }
                          placeholder={t("fanpage.adminRejectReasonPlaceholder")}
                          rows={2}
                          className="fanpage-textarea"
                          disabled={deciding}
                        />
                        <div>
                          <Button
                            type="submit"
                            variant="outline"
                            data-testid="fanpage-admin-reject"
                            className="rounded-full"
                            disabled={deciding}
                            style={{
                              borderColor: "var(--danger)",
                              color: "var(--danger)",
                            }}
                          >
                            <XCircle size={14} aria-hidden="true" />
                            <span>{t("fanpage.adminReject")}</span>
                          </Button>
                        </div>
                      </form>
                    </div>
                  )}
                </>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}

export function FanpageVerificationAdmin() {
  const social = useSocial();
  const { t } = safeLocale(social);
  const access = useSystemAdminAccess();

  if (access.loading) {
    return (
      <p
        role="status"
        className="text-xs px-3 py-2 rounded-full inline-flex"
        style={{
          backgroundColor: "var(--surface-subtle)",
          color: "var(--text-sub)",
        }}
      >
        {t("fanpage.adminLoadingAccess")}
      </p>
    );
  }

  if (access.error) {
    return (
      <div className="bento-shell">
        <div
          role="alert"
          className="bento-core p-4 flex flex-wrap items-center justify-between gap-3"
        >
          <span className="text-sm fanpage-wrap">{access.error}</span>
          <Button
            type="button"
            variant="secondary"
            className="rounded-full"
            onClick={access.retry}
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>{t("shell.retry")}</span>
          </Button>
        </div>
      </div>
    );
  }

  if (!access.authorized) {
    return (
      <div role="alert" className="fanpage-alert fanpage-wrap">
        {t("fanpage.adminDenied")}
      </div>
    );
  }

  return <FanpageVerificationQueue key={access.version} version={access.version} />;
}
