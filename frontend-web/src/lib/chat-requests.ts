/** GET/POST /api/chat/requests view. senderId is null when a Fanpage request is read by its recipient. */
export type ChatRequestStatus = "PENDING" | "ACCEPTED" | "REJECTED";
export type ChatRequestView = {
  id: string;
  senderId?: string | null;
  fanpageId?: string | null;
  recipientId: string;
  status: ChatRequestStatus;
  conversationId?: string | null;
  createdAt?: string;
  respondedAt?: string | null;
};
export type ChatRequestBoxes = { incoming: ChatRequestView[]; outgoing: ChatRequestView[] };
/** open: may message; request: needs an accepted chat request; blocked: a Block exists either way. */
export type ChatAccess = "open" | "request" | "blocked";

export const emptyChatRequestBoxes: ChatRequestBoxes = { incoming: [], outgoing: [] };

const newestFirst = (a: ChatRequestView, b: ChatRequestView) => (b.createdAt || "").localeCompare(a.createdAt || "");

/**
 * Applies a server view (REST answer or /user/queue/chat-requests push) to the two PENDING boxes.
 * Only PENDING requests stay in a box; ACCEPTED/REJECTED ones leave it, so the inbox never mixes
 * requests with open conversations.
 */
export function applyChatRequest(boxes: ChatRequestBoxes, view: ChatRequestView, selfId: string): ChatRequestBoxes {
  const incoming = boxes.incoming.filter(item => item.id !== view.id);
  const outgoing = boxes.outgoing.filter(item => item.id !== view.id);
  if (view.status === "PENDING") {
    if (view.recipientId === selfId) incoming.push(view);
    else outgoing.push(view);
  }
  return { incoming: incoming.sort(newestFirst), outgoing: outgoing.sort(newestFirst) };
}

/** The account a request is shown as: the Fanpage when there is one, never its manager. */
export function chatRequestSender(view: ChatRequestView): { kind: "fanpage" | "user"; id: string } | null {
  if (view.fanpageId) return { kind: "fanpage", id: view.fanpageId };
  return view.senderId ? { kind: "user", id: view.senderId } : null;
}

/** Pending outgoing personal request to this user, if any. */
export function pendingRequestTo(boxes: ChatRequestBoxes, userId: string) {
  return boxes.outgoing.find(item => !item.fanpageId && item.recipientId === userId && item.status === "PENDING");
}

/** Pending incoming personal request from this user, if any. */
export function pendingRequestFrom(boxes: ChatRequestBoxes, userId: string) {
  return boxes.incoming.find(item => !item.fanpageId && item.senderId === userId && item.status === "PENDING");
}

/** ApiError and the STOMP /user/queue/errors payload both carry code, status and message. */
function errorField(error: unknown, key: "code" | "status" | "message"): unknown {
  return typeof error === "object" && error !== null ? (error as Record<string, unknown>)[key] : undefined;
}

/** What a refusal says about who may write; undefined when it is not an access refusal. */
export function chatAccessFromError(error: unknown): ChatAccess | undefined {
  const code = errorField(error, "code");
  if (code === "CHAT_REQUEST_REQUIRED") return "request";
  if (code === "BLOCKED") return "blocked";
  return undefined;
}

/** Vietnamese explanation for chat request and send refusals. */
export function chatRequestErrorMessage(error: unknown): string {
  const code = errorField(error, "code");
  switch (code) {
    case "CHAT_REQUEST_REQUIRED": return "Người này chưa chấp nhận yêu cầu nhắn tin. Tin chưa được gửi, nội dung vẫn được giữ lại.";
    case "BLOCKED": return "Không thể nhắn tin vì một trong hai bên đã chặn người kia. Tin chưa được gửi.";
    case "ALREADY_FRIENDS": return "Hai bạn đã là bạn bè; có thể nhắn tin trực tiếp.";
    case "CHAT_ALREADY_OPEN": return "Yêu cầu nhắn tin đã được chấp nhận; cuộc trò chuyện đã mở.";
    case "CHAT_REQUEST_REJECTED": return "Yêu cầu nhắn tin này đã bị từ chối.";
    case "CHAT_REQUEST_ACCEPTED": return "Yêu cầu nhắn tin này đã được chấp nhận.";
    case "FANPAGE_CHAT_NOT_ALLOWED": return "Fanpage này hiện không được phép nhắn tin.";
  }
  if (errorField(error, "status") === 404) return "Yêu cầu nhắn tin không còn tồn tại. Danh sách đã được tải lại.";
  const message = errorField(error, "message");
  return typeof message === "string" && message ? message : "Thao tác thất bại.";
}
