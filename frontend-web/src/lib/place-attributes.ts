import type { PlaceAttributeResultDto, PlaceAttributesDto } from "./backend";

/** PB-24 AC4: default collapsed view shows at most 5 advantages and 2 disadvantages. */
export const DEFAULT_ADVANTAGE_LIMIT = 5;
export const DEFAULT_DISADVANTAGE_LIMIT = 2;

export type PlaceAttributeGroup = "advantage" | "disadvantage";

export type NormalizedPlaceAttribute = {
  attributeId: string;
  name: string;
  averageScore: number;
  respondents: number;
  ratio?: number;
};

export type NormalizedPlaceAttributes = {
  placeId: string;
  advantages: NormalizedPlaceAttribute[];
  disadvantages: NormalizedPlaceAttribute[];
  hasMore: boolean;
};

export type ReviewAttributeSnapshot = {
  id?: string;
  authorId: string;
  placeId?: string | null;
  postType?: string | null;
  publishStatus?: string | null;
  publishedAt?: string | null;
  createdAt?: string | null;
  attributes?: readonly { attributeId: string; score: number }[] | null;
};

export function placeAttributesApiPath(placeId: string, expanded = false): string {
  return `/api/places/${encodeURIComponent(placeId)}/attributes?expanded=${expanded ? "true" : "false"}`;
}

function isValidScore(score: unknown): score is number {
  return typeof score === "number" && Number.isInteger(score) && score >= 1 && score <= 5;
}

function isClassifiedRatio(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0.5 && value <= 1;
}

function normalizeGroup(
  items: readonly PlaceAttributeResultDto[] | null | undefined,
  group: PlaceAttributeGroup,
): NormalizedPlaceAttribute[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const result: NormalizedPlaceAttribute[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const attributeId = typeof item.attributeId === "string" ? item.attributeId.trim() : "";
    const name = typeof item.name === "string" ? item.name.trim() : "";
    const averageScore = item.averageScore;
    const respondents = item.respondents;
    if (!attributeId || !name || seen.has(attributeId)) continue;
    if (typeof respondents !== "number" || !Number.isInteger(respondents) || respondents < 1) continue;
    if (typeof averageScore !== "number" || !Number.isFinite(averageScore) || averageScore < 1 || averageScore > 5) continue;
    const rawRatio = group === "advantage" ? item.positiveRatio : item.negativeRatio;
    // Defensively exclude anything that fails the strict > 50% threshold (AC2 / AC3).
    if (rawRatio !== undefined && !isClassifiedRatio(rawRatio)) continue;
    seen.add(attributeId);
    result.push({
      attributeId,
      name,
      averageScore,
      respondents,
      ...(rawRatio !== undefined ? { ratio: rawRatio } : {}),
    });
  }
  return result;
}

/**
 * Normalize GET /api/places/{id}/attributes responses for rendering on PlaceDetail.
 * Enforces strict > 50% classification (no neutral/unclassified items) and default 5+2 cap when collapsed.
 */
export function normalizePlaceAttributes(
  payload: PlaceAttributesDto | null | undefined,
  expanded: boolean,
): NormalizedPlaceAttributes {
  const allAdvantages = normalizeGroup(payload?.advantages, "advantage");
  const allDisadvantages = normalizeGroup(payload?.disadvantages, "disadvantage");
  if (expanded) {
    return {
      placeId: payload?.placeId ?? "",
      advantages: allAdvantages,
      disadvantages: allDisadvantages,
      hasMore: false,
    };
  }
  const truncated =
    allAdvantages.length > DEFAULT_ADVANTAGE_LIMIT || allDisadvantages.length > DEFAULT_DISADVANTAGE_LIMIT;
  return {
    placeId: payload?.placeId ?? "",
    advantages: allAdvantages.slice(0, DEFAULT_ADVANTAGE_LIMIT),
    disadvantages: allDisadvantages.slice(0, DEFAULT_DISADVANTAGE_LIMIT),
    hasMore: Boolean(payload?.hasMore) || truncated,
  };
}

export function formatAttributeAverage(score: number): string {
  return `${score.toLocaleString("vi-VN", { maximumFractionDigits: 2 })}/5`;
}

export function formatAttributeRespondents(respondents: number): string {
  return `${respondents.toLocaleString("vi-VN")} người phản hồi`;
}

