import { api, ApiError, type RequestOptions } from "./api-client.ts";

type RequestClient = { request<T>(path: string, options?: RequestOptions): Promise<T> };
type ReviewVisibility = "PUBLIC" | "FRIENDS";

export type ReviewScoreSuggestion = {
  attributeId: string;
  attributeName: string;
  suggestedScore: number;
  evidence: string;
};

const HINT_KINDS = ["WORKPLACE", "NAME", "CONTACT", "SCHEDULE", "RELATIONSHIP", "OTHER"] as const;
export type ReviewPrivacyHint = {
  kind: (typeof HINT_KINDS)[number];
  evidence: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonBlank(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isScoreSuggestion(value: unknown): value is ReviewScoreSuggestion {
  return isRecord(value)
    && isNonBlank(value.attributeId)
    && isNonBlank(value.attributeName)
    && isNonBlank(value.evidence)
    && typeof value.suggestedScore === "number"
    && Number.isInteger(value.suggestedScore)
    && value.suggestedScore >= 1 && value.suggestedScore <= 5;
}

function isPrivacyHint(value: unknown): value is ReviewPrivacyHint {
  return isRecord(value) && HINT_KINDS.some(kind => kind === value.kind) && isNonBlank(value.evidence);
}

export function createReviewAssistApi(client: RequestClient) {
  async function suggestScores(placeId: string, content: string, signal?: AbortSignal): Promise<ReviewScoreSuggestion[]> {
    const raw = await client.request<unknown>("/api/recommendations/review-assist/scores", {
      method: "POST", body: { placeId, content }, signal,
    });
    if (!Array.isArray(raw) || !raw.every(isScoreSuggestion)) {
      throw new ApiError("Invalid review score suggestions from server.", 502);
    }
    return raw;
  }

  async function checkReviewPrivacy(content: string, visibility: ReviewVisibility, signal?: AbortSignal): Promise<ReviewPrivacyHint[]> {
    const raw = await client.request<unknown>("/api/recommendations/review-assist/privacy", {
      method: "POST", body: { content, visibility }, signal,
    });
    if (!Array.isArray(raw) || !raw.every(isPrivacyHint)) {
      throw new ApiError("Invalid review privacy hints from server.", 502);
    }
    return raw;
  }

  return { suggestScores, checkReviewPrivacy };
}

export const { suggestScores, checkReviewPrivacy } = createReviewAssistApi(api);
