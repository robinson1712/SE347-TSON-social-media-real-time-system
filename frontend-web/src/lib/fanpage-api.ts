import { api, ApiError, type RequestOptions } from "./api-client.ts";
import { sanitizeUiError } from "./ui-error.ts";
import type { PageDto, PostDto, ProfileDto } from "./backend.ts";
import {
  OPENING_HOURS_KEYS,
  isSafeMediaUrl,
  parseAmenityList,
  parseFanpage,
  parseFanpageMediaMetadata,
  parseFanpageOwnerTransferResponse,
  parseFanpagePage,
  parseFanpagePlaceProfile,
  parseFanpagePromotion,
  parseFanpagePromotionPage,
  parsePageAdmin,
  parsePageAdminList,
  parsePageFollower,
  parsePageFollowerPage,
  parseVerification,
  parseVerificationPage,
  type AmenityDefinitionDto,
  type AssignableAdminRole,
  type CreateFanpageInput,
  type CreateFanpagePromotionInput,
  type DecisionAction,
  type FanpageDto,
  type FanpageMediaMetadata,
  type FanpageOwnerTransferInput,
  type FanpageOwnerTransferResponse,
  type FanpagePage,
  type FanpagePlaceInfoAdapter,
  type FanpagePlaceProfileDto,
  type FanpagePlaceProfileItemInput,
  type FanpagePromotionDto,
  type FanpagePromotionPage,
  type PageAdminDto,
  type PageFollowerDto,
  type PageFollowerPage,
  type PromotionStatus,
  type PromotionStatusAction,
  type PromotionType,
  type SubmitVerificationInput,
  type UpdateFanpagePlaceProfileInput,
  type UpdateFanpagePromotionInput,
  type VerificationDto,
  type VerificationPage,
  type VerificationStatus,
} from "./fanpage-contract.ts";
import type { ReportReason } from "./admin-dashboard-contract.ts";
import {
  parseFanpageReviewReplies,
  parseFanpageReviewReply,
  parsePlaceDetail,
  parsePlacePage,
  type FanpageReviewReply,
  type PlaceDetail,
  type PlacePage,
} from "./place-contract.ts";

export type FanpageRequestClient = {
  request<T>(path: string, options?: RequestOptions): Promise<T>;
};

function requireParsed<T>(parsed: T | null, label: string): T {
  if (parsed === null) {
    throw new ApiError(
      sanitizeUiError({ status: 502, message: `Invalid ${label} response from server.` }, "Dữ liệu máy chủ không hợp lệ. Vui lòng thử lại."),
      502,
    );
  }
  return parsed;
}

function buildQuery(params: Record<string, string | number | undefined>): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && String(value).length > 0) {
      qs.set(key, String(value));
    }
  }
  const encoded = qs.toString();
  return encoded ? `?${encoded}` : "";
}

function parseUploadResult(value: unknown): { id: string; url: string } | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== "string" || !record.id.trim()) return null;
  if (!isSafeMediaUrl(record.url)) return null;
  return { id: record.id.trim(), url: record.url.trim() };
}

function serializeProfileItems(items: readonly FanpagePlaceProfileItemInput[]) {
  return (items ?? []).map((item) => {
    const out: Record<string, unknown> = {
      name: item.name.trim(),
    };
    if (item.price !== undefined && item.price !== null) {
      out.price = item.price;
    }
    const currency = item.currency?.trim();
    if (currency) {
      out.currency = currency.toUpperCase();
    }
    const description = item.description?.trim();
    if (description) {
      out.description = description;
    }
    const mediaId = item.mediaId?.trim();
    if (mediaId) {
      out.mediaId = mediaId;
    }
    return out;
  });
}

function serializeOpeningHours(hours: Record<string, string> | undefined): Record<string, string> {
  const allowed = new Set<string>(OPENING_HOURS_KEYS);
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(hours ?? {})) {
    if (!allowed.has(key) || typeof value !== "string") continue;
    const trimmed = value.trim();
    if (trimmed) {
      out[key] = trimmed;
    }
  }
  return out;
}

function readRequestOptions(options?: { anonymous?: boolean; signal?: AbortSignal }): RequestOptions | undefined {
  if (!options) return undefined;
  const reqOpts: RequestOptions = {};
  if (options.anonymous !== undefined) reqOpts.anonymous = options.anonymous;
  if (options.signal !== undefined) reqOpts.signal = options.signal;
  return Object.keys(reqOpts).length > 0 ? reqOpts : undefined;
}

