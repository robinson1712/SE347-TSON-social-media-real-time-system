import type { Locale } from "./i18n.ts";
import { transportErrorMessage } from "./ui-error.ts";

export const CHAT_REQUEST_STATUSES = ["PENDING", "ACCEPTED", "REJECTED"] as const;
export type ChatRequestStatus = (typeof CHAT_REQUEST_STATUSES)[number];

export const CHAT_REQUEST_NOTE_MAX_LENGTH = 500;
export const CHAT_ID_MAX_LENGTH = 128;

export type ThreadLockReason =
  | "BLOCKED"
  | "CHAT_REQUEST_REQUIRED"
  | "FANPAGE_CHAT_NOT_ALLOWED";

export type ChatRequestView = {
  id: string;
  senderId: string | null;
  fanpageId: string | null;
  recipientId: string;
  note: string | null;
  status: ChatRequestStatus;
  conversationId: string | null;
  createdAt: string;
  respondedAt: string | null;
};

export type ChatSendErrorDto = {
  conversationId: string | null;
  clientMessageId: string | null;
  status: number;
  code: string | null;
  message: string;
};

export type FanpageConversationTarget = {
  fanpageId: string;
  recipientId: string;
};

export type ChatRequestErrorContext =
  | "send_request"
  | "accept_request"
  | "reject_request"
  | "send_message"
  | "open_conversation"
  | "fanpage_inbox";

export type ThreadAccessState =
  | { kind: "active" }
  | { kind: "blocked"; bySelf: boolean }
  | { kind: "incoming_request"; request: ChatRequestView }
  | { kind: "outgoing_request"; request: ChatRequestView }
  | { kind: "request_required"; lastRejected?: ChatRequestView | null; hasHistory?: boolean }
  | { kind: "fanpage_revoked"; reason?: string };

const STATUS_SET = new Set<string>(CHAT_REQUEST_STATUSES);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonBlankString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function optionalNullableString(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === "string" ? value : undefined;
}

export function isFanpageConversationId(id: string | null | undefined): boolean {
  return typeof id === "string" && id.startsWith("dm-page:");
}

export function parseFanpageConversationId(
  id: string | null | undefined,
): FanpageConversationTarget | null {
  if (!isFanpageConversationId(id)) return null;
  const parts = id!.split(":");
  if (parts.length !== 3 || parts[0] !== "dm-page") return null;
  if (!parts[1].trim() || !parts[2].trim()) return null;
  return { fanpageId: parts[1], recipientId: parts[2] };
}

export function isOfficialFanpage(
  page: { verified?: boolean; officialPlaceId?: string | null } | null | undefined,
): boolean {
  return Boolean(
    page &&
      page.verified === true &&
      typeof page.officialPlaceId === "string" &&
      page.officialPlaceId.trim().length > 0,
  );
}

export function parseChatRequest(value: unknown): ChatRequestView | null {
  if (!isPlainObject(value)) return null;
  if (
    !isNonBlankString(value.id) ||
    !isNonBlankString(value.recipientId) ||
    typeof value.status !== "string" ||
    !STATUS_SET.has(value.status) ||
    !isNonBlankString(value.createdAt)
  ) {
    return null;
  }
  const senderId = optionalNullableString(value.senderId);
  const fanpageId = optionalNullableString(value.fanpageId);
  const note = optionalNullableString(value.note);
  const conversationId = optionalNullableString(value.conversationId);
  const respondedAt = optionalNullableString(value.respondedAt);
  if (
    senderId === undefined ||
    fanpageId === undefined ||
    note === undefined ||
    conversationId === undefined ||
    respondedAt === undefined
  ) {
    return null;
  }
  return {
    id: value.id,
    senderId,
    fanpageId,
    recipientId: value.recipientId,
    note,
    status: value.status as ChatRequestStatus,
    conversationId,
    createdAt: value.createdAt,
    respondedAt,
  };
}

export function parseChatRequestList(value: unknown): ChatRequestView[] {
  if (!Array.isArray(value)) return [];
  const parsed: ChatRequestView[] = [];
  for (const item of value) {
    const view = parseChatRequest(item);
    if (view) parsed.push(view);
  }
  return parsed;
}

export function parseChatSendError(value: unknown): ChatSendErrorDto | null {
  if (!isPlainObject(value)) return null;
  if (
    typeof value.status !== "number" ||
    !Number.isFinite(value.status) ||
    typeof value.message !== "string"
  ) {
    return null;
  }
  const conversationId = optionalNullableString(value.conversationId);
  const clientMessageId = optionalNullableString(value.clientMessageId);
  const code = optionalNullableString(value.code);
  if (conversationId === undefined || clientMessageId === undefined || code === undefined) {
    return null;
  }
  return {
    conversationId,
    clientMessageId,
    status: value.status,
    code,
    message: value.message,
  };
}

