"use client";

import { useEffect, useRef, useState } from "react";
import { Star } from "lucide-react";
import { api, ApiError, SessionChangedError } from "@/lib/api-client";
import {
  parseReviewRatingSummary,
  reviewRatingErrorMessage,
  type ReviewRatingSummary,
} from "@/lib/place-post";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export type ReviewCommunityRatingProps = {
  reviewId: string;
  authorScore?: number;
  placeId?: string;
  placeName?: string;
  own?: boolean;
  placeScore?: number | null;
  placeReviewCount?: number;
  showPlaceScore?: boolean;
  authenticated: boolean;
  canRate: boolean;
  placeClosed?: boolean;
  refreshRevision?: number;
  onSummaryChange?: (summary: ReviewRatingSummary) => void;
  onRated?: (summary: ReviewRatingSummary) => void;
  submitRating?: (
    reviewId: string,
    score: number,
    idempotencyKey: string,
    placeId?: string,
  ) => Promise<ReviewRatingSummary>;
};

function formatDecimal(value: number): string {
  return Number.isInteger(value) ? `${value}.0` : value.toFixed(2).replace(/0$/, "");
}

function createIdempotencyKey(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `rate-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function stopPortalEvent(event: { currentTarget: EventTarget; target: EventTarget; stopPropagation: () => void }) {
  if (!(event.currentTarget as Node).contains(event.target as Node)) event.stopPropagation();
}

export function ReviewCommunityRating({
  reviewId,
  authorScore,
  placeId,
  placeName,
  own = false,
  placeScore = null,
  placeReviewCount,
  showPlaceScore = true,
  authenticated,
  canRate,
  placeClosed = false,
  refreshRevision = 0,
  onSummaryChange,
  onRated,
  submitRating,
}: ReviewCommunityRatingProps) {
  const summaryKey = reviewId;

  const [summaryState, setSummaryState] = useState<{
    key: string;
    status: "loading" | "ready" | "error";
    summary: ReviewRatingSummary | null;
  } | null>(null);
  const [summaryRetrySeq, setSummaryRetrySeq] = useState(0);
  const [uiState, setUiState] = useState<{
    key: string;
    submitting: boolean;
    error: string;
    savedNotice: string;
  }>({ key: summaryKey, submitting: false, error: "", savedNotice: "" });

  // Draft score chosen in the confirm dialog; nothing is sent until the user confirms.
  const [dialog, setDialog] = useState<{ key: string; score: number } | null>(null);

  const needsSummaryFetch = Boolean(reviewId && typeof api?.request === "function");
  const currentSummaryState = summaryState?.key === summaryKey ? summaryState : null;
  const summary = currentSummaryState?.summary ?? null;
  const summaryStatus: "loading" | "ready" | "error" = !needsSummaryFetch
    ? "ready"
    : currentSummaryState?.status ?? "loading";
  const summaryLoading = summaryStatus === "loading";
  const summaryFailed = summaryStatus === "error";
  const canConfirm = summaryStatus === "ready";
  const submitting = uiState.key === summaryKey ? uiState.submitting : false;
  const error = uiState.key === summaryKey ? uiState.error : "";
  const savedNotice = uiState.key === summaryKey ? uiState.savedNotice : "";

  const onSummaryChangeRef = useRef(onSummaryChange);
  const onRatedRef = useRef(onRated);
  const latestKeyRef = useRef(summaryKey);
  const pendingKeyRef = useRef<{ reviewId: string; score: number; key: string } | null>(null);
  const submitLockRef = useRef<string | null>(null);
  const fetchSeqRef = useRef(0);
  const triggerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    onSummaryChangeRef.current = onSummaryChange;
    onRatedRef.current = onRated;
  }, [onSummaryChange, onRated]);

  useEffect(() => {
    latestKeyRef.current = summaryKey;
    if (!reviewId || typeof api?.request !== "function") return;
    let active = true;
    const seq = ++fetchSeqRef.current;
    const targetKey = summaryKey;
    void Promise.resolve().then(() => {
      if (!active || seq !== fetchSeqRef.current) return;
      setSummaryState(prev => ({
        key: targetKey,
        status: "loading",
        summary: prev?.key === targetKey ? prev.summary : null,
      }));
      return api.request<unknown>(`/api/reviews/${encodeURIComponent(reviewId)}/rating-summary`, {
        anonymous: !authenticated,
      });
    })
      .then(raw => {
        if (!active || seq !== fetchSeqRef.current) return;
        const parsed = parseReviewRatingSummary(raw);
        if (parsed) {
          setSummaryState({ key: targetKey, status: "ready", summary: parsed });
          onSummaryChangeRef.current?.(parsed);
        } else {
          setSummaryState(prev => ({
            key: targetKey,
            status: "error",
            summary: prev?.key === targetKey ? prev.summary : null,
          }));
        }
      })
      .catch(cause => {
        if (!active || seq !== fetchSeqRef.current) return;
        if (cause instanceof SessionChangedError) return;
        const status = cause instanceof ApiError ? cause.status : 0;
        if (status === 404 || status === 401 || status === 501) {
          setSummaryState({ key: targetKey, status: "ready", summary: null });
          return;
        }
        setSummaryState(prev => ({
          key: targetKey,
          status: "error",
          summary: prev?.key === targetKey ? prev.summary : null,
        }));
      });
    return () => {
      active = false;
    };
  }, [reviewId, authenticated, summaryKey, refreshRevision, summaryRetrySeq]);

  const effectiveAuthorScore = summary?.authorScore ?? (typeof authorScore === "number" ? authorScore : null);
  const effectiveReviewScore = summary?.reviewScore ?? effectiveAuthorScore;
  const myScore = summary?.myScore ?? null;
  const interactive = authenticated && !own && canRate && !placeClosed;

  const dialogOpen = interactive && dialog?.key === summaryKey;
  const draftScore = dialogOpen && dialog ? dialog.score : null;

  if (effectiveReviewScore === null && !summary) return null;

  function openConfirm(score: number, trigger: HTMLElement | null) {
    if (!interactive || submitting) return;
    triggerRef.current = trigger;
    setUiState({ key: summaryKey, submitting: false, error: "", savedNotice: "" });
    setDialog({ key: summaryKey, score });
  }

  function closeConfirm() {
    if (submitting || submitLockRef.current === summaryKey) return;
    setDialog(null);
    setUiState(prev => (prev.key === summaryKey ? { ...prev, error: "" } : prev));
  }

  function retrySummary() {
    if (!needsSummaryFetch || summaryLoading || submitting) return;
    setSummaryState(prev => ({
      key: summaryKey,
      status: "loading",
      summary: prev?.key === summaryKey ? prev.summary : null,
    }));
    setSummaryRetrySeq(prev => prev + 1);
  }

  function confirmRate() {
    if (draftScore === null || submitting || !canConfirm || submitLockRef.current === summaryKey) return;
    if (draftScore === myScore) {
      setDialog(null);
      return;
    }
    void handleRate(draftScore);
  }

  async function handleRate(score: number) {
    if (!interactive || submitting || !canConfirm || submitLockRef.current === summaryKey) return;
    const targetReviewId = reviewId;
    const targetKey = summaryKey;
    submitLockRef.current = targetKey;
    setUiState({ key: targetKey, submitting: true, error: "", savedNotice: "" });
    const key =
      pendingKeyRef.current?.reviewId === targetReviewId && pendingKeyRef.current.score === score
        ? pendingKeyRef.current.key
        : createIdempotencyKey();
    pendingKeyRef.current = { reviewId: targetReviewId, score, key };
    try {
      const next = submitRating
        ? await submitRating(targetReviewId, score, key, placeId)
        : parseReviewRatingSummary(
            await api.request<unknown>(`/api/reviews/${encodeURIComponent(targetReviewId)}/community-rating`, {
              method: "PUT",
              headers: { "Idempotency-Key": key },
              body: { score },
            }),
          );
      if (!next) throw new ApiError("Dữ liệu điểm cộng đồng không hợp lệ.", 0);
      if (pendingKeyRef.current?.reviewId === targetReviewId && pendingKeyRef.current.key === key) {
        pendingKeyRef.current = null;
      }
      if (latestKeyRef.current !== targetKey) return;
      setSummaryState({ key: targetKey, status: "ready", summary: next });
      setUiState({ key: targetKey, submitting: false, error: "", savedNotice: "Đã cập nhật điểm cộng đồng." });
      setDialog(prev => (prev?.key === targetKey ? null : prev));
      onSummaryChangeRef.current?.(next);
      onRatedRef.current?.(next);
    } catch (cause) {
      if (cause instanceof SessionChangedError) {
        setDialog(null);
        return;
      }
      if (
        (cause as ApiError)?.code === "IDEMPOTENCY_KEY_REUSED" &&
        pendingKeyRef.current?.reviewId === targetReviewId &&
        pendingKeyRef.current.key === key
      ) {
        pendingKeyRef.current = null;
      }
      if (latestKeyRef.current !== targetKey) return;
      setUiState(prev =>
        prev.key === targetKey
          ? { ...prev, submitting: false, error: reviewRatingErrorMessage(cause), savedNotice: "" }
          : prev,
      );
    } finally {
      if (submitLockRef.current === targetKey) {
        submitLockRef.current = null;
      }
      if (latestKeyRef.current === targetKey) {
        setUiState(prev => (prev.key === targetKey && prev.submitting ? { ...prev, submitting: false } : prev));
      }
    }
  }

  let statusHint = "";
  if (placeClosed) statusHint = "Địa điểm đã đóng cửa — không thể chấm điểm mới.";
  else if (own) statusHint = "";
  else if (!authenticated) statusHint = "Đăng nhập để chấm điểm bài đánh giá này.";
  else if (!canRate) statusHint = "Bạn không có quyền chấm điểm bài đánh giá này.";

  return (
    <section
      className="mt-2 border-t border-[var(--border-subtle)] pt-3 text-xs text-[var(--text-main)]"
      data-testid="review-community-rating"
      data-review-id={reviewId}
      data-community-count={summary?.communityCount ?? 0}
      onClick={stopPortalEvent}
      onKeyDown={stopPortalEvent}
      onFocus={stopPortalEvent}
    >
      <dl className="review-score-grid m-0" data-testid="review-score-grid">
        {effectiveAuthorScore !== null && (
          <div className="review-score-tile" data-testid="rating-author-score">
            <dt>Điểm tác giả</dt>
            <dd>
              <Star className="size-3.5 fill-current" aria-hidden="true" />
              {formatDecimal(effectiveAuthorScore)}/5
            </dd>
          </div>
        )}
        {summary && (
          <div className="review-score-tile" data-testid="rating-community-score">
            <dt>Cộng đồng ({summary.communityCount})</dt>
            <dd>
              {summary.communityAverage !== null ? (
                <>
                  <Star className="size-3.5 fill-current" aria-hidden="true" />
                  {formatDecimal(summary.communityAverage)}/5
                </>
              ) : (
                <span className="review-score-none">Chưa có</span>
              )}
            </dd>
          </div>
        )}
        {summary && summary.communityCount > 0 && effectiveReviewScore !== null && (
          <div className="review-score-tile" data-testid="rating-effective-score">
            <dt>Điểm bài viết</dt>
            <dd>
              <Star className="size-3.5 fill-current" aria-hidden="true" />
              {formatDecimal(effectiveReviewScore)}/5
            </dd>
          </div>
        )}
        {showPlaceScore && (
          <div className="review-score-tile" data-testid="rating-place-score">
            <dt>
              {typeof placeReviewCount === "number" && placeReviewCount > 0
                ? `Điểm quán (${placeReviewCount} đánh giá)`
                : "Điểm quán"}
            </dt>
            <dd>
              {typeof placeScore === "number" ? (
                <>
                  <Star className="size-3.5 fill-current" aria-hidden="true" />
                  {formatDecimal(placeScore)}/5
                </>
              ) : (
                <span className="review-score-none">Chưa có</span>
              )}
            </dd>
          </div>
        )}
      </dl>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2.5 tabular-nums">
          {interactive ? (
            <span className="text-[11.5px] font-medium text-[var(--text-sub)]" data-testid="rating-my-status">
              {myScore !== null ? `Điểm bạn đã chấm: ${myScore}/5` : "Chấm điểm bài đánh giá này"}
            </span>
          ) : statusHint ? (
            <span className="text-[11.5px] text-[var(--text-sub)]" data-testid="rating-readonly-hint">
              {statusHint}
            </span>
          ) : null}
        </div>

        {interactive && (
          <div
            className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-translucent)] px-1.5 py-1 backdrop-blur-md"
            role="group"
            aria-label="Chấm điểm bài đánh giá này"
          >
            {[1, 2, 3, 4, 5].map(score => {
              const active = myScore === score;
              const filled = myScore !== null && score <= myScore;
              return (
                <Button
                  key={score}
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  data-community-rate-score={score}
                  aria-pressed={active ? "true" : "false"}
                  aria-label={`${score} sao`}
                  className={
                    filled
                      ? "h-7 w-7 rounded-full border border-[rgba(240,194,116,0.34)] bg-[var(--score-amber-soft)] text-[var(--score-amber)] hover:scale-110"
                      : "h-7 w-7 rounded-full text-[var(--text-sub)] hover:bg-[var(--surface-tray)] hover:text-[var(--score-amber)] hover:scale-110"
                  }
                  onClick={event => openConfirm(score, event.currentTarget)}
                >
                  <Star className="size-3.5" fill={filled ? "currentColor" : "none"} aria-hidden="true" />
                </Button>
              );
            })}
          </div>
        )}
      </div>

      {savedNotice && !error && (
        <p className="mt-2 text-[11px] font-medium text-[var(--accent-ink)]" role="status">
          {savedNotice}
        </p>
      )}
      {error && !dialogOpen && (
        <p className="mt-2 text-[11px] font-medium text-[var(--danger)]" role="alert">
          {error}
        </p>
      )}

      <Dialog open={dialogOpen} onOpenChange={open => (open ? undefined : closeConfirm())}>
        <DialogContent
          showCloseButton={!submitting}
          data-testid="rating-confirm-dialog"
          onEscapeKeyDown={event => {
            if (submitting) event.preventDefault();
          }}
          onInteractOutside={event => {
            if (submitting) event.preventDefault();
          }}
          onCloseAutoFocus={event => {
            event.preventDefault();
            triggerRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>Xác nhận chấm điểm</DialogTitle>
            <DialogDescription>
              {`Bạn đang chấm điểm ${placeName?.trim() || "địa điểm này"} thông qua bài đánh giá này.`}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="inline-flex items-center gap-1" role="group" aria-label="Chọn số sao">
              {[1, 2, 3, 4, 5].map(score => {
                const filled = draftScore !== null && score <= draftScore;
                return (
                  <Button
                    key={score}
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    disabled={submitting}
                    data-community-dialog-score={score}
                    aria-pressed={draftScore === score ? "true" : "false"}
                    aria-label={`${score} sao`}
                    className={
                      filled
                        ? "h-9 w-9 rounded-full border border-[rgba(240,194,116,0.34)] bg-[var(--score-amber-soft)] text-[var(--score-amber)] focus-visible:ring-2 focus-visible:ring-[var(--score-amber)]"
                        : "h-9 w-9 rounded-full text-[var(--text-sub)] hover:text-[var(--score-amber)] focus-visible:ring-2 focus-visible:ring-[var(--score-amber)]"
                    }
                    onClick={() => setDialog({ key: summaryKey, score })}
                  >
                    <Star className="size-5" fill={filled ? "currentColor" : "none"} aria-hidden="true" />
                  </Button>
                );
              })}
            </div>
            <p className="m-0 text-sm font-semibold" data-testid="rating-confirm-selected">
              {draftScore !== null ? `Điểm bạn chọn: ${draftScore}/5` : ""}
            </p>
            {dialogOpen && summaryLoading && (
              <p className="m-0 text-xs text-[var(--text-sub)]" role="status" data-testid="rating-confirm-loading">
                Đang kiểm tra điểm bạn đã lưu...
              </p>
            )}
            {dialogOpen && summaryFailed && (
              <div className="flex flex-wrap items-center justify-between gap-2" data-testid="rating-confirm-summary-error">
                <p className="m-0 text-xs font-medium text-[var(--danger)]" role="alert">
                  Chưa tải được điểm đã lưu của bạn. Hãy thử lại trước khi xác nhận.
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={submitting}
                  onClick={retrySummary}
                  data-testid="rating-confirm-retry-summary"
                >
                  Thử lại
                </Button>
              </div>
            )}
            {canConfirm && myScore !== null && (
              <p className="m-0 text-xs text-[var(--text-sub)]" data-testid="rating-confirm-previous">
                {`Điểm đã lưu: ${myScore}/5`}
              </p>
            )}
            {canConfirm && draftScore !== null && draftScore === myScore && (
              <p className="m-0 text-xs text-[var(--text-sub)]">
                Điểm này giống điểm bạn đã lưu nên sẽ không có gì thay đổi.
              </p>
            )}
            {error && (
              <p className="m-0 text-xs font-medium text-[var(--danger)]" role="alert">
                {error}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={submitting} onClick={closeConfirm} data-testid="rating-confirm-cancel">
              Hủy
            </Button>
            <Button type="button" disabled={submitting || !canConfirm} onClick={confirmRate} data-testid="rating-confirm-submit">
              {submitting ? "Đang gửi..." : "Xác nhận"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
