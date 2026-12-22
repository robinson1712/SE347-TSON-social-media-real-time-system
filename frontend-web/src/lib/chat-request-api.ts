import { api, ApiError, type RequestOptions } from "./api-client.ts";
import type { ConversationDto } from "./backend.ts";
import {
  isOfficialFanpage,
  parseChatRequest,
  parseChatRequestList,
  type ChatRequestView,
} from "./chat-request-contract.ts";
import {
  parseFanpage,
  parseFanpagePage,
  type FanpageDto,
} from "./fanpage-contract.ts";

export type ChatRequestClient = {
  request<T>(path: string, options?: RequestOptions): Promise<T>;
};

function requireParsed<T>(parsed: T | null, label: string): T {
  if (parsed === null) {
    throw new ApiError(`Invalid ${label} response from server.`, 502);
  }
  return parsed;
}

export function createChatRequestApi(client: ChatRequestClient) {
  async function sendChatRequest(input: {
    recipientId: string;
    fanpageId?: string;
    note?: string;
  }): Promise<ChatRequestView> {
    const body: Record<string, string> = {
      recipientId: input.recipientId.trim(),
    };
    if (input.fanpageId?.trim()) {
      body.fanpageId = input.fanpageId.trim();
    }
    if (input.note?.trim()) {
      body.note = input.note.trim();
    }
    const raw = await client.request<unknown>("/api/chat/requests", {
      method: "POST",
      body,
    });
    return requireParsed(parseChatRequest(raw), "ChatRequest");
  }

  async function listIncomingChatRequests(): Promise<ChatRequestView[]> {
    const raw = await client.request<unknown>("/api/chat/requests?box=incoming");
    if (!Array.isArray(raw)) {
      throw new ApiError("Invalid ChatRequestList response from server.", 502);
    }
    return parseChatRequestList(raw);
  }

  async function listOutgoingChatRequests(
    fanpageId?: string,
  ): Promise<ChatRequestView[]> {
    const trimmed = fanpageId?.trim();
    const qs = trimmed
      ? `?box=outgoing&fanpageId=${encodeURIComponent(trimmed)}`
      : "?box=outgoing";
    const raw = await client.request<unknown>(`/api/chat/requests${qs}`);
    if (!Array.isArray(raw)) {
      throw new ApiError("Invalid ChatRequestList response from server.", 502);
    }
    return parseChatRequestList(raw);
  }

  async function getChatRequest(id: string): Promise<ChatRequestView> {
    const raw = await client.request<unknown>(
      `/api/chat/requests/${encodeURIComponent(id)}`,
    );
    return requireParsed(parseChatRequest(raw), "ChatRequest");
  }

  async function acceptChatRequest(id: string): Promise<ChatRequestView> {
    const raw = await client.request<unknown>(
      `/api/chat/requests/${encodeURIComponent(id)}/accept`,
      { method: "POST" },
    );
    return requireParsed(parseChatRequest(raw), "ChatRequest");
  }

  async function rejectChatRequest(id: string): Promise<ChatRequestView> {
    const raw = await client.request<unknown>(
      `/api/chat/requests/${encodeURIComponent(id)}/reject`,
      { method: "POST" },
    );
    return requireParsed(parseChatRequest(raw), "ChatRequest");
  }

  async function listFanpageConversations(
    fanpageId: string,
  ): Promise<ConversationDto[]> {
    const raw = await client.request<unknown>(
      `/api/chat/conversations?fanpageId=${encodeURIComponent(fanpageId.trim())}`,
    );
    if (!Array.isArray(raw)) {
      throw new ApiError("Invalid ConversationList response from server.", 502);
    }
    return raw as ConversationDto[];
  }

  async function getFanpageProfile(fanpageId: string): Promise<FanpageDto> {
    const raw = await client.request<unknown>(
      `/api/pages/${encodeURIComponent(fanpageId)}`,
    );
    return requireParsed(parseFanpage(raw), "Fanpage");
  }

  async function listManagedOfficialFanpages(): Promise<FanpageDto[]> {
    const seen = new Map<string, FanpageDto>();
    const maxPages = 20;
    const size = 20;
    for (let page = 0; page < maxPages; page++) {
      const raw = await client.request<unknown>(
        `/api/pages/me/managed?page=${page}&size=${size}`,
      );
      const parsed = requireParsed(parseFanpagePage(raw), "FanpagePage");
      for (const item of parsed.content) {
        if (isOfficialFanpage(item) && !seen.has(item.id)) {
          seen.set(item.id, item);
        }
      }
      if (
        parsed.last ||
        parsed.content.length === 0 ||
        page + 1 >= parsed.totalPages
      ) {
        break;
      }
    }
    return [...seen.values()];
  }

  return {
    sendChatRequest,
    listIncomingChatRequests,
    listOutgoingChatRequests,
    getChatRequest,
    acceptChatRequest,
    rejectChatRequest,
    listFanpageConversations,
    getFanpageProfile,
    listManagedOfficialFanpages,
  };
}

const defaultApi = createChatRequestApi(api);

export const {
  sendChatRequest,
  listIncomingChatRequests,
  listOutgoingChatRequests,
  getChatRequest,
  acceptChatRequest,
  rejectChatRequest,
  listFanpageConversations,
  getFanpageProfile,
  listManagedOfficialFanpages,
} = defaultApi;
