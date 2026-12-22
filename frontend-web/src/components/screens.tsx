"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useSocial } from "@/components/social-provider";
import { Card as AntCard } from "antd";
import { canViewPostByRelationship, isAcceptedFriend, isBlockedRelation, isRequestAlreadyHandled } from "@/lib/relationships";
import { matchesSavedPostQuery, savedListErrorMessage, selectVisibleSavedPosts } from "@/lib/saved-posts";
import { chatRequestSender, pendingRequestFrom, pendingRequestTo, type ChatRequestView } from "@/lib/chat-requests";
import { motion, useAnimationControls } from "motion/react";
import { PostCard } from "@/components/post-card";
import { LoadError } from "@/components/load-error";
import { SecureImage, SecureVideo } from "@/components/secure-media";
import { ChangePasswordForm } from "@/components/change-password-form";
import { MediaGrid } from "@/components/viewers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { assetUrl } from "@/lib/adapters";
import { ApiError, SessionChangedError } from "@/lib/api-client";
import type { LoadRegion } from "@/lib/load-state";
import { userSafeError } from "@/lib/ui-error";
import { resolveChatTarget } from "@/lib/ui-guards";
import type { Person } from "@/lib/types";

const path = (page: string, value = "") =>
  `${page === "feed" ? "" : `/${page}`}${value ? `/${encodeURIComponent(value)}` : ""}` ||
  "/";
const matches = (text: string, query: string) =>
  text.toLowerCase().includes(query.trim().toLowerCase());

function useAsyncAction() {
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const pendingRef = useRef(false);
  const activeToken = useRef(0);
  const run = useCallback(async (key: string, action: () => Promise<unknown>, options?: { replace?: boolean }) => {
    if (pendingRef.current && !options?.replace) return;
    const token = ++activeToken.current;
    pendingRef.current = true;
    setPending(key);
    setError("");
    setStale(false);
    try { await action(); }
    catch (cause) {
      if (activeToken.current === token) {
        setStale(isRequestAlreadyHandled(cause));
        setError(userSafeError(cause, "Vui lòng thử lại."));
      }
    }
    finally {
      if (activeToken.current === token) {
        pendingRef.current = false;
        setPending("");
      }
    }
  }, []);
  const dismiss = useCallback(() => { setError(""); setStale(false); }, []);
  return { pending, error, stale, dismiss, run };
}

function ActionFeedback({ pending, error, stale, onRefresh }: {
  pending: string;
  error: string;
  stale?: boolean;
  onRefresh?: () => void;
}) {
  if (error) {
    return (
      <div
        role="alert"
        className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-destructive/25 bg-destructive/10 px-3 py-1.5 text-xs font-medium text-destructive"
      >
        <p className="m-0">{error}</p>
        {stale && onRefresh && (
          <Button type="button" variant="outline" size="sm" data-action="refresh-requests" onClick={onRefresh}>
            Cập nhật danh sách
          </Button>
        )}
      </div>
    );
  }
  return pending ? <p role="status">Đang xử lý…</p> : null;
}

