import { api, ApiError, type RequestOptions } from "./api-client.ts";
import {
  parseRecommendations, parseSavedPlaces, type PlaceSummary, type RecommendationEvent, type RecommendationResult,
} from "./recommendation-contract.ts";
import type { Locale } from "./i18n.ts";

type RequestClient = { request<T>(path: string, options?: RequestOptions): Promise<T> };

type RecommendationQuery = {
  locale?: Locale;
  limit?: number;
  signal?: AbortSignal;
};

export function createRecommendationApi(client: RequestClient) {
  async function getRecommendations(query: RecommendationQuery = {}): Promise<RecommendationResult> {
    const { locale, limit, signal } = query;
    const params = new URLSearchParams();
    if (locale) params.set("locale", locale);
    if (limit) params.set("limit", String(limit));
    const raw = await client.request<unknown>(`/api/recommendations${params.size ? `?${params}` : ""}`, { signal });
    const parsed = parseRecommendations(raw);
    if (!parsed) throw new ApiError("Invalid recommendation response from server.", 502);
    return parsed;
  }

  async function getSavedPlaces(signal?: AbortSignal): Promise<PlaceSummary[]> {
    const raw = await client.request<unknown>("/api/recommendations/saved", { signal });
    const parsed = parseSavedPlaces(raw);
    if (!parsed) throw new ApiError("Invalid saved places response from server.", 502);
    return parsed;
  }

  async function removeSavedPlace(placeId: string): Promise<void> {
    await client.request<void>(`/api/recommendations/saved/${encodeURIComponent(placeId)}`, { method: "DELETE" });
  }

  async function setSavedPlace(placeId: string, saved: boolean): Promise<void> {
    await client.request<void>(`/api/recommendations/saved/${encodeURIComponent(placeId)}`, {
      method: saved ? "PUT" : "DELETE",
    });
  }

  async function logRecommendationEvents(
    modelVersion: string, events: RecommendationEvent[], requestId?: string,
  ): Promise<void> {
    if (events.length === 0) return;
    await client.request<void>("/api/recommendations/events", {
      method: "POST",
      body: { modelVersion, events, ...(requestId && { requestId }) },
      keepalive: true,
    });
  }

  return { getRecommendations, getSavedPlaces, removeSavedPlace, setSavedPlace, logRecommendationEvents };
}

export const { getRecommendations, getSavedPlaces, removeSavedPlace, setSavedPlace, logRecommendationEvents } =
  createRecommendationApi(api);