export function formatAttributeRatio(ratio: number | undefined, group: PlaceAttributeGroup): string | null {
  if (typeof ratio !== "number" || !Number.isFinite(ratio) || ratio <= 0 || ratio > 1) return null;
  const percent = Math.round(ratio * 1000) / 10;
  const label = group === "advantage" ? "tích cực" : "tiêu cực";
  return `${percent.toLocaleString("vi-VN", { maximumFractionDigits: 1 })}% ${label}`;
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function compareReviewDesc(a: ReviewAttributeSnapshot, b: ReviewAttributeSnapshot): number {
  const timeA = Date.parse(a.publishedAt || a.createdAt || "") || 0;
  const timeB = Date.parse(b.publishedAt || b.createdAt || "") || 0;
  if (timeA !== timeB) return timeB - timeA;
  return String(b.id ?? "").localeCompare(String(a.id ?? ""));
}

/**
 * Pure reference aggregation matching PB-23 / PB-24 AC1–AC4:
 * - AC1: Only PUBLISHED REVIEW posts count; per (authorId, attributeId), only the latest review that answered
 *   that attribute contributes; deleted reviews are excluded; missing answers are never defaulted to 3.
 * - AC2: Score >= 4 is positive, score <= 2 is negative; strictly > 50% enters advantages or disadvantages;
 *   unclassified items (<= 50%) are hidden and there is no neutral group.
 * - AC3/AC4: Advantages sort by positiveCount DESC, positiveRatio DESC, averageScore DESC, attributeId ASC;
 *   Disadvantages sort by negativeCount DESC, negativeRatio DESC, averageScore ASC, attributeId ASC;
 *   expanded=false returns at most 5 advantages + 2 disadvantages with hasMore.
 */
export function summarizePlaceAttributes({
  placeId,
  reviews,
  attributeNames = {},
  expanded = false,
}: {
  placeId: string;
  reviews: readonly ReviewAttributeSnapshot[];
  attributeNames?: Readonly<Record<string, string>>;
  expanded?: boolean;
}): PlaceAttributesDto {
  const eligible = reviews
    .filter(review => review.placeId === placeId && review.postType === "REVIEW" && review.publishStatus === "PUBLISHED")
    .toSorted(compareReviewDesc);

  const effectiveByAuthorAndAttr = new Map<string, { attributeId: string; score: number }>();
  for (const review of eligible) {
    if (!review.authorId || !Array.isArray(review.attributes)) continue;
    for (const answer of review.attributes) {
      if (!answer || typeof answer.attributeId !== "string" || !answer.attributeId.trim()) continue;
      if (!isValidScore(answer.score)) continue;
      const key = `${review.authorId}\u0000${answer.attributeId}`;
      if (!effectiveByAuthorAndAttr.has(key)) {
        effectiveByAuthorAndAttr.set(key, { attributeId: answer.attributeId, score: answer.score });
      }
    }
  }

  const scoresByAttr = new Map<string, number[]>();
  for (const { attributeId, score } of effectiveByAuthorAndAttr.values()) {
    const bucket = scoresByAttr.get(attributeId);
    if (bucket) bucket.push(score);
    else scoresByAttr.set(attributeId, [score]);
  }

  type RankedAdvantage = PlaceAttributeResultDto & { _count: number; _exactRatio: number; positiveRatio: number };
  type RankedDisadvantage = PlaceAttributeResultDto & { _count: number; _exactRatio: number; negativeRatio: number };
  const advantages: RankedAdvantage[] = [];
  const disadvantages: RankedDisadvantage[] = [];

  for (const [attributeId, scores] of scoresByAttr.entries()) {
    const respondents = scores.length;
    if (respondents < 1) continue;
    const sum = scores.reduce((acc, value) => acc + value, 0);
    const positiveCount = scores.filter(score => score >= 4).length;
    const negativeCount = scores.filter(score => score <= 2).length;
    const averageScore = round4(sum / respondents);
    const name = attributeNames[attributeId] || attributeId;

    if (positiveCount * 2 > respondents) {
      advantages.push({
        attributeId,
        name,
        averageScore,
        respondents,
        positiveRatio: round4(positiveCount / respondents),
        _count: positiveCount,
        _exactRatio: positiveCount / respondents,
      });
    } else if (negativeCount * 2 > respondents) {
      disadvantages.push({
        attributeId,
        name,
        averageScore,
        respondents,
        negativeRatio: round4(negativeCount / respondents),
        _count: negativeCount,
        _exactRatio: negativeCount / respondents,
      });
    }
  }

  advantages.sort(
    (a, b) =>
      b._count - a._count ||
      b._exactRatio - a._exactRatio ||
      b.averageScore - a.averageScore ||
      a.attributeId.localeCompare(b.attributeId),
  );
  disadvantages.sort(
    (a, b) =>
      b._count - a._count ||
      b._exactRatio - a._exactRatio ||
      a.averageScore - b.averageScore ||
      a.attributeId.localeCompare(b.attributeId),
  );

  const stripAdvantage = ({ _count: _c, _exactRatio: _r, ...rest }: RankedAdvantage): PlaceAttributeResultDto => {
    void _c;
    void _r;
    return rest;
  };
  const stripDisadvantage = ({ _count: _c, _exactRatio: _r, ...rest }: RankedDisadvantage): PlaceAttributeResultDto => {
    void _c;
    void _r;
    return rest;
  };

  if (expanded) {
    return {
      placeId,
      advantages: advantages.map(stripAdvantage),
      disadvantages: disadvantages.map(stripDisadvantage),
      hasMore: false,
    };
  }
  return {
    placeId,
    advantages: advantages.slice(0, DEFAULT_ADVANTAGE_LIMIT).map(stripAdvantage),
    disadvantages: disadvantages.slice(0, DEFAULT_DISADVANTAGE_LIMIT).map(stripDisadvantage),
    hasMore: advantages.length > DEFAULT_ADVANTAGE_LIMIT || disadvantages.length > DEFAULT_DISADVANTAGE_LIMIT,
  };
}
