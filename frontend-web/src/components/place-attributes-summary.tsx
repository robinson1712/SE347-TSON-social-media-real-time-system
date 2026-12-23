"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Star, ThumbsDown, ThumbsUp } from "lucide-react";
import { api, ApiError, SessionChangedError } from "@/lib/api-client";
import { normalizeLocale, translate, type CopyKey, type Locale } from "@/lib/i18n";
import {
  attributeLabel,
  parsePlaceAttributes,
  type PlaceAttributesSummary as PlaceAttributesSummaryData,
} from "@/lib/place-contract";
import { sanitizeUiError } from "@/lib/ui-error";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

export type PlaceAttributesSummaryProps = {
  placeId: string;
  authenticated: boolean;
  revision?: number;
  locale?: Locale;
};

type SummaryState =
  | { scopeKey: string; requestKey: string; status: "loading" }
  | { scopeKey: string; requestKey: string; status: "unavailable" }
  | { scopeKey: string; requestKey: string; status: "error"; kind: "invalid" | "load"; cause?: unknown }
  | { scopeKey: string; requestKey: string; status: "ready"; data: PlaceAttributesSummaryData };

const subscribeVersion = (listener: () => void) => api.subscribe(listener);
const getVersionSnapshot = () => api.getVersion();
const getServerVersionSnapshot = () => -1;

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