/** Unfriend confirmation for the friends list; prevents accidental unfriending. */
function UnfriendConfirmDialog({
  person,
  open,
  trigger,
  onClose,
}: {
  person: Person;
  open: boolean;
  trigger: HTMLElement | null;
  onClose: () => void;
}) {
  const { removeFriend } = useSocial();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);

  function close() {
    setError("");
    onClose();
  }

  async function confirm() {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      await removeFriend(person.id, true);
      onClose();
    } catch (cause) {
      if (cause instanceof SessionChangedError) onClose();
      else setError(userSafeError(cause, "Không thể hủy kết bạn lúc này. Vui lòng thử lại."));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy.current) close(); }}>
      <DialogContent
        className="platform-dialog"
        data-testid="friends-unfriend-dialog"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const target = trigger?.isConnected
            ? trigger
            : document.querySelector<HTMLElement>("[data-search]");
          target?.focus();
        }}
      >
        <DialogHeader className="dialog-heading">
          <DialogTitle>{`Hủy kết bạn với ${person.name}?`}</DialogTitle>
        </DialogHeader>
        <DialogDescription>
          Bài viết ở chế độ Bạn bè của người này sẽ không còn hiển thị trên trang cá nhân sau khi xác nhận. Bạn vẫn gửi lại lời mời kết bạn được sau đó.
        </DialogDescription>
        {error && <p className="relationship-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <Button type="button" className="secondary-btn h-auto" disabled={pending} onClick={close}>
            Giữ nguyên
          </Button>
          <Button
            type="button"
            className="danger-btn h-auto"
            data-action="confirm-unfriend"
            disabled={pending}
            onClick={() => void confirm()}
          >
            Hủy kết bạn
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

async function openThreadQuietly(open: (key: string) => Promise<unknown>, key: string) {
  try { await open(key); }
  catch (failure) {
    if ((failure as { code?: unknown } | null)?.code === "BLOCKED") throw failure;
  }
}

function Screen({ children }: { children: ReactNode }) {
  return <div className="screen-content min-w-0">{children}</div>;
}

function Avatar({ person }: { person: Person }) {
  return (
    <img
      className="person-avatar"
      src={assetUrl(person.avatar)}
      alt={person.name}
    />
  );
}

function Empty({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="empty-state">
      <span className="empty-symbol" aria-hidden="true">
        ✳
      </span>
      <h2>{title}</h2>
      <p>{children}</p>
    </div>
  );
}

function NoMatches() {
  return (
    <div data-no-results role="status">
      <Empty title="No matches found">Try another name or keyword.</Empty>
    </div>
  );
}

function MessageText({ text }: { text: string }) {
  let href = "";
  try {
    const url = new URL(text);
    if (
      typeof window !== "undefined" &&
      ["http:", "https:"].includes(url.protocol) &&
      url.origin === window.location.origin &&
      /^\/post\/[^/]+$/.test(url.pathname)
    ) href = url.pathname;
  } catch { /* Ordinary messages remain escaped text. */ }
  return <p>{href ? <Link className="shared-post-link" href={href}>{text}</Link> : text}</p>;
}

function Search({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="search-field">
      <span aria-hidden="true">⌕</span>
      <Input
        className="h-auto shadow-none"
        data-search
        type="search"
        aria-label={label}
        placeholder={label}
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

function Tabs({
  page,
  items,
  selected,
}: {
  page: string;
  items: [string, string][];
  selected: string;
}) {
  return (
    <nav className="screen-tabs" aria-label={`${page} filters`}>
      {items.map(([value, label]) => (
        <Link
          key={value}
          href={path(page, value)}
          className={`tab-link${value === selected ? " active" : ""}`}
          aria-current={value === selected ? "page" : undefined}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

function formatRequestTime(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("vi");
}

/** PB-35: one incoming request. Accept opens the conversation; until then nothing can be sent. */
function ChatRequestPanel({
  request,
  sender,
  pending,
  onDecide,
}: {
  request: ChatRequestView;
  sender?: Person;
  pending: string;
  onDecide: (decision: "accept" | "reject") => void;
}) {
  const name = sender?.name || (request.fanpageId ? "Fanpage" : "Người dùng");
  return (
    <div className="chat-request-panel" data-testid="chat-request-panel" data-status={request.status}>
      <header className="chat-header">
        <Link href="/messages" className="icon-btn chat-back" aria-label="Back to conversations">
          ←
        </Link>
        {sender && <Avatar person={sender} />}
        <div>
          {sender && !request.fanpageId ? (
            <Link className="text-link" href={path("profile", sender.id)}>{name}</Link>
          ) : (
            <strong>{name}</strong>
          )}
          <p className="muted">{request.fanpageId ? "Fanpage · message request" : "Message request"}</p>
        </div>
      </header>
      <div className="chat-request-body">
        <p>
          <strong>{name}</strong> muốn nhắn tin với bạn. Họ chưa thể gửi tin cho đến khi bạn chấp nhận.
        </p>
        <p className="muted">
          Gửi lúc {formatRequestTime(request.createdAt)} · Trạng thái: <strong data-testid="chat-request-status">Pending</strong>
        </p>
        <div className="chat-request-actions">
          <Button
            type="button"
            data-action="accept-chat-request"
            className="primary-btn h-auto"
            disabled={!!pending}
            onClick={() => onDecide("accept")}
          >
            Accept
          </Button>
          <Button
            type="button"
            variant="outline"
            data-action="reject-chat-request"
            className="h-auto"
            disabled={!!pending}
            onClick={() => onDecide("reject")}
          >
            Decline
          </Button>
        </div>
      </div>
    </div>
  );
}

export function MessagesScreen({ name = "" }: { name?: string }) {
  const router = useRouter();
  const {
    people,
    self,
    conversations,
    openConversation,
    sendMessage,
    messageDrafts,
    setMessageDrafts,
    searchPeople,
    chatRequests,
    chatAccess,
    pageContacts,
    blocked,
    relationships,
    sendChatRequest,
    decideChatRequest,
    setToast,
    loading,
    loadStates,
    regionStatus,
    retryRegion,
  } = useSocial();
  const conversationsStatus = regionStatus?.("conversations") ?? "ready";
  const historyStatus = name ? (regionStatus?.(`chat:${name}`) ?? "ready") : "ready";
  const action = useAsyncAction();
  const { run } = action;
  const [query, setQuery] = useState("");
  // PB-35: /messages/requests/<id> shows one incoming request; it never opens a composer.
  const requestId = name.startsWith("requests/") ? name.slice("requests/".length) : "";
  const request = requestId ? chatRequests.incoming.find((item) => item.id === requestId) : undefined;
  const contactOf = (id: string) => people.find((item) => item.id === id && item.id !== self.id) || pageContacts[id];
  const requestSender = (item: ChatRequestView) => {
    const sender = chatRequestSender(item);
    return sender ? (sender.kind === "fanpage" ? pageContacts[sender.id] : people.find((item) => item.id === sender.id)) : undefined;
  };
  const message = messageDrafts[name] ?? "";
  const setMessage = (text: string) => setMessageDrafts((drafts) => ({ ...drafts, [name]: text }));
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const history = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const pickerTrigger = useRef<HTMLButtonElement>(null);
  const resolved = resolveChatTarget({
    name,
    requestId,
    selfId: self.id,
    people,
    pageContacts,
    conversations,
    chatAccess,
    blocked,
    relationships,
  });
  const person = resolved.kind === "contact" || resolved.kind === "blocked-anonymous" ? resolved.person : undefined;
  const isPage = resolved.kind === "contact" && resolved.isPage;
  const anonymousBlocked = resolved.kind === "blocked-anonymous";
  const chat = person ? conversations[person.id] : undefined;
  const access = resolved.kind === "contact" || resolved.kind === "blocked-anonymous"
    ? (resolved.access ?? (anonymousBlocked ? "blocked" : undefined))
    : undefined;
  const outgoingRequest = person && !anonymousBlocked ? pendingRequestTo(chatRequests, person.id) : undefined;
  const incomingRequest = person && !anonymousBlocked ? pendingRequestFrom(chatRequests, person.id) : undefined;
  const locked = anonymousBlocked || access === "request" || access === "blocked";

  useEffect(() => {
    if (!name || name === self.id || name.startsWith("requests/")) return;
    // Wait for the first data load so pageContacts and existing conversations are hydrated first.
    if (loading) return;
    void run("conversation", async () => {
      await openThreadQuietly(openConversation, name);
    }, { replace: true });
  }, [name, self.id, loading, openConversation, run]);
  useEffect(() => {
    if (!pickerOpen || !pickerQuery.trim()) return;
    const timer = setTimeout(() => { void searchPeople(pickerQuery).catch(() => {}); }, 300);
    return () => clearTimeout(timer);
  }, [pickerOpen, pickerQuery, searchPeople]);
  useEffect(() => {
    if (history.current)
      history.current.scrollTop = history.current.scrollHeight;
  }, [name, chat?.messages.length]);

  const visible = Object.entries(conversations).filter(([id, conversation]) =>
    matches(`${contactOf(id)?.name || ""} ${conversation.messages.at(-1)?.text || ""}`, query),
  );
  const choices = people.filter(
    (person) =>
      person.id !== self.id &&
      matches(`${person.name} ${person.location}`, pickerQuery),
  );
  function decide(item: ChatRequestView, decision: "accept" | "reject") {
    void run(decision, async () => {
      const contact = await decideChatRequest(item.id, decision);
      if (contact) router.push(path("messages", contact));
      else {
        setToast("Đã từ chối yêu cầu nhắn tin.", true);
        router.push("/messages");
      }
    });
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!person || !message.trim() || locked) return;
    void run("send", async () => {
      await sendMessage(person.id, message.slice(0, 2000));
      setMessage("");
      input.current?.focus();
    });
  }

  return (
    <Screen>
      <p className="page-intro">A little closer, wherever you are.</p>
      <div className={`messenger${person || requestId ? " chat-open" : ""}`}>
        <section className="conversation-list" aria-label="Conversations">
          <Search
            label="Search conversations"
            value={query}
            onChange={setQuery}
          />
          {visible.map(([id, conversation]) => {
            const contact = contactOf(id);
            return (
              <Link
                key={id}
                data-search-item
                className={`conversation${id === person?.id ? " selected" : ""}`}
                aria-current={id === person?.id ? "page" : undefined}
                href={path("messages", id)}
              >
                {contact && <Avatar person={contact} />}
                <div className="row-copy">
                  <strong>{contact?.name || "Người dùng không khả dụng"}</strong>
                  <p>
                    {conversation.messages.at(-1)?.text ||
                      "Start a conversation"}
                  </p>
                </div>
                {conversation.unread > 0 ? (
                  <span
                    className="count-badge"
                    aria-label={`${conversation.unread} unread messages`}
                  >
                    {conversation.unread}
                  </span>
                ) : (
                  <span className="muted" aria-hidden="true">
                    ↗
                  </span>
                )}
              </Link>
            );
          })}
          {conversationsStatus === "error" && (
            <LoadError
              testId="conversations-load-error"
              message="Chưa tải được danh sách cuộc trò chuyện."
              hint={visible.length ? "Đang hiển thị dữ liệu đã tải trước đó." : undefined}
              retrying={Boolean(loadStates?.conversations?.retrying)}
              onRetry={() => void retryRegion?.("conversations")}
            />
          )}
          {!visible.length && conversationsStatus === "loading" && (
            <p className="muted" role="status">Đang tải…</p>
          )}
          {!visible.length && conversationsStatus === "ready" && <NoMatches />}
          <section className="chat-requests" aria-label="Message requests" data-testid="chat-requests">
            <h2 className="chat-requests-title">
              Message requests
              {chatRequests.incoming.length > 0 && (
                <span className="count-badge" aria-label={`${chatRequests.incoming.length} pending message requests`}>
                  {chatRequests.incoming.length}
                </span>
              )}
            </h2>
            {chatRequests.incoming.map((item) => {
              const sender = requestSender(item);
              return (
                <Link
                  key={item.id}
                  data-testid="chat-request"
                  data-request-id={item.id}
                  data-status={item.status}
                  className={`conversation${item.id === requestId ? " selected" : ""}`}
                  aria-current={item.id === requestId ? "page" : undefined}
                  href={`/messages/requests/${encodeURIComponent(item.id)}`}
                >
                  {sender && <Avatar person={sender} />}
                  <div className="row-copy">
                    <strong>{sender?.name || (item.fanpageId ? "Fanpage" : "Người dùng")}</strong>
                    <p>
                      {item.fanpageId ? "Fanpage · " : ""}Pending · {formatRequestTime(item.createdAt)}
                    </p>
                  </div>
                </Link>
              );
            })}
            {!chatRequests.incoming.length && <p className="muted chat-requests-empty">No pending requests.</p>}
            {chatRequests.outgoing.length > 0 && (
              <>
                <h3 className="chat-requests-title">Sent requests</h3>
                {chatRequests.outgoing.map((item) => {
                  const recipient = contactOf(item.recipientId);
                  return (
                    <Link
                      key={item.id}
                      data-testid="chat-request-sent"
                      data-status={item.status}
                      className={`conversation${item.recipientId === person?.id ? " selected" : ""}`}
                      href={path("messages", item.recipientId)}
                    >
                      {recipient && <Avatar person={recipient} />}
                      <div className="row-copy">
                        <strong>{recipient?.name || "Người dùng"}</strong>
                        <p>Waiting for acceptance</p>
                      </div>
                    </Link>
                  );
                })}
              </>
            )}
          </section>
          <Button
            type="button"
            data-action="new-chat"
            className="primary-btn full-width h-auto"
            onClick={(event) => {
              pickerTrigger.current = event.currentTarget;
              setPickerQuery("");
              setPickerOpen(true);
            }}
          >
            + New message
          </Button>
        </section>
        <section
          className="chat-panel"
          aria-label={
            person ? `Conversation with ${person.name}` : requestId ? "Message request" : "Conversation"
          }
        >
          {requestId ? (
            request ? (
              <ChatRequestPanel
                request={request}
                sender={requestSender(request)}
                pending={action.pending}
                onDecide={(decision) => decide(request, decision)}
              />
            ) : (
              <div className="chat-placeholder" data-testid="chat-request-missing">
                <Empty title="Request not available">
                  Yêu cầu này đã được xử lý hoặc không còn tồn tại.
                </Empty>
                <Link className="text-link" href="/messages">Back to messages</Link>
              </div>
            )
          ) : person ? (
            <>
              <header className="chat-header">
                <Link
                  href="/messages"
                  className="icon-btn chat-back"
                  aria-label="Back to conversations"
                >
                  ←
                </Link>
                <Avatar person={person} />
                <div className="min-w-0 flex-1">
                  {isPage || anonymousBlocked ? (
                    <strong>{person.name}</strong>
                  ) : (
                    <Link
                      className="text-link"
                      href={path("profile", person.id)}
                    >
                      {person.name}
                    </Link>
                  )}
                  <p className="muted">
                    {isPage
                      ? "Fanpage conversation"
                      : anonymousBlocked || access === "blocked"
                        ? "Cuộc trò chuyện chỉ đọc · Đã bị chặn"
                        : "Personal conversation"}
                  </p>
                </div>
              </header>
              <div
                ref={history}
                className="chat-history"
                role="log"
                aria-label="Message history"
                aria-live="polite"
                aria-relevant="additions text"
              >
                {historyStatus === "error" && (
                  <LoadError
                    testId="chat-history-error"
                    message="Chưa tải được lịch sử tin nhắn."
                    hint={chat?.messages.length ? "Đang hiển thị dữ liệu đã tải trước đó." : undefined}
                    retrying={Boolean(loadStates?.[`chat:${name}`]?.retrying)}
                    onRetry={() => void openThreadQuietly(openConversation, name)}
                  />
                )}
                {chat?.messages.length ? (
                  chat.messages.map((message, index) => {
                    const mediaUrl = message.mediaUrl?.trim();
                    const isVideoAttachment = Boolean(mediaUrl && /\.(mp4|webm|mov|m4v)(?:$|[?#])/i.test(mediaUrl));
                    const isImageAttachment = Boolean(mediaUrl && /\.(png|jpe?g|gif|webp|avif|bmp)(?:$|[?#])/i.test(mediaUrl));
                    const attachmentFileName = mediaUrl
                      ? (() => {
                          try {
                            return decodeURIComponent(mediaUrl.split("/").at(-1)?.split("?")[0] || "Tệp đính kèm");
                          } catch {
                            return "Tệp đính kèm";
                          }
                        })()
                      : "";
                    const isSeenByPeer = Boolean(
                      message.own &&
                      !message.pending &&
                      Array.isArray(message.readBy) &&
                      message.readBy.some((readerId) => readerId && readerId !== self.id),
                    );
                    const ownStatusLabel = message.pending
                      ? "You · sending…"
                      : isSeenByPeer
                        ? "You · seen"
                        : "You · sent";
                    return (
                    <div
                      key={message.id || index}
                      className={`message-bubble${message.own ? " outgoing" : ""}${message.sharedPost ? " shared-post-message" : ""}`}
                      data-testid={message.sharedPost ? "shared-post-message" : undefined}
                    >
                      <MessageText text={message.text} />
                      {mediaUrl && (
                        <div className="message-media mt-1.5" data-testid="message-media-attachment">
                          {isImageAttachment ? (
                            <SecureImage
                              src={mediaUrl}
                              alt={attachmentFileName}
                              className="max-h-64 max-w-full rounded-xl object-cover"
                            />
                          ) : isVideoAttachment ? (
                            <SecureVideo
                              src={mediaUrl}
                              controls
                              playsInline
                              preload="metadata"
                              className="max-h-64 max-w-full rounded-xl"
                            />
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs font-medium">
                              📎 {attachmentFileName}
                            </span>
                          )}
                        </div>
                      )}
                      {message.sharedPost && (
                        <Link
                          className="shared-post-link"
                          data-testid="shared-post-link"
                          href={`/post/${encodeURIComponent(message.sharedPost.id)}`}
                        >
                          <strong>Post by {message.sharedPost.author}</strong>
                          <span>
                            {message.sharedPost.text || "Open the shared post"}
                          </span>
                        </Link>
                      )}
                      <span>
                        {message.own
                          ? ownStatusLabel
                          : person.name}
                      </span>
                    </div>
                    );
                  })
                ) : historyStatus === "error" ? null : historyStatus === "loading" ? (
                  <p className="muted" role="status">Đang tải…</p>
                ) : (
                  <Empty title="Say hello">
                    Your first message starts here.
                  </Empty>
                )}
              </div>
              {locked && (
                <div className="chat-request-notice" role="status" data-testid="chat-access" data-access={access}>
                  {access === "blocked" ? (
                    <p>Không thể nhắn tin với người này vì một trong hai bên đã chặn người kia.</p>
                  ) : incomingRequest ? (
                    <>
                      <p>{person.name} đã gửi cho bạn một yêu cầu nhắn tin. Chấp nhận để bắt đầu trò chuyện.</p>
                      <Link className="text-link" href={`/messages/requests/${encodeURIComponent(incomingRequest.id)}`}>
                        View request
                      </Link>
                    </>
                  ) : outgoingRequest ? (
                    <p data-testid="chat-request-pending">
                      Đã gửi yêu cầu nhắn tin · <strong>Pending</strong>. Bạn có thể nhắn tin khi {person.name} chấp nhận.
                    </p>
                  ) : (
                    <>
                      <p>Hai bạn chưa là bạn bè. Gửi yêu cầu nhắn tin và chờ {person.name} chấp nhận trước khi nhắn.</p>
                      <Button
                        type="button"
                        data-action="send-chat-request"
                        className="primary-btn h-auto"
                        disabled={!!action.pending}
                        onClick={() => void run("chat-request", () => sendChatRequest(person.id))}
                      >
                        Send message request
                      </Button>
                    </>
                  )}
                </div>
              )}
              <form
                data-form="message"
                data-locked={locked ? "true" : undefined}
                className="message-form"
                onSubmit={submit}
              >
                <Input
                  ref={input}
                  className="h-auto"
                  name="message"
                  disabled={!!action.pending || locked}
                  aria-label="Message"
                  placeholder={locked ? "Bạn chưa thể nhắn tin trong cuộc trò chuyện này" : "Write a message…"}
                  required
                  maxLength={2000}
                  autoComplete="off"
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                />
                <Button
                  type="submit"
                  className="primary-btn h-auto"
                  disabled={!message.trim() || !!action.pending || locked}
                >
                  Send
                </Button>
              </form>
            </>
          ) : (
            <div className="chat-placeholder">
              <Empty
                title={
                  name && (loading || action.pending === "conversation")
                    ? "Loading conversation…"
                    : name
                      ? "Conversation not found"
                      : "Your conversations"
                }
              >
                {name && (loading || action.pending === "conversation")
                  ? "Đang đồng bộ cuộc trò chuyện từ server."
                  : name
                    ? "Choose someone from your conversations or start a new message."
                    : "Choose a conversation or start a new message."}
              </Empty>
              <Button
                type="button"
                data-action="new-chat"
                className="primary-btn h-auto"
                onClick={(event) => {
                  pickerTrigger.current = event.currentTarget;
                  setPickerQuery("");
                  setPickerOpen(true);
                }}
              >
                Start a conversation
              </Button>
            </div>
          )}
        </section>
      </div>
      <ActionFeedback {...action} />
      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent
          className="platform-dialog !m-0 overflow-y-auto"
          onCloseAutoFocus={(event) => {
            if (pickerTrigger.current?.isConnected) {
              event.preventDefault();
              pickerTrigger.current.focus();
            }
          }}
        >
          <DialogHeader className="dialog-heading">
            <DialogTitle>New message</DialogTitle>
          </DialogHeader>
          <DialogDescription>
            Choose someone to start a conversation.
          </DialogDescription>
          <Search
            label="Search people"
            value={pickerQuery}
            onChange={setPickerQuery}
          />
          <div className="new-chat-list">
            {choices.map((person) => (
              <Link
                key={person.id}
                className="person-choice"
                href={path("messages", person.id)}
                onClick={(event) => {
                  event.preventDefault();
                  void run("conversation", async () => {
                    await openConversation(person.id);
                    setPickerOpen(false);
                    router.push(path("messages", person.id));
                  });
                }}
              >
                {person.name}
              </Link>
            ))}
            {!choices.length && <NoMatches />}
          </div>
        </DialogContent>
      </Dialog>
    </Screen>
  );
}

export function FriendsScreen({ filter = "all" }: { filter?: string }) {
  const {
    people,
    friends,
    requests,
    following,
    blocked,
    relationships,
    self,
    acceptFriend,
    declineFriend,
    requestFriend,
    cancelFriendRequest,
    blockUser,
    unblockUser,
    searchPeople,
    toggleFollow,
    loadStates,
    regionStatus,
    retryRegion,
  } = useSocial();
  const action = useAsyncAction();
  const { run } = action;
  const [query, setQuery] = useState("");
  const [unfriendTarget, setUnfriendTarget] = useState<{ person: Person; trigger: HTMLElement; open: boolean } | null>(null);
  const selected = ["all", "requests", "suggestions", "following", "blocked"].includes(
    filter,
  )
    ? filter
    : "all";
  const list = people
    .filter((person) => person.id !== self.id)
    .filter((person) => {
      const relationBlocked = isBlockedRelation(person.id, blocked, relationships);
      const isFriend = isAcceptedFriend(person.id, friends, blocked, relationships);
      if (selected === "blocked") return blocked.includes(person.id);
      if (relationBlocked) return false;
      if (selected === "requests") return requests.includes(person.id);
      if (selected === "following") return following.includes(person.id);
      if (selected === "all") return isFriend;
      return !isFriend && !requests.includes(person.id);
    });
  const visible = list.filter((person) =>
    matches(`${person.name} ${person.location}`, query),
  );
  const [searchFailure, setSearchFailure] = useState("");
  const [searchedOk, setSearchedOk] = useState("");
  const [searchRetrying, setSearchRetrying] = useState(false);
  const searchSeq = useRef(0);
  const runSearch = useCallback(async (keyword: string) => {
    const seq = ++searchSeq.current;
    try {
      await searchPeople(keyword, { quiet: true });
      if (seq === searchSeq.current) { setSearchFailure(""); setSearchedOk(keyword.trim()); }
    } catch {
      if (seq === searchSeq.current) setSearchFailure(keyword.trim());
    }
  }, [searchPeople]);
  useEffect(() => {
    if (!query.trim()) return;
    const timer = setTimeout(() => { void runSearch(query); }, 300);
    return () => clearTimeout(timer);
  }, [query, runSearch]);
  const regionKey: LoadRegion | null = selected === "all" ? "friends" : selected === "requests" ? "requests" : selected === "suggestions" ? "suggestions" : null;
  const searching = selected === "suggestions" && !!query.trim();
  const regionState = regionKey && !searching ? (regionStatus?.(regionKey) ?? "ready") : "ready";
  const searchFailed = searching && searchFailure === query.trim();
  const regionFailed = regionState === "error";
  const searchPending = searching && !searchFailed && searchedOk !== query.trim();
  const listReady = regionState === "ready" && !searchFailed && !searchPending;
  const regionErrorCopy: Record<"friends" | "requests" | "suggestions", string> = {
    friends: "Chưa tải được danh sách bạn bè.",
    requests: "Chưa tải được lời mời kết bạn.",
    suggestions: "Chưa tải được gợi ý kết bạn.",
  };

  return (
    <Screen>
      <p className="page-intro">Familiar faces. New connections.</p>
      <Tabs
        page="friends"
        selected={selected}
        items={[
          ["all", "Your friends"],
          ["requests", `Requests (${requests.length})`],
          ["suggestions", "Suggestions"],
          ["following", "Following"],
          ["blocked", `Blocked (${blocked.length})`],
        ]}
      />
      <Search label="Search people" value={query} onChange={setQuery} />
      <ActionFeedback
        {...action}
        onRefresh={() => { action.dismiss(); void retryRegion?.("requests"); }}
      />
      {selected === "following" && <p className="muted">Following among loaded profiles. Following alone does not grant Friends access.</p>}
      {selected === "blocked" && <p className="muted">Blocked accounts cannot friend or follow you. Historical comments, reactions and ratings remain intact.</p>}
      <div className="person-list">
        {visible.map((person) => {
          const isFriend = isAcceptedFriend(person.id, friends, blocked, relationships);
          const isPendingSent = relationships[person.id]?.status === "PENDING_SENT";
          const isFollowing = following.includes(person.id);
          return (
          <div key={person.id} data-search-item>
            <article className="person-row friend-row" data-person-id={person.id} data-relationship-status={blocked.includes(person.id) ? "BLOCKED" : isFriend ? "FRIENDS" : isPendingSent ? "PENDING_SENT" : requests.includes(person.id) ? "PENDING_RECEIVED" : "NONE"}>
              <Link
                href={path("profile", person.id)}
                aria-label={`View ${person.name} profile`}
              >
                <Avatar person={person} />
              </Link>
              <div className="row-copy">
                <Link className="text-link" href={path("profile", person.id)}>
                  {person.name}
                </Link>
                <p>
                  {person.location}
                  {selected === "following" && !isFriend ? " · Following (not friends)" : ""}
                  {selected !== "blocked" && isPendingSent ? " · Friend request sent" : ""}
                </p>
              </div>
              <div className="row-actions">
                {selected === "blocked" ? (
                  <Button
                    type="button"
                    data-action="unblock"
                    data-value={person.id}
                    className="secondary-btn h-auto"
                    disabled={!!action.pending}
                    onClick={() => void run("unblock", () => unblockUser(person.id))}
                  >
                    Unblock
                  </Button>
                ) : selected === "requests" ? (
                  <>
                    <Button
                      type="button"
                      data-action="accept"
                      data-value={person.id}
                      className="primary-btn h-auto"
                      disabled={!!action.pending}
                      onClick={() => void run("accept", () => acceptFriend(person.id))}
                    >
                      Accept
                    </Button>
                    <Button
                      type="button"
                      data-action="decline"
                      data-value={person.id}
                      className="secondary-btn h-auto"
                      disabled={!!action.pending}
                      onClick={() => void run("decline", () => declineFriend(person.id))}
                    >
                      Decline
                    </Button>
                  </>
                ) : selected === "all" ? (
                  <>
                    <Button asChild className="secondary-btn h-auto">
                      <Link href={path("messages", person.id)}>Message</Link>
                    </Button>
                    <Button
                      type="button"
                      data-action="unfriend"
                      data-value={person.id}
                      className="secondary-btn h-auto"
                      disabled={!!action.pending}
                      onClick={(event) => setUnfriendTarget({ person, trigger: event.currentTarget, open: true })}
                    >
                      Unfriend
                    </Button>
                    <Button
                      type="button"
                      data-action="block"
                      data-value={person.id}
                      className="secondary-btn h-auto"
                      disabled={!!action.pending}
                      onClick={() => void run("block", () => blockUser(person.id))}
                    >
                      Block
                    </Button>
                  </>
                ) : (
                  <>
                  {!isFriend && (isPendingSent ? (
                    <Button
                      type="button"
                      data-action="cancel-request"
                      data-value={person.id}
                      className="secondary-btn h-auto"
                      disabled={!!action.pending}
                      onClick={() => void run("cancel-request", () => cancelFriendRequest(person.id))}
                    >
                      Cancel request
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      data-action="add-friend"
                      data-value={person.id}
                      className="secondary-btn h-auto"
                      disabled={!!action.pending}
                      onClick={() => void run("request", () => requestFriend(person.id))}
                    >
                      Add friend
                    </Button>
                  ))}
                  <Button
                    type="button"
                    data-action="follow"
                    data-value={person.id}
                    className={`${isFollowing ? "secondary-btn" : "primary-btn"} h-auto`}
                    aria-pressed={isFollowing}
                    disabled={!!action.pending}
                    onClick={() => void run("follow", () => toggleFollow(person.id))}
                  >
                    {isFollowing ? "Following" : "Follow"}
                  </Button>
                  </>
                )}
              </div>
            </article>
          </div>
          );
        })}
        {regionFailed && regionKey && (
          <LoadError
            testId="friends-load-error"
            message={regionErrorCopy[regionKey as "friends" | "requests" | "suggestions"]}
            hint={visible.length ? "Đang hiển thị dữ liệu đã tải trước đó." : undefined}
            retrying={Boolean(loadStates?.[regionKey]?.retrying)}
            onRetry={() => void retryRegion?.(regionKey)}
          />
        )}
        {searchFailed && (
          <LoadError
            testId="friends-search-error"
            message="Chưa tìm được người theo từ khóa này."
            retrying={searchRetrying}
            onRetry={() => {
              setSearchRetrying(true);
              void runSearch(query).finally(() => setSearchRetrying(false));
            }}
          />
        )}
        {!visible.length && (regionState === "loading" || (regionState === "ready" && searchPending)) && (
          <p className="muted" role="status">Đang tải…</p>
        )}
        {!visible.length && listReady &&
          (list.length || query.trim() ? (
            <NoMatches />
          ) : (
            <Empty
              title={
                selected === "requests"
                  ? "All caught up"
                  : selected === "blocked"
                    ? "No blocked accounts"
                    : "No connections here yet"
              }
            >
              {selected === "blocked"
                ? "Accounts you block will appear here."
                : "Explore suggestions to find someone new."}
            </Empty>
          ))}
      </div>
      <Link className="text-link" href={path("friends", "suggestions")}>
        Discover people →
      </Link>
      {unfriendTarget && (
        <UnfriendConfirmDialog
          person={unfriendTarget.person}
          open={unfriendTarget.open}
          trigger={unfriendTarget.trigger}
          onClose={() => setUnfriendTarget((current) => current && { ...current, open: false })}
        />
      )}
    </Screen>
  );
}

export function NotificationsScreen() {
  const { notifications, readNotifications, people, loadStates, regionStatus, retryRegion } = useSocial();
  const action = useAsyncAction();
  const { run } = action;
  const [unreadOnly, setUnreadOnly] = useState(false);
  const unread = notifications.filter((item) => item.unread);
  const visible = unreadOnly ? unread : notifications;
  const notificationsStatus = regionStatus?.("notifications") ?? "ready";
  return (
    <Screen>
      <div className="notification-toolbar">
        <p className="page-intro" role="status">
          {unread.length
            ? `${unread.length} unread notifications`
            : notificationsStatus === "ready"
              ? "You're all caught up."
              : notificationsStatus === "error"
                ? ""
                : "Đang tải…"}
        </p>
        <Button
          type="button"
          className="secondary-btn h-auto"
          data-notifications-read-all
          disabled={!unread.length || !!action.pending}
          onClick={() => void run("read", () => readNotifications(unread.map((item) => item.id)))}
        >
          Mark all as read
        </Button>
      </div>
      <ActionFeedback {...action} />
      <nav className="screen-tabs" aria-label="Notification filters">
        {([false, true] as const).map((value) => (
          <Button
            key={String(value)}
            type="button"
            variant="ghost"
            className={`tab-link h-auto rounded-none${unreadOnly === value ? " active" : ""}`}
            data-notification-filter={value ? "unread" : "all"}
            aria-pressed={unreadOnly === value}
            onClick={() => setUnreadOnly(value)}
          >
            {value ? `Unread (${unread.length})` : "All"}
          </Button>
        ))}
      </nav>
      <div className="person-list">
        {visible.map((item) => {
          const person = people.find((person) => person.id === item.actorId);
          return (
            <Link
              key={item.id}
              href={item.href}
              className="person-row notification-row"
              data-notification={item.id}
              data-unread={item.unread}
              onNavigate={() => { void run("read", () => readNotifications([item.id])); }}
            >
              {person && <Avatar person={person} />}
              <div className="row-copy">
                <span><strong>{item.name}</strong> {item.text}</span>
                <p className="line-clamp-2">{item.detail}</p>
              </div>
              {item.unread && <span className="notification-dot"><span className="sr-only">Unread</span></span>}
            </Link>
          );
        })}
        {notificationsStatus === "error" && (
          <LoadError
            testId="notifications-load-error"
            message="Chưa tải được thông báo."
            hint={notifications.length ? "Đang hiển thị dữ liệu đã tải trước đó." : undefined}
            retrying={Boolean(loadStates?.notifications?.retrying)}
            onRetry={() => void retryRegion?.("notifications")}
          />
        )}
        {!visible.length && notificationsStatus === "loading" && (
          <p className="muted" role="status">Đang tải…</p>
        )}
        {!visible.length && notificationsStatus === "ready" && (
          <Empty title={unreadOnly ? "All caught up" : "No notifications yet"}>
            {unreadOnly ? "You've read all your notifications." : "Incoming messages and friend requests will appear here."}
          </Empty>
        )}
      </div>
    </Screen>
  );
}

export function ProfileScreen({ name = "" }: { name?: string }) {
  const {
    people,
    self,
    posts,
    friends,
    following,
    saved,
    hasMoreSaved,
    loadSavedPosts,
    loadMoreSavedPosts,
    loadProfile,
    toggleFollow,
  } = useSocial();
  const action = useAsyncAction();
  const { run } = action;
  const profileId = name || self.id;
  const [loadedProfile, setLoadedProfile] = useState<{
    id: string;
    status: "ready" | "blocked" | "not-found" | "error";
  } | null>(null);
  const profileStatus = loadedProfile?.id === profileId ? loadedProfile.status : "loading";
  const [profileRetry, setProfileRetry] = useState(0);
  useEffect(() => {
    if (!profileId) return;
    let active = true;
    void run("profile", async () => {
      try {
        await loadProfile(profileId);
        if (active) setLoadedProfile({ id: profileId, status: "ready" });
      } catch (cause) {
        if (!active) return;
        if (cause instanceof ApiError && cause.status === 403) {
          setLoadedProfile({ id: profileId, status: "blocked" });
        } else if (cause instanceof ApiError && cause.status === 404) {
          setLoadedProfile({ id: profileId, status: "not-found" });
        } else {
          setLoadedProfile({ id: profileId, status: "error" });
        }
        throw cause;
      }
    }, { replace: true });
    return () => { active = false; };
  }, [profileId, profileRetry, loadProfile, run]);
  const [tab, setTab] = useState("posts");
  const contentMotion = useAnimationControls();
  const previousTab = useRef(tab);
  const {
    requests,
    blocked,
    relationships,
    syncRelationship,
    acceptFriend,
    declineFriend,
    requestFriend,
    cancelFriendRequest,
    removeFriend,
    blockUser,
    unblockUser,
  } = useSocial();
  useEffect(() => {
    if (profileId && profileId !== self.id) void syncRelationship(profileId).catch(() => {});
  }, [profileId, self.id, syncRelationship]);
  const person = people.find((person) => person.id === profileId);
  const isSelf = person?.id === self.id;
  const effectiveTab = !isSelf && tab === "saved" ? "posts" : tab;
  useEffect(() => {
    if (previousTab.current === effectiveTab) return;
    previousTab.current = effectiveTab;
    void contentMotion.start({
      opacity: [0.96, 1],
      y: [4, 0],
      transition: { duration: 0.24, ease: [0.2, 0.8, 0.2, 1] },
    });
  }, [contentMotion, effectiveTab]);
  useEffect(() => {
    if (isSelf && effectiveTab === "saved") {
      void run("saved", loadSavedPosts, { replace: true });
    }
  }, [isSelf, effectiveTab, loadSavedPosts, run]);
  const ownPosts =
    isSelf || profileStatus === "ready"
      ? posts.filter(
          (post) =>
            post.authorId === person?.id &&
            canViewPostByRelationship(post, self.id, friends, blocked, relationships),
        )
      : [];
  const list =
    effectiveTab === "saved" && isSelf
      ? selectVisibleSavedPosts(
          saved,
          posts,
          (post) => canViewPostByRelationship(post, self.id, friends, blocked, relationships),
        )
      : ownPosts;
  const iBlocked = !!person && blocked.includes(person.id);
  const relationBlocked = !!person && !isSelf && isBlockedRelation(person.id, blocked, relationships);
  const isFriend = !!person && !isSelf && isAcceptedFriend(person.id, friends, blocked, relationships);
  const isPendingSent = !!person && !isSelf && !relationBlocked && relationships[person.id]?.status === "PENDING_SENT";
  const isPendingReceived = !!person && !isSelf && !relationBlocked && (relationships[person.id]?.status === "PENDING_RECEIVED" || requests.includes(person.id));
  const isFollowing = !!person && !isSelf && !relationBlocked && following.includes(person.id);
  const relationshipStatus = relationBlocked
    ? "BLOCKED"
    : isFriend
      ? "FRIENDS"
      : isPendingSent
        ? "PENDING_SENT"
        : isPendingReceived
          ? "PENDING_RECEIVED"
          : isFollowing
            ? "FOLLOWING"
            : "NONE";
  const photos = ownPosts
    .flatMap((post) =>
      (post.media || []).map((item) => ({
        ...item,
        postId: post.id,
        author: people.find((person) => person.id === post.authorId),
      })),
    )
    .filter((item) => item.type === "image");

  return (
    <Screen>
      {profileStatus === "blocked" ? (
        <div data-testid="profile-blocked" role="status">
          <Empty title="Không thể xem hồ sơ này">
            Hồ sơ và nội dung của người dùng này không khả dụng do thiết lập chặn.
          </Empty>
          <div className="row-actions">
            <Link className="text-link" href="/">
              Về bảng tin →
            </Link>
            <Link className="text-link" href="/friends">
              Danh sách bạn bè →
            </Link>
          </div>
        </div>
      ) : person ? (
        <>
          <section className="profile-cover">
            <img
              src={assetUrl(person.cover || "/assets/post1_photo3.png")}
              alt="Profile cover"
            />
          </section>
          <section className="profile-summary" data-relationship-status={isSelf ? "SELF" : relationshipStatus}>
            <Avatar person={person} />
            <div className="profile-heading">
              <div className="min-w-0">
                <h2>{person.name}</h2>
                <span className="muted break-all">
                  @
                  {person.name.toLowerCase().replaceAll(" ", "")}
                </span>
              </div>
              <div className="row-actions">
                {isSelf ? (
                  <Button asChild className="secondary-btn h-auto">
                    <Link href="/settings">Edit profile</Link>
                  </Button>
                ) : (
                  <>
                    {!relationBlocked && (
                      isFriend ? (
                        <Button
                          type="button"
                          data-action="unfriend"
                          data-value={person.id}
                          className="secondary-btn h-auto"
                          disabled={!!action.pending}
                          onClick={() => void run("unfriend", () => removeFriend(person.id))}
                        >
                          Unfriend
                        </Button>
                      ) : isPendingSent ? (
                        <Button
                          type="button"
                          data-action="cancel-request"
                          data-value={person.id}
                          className="secondary-btn h-auto"
                          disabled={!!action.pending}
                          onClick={() => void run("cancel-request", () => cancelFriendRequest(person.id))}
                        >
                          Cancel request
                        </Button>
                      ) : isPendingReceived ? (
                        <>
                          <Button
                            type="button"
                            data-action="accept"
                            data-value={person.id}
                            className="primary-btn h-auto"
                            disabled={!!action.pending}
                            onClick={() => void run("accept", async () => { await acceptFriend(person.id); await loadProfile(person.id); await syncRelationship(person.id); })}
                          >
                            Accept
                          </Button>
                          <Button
                            type="button"
                            data-action="decline"
                            data-value={person.id}
                            className="secondary-btn h-auto"
                            disabled={!!action.pending}
                            onClick={() => void run("decline", () => declineFriend(person.id))}
                          >
                            Decline
                          </Button>
                        </>
                      ) : (
                        <Button
                          type="button"
                          data-action="add-friend"
                          data-value={person.id}
                          className="secondary-btn h-auto"
                          disabled={!!action.pending}
                          onClick={() => void run("add-friend", () => requestFriend(person.id))}
                        >
                          Add friend
                        </Button>
                      )
                    )}
                    <Button
                      type="button"
                      data-action="follow"
                      data-value={person.id}
                      className={`${isFollowing ? "secondary-btn" : "primary-btn"} h-auto`}
                      aria-pressed={isFollowing}
                      disabled={!!action.pending || relationBlocked}
                      onClick={() => void run("follow", () => toggleFollow(person.id))}
                    >
                      {isFollowing ? "Following" : "Follow"}
                    </Button>
                    {!relationBlocked && (
                      <Button asChild className="secondary-btn h-auto">
                        <Link href={path("messages", person.id)}>Message</Link>
                      </Button>
                    )}
                    {iBlocked ? (
                      <Button
                        type="button"
                        data-action="unblock"
                        data-value={person.id}
                        className="secondary-btn h-auto"
                        disabled={!!action.pending}
                        onClick={() => void run("unblock", async () => { await unblockUser(person.id); await loadProfile(person.id); await syncRelationship(person.id); })}
                      >
                        Unblock
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        data-action="block"
                        data-value={person.id}
                        className="secondary-btn h-auto"
                        disabled={!!action.pending}
                        onClick={() => void run("block", () => blockUser(person.id))}
                      >
                        Block
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>
            {!isSelf && relationBlocked && (
              <p className="muted" role="status" data-blocked-notice>
                {iBlocked
                  ? "Bạn đã chặn tài khoản này. Quan hệ bạn bè và theo dõi đã được gỡ; tương tác lịch sử không bị xóa."
                  : "Không thể kết bạn hoặc theo dõi tài khoản này do đang có trạng thái chặn."}
              </p>
            )}
            {!isSelf && !relationBlocked && (
              <p className="muted" data-relationship-label>
                {isFriend
                  ? "Friends"
                  : isPendingSent
                    ? "Friend request sent"
                    : isPendingReceived
                      ? "Sent you a friend request"
                      : isFollowing
                        ? "Following · Not friends"
                        : "Not friends"}
              </p>
            )}
            <p>{person.bio}</p>
            <p className="muted">{person.location}</p>
            {person.workplace && (
              <p className="muted" data-testid="profile-workplace">
                Làm việc / học tập: {person.workplace}
              </p>
            )}
            {person.gender && (
              <p className="muted" data-testid="profile-gender">
                Giới tính: {({ MALE: "Nam", FEMALE: "Nữ", OTHER: "Khác" }[person.gender] || person.gender)}
              </p>
            )}
            {isSelf && (person.dob || typeof person.readReceiptsEnabled === "boolean") && (
              <div className="muted" data-testid="profile-private-info">
                {person.dob && <p data-testid="profile-dob">Ngày sinh: {person.dob}</p>}
                {typeof person.readReceiptsEnabled === "boolean" && (
                  <p data-testid="profile-read-receipts">
                    Trạng thái đã xem: {person.readReceiptsEnabled ? "Đang bật" : "Đang tắt"}
                  </p>
                )}
              </div>
            )}
            <div className="profile-stats">
              {isSelf ? (
                <>
                  <Link className="text-link" href={path("friends", "all")}>
                    {friends.length} {friends.length === 1 ? "friend" : "friends"}
                  </Link>
                  <Link
                    className="text-link"
                    href={path("friends", "following")}
                  >
                    {following.length} known following
                  </Link>
                </>
              ) : (
                <>
                  <span>
                    {ownPosts.length} {ownPosts.length === 1 ? "post" : "posts"}
                  </span>
                  <span>
                    {photos.length} {photos.length === 1 ? "photo" : "photos"}
                  </span>
                </>
              )}
            </div>
          </section>
          <nav className="screen-tabs" aria-label="Profile sections">
            {[
              ["posts", "Posts"],
              ["photos", "Photos"],
              ...(isSelf ? [["saved", "Saved posts"]] : []),
            ].map(([value, label]) => (
              <Button
                key={value}
                type="button"
                variant="ghost"
                data-action="profile-tab"
                data-value={value}
                className={`tab-link h-auto rounded-none px-0${effectiveTab === value ? " active" : ""}`}
                aria-pressed={effectiveTab === value}
                onClick={() => setTab(value)}
              >
                {label}
              </Button>
            ))}
          </nav>
          <ActionFeedback {...action} />
          <motion.div id="profilePosts" animate={contentMotion}>
            {effectiveTab === "photos" ? (
              photos.length ? (
                <MediaGrid items={photos} />
              ) : (
                <Empty title="No photos yet">
                  Shared photos will appear here.
                </Empty>
              )
            ) : list.length ? (
              <>
                {list.map((post) => <PostCard key={post.id} post={post} />)}
                {effectiveTab === "saved" && isSelf && hasMoreSaved && (
                  <div className="mt-4 flex justify-center">
                    <Button
                      type="button"
                      variant="outline"
                      data-testid="profile-saved-load-more"
                      disabled={!!action.pending}
                      onClick={() => void run("saved-more", loadMoreSavedPosts)}
                    >
                      {action.pending === "saved-more" ? "Đang tải thêm…" : "Xem thêm"}
                    </Button>
                  </div>
                )}
              </>
            ) : effectiveTab === "saved" ? (
              action.error ? (
                <div className="empty-state" role="alert" data-testid="profile-saved-error">
                  <p>{action.error}</p>
                  <Button
                    type="button"
                    data-testid="profile-saved-retry"
                    disabled={!!action.pending}
                    onClick={() => void run("saved", loadSavedPosts)}
                  >
                    Thử lại
                  </Button>
                </div>
              ) : (
                <Empty title="Keep something for later">
                  Choose Save Post from a post’s menu to find it here.
                </Empty>
              )
            ) : isSelf ? (
              <Empty title="A fresh page">
                Share your first thought using the New Post box below.
              </Empty>
            ) : (
              <Empty title="No posts yet">
                Check back for their next update.
              </Empty>
            )}
          </motion.div>
        </>
      ) : (
        <>
          <ActionFeedback {...action} />
          <Empty
            title={
              action.pending || profileStatus === "loading"
                ? "Loading profile…"
                : profileStatus === "error"
                  ? "Không tải được hồ sơ"
                  : "Profile not found"
            }
          >
            {profileStatus === "error"
              ? "Đã xảy ra lỗi khi tải dữ liệu hồ sơ từ server."
              : "Find more people in Friends."}
          </Empty>
          <div className="row-actions">
            {profileStatus === "error" && (
              <Button type="button" variant="outline" onClick={() => setProfileRetry((v) => v + 1)}>
                Thử lại
              </Button>
            )}
            <Link className="text-link" href="/friends">
              Discover people →
            </Link>
          </div>
        </>
      )}
    </Screen>
  );
}

export function SettingsScreen() {
  const {
    self, updateProfile, updateAvatar, updateCover, preferences, setPreferences, theme, setTheme,
    storageStatus, storageError,
  } = useSocial();
  const action = useAsyncAction();
  const { run } = action;
  const mediaAction = useAsyncAction();
  const [mediaStatus, setMediaStatus] = useState("");
  const [status, setStatus] = useState("Profile is saved to your account; preferences stay on this browser.");
  const todayIso = new Date().toISOString().slice(0, 10);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const name = String(data.get("name") || "").trim().slice(0, 100);
    const bio = String(data.get("bio") || "").trim().slice(0, 500);
    const location = String(data.get("location") || "").trim().slice(0, 120);
    const workplace = String(data.get("workplace") || "").trim().slice(0, 150);
    const dob = String(data.get("dob") || "").trim();
    const genderRaw = String(data.get("gender") || "").trim();
    const gender = (["MALE", "FEMALE", "OTHER"].includes(genderRaw) ? genderRaw : "") as "MALE" | "FEMALE" | "OTHER" | "";
    const readReceiptsEnabled = data.has("readReceiptsEnabled");
    const nextTheme = String(data.get("theme"));
    const audience = String(data.get("audience"));
    if (!name || !["light", "dark"].includes(nextTheme) || !["Public", "Friends", "Only Me"].includes(audience)) return;
    void run("save", async () => {
      await updateProfile({
        name,
        bio,
        location,
        workplace,
        ...(dob ? { dob } : {}),
        ...(gender ? { gender } : {}),
        readReceiptsEnabled,
      });
      setTheme(nextTheme);
      setPreferences({ audience, notifications: data.has("notifications") });
      setStatus("Changes saved.");
    });
  }

  return (
    <Screen>
      <p className="page-intro">Make this space your own.</p>
      <div className="space-y-5">
        <AntCard size="small" className="overflow-hidden" styles={{ body: { padding: 0 } }}>
          <div className="relative h-28 sm:h-36 w-full overflow-hidden" style={{ backgroundColor: "var(--surface-subtle)" }}>
            <img
              className="h-full w-full object-cover"
              src={assetUrl(self.cover || "/assets/post1_photo3.png")}
              alt=""
            />
          </div>
          <div className="flex flex-wrap items-end gap-4 px-5 pb-5 -mt-8 relative z-10">
            <img
              className="h-16 w-16 rounded-full object-cover ring-4"
              style={{ borderColor: "var(--bg-window)", boxShadow: "var(--shadow-sm)" }}
              src={assetUrl(self.avatar)}
              alt={self.name}
            />
            <div className="min-w-0 pt-2">
              <p className="m-0 text-base font-semibold truncate" style={{ color: "var(--text-main)" }}>
                {self.name}
              </p>
              <p className="m-0 text-xs truncate" style={{ color: "var(--text-sub)" }}>
                {self.bio || self.location || "Hồ sơ cá nhân VibeSocial"}
              </p>
            </div>
          </div>
        </AntCard>

        <form
          key={self.id}
          data-form="settings"
          className="settings-form space-y-5"
          onSubmit={submit}
          onChange={() => setStatus("Unsaved changes.")}
        >
          <AntCard title="Profile" size="small">
            <section className="settings-section !border-0 !p-0 !m-0 !bg-transparent">
              <h2 className="sr-only">Profile</h2>
              <p className="muted">The details people see on your profile.</p>
              <div className="settings-grid">
                <label>
                  Display name
                  <Input
                    name="name"
                    disabled={!!action.pending}
                    defaultValue={self.name}
                    required
                    maxLength={100}
                    pattern=".*\S.*"
                    autoComplete="name"
                    onChange={(event) => event.target.setCustomValidity("")}
                  />
                </label>
                <label>
                  Location
                  <Input
                    name="location"
                    disabled={!!action.pending}
                    defaultValue={self.location}
                    maxLength={120}
                    autoComplete="address-level2"
                  />
                </label>
                <label className="settings-field-wide">
                  Bio
                  <Textarea disabled={!!action.pending} name="bio" defaultValue={self.bio} maxLength={500} />
                </label>
                <label>
                  Workplace
                  <Input
                    name="workplace"
                    disabled={!!action.pending}
                    defaultValue={self.workplace || ""}
                    maxLength={150}
                    autoComplete="organization"
                  />
                </label>
                <label>
                  Date of birth (chỉ hiển thị với chủ tài khoản)
                  <Input
                    type="date"
                    name="dob"
                    disabled={!!action.pending}
                    defaultValue={self.dob || ""}
                    max={todayIso}
                  />
                </label>
                <label>
                  Gender
                  <select disabled={!!action.pending} name="gender" defaultValue={self.gender || ""}>
                    <option value="">Không chọn</option>
                    <option value="MALE">Nam</option>
                    <option value="FEMALE">Nữ</option>
                    <option value="OTHER">Khác</option>
                  </select>
                </label>
              </div>
              <label className="switch-row">
                <span>Trạng thái đã xem tin nhắn (chỉ hiển thị với chủ tài khoản)</span>
                <Input
                  className="h-5 w-5 shadow-none"
                  type="checkbox"
                  name="readReceiptsEnabled"
                  disabled={!!action.pending}
                  defaultChecked={self.readReceiptsEnabled !== false}
                />
              </label>
            </section>
          </AntCard>

          <AntCard title="Appearance & Preferences" size="small">
            <section className="settings-section !border-0 !p-0 !m-0 !bg-transparent">
              <h2 className="sr-only">Appearance</h2>
              <div className="settings-grid">
                <label>
                  Theme
                  <select disabled={!!action.pending} key={theme} name="theme" defaultValue={theme}>
                    <option value="light">Light</option>
                    <option value="dark">Dark</option>
                  </select>
                </label>
                <label>
                  Default post audience
                  <select disabled={!!action.pending} name="audience" defaultValue={preferences.audience}>
                    {["Public", "Friends", "Only Me"].map((audience) => (
                      <option key={audience}>{audience}</option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="switch-row">
                <span>Show pop-up alerts</span>
                <Input
                  className="h-5 w-5 shadow-none"
                  type="checkbox"
                  name="notifications"
                  disabled={!!action.pending}
                  defaultChecked={preferences.notifications}
                />
              </label>
              <p className="muted">
                Preferences are saved on this browser. Default audience applies to new posts.
              </p>
            </section>
          </AntCard>

          <div className="settings-footer">
            <p data-settings-status role="status">
              {status} · {storageStatus}
            </p>
            {storageError && <p role="alert">{storageError}</p>}
            <ActionFeedback {...action} />
            <Button type="submit" className="primary-btn h-auto" disabled={!!action.pending}>
              Save changes
            </Button>
          </div>
        </form>

        <AntCard title="Ảnh đại diện và ảnh bìa" size="small">
          <section className="settings-section !border-0 !p-0 !m-0 !bg-transparent" aria-label="Profile photos">
            <h2 className="sr-only">Ảnh đại diện và ảnh bìa</h2>
            <p className="muted">Chỉ nhận ảnh JPEG, PNG, GIF hoặc WebP thuộc chính tài khoản này.</p>
            <div className="settings-grid">
              <label>
                Cập nhật ảnh đại diện
                <Input
                  type="file"
                  accept="image/jpeg,image/png,image/gif,image/webp"
                  data-testid="avatar-upload-input"
                  disabled={!!mediaAction.pending}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (!file) return;
                    setMediaStatus("");
                    void mediaAction.run("avatar", async () => {
                      await updateAvatar(file);
                      setMediaStatus("Đã cập nhật ảnh đại diện.");
                    });
                  }}
                />
              </label>
              <label>
                Cập nhật ảnh bìa
                <Input
                  type="file"
                  accept="image/jpeg,image/png,image/gif,image/webp"
                  data-testid="cover-upload-input"
                  disabled={!!mediaAction.pending}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (!file) return;
                    setMediaStatus("");
                    void mediaAction.run("cover", async () => {
                      await updateCover(file);
                      setMediaStatus("Đã cập nhật ảnh bìa.");
                    });
                  }}
                />
              </label>
            </div>
            {mediaStatus && <p data-media-status role="status">{mediaStatus}</p>}
            <ActionFeedback {...mediaAction} />
          </section>
        </AntCard>

        <ChangePasswordForm />
      </div>
    </Screen>
  );
}

export function SavedScreen() {
  const {
    self,
    posts,
    saved,
    hasMoreSaved,
    friends,
    blocked,
    relationships,
    loadSavedPosts,
    loadMoreSavedPosts,
  } = useSocial();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{
    attempt: number;
    status: "loading" | "ready" | "error";
    error: string;
  }>({ attempt: -1, status: "loading", error: "" });
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState("");
  const [savedQuery, setSavedQuery] = useState("");

  useEffect(() => {
    let active = true;
    loadSavedPosts()
      .then(() => {
        if (active) setState({ attempt, status: "ready", error: "" });
      })
      .catch((cause) => {
        if (active) {
          setState({
            attempt,
            status: "error",
            error: savedListErrorMessage(cause),
          });
        }
      });
    return () => {
      active = false;
    };
  }, [attempt, loadSavedPosts]);

  function reloadSaved() {
    setLoadMoreError("");
    setAttempt((value) => value + 1);
  }

  async function handleLoadMore() {
    if (loadingMore) return;
    setLoadingMore(true);
    setLoadMoreError("");
    try {
      await loadMoreSavedPosts();
    } catch (cause) {
      setLoadMoreError(savedListErrorMessage(cause));
    } finally {
      setLoadingMore(false);
    }
  }

  const loading = state.attempt !== attempt || state.status === "loading";
  const visibleSaved = selectVisibleSavedPosts(
    saved,
    posts,
    (post) => canViewPostByRelationship(post, self.id, friends, blocked, relationships),
  );
  const filteredSaved = savedQuery.trim()
    ? visibleSaved.filter((post) => matchesSavedPostQuery(post, savedQuery))
    : visibleSaved;
  const countLabel = loading
    ? "Đang đồng bộ danh sách đã lưu…"
    : state.status === "error"
      ? "Chưa tải được danh sách đã lưu"
      : savedQuery.trim()
        ? `${filteredSaved.length} / ${visibleSaved.length} bài viết đã lưu khớp từ khóa`
        : hasMoreSaved
          ? `Đang hiển thị ${visibleSaved.length} bài viết đã lưu`
          : `${visibleSaved.length} bài viết đã lưu`;

  return (
    <Screen>
      <div className="mb-4 flex items-center justify-between gap-2">
        <p className="muted" data-testid="saved-count">
          {countLabel}
        </p>
        <Button
          type="button"
          variant="outline"
          data-testid="saved-refresh"
          disabled={loading || loadingMore}
          onClick={reloadSaved}
        >
          Làm mới
        </Button>
      </div>
      {!loading && state.status === "ready" && visibleSaved.length > 0 && (
        <div className="mb-4">
          <Search label="Tìm bài viết đã lưu" value={savedQuery} onChange={setSavedQuery} />
        </div>
      )}
      {loading ? (
        <p role="status" data-testid="saved-loading">
          Đang tải danh sách bài viết đã lưu…
        </p>
      ) : state.status === "error" ? (
        <div className="empty-state" role="alert" data-testid="saved-error">
          <p>{state.error}</p>
          <Button
            type="button"
            data-testid="saved-retry"
            onClick={reloadSaved}
          >
            Thử lại
          </Button>
        </div>
      ) : visibleSaved.length || hasMoreSaved ? (
        <>
          {filteredSaved.length ? (
            <div id="savedPosts" data-testid="saved-list">
              {filteredSaved.map((post) => (
                <PostCard key={post.id} post={post} inFeed={false} />
              ))}
            </div>
          ) : (
            <NoMatches />
          )}
          {loadMoreError && (
            <p role="alert" className="mt-3 text-sm text-destructive" data-testid="saved-load-more-error">
              {loadMoreError}
            </p>
          )}
          {hasMoreSaved && (
            <div className="mt-4 flex justify-center">
              <Button
                type="button"
                variant="outline"
                data-testid="saved-load-more"
                disabled={loadingMore}
                onClick={() => void handleLoadMore()}
              >
                {loadingMore ? "Đang tải thêm…" : loadMoreError ? "Thử lại" : "Xem thêm"}
              </Button>
            </div>
          )}
        </>
      ) : (
        <Empty title="Chưa có bài viết nào được lưu">
          Nhấn Lưu trên bài viết bạn có quyền xem để mở lại tại đây.
        </Empty>
      )}
    </Screen>
  );
}