export const defaultFanpagePlaceInfoAdapter: FanpagePlaceInfoAdapter = {
  async loadInfo() {
    return {
      selfDeclared: {
        openingHours: null,
        photos: [],
        menuOrCatalogUrls: [],
        amenities: [],
      },
      pendingCanonicalRequest: null,
      editableViaBackend: false,
    };
  },
};

export function createFanpageApi(client: FanpageRequestClient) {
  async function createFanpage(input: CreateFanpageInput): Promise<FanpageDto> {
    const body: Record<string, string> = { name: input.name.trim() };
    if (input.category?.trim()) body.category = input.category.trim();
    if (input.description?.trim()) body.description = input.description.trim();
    const raw = await client.request<unknown>("/api/pages", {
      method: "POST",
      body,
    });
    return requireParsed(parseFanpage(raw), "Fanpage");
  }

  async function listFanpages(
    params: { name?: string; page?: number; size?: number } = {},
  ): Promise<FanpagePage> {
    const query = buildQuery({
      name: params.name?.trim() || undefined,
      page: params.page ?? 0,
      size: params.size ?? 20,
    });
    const raw = await client.request<unknown>(`/api/pages${query}`);
    return requireParsed(parseFanpagePage(raw), "FanpagePage");
  }

  async function getFanpage(id: string): Promise<FanpageDto> {
    const raw = await client.request<unknown>(`/api/pages/${encodeURIComponent(id)}`);
    return requireParsed(parseFanpage(raw), "Fanpage");
  }

  async function listMyManagedFanpages(page = 0, size = 20): Promise<FanpagePage> {
    const raw = await client.request<unknown>(
      `/api/pages/me/managed${buildQuery({ page, size })}`,
    );
    return requireParsed(parseFanpagePage(raw), "FanpagePage");
  }

  async function listMyFollowedFanpages(page = 0, size = 20): Promise<FanpagePage> {
    const raw = await client.request<unknown>(
      `/api/pages/me/followed${buildQuery({ page, size })}`,
    );
    return requireParsed(parseFanpagePage(raw), "FanpagePage");
  }

  async function scanFanpageList(
    fetcher: (page: number, size: number) => Promise<FanpagePage>,
    pageId: string,
  ): Promise<boolean> {
    const pageSize = 50;
    const maxPages = 20;
    for (let page = 0; page < maxPages; page++) {
      const result = await fetcher(page, pageSize);
      if (result.content.some((item) => item.id === pageId)) return true;
      if (
        result.last ||
        result.content.length === 0 ||
        page + 1 >= result.totalPages
      ) {
        return false;
      }
    }
    return false;
  }

  async function isFollowingFanpage(pageId: string): Promise<boolean> {
    return scanFanpageList(listMyFollowedFanpages, pageId);
  }

  async function isManagedFanpage(pageId: string): Promise<boolean> {
    return scanFanpageList(listMyManagedFanpages, pageId);
  }

  async function followFanpage(id: string): Promise<PageFollowerDto> {
    const raw = await client.request<unknown>(
      `/api/pages/${encodeURIComponent(id)}/follow`,
      { method: "POST" },
    );
    return requireParsed(parsePageFollower(raw), "PageFollower");
  }

  async function unfollowFanpage(id: string): Promise<void> {
    await client.request<null>(`/api/pages/${encodeURIComponent(id)}/follow`, {
      method: "DELETE",
    });
  }

  async function listFanpageFollowers(
    id: string,
    page = 0,
    size = 20,
  ): Promise<PageFollowerPage> {
    const raw = await client.request<unknown>(
      `/api/pages/${encodeURIComponent(id)}/followers${buildQuery({ page, size })}`,
    );
    return requireParsed(parsePageFollowerPage(raw), "PageFollowerPage");
  }

  async function addOrUpdateFanpageAdmin(
    pageId: string,
    input: { userId: string; role: AssignableAdminRole },
  ): Promise<PageAdminDto> {
    const raw = await client.request<unknown>(
      `/api/pages/${encodeURIComponent(pageId)}/admins`,
      {
        method: "POST",
        body: { userId: input.userId.trim(), role: input.role },
      },
    );
    return requireParsed(parsePageAdmin(raw), "PageAdmin");
  }

  async function removeFanpageAdmin(pageId: string, userId: string): Promise<void> {
    await client.request<null>(
      `/api/pages/${encodeURIComponent(pageId)}/admins/${encodeURIComponent(userId)}`,
      { method: "DELETE" },
    );
  }

  async function listFanpageAdmins(pageId: string): Promise<PageAdminDto[]> {
    const raw = await client.request<unknown>(
      `/api/pages/${encodeURIComponent(pageId)}/admins`,
    );
    return requireParsed(parsePageAdminList(raw), "PageAdminList");
  }

  async function transferFanpageOwner(
    pageId: string,
    input: FanpageOwnerTransferInput,
  ): Promise<FanpageOwnerTransferResponse> {
    const body: Record<string, string> = {
      newOwnerUserId: input.newOwnerUserId.trim(),
    };
    if (input.demotePreviousOwnerTo) {
      body.demotePreviousOwnerTo = input.demotePreviousOwnerTo;
    }
    if (input.reason?.trim()) {
      body.reason = input.reason.trim();
    }
    const raw = await client.request<unknown>(
      `/api/pages/${encodeURIComponent(pageId)}/owner-transfer`,
      { method: "POST", body },
    );
    return requireParsed(
      parseFanpageOwnerTransferResponse(raw),
      "FanpageOwnerTransfer",
    );
  }

  async function listAmenities(
    options?: { anonymous?: boolean; signal?: AbortSignal },
  ): Promise<AmenityDefinitionDto[]> {
    const raw = await client.request<unknown>(
      "/api/amenities",
      readRequestOptions(options),
    );
    return requireParsed(parseAmenityList(raw), "AmenityList");
  }

  async function getFanpagePlaceProfile(
    pageId: string,
    options?: { anonymous?: boolean; signal?: AbortSignal },
  ): Promise<FanpagePlaceProfileDto> {
    const raw = await client.request<unknown>(
      `/api/pages/${encodeURIComponent(pageId)}/place-profile`,
      readRequestOptions(options),
    );
    return requireParsed(parseFanpagePlaceProfile(raw), "FanpagePlaceProfile");
  }

  async function updateFanpagePlaceProfile(
    pageId: string,
    input: UpdateFanpagePlaceProfileInput,
  ): Promise<FanpagePlaceProfileDto> {
    const body = {
      openingHours: serializeOpeningHours(input.openingHours),
      galleryImageIds: (input.galleryImageIds ?? []).map((s) => s.trim()).filter(Boolean),
      menuImageIds: (input.menuImageIds ?? []).map((s) => s.trim()).filter(Boolean),
      catalogImageIds: (input.catalogImageIds ?? []).map((s) => s.trim()).filter(Boolean),
      menuItems: serializeProfileItems(input.menuItems ?? []),
      catalogItems: serializeProfileItems(input.catalogItems ?? []),
      amenityIds: (input.amenityIds ?? []).map((s) => s.trim()).filter(Boolean),
    };
    const raw = await client.request<unknown>(
      `/api/pages/${encodeURIComponent(pageId)}/place-profile`,
      { method: "PUT", body },
    );
    return requireParsed(parseFanpagePlaceProfile(raw), "FanpagePlaceProfile");
  }

  async function getPlaceFanpageProfile(
    placeId: string,
    options?: { anonymous?: boolean; signal?: AbortSignal },
  ): Promise<FanpagePlaceProfileDto | null> {
    try {
      const raw = await client.request<unknown>(
        `/api/places/${encodeURIComponent(placeId)}/fanpage-profile`,
        readRequestOptions(options),
      );
      return requireParsed(parseFanpagePlaceProfile(raw), "FanpagePlaceProfile");
    } catch (cause) {
      const status =
        cause instanceof ApiError
          ? cause.status
          : typeof cause === "object" && cause !== null
            ? (cause as { status?: number }).status
            : undefined;
      if (status === 404) return null;
      throw cause;
    }
  }

  async function createFanpageReviewReply(
    reviewId: string,
    input: { fanpageId: string; content: string },
    idempotencyKey: string,
  ): Promise<FanpageReviewReply> {
    const raw = await client.request<unknown>(
      `/api/reviews/${encodeURIComponent(reviewId)}/fanpage-reply`,
      {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
        body: {
          fanpageId: input.fanpageId.trim(),
          content: input.content.trim(),
        },
      },
    );
    return requireParsed(parseFanpageReviewReply(raw), "FanpageReviewReply");
  }

  async function listFanpageReviewReplies(
    reviewId: string,
    options?: { anonymous?: boolean; signal?: AbortSignal },
  ): Promise<FanpageReviewReply[]> {
    const raw = await client.request<unknown>(
      `/api/reviews/${encodeURIComponent(reviewId)}/fanpage-replies`,
      readRequestOptions(options),
    );
    return requireParsed(parseFanpageReviewReplies(raw), "FanpageReviewReplies");
  }

  async function uploadFanpageMedia(
    file: File,
    purpose: "PAGE" | "POST" = "PAGE",
  ): Promise<{ id: string; url: string }> {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("purpose", purpose);
    const raw = await client.request<unknown>("/api/media/upload", {
      method: "POST",
      body: formData,
    });
    return requireParsed(parseUploadResult(raw), "MediaUpload");
  }

  async function getMediaMetadata(mediaId: string): Promise<FanpageMediaMetadata> {
    const raw = await client.request<unknown>(
      `/api/media/${encodeURIComponent(mediaId)}`,
    );
    return requireParsed(parseFanpageMediaMetadata(raw), "FanpageMediaMetadata");
  }

  async function submitPageVerification(
    pageId: string,
    input: SubmitVerificationInput,
  ): Promise<VerificationDto> {
    const body: Record<string, unknown> = {
      fanpageId: pageId,
      placeId: input.placeId.trim(),
      evidence: input.evidence.map((item) => ({
        mediaId: item.mediaId,
        type: item.type,
      })),
    };
    if (input.businessCategory?.trim()) {
      body.businessCategory = input.businessCategory.trim();
    }
    if (input.businessRegistration?.trim()) {
      body.businessRegistration = input.businessRegistration.trim();
    }
    if (input.contactPhone?.trim()) {
      body.contactPhone = input.contactPhone.trim();
    }
    if (input.contactEmail?.trim()) {
      body.contactEmail = input.contactEmail.trim();
    }
    if (input.note?.trim()) {
      body.note = input.note.trim();
    }
    const raw = await client.request<unknown>(
      `/api/pages/${encodeURIComponent(pageId)}/verifications`,
      { method: "POST", body },
    );
    return requireParsed(parseVerification(raw), "Verification");
  }

  async function listMyVerifications(page = 0, size = 20): Promise<VerificationPage> {
    const raw = await client.request<unknown>(
      `/api/fanpage-verifications/me${buildQuery({ page, size })}`,
    );
    return requireParsed(parseVerificationPage(raw), "VerificationPage");
  }

  async function getVerification(id: string): Promise<VerificationDto> {
    const raw = await client.request<unknown>(
      `/api/fanpage-verifications/${encodeURIComponent(id)}`,
    );
    return requireParsed(parseVerification(raw), "Verification");
  }

  async function listAdminVerifications(
    params: { status?: VerificationStatus; page?: number; size?: number } = {},
  ): Promise<VerificationPage> {
    const query = buildQuery({
      status: params.status,
      page: params.page ?? 0,
      size: params.size ?? 20,
    });
    const raw = await client.request<unknown>(`/api/fanpage-verifications${query}`);
    return requireParsed(parseVerificationPage(raw), "VerificationPage");
  }

  async function decideVerification(
    id: string,
    input: { action: DecisionAction; rejectionReason?: string },
  ): Promise<VerificationDto> {
    const body: Record<string, string> = { action: input.action };
    if (input.rejectionReason?.trim()) {
      body.rejectionReason = input.rejectionReason.trim();
    }
    const raw = await client.request<unknown>(
      `/api/fanpage-verifications/${encodeURIComponent(id)}/decision`,
      { method: "POST", body },
    );
    return requireParsed(parseVerification(raw), "Verification");
  }

  async function searchPlaces(q = "", page = 0, size = 20): Promise<PlacePage> {
    const query = buildQuery({
      q: q.trim() || undefined,
      page,
      size,
    });
    const raw = await client.request<unknown>(`/api/places${query}`);
    return requireParsed(parsePlacePage(raw), "PlacePage");
  }

  async function getOfficialPlace(placeId: string): Promise<PlaceDetail> {
    const raw = await client.request<unknown>(
      `/api/places/${encodeURIComponent(placeId)}`,
    );
    return requireParsed(parsePlaceDetail(raw), "PlaceDetail");
  }

  async function listPagePosts(
    pageId: string,
    page = 0,
    size = 20,
  ): Promise<PageDto<PostDto>> {
    return client.request<PageDto<PostDto>>(
      `/api/posts/page/${encodeURIComponent(pageId)}${buildQuery({ page, size })}`,
    );
  }

  async function createPagePost(input: {
    pageId: string;
    content: string;
    mediaUrls?: string[];
    privacy?: "PUBLIC" | "FRIENDS";
  }): Promise<PostDto> {
    // Strictly legacy PostController fields only (omitting PlaceLinkedPostPayload typed fields).
    const body: {
      content: string;
      privacy: "PUBLIC" | "FRIENDS";
      pageId: string;
      mediaUrls?: string[];
    } = {
      content: input.content.trim(),
      privacy: input.privacy ?? "PUBLIC",
      pageId: input.pageId,
    };
    const cleanedMedia = (input.mediaUrls ?? []).filter((url) => isSafeMediaUrl(url));
    if (cleanedMedia.length > 0) {
      body.mediaUrls = cleanedMedia;
    }
    return client.request<PostDto>("/api/posts", {
      method: "POST",
      body,
    });
  }

  async function searchUsers(
    q: string,
    page = 0,
    size = 20,
  ): Promise<PageDto<ProfileDto>> {
    const query = buildQuery({
      q: q.trim() || undefined,
      page,
      size,
    });
    return client.request<PageDto<ProfileDto>>(`/api/users/search${query}`);
  }

  async function listFanpagePromotions(
    pageId: string,
    params: {
      type?: PromotionType;
      status?: PromotionStatus;
      page?: number;
      size?: number;
      anonymous?: boolean;
      signal?: AbortSignal;
    } = {},
  ): Promise<FanpagePromotionPage> {
    const query = buildQuery({
      type: params.type,
      status: params.status,
      page: params.page ?? 0,
      size: params.size ?? 20,
    });
    const raw = await client.request<unknown>(
      `/api/pages/${encodeURIComponent(pageId)}/promotions${query}`,
      readRequestOptions(params),
    );
    return requireParsed(parseFanpagePromotionPage(raw), "FanpagePromotionPage");
  }

  async function listPlacePromotions(
    placeId: string,
    params: {
      type?: PromotionType;
      page?: number;
      size?: number;
      anonymous?: boolean;
      signal?: AbortSignal;
    } = {},
  ): Promise<FanpagePromotionPage> {
    const query = buildQuery({
      type: params.type,
      page: params.page ?? 0,
      size: params.size ?? 20,
    });
    const raw = await client.request<unknown>(
      `/api/places/${encodeURIComponent(placeId)}/promotions${query}`,
      readRequestOptions(params),
    );
    return requireParsed(parseFanpagePromotionPage(raw), "FanpagePromotionPage");
  }

  async function getFanpagePromotion(
    id: string,
    options?: { anonymous?: boolean; signal?: AbortSignal },
  ): Promise<FanpagePromotionDto> {
    const raw = await client.request<unknown>(
      `/api/promotions/${encodeURIComponent(id)}`,
      readRequestOptions(options),
    );
    return requireParsed(parseFanpagePromotion(raw), "FanpagePromotion");
  }

  async function createFanpagePromotion(
    pageId: string,
    input: CreateFanpagePromotionInput,
    idempotencyKey?: string,
  ): Promise<FanpagePromotionDto> {
    const headers: Record<string, string> = {};
    if (idempotencyKey?.trim()) {
      headers["Idempotency-Key"] = idempotencyKey.trim();
    }
    const raw = await client.request<unknown>(
      `/api/pages/${encodeURIComponent(pageId)}/promotions`,
      {
        method: "POST",
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
        body: input,
      },
    );
    return requireParsed(parseFanpagePromotion(raw), "FanpagePromotion");
  }

  async function updateFanpagePromotion(
    pageId: string,
    promotionId: string,
    input: UpdateFanpagePromotionInput,
  ): Promise<FanpagePromotionDto> {
    const raw = await client.request<unknown>(
      `/api/pages/${encodeURIComponent(pageId)}/promotions/${encodeURIComponent(promotionId)}`,
      { method: "PATCH", body: input },
    );
    return requireParsed(parseFanpagePromotion(raw), "FanpagePromotion");
  }

  async function transitionFanpagePromotionStatus(
    pageId: string,
    promotionId: string,
    action: PromotionStatusAction,
  ): Promise<FanpagePromotionDto> {
    const raw = await client.request<unknown>(
      `/api/pages/${encodeURIComponent(pageId)}/promotions/${encodeURIComponent(promotionId)}/status`,
      { method: "POST", body: { action } },
    );
    return requireParsed(parseFanpagePromotion(raw), "FanpagePromotion");
  }

  async function deleteFanpagePromotion(
    pageId: string,
    promotionId: string,
  ): Promise<void> {
    await client.request<null>(
      `/api/pages/${encodeURIComponent(pageId)}/promotions/${encodeURIComponent(promotionId)}`,
      { method: "DELETE" },
    );
  }

  async function reportFanpagePromotion(
    promotionId: string,
    reason: ReportReason,
    description?: string,
  ): Promise<unknown> {
    const body: Record<string, unknown> = {
      targetType: "FANPAGE_PROMOTION",
      targetId: promotionId.trim(),
      reason,
    };
    if (description?.trim()) {
      body.description = description.trim();
    }
    return client.request<unknown>("/api/moderation/reports", {
      method: "POST",
      body,
    });
  }

  async function reportFanpage(
    pageId: string,
    reason: ReportReason,
    description?: string,
  ): Promise<unknown> {
    const body: Record<string, unknown> = {
      targetType: "FANPAGE",
      targetId: pageId.trim(),
      reason,
    };
    if (description?.trim()) {
      body.description = description.trim();
    }
    return client.request<unknown>("/api/moderation/reports", {
      method: "POST",
      body,
    });
  }

  return {
    createFanpage,
    listFanpages,
    getFanpage,
    listMyManagedFanpages,
    listMyFollowedFanpages,
    isFollowingFanpage,
    isManagedFanpage,
    followFanpage,
    unfollowFanpage,
    listFanpageFollowers,
    addOrUpdateFanpageAdmin,
    removeFanpageAdmin,
    listFanpageAdmins,
    transferFanpageOwner,
    listAmenities,
    getFanpagePlaceProfile,
    updateFanpagePlaceProfile,
    getPlaceFanpageProfile,
    createFanpageReviewReply,
    listFanpageReviewReplies,
    uploadFanpageMedia,
    getMediaMetadata,
    submitPageVerification,
    listMyVerifications,
    getVerification,
    listAdminVerifications,
    decideVerification,
    searchPlaces,
    getOfficialPlace,
    listPagePosts,
    createPagePost,
    searchUsers,
    listFanpagePromotions,
    listPlacePromotions,
    getFanpagePromotion,
    createFanpagePromotion,
    updateFanpagePromotion,
    transitionFanpagePromotionStatus,
    deleteFanpagePromotion,
    reportFanpagePromotion,
    reportFanpage,
  };
}

const defaultApi = createFanpageApi(api);

export const {
  createFanpage,
  listFanpages,
  getFanpage,
  listMyManagedFanpages,
  listMyFollowedFanpages,
  isFollowingFanpage,
  isManagedFanpage,
  followFanpage,
  unfollowFanpage,
  listFanpageFollowers,
  addOrUpdateFanpageAdmin,
  removeFanpageAdmin,
  listFanpageAdmins,
  transferFanpageOwner,
  listAmenities,
  getFanpagePlaceProfile,
  updateFanpagePlaceProfile,
  getPlaceFanpageProfile,
  createFanpageReviewReply,
  listFanpageReviewReplies,
  uploadFanpageMedia,
  getMediaMetadata,
  submitPageVerification,
  listMyVerifications,
  getVerification,
  listAdminVerifications,
  decideVerification,
  searchPlaces,
  getOfficialPlace,
  listPagePosts,
  createPagePost,
  searchUsers,
  listFanpagePromotions,
  listPlacePromotions,
  getFanpagePromotion,
  createFanpagePromotion,
  updateFanpagePromotion,
  transitionFanpagePromotionStatus,
  deleteFanpagePromotion,
  reportFanpagePromotion,
  reportFanpage,
} = defaultApi;
