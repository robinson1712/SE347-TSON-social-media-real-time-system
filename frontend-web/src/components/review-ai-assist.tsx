import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api-client";
import { translate, type CopyKey, type Locale } from "@/lib/i18n";
import { attributesForCategory, MAX_REVIEW_ATTRIBUTES, type DeepReviewDraftRow } from "@/lib/place-post-contract";
import {
  checkReviewPrivacy, suggestScores, type ReviewPrivacyHint, type ReviewScoreSuggestion,
} from "@/lib/review-assist-api";

// 1. Khi người dùng bấm, lấy gợi ý điểm và kiểm tra riêng tư cho bản nháp Bạn bè.
// 2. Hiện kết quả của bản nháp hiện tại. Composer đổi key và hủy yêu cầu khi bản nháp thay đổi.
// 3. Khi người dùng chọn áp dụng, cập nhật hoặc thêm thuộc tính đúng lĩnh vực trong giới hạn của form.
//    Sau đó báo Composer mở phần đánh giá chuyên sâu.

const PRIVACY_KIND_LABEL: Record<ReviewPrivacyHint["kind"], CopyKey> = {
  WORKPLACE: "reviewAssist.kind.workplace",
  NAME: "reviewAssist.kind.name",
  CONTACT: "reviewAssist.kind.contact",
  SCHEDULE: "reviewAssist.kind.schedule",
  RELATIONSHIP: "reviewAssist.kind.relationship",
  OTHER: "reviewAssist.kind.other",
};

type ReviewAssistResult = {
  scores: ReviewScoreSuggestion[];
  hints: ReviewPrivacyHint[];
  failed: boolean;
};

export function ReviewAiAssist({
  placeId, categoryId, content, friends, rows, onChange, onApplied, unavailable, onUnavailable, disabled, locale,
}: {
  placeId: string | null;
  categoryId: string | null;
  content: string;
  friends: boolean;
  rows: readonly DeepReviewDraftRow[];
  onChange: (next: DeepReviewDraftRow[]) => void;
  onApplied?: () => void;
  unavailable: boolean;
  onUnavailable: () => void;
  disabled?: boolean;
  locale: Locale;
}) {
  const pending = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ReviewAssistResult | null>(null);
  useLayoutEffect(() => () => pending.current?.abort(), []);

  const t = (key: CopyKey, params?: Record<string, string | number>) => translate(locale, key, params);
  const selectedIds = new Set(rows.map(row => row.attributeId));
  const categoryIds = new Set(attributesForCategory(categoryId).map(option => option.id));
  const atLimit = rows.length >= MAX_REVIEW_ATTRIBUTES;
  const canApply = (attributeId: string) => categoryIds.has(attributeId) && (!atLimit || selectedIds.has(attributeId));

  async function requestSuggestions() {
    if (!placeId || !content.trim() || disabled || unavailable || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setResult(null);
    setLoading(true);

    const [scores, privacy] = await Promise.allSettled([
      suggestScores(placeId, content, controller.signal),
      friends ? checkReviewPrivacy(content, "FRIENDS", controller.signal) : Promise.resolve([]),
    ]);
    if (controller.signal.aborted) return;
    pending.current = null;
    setLoading(false);

    if ([scores, privacy].some(response =>
      response.status === "rejected" && response.reason instanceof ApiError && response.reason.status === 503,
    )) {
      onUnavailable();
      return;
    }
    setResult({
      scores: scores.status === "fulfilled" ? scores.value : [],
      hints: privacy.status === "fulfilled" ? privacy.value : [],
      failed: scores.status === "rejected" || privacy.status === "rejected",
    });
  }

  function applyScores(suggestions: ReviewScoreSuggestion[]) {
    // FR-14: giữ nguyên bản nháp cho đến khi người dùng áp dụng điểm.
    const scores = new Map(suggestions.filter(item => canApply(item.attributeId))
      .map(item => [item.attributeId, item.suggestedScore]));
    if (!scores.size) return;
    const next = rows.map(row => {
      const score = scores.get(row.attributeId);
      return score === undefined ? row : { ...row, score };
    });
    for (const [attributeId, score] of scores) {
      if (next.length >= MAX_REVIEW_ATTRIBUTES) break;
      if (!selectedIds.has(attributeId)) next.push({ attributeId, score });
    }
    onChange(next);
    onApplied?.();
  }

  const message = unavailable ? t("reviewAssist.unavailable")
    : loading ? t("reviewAssist.loading")
    : result?.failed ? t("reviewAssist.retry")
    : result && !result.scores.length ? t("reviewAssist.noScores") : "";

  return (
    <section aria-label={t("reviewAssist.button")} className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" className="rounded-full"
          disabled={disabled || unavailable || loading || !placeId || !content.trim()} onClick={requestSuggestions}>
          {t("reviewAssist.button")}
        </Button>
        <p role="status" className="m-0 text-xs text-muted-foreground">{message}</p>
      </div>

      {!!result?.scores.length && (
        <div className="space-y-2 rounded-2xl border border-border p-3">
          <ul aria-label={t("reviewAssist.scores")} className="space-y-2">
            {result.scores.map(item => (
              <li key={item.attributeId} className="flex flex-wrap items-start justify-between gap-2 text-xs">
                <div className="min-w-0 flex-1 break-words">
                  <p className="m-0 font-semibold">{item.attributeName} <span className="text-muted-foreground">{t("reviewAssist.stars", { score: item.suggestedScore })}</span></p>
                  <blockquote className="m-0 text-muted-foreground">{`“${item.evidence}”`}</blockquote>
                </div>
                <Button type="button" variant="outline" size="sm" disabled={disabled || !canApply(item.attributeId)}
                  aria-label={t("reviewAssist.applyScore", { attribute: item.attributeName })} onClick={() => applyScores([item])}>
                  {t("reviewAssist.apply")}
                </Button>
              </li>
            ))}
          </ul>
          {atLimit && result.scores.some(item => categoryIds.has(item.attributeId) && !selectedIds.has(item.attributeId)) && (
            <p role="status" className="m-0 text-xs text-muted-foreground">
              {t("reviewAssist.attributeLimit", { limit: MAX_REVIEW_ATTRIBUTES })}
            </p>
          )}
          <Button type="button" variant="secondary" size="sm"
            disabled={disabled || !result.scores.some(item => canApply(item.attributeId))}
            onClick={() => applyScores(result.scores)}>
            {t("reviewAssist.applyAll")}
          </Button>
        </div>
      )}

      {/* BR-09: Bạn bè vẫn có thể nhận ra người viết. Cảnh báo này không khóa nút đăng. */}
      {friends && !!result?.hints.length && (
        <div role="status" className="space-y-1 rounded-2xl border border-border p-3 text-xs"
          style={{ backgroundColor: "var(--score-amber-soft)" }}>
          <p className="m-0 font-semibold">{t("reviewAssist.privacyTitle")}</p>
          <p className="m-0">{t("reviewAssist.privacyNote")}</p>
          <ul className="space-y-1 break-words">
            {result.hints.map(hint => (
              <li key={JSON.stringify([hint.kind, hint.evidence])}>
                <span className="font-semibold">{t(PRIVACY_KIND_LABEL[hint.kind])}</span>{` “${hint.evidence}”`}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