export function validateChatRequestNote(
  note: string,
  locale: Locale = "vi",
): string | null {
  const trimmed = note.trim();
  if (trimmed.length > CHAT_REQUEST_NOTE_MAX_LENGTH) {
    return locale === "en"
      ? `Note cannot exceed ${CHAT_REQUEST_NOTE_MAX_LENGTH} characters.`
      : `Lời nhắn không được vượt quá ${CHAT_REQUEST_NOTE_MAX_LENGTH} ký tự.`;
  }
  return null;
}

export function filterPersonalOutgoingRequests(
  requests: ChatRequestView[],
): ChatRequestView[] {
  return requests.filter((item) => item.fanpageId === null);
}

type ErrorLike = {
  status?: unknown;
  code?: unknown;
  message?: unknown;
};

function readError(error: unknown): { status: number; code: string | null; message: string } {
  if (typeof error === "object" && error !== null) {
    const rec = error as ErrorLike;
    const status = typeof rec.status === "number" && Number.isFinite(rec.status) ? rec.status : 0;
    const rawCode = typeof rec.code === "string" && rec.code.trim() ? rec.code.trim().toUpperCase() : null;
    const message = typeof rec.message === "string" ? rec.message.trim() : "";
    return { status, code: rawCode, message };
  }
  return { status: 0, code: null, message: typeof error === "string" ? error.trim() : "" };
}

export function isFanpageRevokedError(
  error: unknown,
  conversationId?: string | null,
): boolean {
  const { status, code } = readError(error);
  if (status === 403 && code === "FANPAGE_CHAT_NOT_ALLOWED") return true;
  // DirectChatAccess.requireMember emits 403 with null code when a Fanpage manager is removed.
  if (conversationId && isFanpageConversationId(conversationId) && status === 403 && code === null) {
    return true;
  }
  return false;
}

export function resolvePersonalThreadState(input: {
  hasConversation: boolean;
  isFriend: boolean;
  isBlockedBySelf: boolean;
  lockedReason?: ThreadLockReason;
  incomingRequest?: ChatRequestView | null;
  outgoingRequest?: ChatRequestView | null;
  recentRejected?: ChatRequestView | null;
}): ThreadAccessState {
  if (input.isBlockedBySelf || input.lockedReason === "BLOCKED") {
    return { kind: "blocked", bySelf: Boolean(input.isBlockedBySelf) };
  }
  if (input.hasConversation && input.lockedReason !== "CHAT_REQUEST_REQUIRED") {
    return { kind: "active" };
  }
  if (input.isFriend && input.lockedReason !== "CHAT_REQUEST_REQUIRED") {
    return { kind: "active" };
  }
  if (
    input.incomingRequest &&
    input.incomingRequest.status === "PENDING" &&
    input.incomingRequest.fanpageId === null
  ) {
    return { kind: "incoming_request", request: input.incomingRequest };
  }
  if (
    input.outgoingRequest &&
    input.outgoingRequest.status === "PENDING" &&
    input.outgoingRequest.fanpageId === null
  ) {
    return { kind: "outgoing_request", request: input.outgoingRequest };
  }
  return {
    kind: "request_required",
    lastRejected: input.recentRejected ?? null,
    hasHistory: Boolean(input.hasConversation),
  };
}

export function resolveFanpageThreadState(input: {
  hasConversation: boolean;
  viewerRole: "customer" | "manager";
  isOfficialManager?: boolean;
  managerAccessKnown?: boolean;
  lockedReason?: ThreadLockReason;
  isBlockedBySelf?: boolean;
}): ThreadAccessState {
  if (input.isBlockedBySelf || input.lockedReason === "BLOCKED") {
    return { kind: "blocked", bySelf: Boolean(input.isBlockedBySelf) };
  }
  if (input.lockedReason === "FANPAGE_CHAT_NOT_ALLOWED") {
    return { kind: "fanpage_revoked" };
  }
  if (
    input.viewerRole === "manager" &&
    input.managerAccessKnown === true &&
    input.isOfficialManager === false
  ) {
    return { kind: "fanpage_revoked" };
  }
  return { kind: "active" };
}

