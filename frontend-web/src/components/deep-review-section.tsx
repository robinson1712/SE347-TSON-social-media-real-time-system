"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Plus, Star, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DEFAULT_LOCALE, normalizeLocale, type Locale } from "@/lib/i18n";
import { attributesForCategory, type DeepReviewDraftRow } from "@/lib/place-post-contract";

function firstUnselected(categoryId: string | null, rows: readonly DeepReviewDraftRow[]): string | null {
  const taken = new Set(rows.map(row => row.attributeId));
  return attributesForCategory(categoryId).find(attribute => !taken.has(attribute.id))?.id ?? null;
}

/**
 * Progressive deep review (FR-14 / BR-31 / BR-41).
 * Collapsed by default. Toggling an empty section open suggests one attribute
 * for the target's `primaryCategoryId` with an unset score.
 */
export function DeepReviewSection({
  categoryId,
  rows,
  onChange,
  expanded: controlledExpanded,
  onExpandedChange,
  disabled,
  locale,
}: {
  categoryId: string | null;
  rows: readonly DeepReviewDraftRow[];
  onChange: (next: DeepReviewDraftRow[]) => void;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  disabled?: boolean;
  locale?: Locale;
}) {
  const safeLoc: Locale = typeof normalizeLocale === "function" ? normalizeLocale(locale) : DEFAULT_LOCALE;
  const isEn = safeLoc === "en";
  const [internalExpanded, setInternalExpanded] = useState(false);
  const expanded = controlledExpanded ?? internalExpanded;
  const previousSection = useRef({ categoryId, expanded });

  useEffect(() => {
    const previous = previousSection.current;
    previousSection.current = { categoryId, expanded };
    if (previous.categoryId === categoryId) return;
    const allowed = new Set(attributesForCategory(categoryId).map(attribute => attribute.id));
    const kept = rows.filter(row => allowed.has(row.attributeId));
    const dropped = kept.length !== rows.length;
    const suggestion = expanded && previous.expanded ? firstUnselected(categoryId, kept) : null;
    const next = suggestion ? [...kept, { attributeId: suggestion, score: null }] : kept;
    if (dropped || next.length !== rows.length) onChange(next);
  }, [categoryId, expanded, rows, onChange]);

  const options = attributesForCategory(categoryId);
  const labels = new Map(options.map(attribute => [attribute.id, attribute.label]));
  const available = options.filter(attribute => !rows.some(row => row.attributeId === attribute.id));
  const unratedCount = rows.filter(row => row.score === null).length;

  function update(next: DeepReviewDraftRow[]) {
    onChange(next);
  }

  function toggle() {
    const opening = !expanded;
    if (controlledExpanded === undefined) setInternalExpanded(opening);
    onExpandedChange?.(opening);
    if (opening && rows.length === 0) {
      const suggestion = firstUnselected(categoryId, rows);
      if (suggestion) update([{ attributeId: suggestion, score: null }]);
    }
  }

  function addAttribute() {
    const next = firstUnselected(categoryId, rows);
    if (next) update([...rows, { attributeId: next, score: null }]);
  }

  return (
    <section
      className="deep-review-section space-y-2 rounded-2xl border p-3"
      style={{ backgroundColor: "var(--surface-subtle)", borderColor: "var(--border-subtle)" }}
      aria-label={isEn ? "Detailed review" : "Đánh giá chuyên sâu"}
    >
      <Button
        type="button"
        id="deepReviewToggle"
        variant="ghost"
        className="h-auto w-full justify-between p-0 text-xs font-semibold"
        aria-expanded={expanded}
        aria-controls="deepReviewPanel"
        disabled={disabled}
        onClick={toggle}
      >
        <span>{isEn ? "Detailed review (optional)" : "Đánh giá chuyên sâu (tùy chọn)"}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </Button>

      {expanded && (
        <div id="deepReviewPanel" className="flex flex-col gap-2">
          {rows.length === 0 && (
            <p className="text-xs text-muted-foreground m-0">
              {isEn
                ? "No attributes selected. Only the overall star score will be submitted."
                : "Chưa chọn thuộc tính nào. Bài đánh giá chỉ gửi điểm sao tổng."}
            </p>
          )}
          {rows.map(row => {
            const label = labels.get(row.attributeId) ?? row.attributeId;
            return (
              <div key={row.attributeId} className="flex flex-wrap items-center gap-2" data-attribute-id={row.attributeId}>
                <span className="text-xs font-semibold">{label}</span>
                <div role="group" aria-label={isEn ? `Score for ${label}` : `Điểm cho ${label}`} className="flex items-center gap-0.5">
                  {[1, 2, 3, 4, 5].map(score => (
                    <Button
                      key={score}
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 rounded-full"
                      data-score={score}
                      aria-label={isEn ? `${label} ${score} stars` : `${label} ${score} sao`}
                      aria-pressed={row.score === score}
                      disabled={disabled}
                      style={{ color: row.score !== null && score <= row.score ? "var(--score-amber)" : "var(--text-sub)" }}
                      onClick={() => update(rows.map(item => (item.attributeId === row.attributeId ? { ...item, score } : item)))}
                    >
                      <Star size={14} aria-hidden="true" fill={row.score !== null && score <= row.score ? "currentColor" : "none"} />
                    </Button>
                  ))}
                </div>
                {row.score === null && (
                  <span data-attribute-unrated="true" className="text-xs text-muted-foreground">
                    {isEn ? "Unrated — will be skipped" : "Chưa chọn sao — sẽ không gửi kèm"}
                  </span>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-auto p-0 text-xs"
                  aria-label={isEn ? `Remove ${label}` : `Bỏ ${label}`}
                  disabled={disabled}
                  onClick={() => update(rows.filter(item => item.attributeId !== row.attributeId))}
                >
                  <X size={14} aria-hidden="true" />
                  <span>{isEn ? "Remove" : "Bỏ"}</span>
                </Button>
              </div>
            );
          })}
          {unratedCount > 0 && (
            <p role="status" data-testid="deep-review-unrated-summary" className="text-xs text-muted-foreground m-0">
              {isEn
                ? `${unratedCount} unrated attribute(s) — skipped on publish.`
                : `Có ${unratedCount} thuộc tính chưa chọn sao — các mục này sẽ bị bỏ qua khi đăng.`}
            </p>
          )}
          <Button
            type="button"
            id="deepReviewAdd"
            variant="outline"
            size="sm"
            className="h-auto self-start rounded-full text-xs"
            disabled={disabled || available.length === 0}
            onClick={addAttribute}
          >
            <Plus size={14} aria-hidden="true" />
            <span>{isEn ? "Add attribute" : "Thêm thuộc tính"}</span>
          </Button>
        </div>
      )}
    </section>
  );
}
