"use client";

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  AlertTriangle,
  Calendar,
  Check,
  Copy,
  ExternalLink,
  Flag,
  ImagePlus,
  Megaphone,
  Pause,
  Pencil,
  Play,
  Plus,
  Square,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import "@/app/pages/fanpage.css";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  REPORT_REASON_COPY_KEYS,
  REPORT_REASONS,
  type ReportReason,
} from "@/lib/admin-dashboard-contract";
import {
  createFanpagePromotion,
  deleteFanpagePromotion,
  listFanpagePromotions,
  reportFanpagePromotion,
  transitionFanpagePromotionStatus,
  updateFanpagePromotion,
  uploadFanpageMedia,
} from "@/lib/fanpage-api";
import {
  FANPAGE_IMAGE_TYPES,
  PROMOTION_AUDIENCES,
  PROMOTION_MAX_MEDIA,
  PROMOTION_STATUSES,
  PROMOTION_TYPES,
  isSafeMediaUrl,
  mapFanpageError,
  validateFanpageImageFile,
  validatePromotionInput,
  type CreateFanpagePromotionInput,
  type FanpageDto,
  type FanpagePromotionDto,
  type PromotionAudience,
  type PromotionStatus,
  type PromotionStatusAction,
  type PromotionType,
  type UpdateFanpagePromotionInput,
} from "@/lib/fanpage-contract";
import { DEFAULT_LOCALE, resolveLocaleTools, translate, type CopyKey, type Locale } from "@/lib/i18n";
import type { PlaceDetail } from "@/lib/place-contract";
import { SecureImage } from "./secure-media";
import { useSocial } from "./social-provider";

type Props = {
  page: FanpageDto;
  officialPlace: PlaceDetail | null;
  isOwner: boolean;
  isManager: boolean;
  followingNonce?: number;
  onOpenVerification?: () => void;
};

type MediaDraft = { mediaId: string; url: string };

const TYPE_COPY_KEYS: Record<PromotionType, CopyKey> = {
  PROMOTION: "fanpage.promoTypePromotion",
  OFFER: "fanpage.promoTypeOffer",
  EVENT: "fanpage.promoTypeEvent",
};

const STATUS_COPY_KEYS: Record<PromotionStatus, CopyKey> = {
  DRAFT: "fanpage.promoStatusDraft",
  SCHEDULED: "fanpage.promoStatusScheduled",
  ACTIVE: "fanpage.promoStatusActive",
  PAUSED: "fanpage.promoStatusPaused",
  ENDED: "fanpage.promoStatusEnded",
  EXPIRED: "fanpage.promoStatusExpired",
  REMOVED: "fanpage.promoStatusRemoved",
};

function safeLocale(social: unknown): {
  locale: Locale;
  t: (key: CopyKey, params?: Record<string, string | number>) => string;
} {
  if (typeof resolveLocaleTools === "function") {
    return resolveLocaleTools(social as { locale?: unknown; setLocale?: (next: Locale) => void });
  }
  return {
    locale: DEFAULT_LOCALE,
    t: (key, params) => (typeof translate === "function" ? translate(DEFAULT_LOCALE, key, params) : String(key)),
  };
}

function toDatetimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function toIsoOrNull(localValue: string): string | null {
  const trimmed = localValue.trim();
  if (!trimmed) return null;
  const d = new Date(trimmed);
  return Number.isNaN(d.getTime()) ? trimmed : d.toISOString();
}

function formatDateTime(value: string | null | undefined, locale: Locale): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString(locale === "en" ? "en-US" : "vi-VN");
}

function makeIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `promo-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function FanpagePromotionsPanel({
  page,
  officialPlace,
  isOwner,
  isManager,
  followingNonce = 0,
  onOpenVerification,
}: Props) {
  const social = useSocial();
  const { locale, t } = safeLocale(social);
  const authenticated = Boolean(social?.self?.id);
  const canManage = isOwner || isManager;
  const isOfficialVerified = Boolean(page.verified && page.officialPlaceId?.trim());
  const placeClosed =
    officialPlace?.businessStatus === "PERMANENTLY_CLOSED" ||
    officialPlace?.businessStatus === "RELOCATED";

  const [items, setItems] = useState<FanpagePromotionDto[]>([]);
  const [resolvedKey, setResolvedKey] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<PromotionType | "ALL">("ALL");
  const [statusFilter, setStatusFilter] = useState<PromotionStatus | "ALL">("ALL");
  const [reloadNonce, setReloadNonce] = useState(0);
  const queryKey = `${page.id}:${typeFilter}:${canManage ? statusFilter : "ACTIVE"}:${authenticated}:${reloadNonce}:${followingNonce}`;
  const loading = isOfficialVerified && resolvedKey !== queryKey;

  // Composer / Editor state
  const [composerOpen, setComposerOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingStatus, setEditingStatus] = useState<PromotionStatus | null>(null);
  const [promoType, setPromoType] = useState<PromotionType>("PROMOTION");
  const [audience, setAudience] = useState<PromotionAudience>("PUBLIC");
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [startAt, setStartAt] = useState("");
  const [endAt, setEndAt] = useState("");
  const [ctaLabel, setCtaLabel] = useState("");
  const [ctaUrl, setCtaUrl] = useState("");
  const [discountLabel, setDiscountLabel] = useState("");
  const [voucherCode, setVoucherCode] = useState("");
  const [offerTerms, setOfferTerms] = useState("");
  const [maxRedemptions, setMaxRedemptions] = useState("");
  const [eventStartAt, setEventStartAt] = useState("");
  const [eventEndAt, setEventEndAt] = useState("");
  const [eventLocationNote, setEventLocationNote] = useState("");
  const [eventCapacity, setEventCapacity] = useState("");
  const [media, setMedia] = useState<MediaDraft[]>([]);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Report state
  const [reportingId, setReportingId] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState<ReportReason>("MISINFORMATION");
  const [reportNote, setReportNote] = useState("");
  const [reportSentId, setReportSentId] = useState<string | null>(null);
  const createIdempotencyRef = useRef<{ fingerprint: string; key: string } | null>(null);

  useEffect(() => {
    if (!isOfficialVerified) return;
    let cancelled = false;
    listFanpagePromotions(page.id, {
      type: typeFilter === "ALL" ? undefined : typeFilter,
      status: canManage && statusFilter !== "ALL" ? statusFilter : undefined,
      page: 0,
      size: 20,
      anonymous: !authenticated,
    })
      .then((res) => {
        if (!cancelled) {
          setItems(res.content);
          setLoadError(null);
          setResolvedKey(queryKey);
        }
      })
      .catch((cause) => {
        if (!cancelled) {
          setLoadError(mapFanpageError(cause, "manage_promotions", locale));
          setResolvedKey(queryKey);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [page.id, isOfficialVerified, canManage, authenticated, typeFilter, statusFilter, reloadNonce, followingNonce, locale, queryKey]);

  function resetForm() {
    setEditingId(null);
    setEditingStatus(null);
    setPromoType("PROMOTION");
    setAudience("PUBLIC");
    setTitle("");
    setSummary("");
    setStartAt("");
    setEndAt("");
    setCtaLabel("");
    setCtaUrl("");
    setDiscountLabel("");
    setVoucherCode("");
    setOfferTerms("");
    setMaxRedemptions("");
    setEventStartAt("");
    setEventEndAt("");
    setEventLocationNote("");
    setEventCapacity("");
    setMedia([]);
    setActionError(null);
    createIdempotencyRef.current = null;
  }

  function startEdit(item: FanpagePromotionDto) {
    setEditingId(item.id);
    setEditingStatus(item.status);
    setPromoType(item.type);
    setAudience(item.audience);
    setTitle(item.title);
    setSummary(item.summary);
    setStartAt(toDatetimeLocalValue(item.startAt));
    setEndAt(toDatetimeLocalValue(item.endAt));
    setCtaLabel(item.ctaLabel ?? "");
    setCtaUrl(item.ctaUrl ?? "");
    setDiscountLabel(item.discountLabel ?? "");
    setVoucherCode(item.voucherCode ?? "");
    setOfferTerms(item.offerTerms ?? "");
    setMaxRedemptions(item.maxRedemptions != null ? String(item.maxRedemptions) : "");
    setEventStartAt(toDatetimeLocalValue(item.eventStartAt));
    setEventEndAt(toDatetimeLocalValue(item.eventEndAt));
    setEventLocationNote(item.eventLocationNote ?? "");
    setEventCapacity(item.eventCapacity != null ? String(item.eventCapacity) : "");
    setMedia(item.media.map((m) => ({ mediaId: m.mediaId, url: m.url })));
    setActionError(null);
    setComposerOpen(true);
  }

  async function handleImageUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (media.length >= PROMOTION_MAX_MEDIA) {
      setActionError(locale === "en" ? `Maximum ${PROMOTION_MAX_MEDIA} images.` : `Tối đa ${PROMOTION_MAX_MEDIA} ảnh.`);
      return;
    }
    const err = validateFanpageImageFile(file, locale);
    if (err) {
      setActionError(err);
      return;
    }
    setUploading(true);
    setActionError(null);
    try {
      const uploaded = await uploadFanpageMedia(file, "PAGE");
      setMedia((prev) => [...prev, { mediaId: uploaded.id, url: uploaded.url }]);
    } catch (cause) {
      setActionError(mapFanpageError(cause, "upload_media", locale));
    } finally {
      setUploading(false);
    }
  }

  function matchesActiveFilters(item: FanpagePromotionDto): boolean {
    return (
      (typeFilter === "ALL" || item.type === typeFilter) &&
      (!canManage || statusFilter === "ALL" || item.status === statusFilter)
    );
  }

  async function submitForm(publishNow: boolean, event?: FormEvent) {
    event?.preventDefault();
    setActionError(null);
    const effectivePublishNow = editingId
      ? editingStatus === "ACTIVE" || editingStatus === "SCHEDULED"
      : publishNow;
    const basePayload: CreateFanpagePromotionInput = {
      type: promoType,
      title: title.trim(),
      summary: summary.trim(),
      audience,
      mediaIds: media.map((m) => m.mediaId),
      startAt: toIsoOrNull(startAt),
      endAt: toIsoOrNull(endAt),
      ctaLabel: ctaLabel.trim() || null,
      ctaUrl: ctaUrl.trim() || null,
      ...(promoType === "OFFER"
        ? {
            discountLabel: discountLabel.trim(),
            voucherCode: voucherCode.trim() || null,
            offerTerms: offerTerms.trim() || null,
            maxRedemptions: maxRedemptions.trim() ? Number(maxRedemptions.trim()) : null,
          }
        : {}),
      ...(promoType === "EVENT"
        ? {
            eventStartAt: toIsoOrNull(eventStartAt),
            eventEndAt: toIsoOrNull(eventEndAt),
            eventLocationNote: eventLocationNote.trim() || null,
            eventCapacity: eventCapacity.trim() ? Number(eventCapacity.trim()) : null,
          }
        : {}),
      publishNow: effectivePublishNow,
    };

    const validationError = validatePromotionInput(
      basePayload as CreateFanpagePromotionInput & Record<string, unknown>,
      locale,
    );
    if (validationError) {
      setActionError(validationError);
      return;
    }

    setSubmitting(true);
    try {
      if (editingId) {
        const { publishNow: _ignored, type: _immutableType, ...patchBody } = basePayload;
        void _ignored;
        void _immutableType;
        const updated = await updateFanpagePromotion(page.id, editingId, patchBody as UpdateFanpagePromotionInput);
        setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)).filter(matchesActiveFilters));
      } else {
        const fingerprint = JSON.stringify(basePayload);
        const idempotencyKey =
          createIdempotencyRef.current?.fingerprint === fingerprint
            ? createIdempotencyRef.current.key
            : makeIdempotencyKey();
        createIdempotencyRef.current = { fingerprint, key: idempotencyKey };
        const created = await createFanpagePromotion(page.id, basePayload, idempotencyKey);
        setItems((prev) => (matchesActiveFilters(created) ? [created, ...prev] : prev));
      }
      setReloadNonce((n) => n + 1);
      resetForm();
      setComposerOpen(false);
    } catch (cause) {
      setActionError(mapFanpageError(cause, "manage_promotions", locale));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleTransition(id: string, action: PromotionStatusAction) {
    setActionError(null);
    try {
      const updated = await transitionFanpagePromotionStatus(page.id, id, action);
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)).filter(matchesActiveFilters));
      setReloadNonce((n) => n + 1);
    } catch (cause) {
      setActionError(mapFanpageError(cause, "manage_promotions", locale));
    }
  }

  async function handleDeleteDraft(id: string) {
    setActionError(null);
    try {
      await deleteFanpagePromotion(page.id, id);
      setItems((prev) => prev.filter((it) => it.id !== id));
    } catch (cause) {
      setActionError(mapFanpageError(cause, "manage_promotions", locale));
    }
  }

  async function handleSubmitReport(id: string) {
    setActionError(null);
    try {
      await reportFanpagePromotion(id, reportReason, reportNote);
      setReportingId(null);
      setReportNote("");
      setReportSentId(id);
    } catch (cause) {
      setActionError(mapFanpageError(cause, "manage_promotions", locale));
    }
  }

  function handleCopyVoucher(id: string, code: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(code);
    }
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
  }

  if (!isOfficialVerified) {
    return (
      <div className="bento-shell" data-testid="fanpage-promo-unverified">
        <section className="bento-core p-4 sm:p-5 flex flex-col gap-3">
          <div className="flex items-start gap-2.5 text-sm" style={{ color: "var(--text-main)" }}>
            <AlertTriangle size={18} className="shrink-0 mt-0.5" style={{ color: "var(--accent)" }} aria-hidden="true" />
            <p className="m-0">{t("fanpage.promoUnverifiedNotice")}</p>
          </div>
          {isOwner && onOpenVerification && (
            <div>
              <Button
                type="button"
                size="sm"
                data-testid="fanpage-promo-verify-shortcut"
                onClick={onOpenVerification}
                className="rounded-full"
              >
                {t("fanpage.promoVerifyShortcut")}
              </Button>
            </div>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 min-w-0">
      {/* Filter & Manager Header */}
      <div className="bento-shell">
        <section className="bento-core p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(["ALL", ...PROMOTION_TYPES] as const).map((tp) => (
                <button
                  key={tp}
                  type="button"
                  data-testid={`promo-type-filter-${tp}`}
                  onClick={() => setTypeFilter(tp)}
                  className="px-3 py-1 rounded-full text-xs font-semibold border cursor-pointer"
                  style={{
                    backgroundColor: typeFilter === tp ? "var(--accent)" : "var(--surface-subtle)",
                    color: typeFilter === tp ? "var(--accent-fg)" : "var(--text-main)",
                    borderColor: typeFilter === tp ? "var(--accent)" : "var(--border-subtle)",
                  }}
                >
                  {tp === "ALL" ? t("fanpage.promoStatusAll") : t(TYPE_COPY_KEYS[tp])}
                </button>
              ))}
            </div>

            {canManage && !placeClosed && (
              <Button
                type="button"
                size="sm"
                data-testid="fanpage-promo-toggle-composer"
                onClick={() => {
                  if (composerOpen) {
                    resetForm();
                    setComposerOpen(false);
                  } else {
                    resetForm();
                    setComposerOpen(true);
                  }
                }}
                className="rounded-full gap-1.5"
                style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}
              >
                {composerOpen ? <X size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
                <span>{composerOpen ? t("fanpage.cancel") : t("fanpage.promoCreateCta")}</span>
              </Button>
            )}
          </div>

          {canManage && (
            <div className="flex flex-wrap items-center gap-1.5">
              {(["ALL", ...PROMOTION_STATUSES] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  data-testid={`promo-status-filter-${st}`}
                  onClick={() => setStatusFilter(st)}
                  className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold border cursor-pointer"
                  style={{
                    backgroundColor: statusFilter === st ? "var(--accent-soft)" : "transparent",
                    color: statusFilter === st ? "var(--accent-ink)" : "var(--text-sub)",
                    borderColor: statusFilter === st ? "var(--border-accent)" : "var(--border-subtle)",
                  }}
                >
                  {st === "ALL" ? t("fanpage.promoStatusAll") : t(STATUS_COPY_KEYS[st])}
                </button>
              ))}
            </div>
          )}

          {actionError && (
            <div role="alert" className="rounded-xl border px-3 py-2 text-xs font-medium" style={{ borderColor: "var(--danger, #dc2626)", color: "var(--danger, #dc2626)" }}>
              {actionError}
            </div>
          )}
        </section>
      </div>

      {/* Composer / Editor */}
      {canManage && composerOpen && (
        <div className="bento-shell" data-testid="fanpage-promo-composer">
          <form onSubmit={(e) => void submitForm(true, e)} className="bento-core p-4 sm:p-5 flex flex-col gap-3">
            <h3 className="m-0 text-sm font-bold" style={{ color: "var(--text-main)" }}>
              {editingId ? t("fanpage.promoEditHeading") : t("fanpage.promoCreateCta")}
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-xs font-semibold">
                <span style={{ color: "var(--text-sub)" }}>{t("fanpage.promoTypeLabel")}</span>
                <select
                  data-testid="fanpage-promo-type-select"
                  value={promoType}
                  disabled={Boolean(editingId)}
                  onChange={(e) => setPromoType(e.target.value as PromotionType)}
                  className="h-9 rounded-xl border px-3 text-sm"
                  style={{ backgroundColor: "var(--surface-card)", borderColor: "var(--border-strong)", color: "var(--text-main)" }}
                >
                  {PROMOTION_TYPES.map((tp) => (
                    <option key={tp} value={tp}>{t(TYPE_COPY_KEYS[tp])}</option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1 text-xs font-semibold">
                <span style={{ color: "var(--text-sub)" }}>{t("fanpage.promoAudienceLabel")}</span>
                <select
                  data-testid="fanpage-promo-audience-select"
                  value={audience}
                  onChange={(e) => setAudience(e.target.value as PromotionAudience)}
                  className="h-9 rounded-xl border px-3 text-sm"
                  style={{ backgroundColor: "var(--surface-card)", borderColor: "var(--border-strong)", color: "var(--text-main)" }}
                >
                  {PROMOTION_AUDIENCES.map((aud) => (
                    <option key={aud} value={aud}>
                      {aud === "PUBLIC" ? t("fanpage.promoAudiencePublic") : t("fanpage.promoAudienceFollowers")}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="flex flex-col gap-1 text-xs font-semibold">
              <span style={{ color: "var(--text-sub)" }}>{t("fanpage.promoTitleLabel")}</span>
              <Input
                data-testid="fanpage-promo-title-input"
                value={title}
                maxLength={160}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </label>

            <label className="flex flex-col gap-1 text-xs font-semibold">
              <span style={{ color: "var(--text-sub)" }}>{t("fanpage.promoSummaryLabel")}</span>
              <Textarea
                data-testid="fanpage-promo-summary-input"
                value={summary}
                maxLength={2000}
                rows={3}
                onChange={(e) => setSummary(e.target.value)}
                required
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-xs font-semibold">
                <span style={{ color: "var(--text-sub)" }}>{t("fanpage.promoStartAtLabel")}</span>
                <Input type="datetime-local" value={startAt} onChange={(e) => setStartAt(e.target.value)} />
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold">
                <span style={{ color: "var(--text-sub)" }}>{t("fanpage.promoEndAtLabel")}</span>
                <Input type="datetime-local" value={endAt} onChange={(e) => setEndAt(e.target.value)} />
              </label>
            </div>

            {promoType === "OFFER" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1 text-xs font-semibold">
                  <span style={{ color: "var(--text-sub)" }}>{t("fanpage.promoDiscountLabel")}</span>
                  <Input
                    data-testid="fanpage-promo-discount-input"
                    value={discountLabel}
                    maxLength={80}
                    onChange={(e) => setDiscountLabel(e.target.value)}
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-semibold">
                  <span style={{ color: "var(--text-sub)" }}>{t("fanpage.promoVoucherCodeLabel")}</span>
                  <Input
                    data-testid="fanpage-promo-voucher-input"
                    value={voucherCode}
                    maxLength={40}
                    onChange={(e) => setVoucherCode(e.target.value)}
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-semibold sm:col-span-2">
                  <span style={{ color: "var(--text-sub)" }}>{t("fanpage.promoOfferTermsLabel")}</span>
                  <Textarea
                    value={offerTerms}
                    maxLength={1000}
                    rows={2}
                    onChange={(e) => setOfferTerms(e.target.value)}
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-semibold">
                  <span style={{ color: "var(--text-sub)" }}>{t("fanpage.promoMaxRedemptionsLabel")}</span>
                  <Input
                    type="number"
                    min={1}
                    max={1000000}
                    value={maxRedemptions}
                    onChange={(e) => setMaxRedemptions(e.target.value)}
                  />
                </label>
              </div>
            )}

            {promoType === "EVENT" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1 text-xs font-semibold">
                  <span style={{ color: "var(--text-sub)" }}>{t("fanpage.promoEventStartLabel")}</span>
                  <Input
                    data-testid="fanpage-promo-event-start-input"
                    type="datetime-local"
                    value={eventStartAt}
                    onChange={(e) => setEventStartAt(e.target.value)}
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-semibold">
                  <span style={{ color: "var(--text-sub)" }}>{t("fanpage.promoEventEndLabel")}</span>
                  <Input
                    data-testid="fanpage-promo-event-end-input"
                    type="datetime-local"
                    value={eventEndAt}
                    onChange={(e) => setEventEndAt(e.target.value)}
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-semibold">
                  <span style={{ color: "var(--text-sub)" }}>{t("fanpage.promoEventLocationLabel")}</span>
                  <Input
                    data-testid="fanpage-promo-event-location-input"
                    value={eventLocationNote}
                    maxLength={255}
                    onChange={(e) => setEventLocationNote(e.target.value)}
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-semibold">
                  <span style={{ color: "var(--text-sub)" }}>{t("fanpage.promoEventCapacityLabel")}</span>
                  <Input
                    type="number"
                    min={1}
                    max={100000}
                    value={eventCapacity}
                    onChange={(e) => setEventCapacity(e.target.value)}
                  />
                </label>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-xs font-semibold">
                <span style={{ color: "var(--text-sub)" }}>{t("fanpage.promoCtaLabel")}</span>
                <Input value={ctaLabel} maxLength={60} onChange={(e) => setCtaLabel(e.target.value)} />
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold">
                <span style={{ color: "var(--text-sub)" }}>{t("fanpage.promoCtaUrlLabel")}</span>
                <Input value={ctaUrl} maxLength={500} onChange={(e) => setCtaUrl(e.target.value)} />
              </label>
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-xs font-semibold" style={{ color: "var(--text-sub)" }}>
                {t("fanpage.promoMediaLabel")}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {media.map((img) => (
                  <div key={img.mediaId} className="relative w-16 h-16 rounded-xl overflow-hidden border">
                    {isSafeMediaUrl(img.url) && (
                      <SecureImage src={img.url} alt="" className="w-full h-full object-cover" />
                    )}
                    <button
                      type="button"
                      onClick={() => setMedia((prev) => prev.filter((m) => m.mediaId !== img.mediaId))}
                      className="absolute top-0.5 right-0.5 rounded-full p-0.5 bg-black/70 text-white border-0 cursor-pointer"
                      aria-label={t("fanpage.infoRemovePhoto")}
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
                {media.length < PROMOTION_MAX_MEDIA && (
                  <label className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold cursor-pointer">
                    <ImagePlus size={14} aria-hidden="true" />
                    <span>{uploading ? t("fanpage.infoSaving") : t("fanpage.infoAddPhoto")}</span>
                    <input
                      type="file"
                      accept={FANPAGE_IMAGE_TYPES.join(",")}
                      className="sr-only"
                      disabled={uploading}
                      onChange={(e) => void handleImageUpload(e)}
                    />
                  </label>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              {!editingId && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={submitting}
                  data-testid="fanpage-promo-save-draft"
                  onClick={() => void submitForm(false)}
                >
                  {t("fanpage.promoSaveDraft")}
                </Button>
              )}
              <Button
                type="submit"
                disabled={submitting}
                data-testid="fanpage-promo-submit"
                style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}
              >
                {editingId ? t("fanpage.promoSaveChanges") : t("fanpage.promoPublishNow")}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* List */}
      {loading ? (
        <p role="status" className="text-xs px-3 py-2" style={{ color: "var(--text-sub)" }}>
          {t("fanpage.loading")}
        </p>
      ) : loadError ? (
        <div role="alert" className="bento-shell">
          <div className="bento-core p-4 flex items-center justify-between gap-2 text-sm">
            <span>{loadError}</span>
            <Button type="button" size="sm" variant="outline" onClick={() => setReloadNonce((n) => n + 1)}>
              {t("fanpage.infoRetry")}
            </Button>
          </div>
        </div>
      ) : items.length === 0 ? (
        <div className="bento-shell">
          <div className="bento-core p-5 text-sm text-center" style={{ color: "var(--text-sub)" }}>
            {t("fanpage.promoEmpty")}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {items.map((item) => (
            <article key={item.id} className="bento-shell" data-testid={`promo-card-${item.id}`}>
              <div className="bento-core p-4 sm:p-5 flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold" style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-ink)" }}>
                      {item.type === "EVENT" ? <Calendar size={12} /> : item.type === "OFFER" ? <Tag size={12} /> : <Megaphone size={12} />}
                      <span>{t(TYPE_COPY_KEYS[item.type])}</span>
                    </span>
                    <span className="rounded-full border px-2.5 py-0.5 text-xs font-semibold" style={{ borderColor: "var(--border-subtle)", color: "var(--text-sub)" }}>
                      {t(STATUS_COPY_KEYS[item.status])}
                    </span>
                    {item.audience === "FOLLOWERS_ONLY" && (
                      <span
                        data-testid={`promo-followers-badge-${item.id}`}
                        className="rounded-full px-2.5 py-0.5 text-xs font-semibold"
                        style={{ backgroundColor: "var(--surface-subtle)", color: "var(--text-main)" }}
                      >
                        {t("fanpage.promoAudienceFollowers")}
                      </span>
                    )}
                  </div>
                  {item.publishedAt && (
                    <time dateTime={item.publishedAt} className="text-xs tabular-nums" style={{ color: "var(--text-sub)" }}>
                      {formatDateTime(item.publishedAt, locale)}
                    </time>
                  )}
                </div>

                <h4 className="m-0 text-base font-bold" style={{ color: "var(--text-main)" }}>
                  {item.title}
                </h4>
                <p className="m-0 text-sm whitespace-pre-wrap" style={{ color: "var(--text-main)" }}>
                  {item.summary}
                </p>

                {item.type === "OFFER" && (item.discountLabel || item.voucherCode) && (
                  <div className="rounded-xl border p-3 flex flex-wrap items-center justify-between gap-2" style={{ backgroundColor: "var(--surface-subtle)", borderColor: "var(--border-subtle)" }}>
                    <div className="flex flex-wrap items-center gap-2 text-sm font-bold">
                      {item.discountLabel && <span>{item.discountLabel}</span>}
                      {item.voucherCode && (
                        <code className="rounded-lg border px-2 py-0.5 text-xs font-mono">
                          {item.voucherCode}
                        </code>
                      )}
                    </div>
                    {item.voucherCode && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => handleCopyVoucher(item.id, item.voucherCode!)}
                      >
                        {copiedId === item.id ? <Check size={13} /> : <Copy size={13} />}
                        <span>{copiedId === item.id ? t("fanpage.promoVoucherCopied") : t("fanpage.promoCopyVoucher")}</span>
                      </Button>
                    )}
                  </div>
                )}

                {item.type === "EVENT" && item.eventStartAt && item.eventEndAt && (
                  <div className="rounded-xl border p-3 text-xs flex flex-col gap-1" style={{ backgroundColor: "var(--surface-subtle)", borderColor: "var(--border-subtle)", color: "var(--text-sub)" }}>
                    <span>
                      {formatDateTime(item.eventStartAt, locale)} → {formatDateTime(item.eventEndAt, locale)}
                    </span>
                    {item.eventLocationNote && <span>{item.eventLocationNote}</span>}
                  </div>
                )}

                {item.media.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {item.media.map((img) =>
                      isSafeMediaUrl(img.url) ? (
                        <SecureImage
                          key={img.mediaId}
                          src={img.url}
                          alt={item.title}
                          className="w-24 h-24 rounded-xl object-cover border"
                        />
                      ) : null,
                    )}
                  </div>
                )}

                {item.ctaUrl && (
                  <div>
                    <a
                      href={item.ctaUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-semibold hover:underline"
                      style={{ color: "var(--accent)" }}
                    >
                      <span>{item.ctaLabel || item.ctaUrl}</span>
                      <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  </div>
                )}

                {item.status === "REMOVED" && (
                  <div
                    data-testid={`promo-removed-badge-${item.id}`}
                    className="rounded-xl border px-3 py-2 text-xs font-medium"
                    style={{ borderColor: "var(--danger, #dc2626)", color: "var(--danger, #dc2626)" }}
                  >
                    {t("fanpage.promoRemovedNotice")}
                    {item.moderationReason ? ` (${item.moderationReason})` : ""}
                  </div>
                )}

                {canManage && item.status !== "REMOVED" && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {item.status === "DRAFT" && (
                      <Button
                        type="button"
                        size="sm"
                        data-testid={`promo-publish-${item.id}`}
                        onClick={() => void handleTransition(item.id, "PUBLISH")}
                      >
                        <Play size={12} />
                        <span>{t("fanpage.promoActionPublish")}</span>
                      </Button>
                    )}
                    {(item.status === "ACTIVE" || item.status === "SCHEDULED") && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid={`promo-pause-${item.id}`}
                        onClick={() => void handleTransition(item.id, "PAUSE")}
                      >
                        <Pause size={12} />
                        <span>{t("fanpage.promoActionPause")}</span>
                      </Button>
                    )}
                    {item.status === "PAUSED" && (
                      <Button
                        type="button"
                        size="sm"
                        data-testid={`promo-resume-${item.id}`}
                        onClick={() => void handleTransition(item.id, "RESUME")}
                      >
                        <Play size={12} />
                        <span>{t("fanpage.promoActionResume")}</span>
                      </Button>
                    )}
                    {(item.status === "DRAFT" || item.status === "SCHEDULED" || item.status === "ACTIVE" || item.status === "PAUSED") && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          data-testid={`promo-edit-${item.id}`}
                          onClick={() => startEdit(item)}
                        >
                          <Pencil size={12} />
                          <span>{t("fanpage.promoActionEdit")}</span>
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          data-testid={`promo-end-${item.id}`}
                          onClick={() => void handleTransition(item.id, "END")}
                        >
                          <Square size={12} />
                          <span>{t("fanpage.promoActionEnd")}</span>
                        </Button>
                      </>
                    )}
                    {item.status === "DRAFT" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid={`promo-delete-${item.id}`}
                        onClick={() => void handleDeleteDraft(item.id)}
                      >
                        <Trash2 size={12} />
                        <span>{t("fanpage.promoActionDelete")}</span>
                      </Button>
                    )}
                  </div>
                )}

                {!canManage && authenticated && item.status === "ACTIVE" && (
                  <div className="flex flex-col gap-2 pt-1">
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid={`promo-report-btn-${item.id}`}
                        onClick={() => setReportingId((prev) => (prev === item.id ? null : item.id))}
                      >
                        <Flag size={12} />
                        <span>{t("fanpage.promoReportCta")}</span>
                      </Button>
                      {reportSentId === item.id && (
                        <span role="status" className="text-xs font-medium" style={{ color: "var(--accent)" }}>
                          {t("fanpage.promoReportSent")}
                        </span>
                      )}
                    </div>

                    {reportingId === item.id && (
                      <div className="rounded-xl border p-3 flex flex-col gap-2" style={{ backgroundColor: "var(--surface-subtle)", borderColor: "var(--border-subtle)" }}>
                        <label className="flex flex-col gap-1 text-xs font-semibold">
                          <span>{t("fanpage.promoReportReasonLabel")}</span>
                          <select
                            value={reportReason}
                            onChange={(e) => setReportReason(e.target.value as ReportReason)}
                            className="h-8 rounded-lg border px-2 text-xs"
                          >
                            {REPORT_REASONS.map((r) => (
                              <option key={r} value={r}>{t(REPORT_REASON_COPY_KEYS[r])}</option>
                            ))}
                          </select>
                        </label>
                        <Input
                          placeholder={t("fanpage.promoReportNoteLabel")}
                          value={reportNote}
                          onChange={(e) => setReportNote(e.target.value)}
                        />
                        <div className="flex justify-end gap-2">
                          <Button
                            type="button"
                            size="sm"
                            data-testid={`promo-report-submit-${item.id}`}
                            onClick={() => void handleSubmitReport(item.id)}
                          >
                            {t("fanpage.promoReportSubmit")}
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
