import { parseFanpageConversationId } from "./chat-request-contract.ts";

// Where a notification row links to. The backend withholds actor and target of a notification
// whose content the viewer may no longer read (restricted); such a row never links to content.
export type NotificationLinkInput = {
  type: string;
  actorId?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  postId?: string | null;
  message?: string | null;
  restricted?: boolean;
};

function fanpageConversationHref(
  targetId: string | null | undefined,
  selfId?: string,
): string | null {
  const target = parseFanpageConversationId(targetId);
  if (!target || !targetId) return null;
  const base = `/messages/${encodeURIComponent(targetId)}`;
  return selfId && target.recipientId !== selfId
    ? `${base}?fanpage=${encodeURIComponent(target.fanpageId)}`
    : base;
}

export function notificationHref(
  item: NotificationLinkInput,
  conversationPeer?: string,
  selfId?: string,
): string {
  if (item.restricted) return "/notifications";
  const id = item.targetId ? encodeURIComponent(item.targetId) : "";
  if (item.type === "FRIEND_REQUEST_ACCEPTED" || item.type === "FRIEND_ACCEPTED") {
    const user = item.targetId || item.actorId;
    return user ? `/profile/${encodeURIComponent(user)}` : "/friends";
  }
  if (item.type === "FRIEND_REQUEST") {
    const acceptedHint =
      item.targetType === "USER" ||
      (typeof item.message === "string" && /\baccepted\b|chấp nhận/i.test(item.message));
    if (acceptedHint) {
      const user = item.targetId || item.actorId;
      return user ? `/profile/${encodeURIComponent(user)}` : "/friends";
    }
    return "/friends/requests";
  }
  if (item.type === "POST_DISCARDED") return "/proposals";
  if (item.type === "CHAT_REQUEST") return "/messages?tab=requests";
  if (item.type === "CHAT_REQUEST_ACCEPTED") {
    const fanpageHref = fanpageConversationHref(item.targetId, selfId);
    if (fanpageHref) return fanpageHref;
    const peer = conversationPeer || item.actorId;
    return peer ? `/messages/${encodeURIComponent(peer)}` : "/messages";
  }
  if (item.type === "MESSAGE") {
    const fanpageHref = fanpageConversationHref(item.targetId, selfId);
    if (fanpageHref) return fanpageHref;
    const peer = conversationPeer || item.actorId;
    return peer ? `/messages/${encodeURIComponent(peer)}` : "/messages";
  }
  if (item.targetType === "COMMENT") {
    const parentPostId = item.postId ? encodeURIComponent(item.postId) : "";
    return parentPostId ? `/post/${parentPostId}` : "/notifications";
  }
  if (item.targetType === "POST") return id ? `/post/${id}` : "/notifications";
  if (item.targetType === "PLACE") return id ? `/places/${id}` : "/notifications";
  if (item.targetType === "PROPOSAL") return "/proposals";
  if (item.targetType === "USER") {
    const user = item.actorId || item.targetId;
    return user ? `/profile/${encodeURIComponent(user)}` : "/notifications";
  }
  return "/notifications";
}
