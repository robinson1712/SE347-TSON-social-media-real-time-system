"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  BadgeCheck,
  Calendar,
  Check,
  Copy,
  ExternalLink,
  Flag,
  Megaphone,
  Tag,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { SecureImage } from "@/components/secure-media";
import {
  REPORT_REASON_COPY_KEYS,
  REPORT_REASONS,
  type ReportReason,
} from "@/lib/admin-dashboard-contract";
import { listPlacePromotions, reportFanpagePromotion } from "@/lib/fanpage-api";
import {
  isSafeMediaUrl,
  type FanpagePromotionDto,
  type PromotionType,
} from "@/lib/fanpage-contract";
import { DEFAULT_LOCALE, translate, type CopyKey, type Locale } from "@/lib/i18n";
import type { PlaceBusinessStatus } from "@/lib/place-contract";

type Props = {
  placeId: string;
  placeBusinessStatus?: PlaceBusinessStatus;
  authenticated: boolean;
  locale: Locale;
};

const TYPE_COPY_KEYS: Record<PromotionType, CopyKey> = {
  PROMOTION: "fanpage.promoTypePromotion",
  OFFER: "fanpage.promoTypeOffer",
  EVENT: "fanpage.promoTypeEvent",
};

function formatDateTime(value: string | null | undefined, locale: Locale): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString(locale === "en" ? "en-US" : "vi-VN");
}

function filterVisibleUrl(url: string | null | undefined, authenticated: boolean): string | null {
  if (!url || !isSafeMediaUrl(url)) return null;
  if (!authenticated && url.startsWith("/api/media/")) return null;
  return url;
}

