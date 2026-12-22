export type Tier = "strong" | "match";

export type PlaceSummary = {
  placeId: string;
  name: string;
  categoryId: string;
  categoryName: string;
  rating: number | null;
};

export type AspectChip = { key: string; label: string; icon: string };
export type FriendPraise = { names: string[]; count: number };
export type ReviewHighlight = { start: number; end: number; sentiment: "positive" | "negative" };
export type ReviewPreview = {
  authorName: string | null;
  rating: number;
  text: string;
  highlights: ReviewHighlight[];
};

export type SuggestedPlace = PlaceSummary & {
  reviewCount: number;
  friendPraise: FriendPraise | null;
  aspectChips: AspectChip[];
};

/** The ranking API returns its order, evidence and original display rating. */
export type Recommendation = SuggestedPlace & {
  score: number;
  reasons: string[];
  shortReason: string;
  evidenceQuote: string | null;
  quote: string | null;
  tier: Tier | null;
  distanceMeters: number | null;
  reviewPreview: ReviewPreview[];
};

export type RecommendationResult = {
  items: Recommendation[];
  surprise: SuggestedPlace | null;
  coldStart: boolean;
  profileConfidence: number;
  modelVersion: string;
  requestId?: string;
  learnedModel?: LearnedModel | null;
};

export type LearnedModel = { samples: number; trainedAt: string };

export type RecommendationEvent = {
  placeId: string;
  type: "impression" | "click";
  position: number;
};

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function numberInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

function placeSummary(value: unknown): PlaceSummary | null {
  if (!object(value)) return null;
  const { placeId, name, categoryId, categoryName, rating } = value;
  if (
    typeof placeId !== "string" || !placeId ||
    typeof name !== "string" ||
    typeof categoryId !== "string" ||
    typeof categoryName !== "string" ||
    (rating !== null && !numberInRange(rating, 1, 5))
  ) return null;
  return { placeId, name, categoryId, categoryName, rating };
}

function isAspectChip(value: unknown): value is AspectChip {
  return object(value) && typeof value.key === "string" && typeof value.label === "string" && typeof value.icon === "string";
}

function isFriendPraise(value: unknown): value is FriendPraise {
  return object(value) && count(value.count) && value.count > 0 && Array.isArray(value.names) &&
    value.names.length <= value.count && value.names.every(name => typeof name === "string" && name.trim().length > 0);
}

function isReviewPreview(value: unknown): value is ReviewPreview {
  if (!object(value)) return false;
  const { authorName, rating, text, highlights } = value;
  if ((authorName !== null && typeof authorName !== "string") || !count(rating) || rating < 1 || rating > 5 ||
    typeof text !== "string" || !Array.isArray(highlights)) return false;
  const length = Array.from(text).length;
  return highlights.every(span => object(span) && count(span.start) && count(span.end) && span.start < span.end &&
    span.end <= length && (span.sentiment === "positive" || span.sentiment === "negative"));
}

function suggestedPlace(value: unknown): SuggestedPlace | null {
  const place = placeSummary(value);
  if (!place || !object(value)) return null;
  const { reviewCount, friendPraise, aspectChips } = value;
  if (!count(reviewCount) || (friendPraise !== null && !isFriendPraise(friendPraise)) ||
    !Array.isArray(aspectChips) || aspectChips.length > 3 || !aspectChips.every(isAspectChip)) return null;
  return { ...place, reviewCount, friendPraise, aspectChips };
}

function item(value: unknown): Recommendation | null {
  const place = suggestedPlace(value);
  if (!place || !object(value)) return null;
  const { score, reasons, shortReason, evidenceQuote, quote, tier, distanceMeters, reviewPreview } = value;
  if (
    !numberInRange(score, 0, 1) ||
    !Array.isArray(reasons) || reasons.length > 3 || !reasons.every(reason => typeof reason === "string") ||
    typeof shortReason !== "string" ||
    (evidenceQuote !== null && typeof evidenceQuote !== "string") ||
    (quote !== null && typeof quote !== "string") ||
    (tier !== null && tier !== "strong" && tier !== "match") ||
    (distanceMeters !== null && !count(distanceMeters)) ||
    !Array.isArray(reviewPreview) || reviewPreview.length > 3 || !reviewPreview.every(isReviewPreview)
  ) return null;
  return { ...place, score, reasons, shortReason, evidenceQuote, quote, tier, distanceMeters, reviewPreview };
}

export function parseRecommendations(value: unknown): RecommendationResult | null {
  if (!object(value)) return null;
  const { items, surprise, coldStart, profileConfidence, modelVersion, requestId, learnedModel } = value;
  if (!Array.isArray(items) || typeof coldStart !== "boolean" || !numberInRange(profileConfidence, 0, 1) ||
      typeof modelVersion !== "string" || !modelVersion) {
    return null;
  }
  const parsed = items.map(item);
  const extra = suggestedPlace(surprise);
  if (!parsed.every(row => row !== null) || (surprise !== null && !extra)) return null;
  if (requestId !== undefined && (typeof requestId !== "string" || !requestId)) return null;
  const result: RecommendationResult = { items: parsed, surprise: extra, coldStart, profileConfidence, modelVersion };
  if (requestId !== undefined) result.requestId = requestId;
  if (learnedModel === null) result.learnedModel = null;
  else if (learnedModel !== undefined) {
    if (!object(learnedModel) || !count(learnedModel.samples) || typeof learnedModel.trainedAt !== "string" ||
        !Number.isFinite(Date.parse(learnedModel.trainedAt))) return null;
    result.learnedModel = { samples: learnedModel.samples, trainedAt: learnedModel.trainedAt };
  }
  return result;
}

export function parseSavedPlaces(value: unknown): PlaceSummary[] | null {
  if (!Array.isArray(value)) return null;
  const places = value.map(placeSummary);
  return places.every(row => row !== null) ? places : null;
}