export function PlaceAttributesSummary({
  placeId,
  authenticated,
  revision = 0,
  locale: localeProp,
}: PlaceAttributesSummaryProps) {
  const locale = normalizeLocale(localeProp);
  const t = (key: CopyKey, params?: Record<string, string | number>) => translate(locale, key, params);
  const version = useSyncExternalStore(
    subscribeVersion,
    getVersionSnapshot,
    getServerVersionSnapshot,
  );

  const [rawExpanded, setRawExpanded] = useState<{ placeId: string; value: boolean }>({
    placeId,
    value: false,
  });
  const expanded = rawExpanded.placeId === placeId ? rawExpanded.value : false;
  const [reload, setReload] = useState(0);
  const [rawState, setState] = useState<SummaryState | null>(null);
  const seqRef = useRef(0);

  const scopeKey = `${placeId}:${authenticated ? "auth" : "guest"}:${version}`;
  const requestKey = `${scopeKey}:${revision}:${reload}:${expanded ? "all" : "top"}`;

  useEffect(() => {
    if (!placeId || typeof api?.request !== "function") return;
    let active = true;
    const seq = ++seqRef.current;
    const epoch = api.getVersion();
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const path = `/api/places/${encodeURIComponent(placeId)}/attributes${expanded ? "?expanded=true" : ""}`;

    void api
      .request<unknown>(
        path,
        controller
          ? { signal: controller.signal, anonymous: !authenticated }
          : { anonymous: !authenticated },
      )
      .then(raw => {
        if (!active || seq !== seqRef.current || epoch !== api.getVersion()) return;
        const parsed = parsePlaceAttributes(raw, { expanded });
        if (!parsed || parsed.placeId !== placeId) {
          setState({ scopeKey, requestKey, status: "error", kind: "invalid" });
          return;
        }
        setState({ scopeKey, requestKey, status: "ready", data: parsed });
      })
      .catch(cause => {
        if (!active || seq !== seqRef.current || epoch !== api.getVersion()) return;
        if (cause instanceof SessionChangedError || isAbortError(cause)) return;
        if (
          cause instanceof ApiError &&
          (cause.status === 404 || cause.status === 501 || (!authenticated && cause.status === 401))
        ) {
          setState({ scopeKey, requestKey, status: "unavailable" });
          return;
        }
        setState({
          scopeKey,
          requestKey,
          status: "error",
          kind: "load",
          cause,
        });
      });

    return () => {
      active = false;
      controller?.abort();
    };
  }, [placeId, authenticated, expanded, scopeKey, requestKey]);

  const effectiveState: SummaryState =
    rawState && rawState.scopeKey === scopeKey && (rawState.requestKey === requestKey || rawState.status === "ready")
      ? rawState
      : { scopeKey, requestKey, status: "loading" };

  if (effectiveState.status === "unavailable") return null;

  if (effectiveState.status === "loading") {
    return (
      <section className="bento-shell" data-testid="place-attributes-summary" aria-label={t("place.attributesHeading")}>
        <div className="bento-core p-5 space-y-3" role="status" aria-label={t("place.attributesLoading")}>
          <span className="sr-only">{t("place.attributesLoading")}</span>
          <div className="space-y-1.5">
            <Skeleton className="h-4 w-40 rounded-md" />
            <Skeleton className="h-3 w-56 rounded-md" />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Skeleton className="h-20 w-full rounded-2xl" />
            <Skeleton className="h-20 w-full rounded-2xl" />
          </div>
        </div>
      </section>
    );
  }

  if (effectiveState.status === "error") {
    const errorMessage =
      effectiveState.kind === "invalid"
        ? t("place.attributesInvalidError")
        : sanitizeUiError(effectiveState.cause, t("place.attributesLoadError"), locale);
    return (
      <section className="bento-shell" data-testid="place-attributes-summary" aria-label={t("place.attributesHeading")}>
        <div className="bento-core space-y-2 p-4" role="alert">
          <p className="text-sm text-destructive m-0">{errorMessage}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="rounded-full"
            data-testid="place-attributes-retry"
            onClick={() => setReload(count => count + 1)}
          >
            {t("shell.retry")}
          </Button>
        </div>
      </section>
    );
  }

  const { data } = effectiveState;
  const isRefreshing = effectiveState.requestKey !== requestKey;
  const hasItems = data.advantages.length > 0 || data.disadvantages.length > 0;
  const showToggle = data.hasMore || expanded;

  const groups = [
    {
      kind: "pro" as const,
      testId: "place-pros-group",
      heading: t("place.attributesProsHeading", { count: data.advantages.length }),
      emptyCopy: t("place.attributesProsEmpty"),
      items: data.advantages.map(item => ({
        attributeId: item.attributeId,
        name: item.name,
        averageScore: item.averageScore,
        respondents: item.respondents,
        pct: Math.round(item.positiveRatio * 100),
        pctLabel: t("place.attributesPositivePct", { pct: Math.round(item.positiveRatio * 100) }),
      })),
      accentColor: "var(--accent-ink)",
      pillBg: "var(--accent-soft)",
      Icon: ThumbsUp,
    },
    {
      kind: "con" as const,
      testId: "place-cons-group",
      heading: t("place.attributesConsHeading", { count: data.disadvantages.length }),
      emptyCopy: t("place.attributesConsEmpty"),
      items: data.disadvantages.map(item => ({
        attributeId: item.attributeId,
        name: item.name,
        averageScore: item.averageScore,
        respondents: item.respondents,
        pct: Math.round(item.negativeRatio * 100),
        pctLabel: t("place.attributesNegativePct", { pct: Math.round(item.negativeRatio * 100) }),
      })),
      accentColor: "var(--danger)",
      pillBg: "color-mix(in srgb, var(--danger) 12%, transparent)",
      Icon: ThumbsDown,
    },
  ];

  const visibleGroups = groups.filter(group => group.items.length > 0);
  const onlyProsPresent = data.advantages.length > 0 && data.disadvantages.length === 0;
  const subtitleCopy =
    locale === "en"
      ? "Summarized from detailed community reviews"
      : "Tổng hợp từ đánh giá chi tiết của cộng đồng";

  return (
    <section
      className="bento-shell"
      data-testid="place-attributes-summary"
      data-attributes-empty={hasItems ? "false" : "true"}
      aria-label={t("place.attributesHeading")}
    >
      <div className="bento-core space-y-3 p-5 min-w-0">
        <div className="flex flex-wrap items-start justify-between gap-2.5">
          <div className="space-y-0.5 min-w-0 flex-1">
            <h3 className="text-base font-bold text-foreground m-0">{t("place.attributesHeading")}</h3>
            <p className="text-xs text-muted-foreground m-0">{subtitleCopy}</p>
          </div>
          {showToggle && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="place-attributes-expand-btn"
              aria-expanded={expanded ? "true" : "false"}
              disabled={isRefreshing}
              className="h-auto rounded-full px-3.5 py-1.5 text-xs font-semibold shrink-0 whitespace-normal text-left"
              onClick={() => setRawExpanded({ placeId, value: !expanded })}
            >
              {expanded ? t("place.attributesCollapse") : t("place.attributesExpand")}
            </Button>
          )}
        </div>

        {!hasItems ? (
          <p className="text-sm text-muted-foreground m-0">{t("place.attributesEmpty")}</p>
        ) : (
          <div className="space-y-2.5 min-w-0">
            <div
              className={
                visibleGroups.length > 1
                  ? "grid grid-cols-1 md:grid-cols-2 gap-3.5 items-start min-w-0"
                  : "grid grid-cols-1 gap-3 items-start min-w-0"
              }
            >
              {visibleGroups.map(group => {
                const Icon = group.Icon;
                return (
                  <div
                    key={group.kind}
                    data-testid={group.testId}
                    className="rounded-2xl border px-4 py-3.5 space-y-2 min-w-0"
                    style={{
                      backgroundColor: "var(--surface-translucent)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: group.accentColor }}>
                      <Icon size={14} aria-hidden="true" />
                      <span>{group.heading}</span>
                    </div>
                    <ul className="divide-y divide-[var(--border-subtle)] m-0 p-0 list-none">
                      {group.items.map(item => (
                        <li
                          key={item.attributeId}
                          data-testid="place-attribute-item"
                          data-attribute-id={item.attributeId}
                          data-attribute-group={group.kind}
                          className="py-2.5 first:pt-1 last:pb-1 space-y-1 min-w-0"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-sm font-medium text-foreground break-words min-w-0">
                              {attributeLabel(item.attributeId, item.name, locale)}
                            </span>
                            <span
                              className="rounded-full border border-[var(--border-subtle)] px-2.5 py-0.5 text-[11px] font-semibold tabular-nums shrink-0"
                              style={{ backgroundColor: group.pillBg, color: group.accentColor }}
                            >
                              {item.pctLabel}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
                            <span
                              className="inline-flex items-center gap-1 font-semibold"
                              style={{ color: "var(--score-amber)" }}
                            >
                              <Star size={12} fill="currentColor" aria-hidden="true" />
                              {`${item.averageScore.toFixed(1)}/5`}
                            </span>
                            <span>{t("place.attributesRespondents", { count: item.respondents })}</span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
            {onlyProsPresent && (
              <p data-testid="place-cons-empty-note" className="text-xs text-muted-foreground m-0">
                {locale === "en"
                  ? "No standout cons reported by the community yet."
                  : "Chưa ghi nhận nhược điểm nổi bật từ cộng đồng."}
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