export function PlaceOfficialPromotionsSection({
  placeId,
  placeBusinessStatus,
  authenticated,
  locale,
}: Props) {
  const safeLoc = locale || DEFAULT_LOCALE;
  const t = (key: CopyKey, params?: Record<string, string | number>) => translate(safeLoc, key, params);

  const [loaded, setLoaded] = useState<{ placeId: string; items: FanpagePromotionDto[] }>({
    placeId: "",
    items: [],
  });
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [reportingId, setReportingId] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState<ReportReason>("MISINFORMATION");
  const [reportNote, setReportNote] = useState("");
  const [reportSentId, setReportSentId] = useState<string | null>(null);
  const [reportError, setReportError] = useState<{ id: string; message: string } | null>(null);

  const permanentlyClosed =
    placeBusinessStatus === "PERMANENTLY_CLOSED" || placeBusinessStatus === "RELOCATED";

  useEffect(() => {
    if (!placeId || permanentlyClosed) {
      return;
    }
    const controller = new AbortController();
    listPlacePromotions(placeId, {
      anonymous: !authenticated,
      signal: controller.signal,
      page: 0,
      size: 10,
    })
      .then((res) => {
        if (!controller.signal.aborted) {
          setLoaded({ placeId, items: res.content });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setLoaded({ placeId, items: [] });
        }
      });
    return () => controller.abort();
  }, [placeId, authenticated, permanentlyClosed]);

  const items = loaded.placeId === placeId ? loaded.items : [];

  if (permanentlyClosed || items.length === 0) {
    return null;
  }

  function handleCopyVoucher(id: string, code: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(code);
    }
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
  }

  async function handleSubmitReport(id: string) {
    setReportError(null);
    try {
      await reportFanpagePromotion(id, reportReason, reportNote);
      setReportingId(null);
      setReportNote("");
      setReportSentId(id);
    } catch {
      setReportError({ id, message: t("fanpage.promoReportError") });
    }
  }

  return (
    <section
      data-testid="place-official-promotions"
      className="bento-shell"
      aria-label={t("place.officialPromotionsHeading")}
    >
      <div className="bento-core p-4 sm:p-5 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="m-0 text-base font-bold text-foreground">
              {t("place.officialPromotionsHeading")}
            </h3>
            <span
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border"
              style={{
                backgroundColor: "var(--accent-soft)",
                color: "var(--accent-ink)",
                borderColor: "var(--border-accent)",
              }}
            >
              <BadgeCheck size={12} aria-hidden="true" />
              <span>{t("place.officialPromotionsDisclaimer")}</span>
            </span>
          </div>
          {authenticated && (
            <Link
              href={`/pages/${encodeURIComponent(items[0].fanpageId)}`}
              className="text-xs font-semibold no-underline hover:underline"
              style={{ color: "var(--accent-ink)" }}
            >
              {t("place.officialFanpageViewPage")}
            </Link>
          )}
        </div>

        <div className="flex flex-col gap-3">
          {items.map((item) => {
            const visibleMedia = item.media
              .map((m) => ({ mediaId: m.mediaId, url: filterVisibleUrl(m.url, authenticated) }))
              .filter((m): m is { mediaId: string; url: string } => Boolean(m.url));

            return (
              <article
                key={item.id}
                data-testid={`place-promo-card-${item.id}`}
                className="rounded-2xl border p-3.5 flex flex-col gap-2.5"
                style={{
                  backgroundColor: "var(--surface-subtle)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold"
                      style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-ink)" }}
                    >
                      {item.type === "EVENT" ? (
                        <Calendar size={12} />
                      ) : item.type === "OFFER" ? (
                        <Tag size={12} />
                      ) : (
                        <Megaphone size={12} />
                      )}
                      <span>{t(TYPE_COPY_KEYS[item.type])}</span>
                    </span>
                    {item.audience === "FOLLOWERS_ONLY" && (
                      <span
                        className="rounded-full border px-2 py-0.5 text-[11px] font-semibold"
                        style={{ borderColor: "var(--border-subtle)", color: "var(--text-sub)" }}
                      >
                        {t("fanpage.promoAudienceFollowers")}
                      </span>
                    )}
                  </div>
                  <span className="text-xs font-medium" style={{ color: "var(--text-sub)" }}>
                    {item.fanpageName}
                  </span>
                </div>

                <h4 className="m-0 text-sm font-bold text-foreground">{item.title}</h4>
                <p className="m-0 text-sm text-foreground whitespace-pre-wrap">{item.summary}</p>

                {item.type === "OFFER" && (item.discountLabel || item.voucherCode) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-background/60 px-3 py-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                      {item.discountLabel && <span>{item.discountLabel}</span>}
                      {item.voucherCode && (
                        <code className="rounded border px-1.5 py-0.5 font-mono">{item.voucherCode}</code>
                      )}
                    </div>
                    {item.voucherCode && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => handleCopyVoucher(item.id, item.voucherCode!)}
                      >
                        {copiedId === item.id ? <Check size={12} /> : <Copy size={12} />}
                        <span>
                          {copiedId === item.id ? t("fanpage.promoVoucherCopied") : t("fanpage.promoCopyVoucher")}
                        </span>
                      </Button>
                    )}
                  </div>
                )}

                {item.type === "EVENT" && item.eventStartAt && item.eventEndAt && (
                  <div className="text-xs flex flex-col gap-0.5" style={{ color: "var(--text-sub)" }}>
                    <span>
                      {formatDateTime(item.eventStartAt, safeLoc)} → {formatDateTime(item.eventEndAt, safeLoc)}
                    </span>
                    {item.eventLocationNote && <span>{item.eventLocationNote}</span>}
                  </div>
                )}

                {visibleMedia.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {visibleMedia.map((m) =>
                      m.url.startsWith("/api/media/") ? (
                        <SecureImage
                          key={m.mediaId}
                          src={m.url}
                          alt={item.title}
                          className="w-20 h-20 rounded-xl object-cover border"
                        />
                      ) : (
                        <img
                          key={m.mediaId}
                          src={m.url}
                          alt={item.title}
                          className="w-20 h-20 rounded-xl object-cover border"
                          loading="lazy"
                        />
                      ),
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  {item.ctaUrl ? (
                    <a
                      href={item.ctaUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-semibold hover:underline"
                      style={{ color: "var(--accent-ink)" }}
                    >
                      <span>{item.ctaLabel || item.ctaUrl}</span>
                      <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  ) : (
                    <span />
                  )}

                  {authenticated && (
                    <div className="flex items-center gap-2">
                      {reportSentId === item.id && (
                        <span className="text-xs" style={{ color: "var(--accent-ink)" }}>
                          {t("fanpage.promoReportSent")}
                        </span>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid={`place-promo-report-${item.id}`}
                        onClick={() => {
                          setReportError(null);
                          setReportingId((prev) => (prev === item.id ? null : item.id));
                        }}
                      >
                        <Flag size={12} />
                        <span>{t("fanpage.promoReportCta")}</span>
                      </Button>
                    </div>
                  )}
                </div>

                {authenticated && reportingId === item.id && (
                  <div className="rounded-xl border p-2.5 flex flex-col gap-2 bg-background/80">
                    <select
                      value={reportReason}
                      onChange={(e) => setReportReason(e.target.value as ReportReason)}
                      className="h-8 rounded-lg border px-2 text-xs"
                    >
                      {REPORT_REASONS.map((r) => (
                        <option key={r} value={r}>{t(REPORT_REASON_COPY_KEYS[r])}</option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={reportNote}
                      placeholder={t("fanpage.promoReportNoteLabel")}
                      onChange={(e) => setReportNote(e.target.value)}
                      className="h-8 rounded-lg border px-2 text-xs"
                    />
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        size="sm"
                        data-testid={`place-promo-report-submit-${item.id}`}
                        onClick={() => void handleSubmitReport(item.id)}
                      >
                        {t("fanpage.promoReportSubmit")}
                      </Button>
                    </div>
                    {reportError?.id === item.id && (
                      <p
                        role="alert"
                        data-testid={`place-promo-report-error-${item.id}`}
                        className="m-0 text-xs font-medium"
                        style={{ color: "var(--danger, #dc2626)" }}
                      >
                        {reportError.message}
                      </p>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