export function mapChatRequestError(
  error: unknown,
  context: ChatRequestErrorContext,
  locale: Locale = "vi",
  conversationId: string | null = null,
): string {
  const { status, code, message } = readError(error);
  const en = locale === "en";
  // 503 keeps its own copy below: it says the draft is preserved.
  const transport = status === 503 ? null : transportErrorMessage(error, locale);
  if (transport) return transport;

  if (isFanpageRevokedError({ status, code }, conversationId)) {
    return en
      ? "Official Fanpage messaging access is no longer active for this account."
      : "Quyền nhắn tin của Official Fanpage không còn hiệu lực với tài khoản này.";
  }

  if (code === "BLOCKED" || (status === 403 && /block|chặn/i.test(message))) {
    return en
      ? "Messaging is disabled because one of the accounts has blocked the other."
      : "Không thể gửi yêu cầu hoặc tin nhắn vì một trong hai bên đã chặn nhau.";
  }

  if (code === "CHAT_REQUEST_REQUIRED") {
    return en
      ? "You need an accepted chat request before messaging this person."
      : "Cần gửi và được chấp nhận yêu cầu nhắn tin trước khi trò chuyện với người này.";
  }

  if (code === "ALREADY_FRIENDS") {
    return en
      ? "You are already friends — opening direct chat."
      : "Hai bạn đã là bạn bè — có thể nhắn tin trực tiếp.";
  }

  if (code === "CHAT_ALREADY_OPEN") {
    return en
      ? "This conversation is already open."
      : "Cuộc trò chuyện này đã được mở sẵn.";
  }

  if (code === "REVERSE_REQUEST_PENDING") {
    return en
      ? "This user already sent you a pending chat request."
      : "Người này đã gửi cho bạn một yêu cầu nhắn tin đang chờ duyệt.";
  }

  if (code === "CHAT_REQUEST_REJECTED") {
    return en
      ? "This chat request was already rejected."
      : "Yêu cầu nhắn tin này đã bị từ chối trước đó.";
  }

  if (code === "CHAT_REQUEST_ACCEPTED") {
    return en
      ? "This chat request was already accepted."
      : "Yêu cầu nhắn tin này đã được chấp nhận.";
  }

  if (status === 503) {
    return en
      ? "Messaging verification service is temporarily unavailable. Your draft is preserved; please retry."
      : "Dịch vụ kiểm tra quyền nhắn tin tạm thời gián đoạn. Nội dung vẫn được giữ lại, vui lòng thử lại.";
  }

  if (status === 404) {
    return en
      ? "This chat request or conversation is no longer available."
      : "Yêu cầu nhắn tin hoặc cuộc trò chuyện không còn tồn tại.";
  }

  if (status === 400) {
    return en
      ? "Invalid chat request input. Please check the recipient and note length."
      : "Thông tin yêu cầu nhắn tin không hợp lệ. Vui lòng kiểm tra người nhận và độ dài lời nhắn.";
  }

  if (/rate|too many|quá nhanh|bucket|limit/i.test(message)) {
    return en
      ? "You are sending messages too quickly. Please wait a moment and try again."
      : "Bạn đang gửi quá nhanh. Vui lòng chờ giây lát rồi thử lại.";
  }

  if (/chưa kết nối|mất kết nối|not connected|disconnected|socket|stomp/i.test(message)) {
    return en
      ? "Realtime chat connection is offline. Your draft is preserved; reconnect or retry shortly."
      : "Kết nối chat thời gian thực đang gián đoạn. Bản nháp vẫn được giữ lại, hãy kết nối lại để gửi.";
  }

  if (context === "accept_request") {
    return en
      ? "Could not accept the chat request. Please try again."
      : "Không thể chấp nhận yêu cầu nhắn tin. Vui lòng thử lại.";
  }
  if (context === "reject_request") {
    return en
      ? "Could not reject the chat request. Please try again."
      : "Không thể từ chối yêu cầu nhắn tin. Vui lòng thử lại.";
  }
  if (context === "send_request") {
    return en
      ? "Could not send chat request. Please try again."
      : "Không thể gửi yêu cầu nhắn tin. Vui lòng thử lại.";
  }
  if (context === "fanpage_inbox") {
    return en
      ? "Could not load Official Fanpage inbox. Please try again."
      : "Không thể tải hộp thư Official Fanpage. Vui lòng thử lại.";
  }
  return en
    ? "Messaging action failed. Your draft is preserved; please try again."
    : "Thao tác nhắn tin thất bại. Nội dung của bạn vẫn được giữ lại, vui lòng thử lại.";
}
