"use client";

import { useState } from "react";
import { BadgeCheck, Check, Clock, MessageSquare, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  filterPersonalOutgoingRequests,
  type ChatRequestView,
} from "@/lib/chat-request-contract";
import type { FanpageDto } from "@/lib/fanpage-contract";
import { translate, type Locale } from "@/lib/i18n";
import type { Person } from "@/lib/types";

export function ChatRequestInbox({
  mode,
  activeFanpage,
  incoming,
  outgoing,
  sessionDecided = [],
  people,
  fanpageProfiles,
  locale,
  pendingId = "",
  error = "",
  onAccept,
  onReject,
  onOpenConversation,
  onRetry,
}: {
  mode: "personal" | "fanpage";
  activeFanpage?: FanpageDto | null;
  incoming: ChatRequestView[];
  outgoing: ChatRequestView[];
  sessionDecided?: ChatRequestView[];
  people: Person[];
  fanpageProfiles: Record<string, FanpageDto>;
  locale: Locale;
  pendingId?: string;
  error?: string;
  onAccept: (req: ChatRequestView) => Promise<void> | void;
  onReject: (req: ChatRequestView) => Promise<void> | void;
  onOpenConversation: (conversationKey: string) => void;
  onRetry?: (recipientId: string) => void;
}) {
  const [subTab, setSubTab] = useState<"incoming" | "outgoing">("incoming");
  const t = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) =>
    translate(locale, key, params);

  const personalOutgoing = filterPersonalOutgoingRequests(outgoing);
  const incomingIds = new Set(incoming.map((item) => item.id));
  const incomingItems = [
    ...incoming,
    ...sessionDecided.filter((item) => !incomingIds.has(item.id)),
  ];

  const fanpageOutgoingBase = activeFanpage
    ? outgoing.filter((item) => item.fanpageId === activeFanpage.id)
    : outgoing.filter((item) => item.fanpageId !== null);
  const fpOutgoingIds = new Set(fanpageOutgoingBase.map((item) => item.id));
  const fanpageItems = [
    ...fanpageOutgoingBase,
    ...sessionDecided.filter(
      (item) =>
        item.fanpageId !== null &&
        (!activeFanpage || item.fanpageId === activeFanpage.id) &&
        !fpOutgoingIds.has(item.id),
    ),
  ];

  const showingIncoming = mode === "personal" && subTab === "incoming";
  const items =
    mode === "fanpage"
      ? fanpageItems
      : showingIncoming
        ? incomingItems
        : personalOutgoing;

  function statusLabel(status: ChatRequestView["status"]) {
    if (status === "ACCEPTED") return t("messages.statusAccepted");
    if (status === "REJECTED") return t("messages.statusRejected");
    return t("messages.statusPending");
  }

  function resolveDisplayTitle(req: ChatRequestView, isIncomingRow: boolean): {
    label: string;
    isFanpage: boolean;
  } {
    if (req.fanpageId != null) {
      if (mode === "fanpage") {
        const customer = people.find((p) => p.id === req.recipientId);
        return {
          label: customer?.name || (locale === "en" ? "Customer" : "Khách hàng"),
          isFanpage: true,
        };
      }
      // Anti-goal: NEVER render req.senderId or personal manager name when fanpageId != null.
      const fpName = fanpageProfiles[req.fanpageId]?.name || t("fanpage.officialBadge");
      return { label: fpName, isFanpage: true };
    }
    const peerId = isIncomingRow ? req.senderId || req.recipientId : req.recipientId;
    const peer = people.find((p) => p.id === peerId);
    return { label: peer?.name || (locale === "en" ? "User" : "Người dùng"), isFanpage: false };
  }

  function resolveOpenKey(req: ChatRequestView, isIncomingRow: boolean): string {
    if (req.fanpageId != null) {
      return req.conversationId || "";
    }
    return isIncomingRow ? req.senderId || req.recipientId : req.recipientId;
  }

  return (
    <div className="chat-req-inbox" data-testid="chat-request-inbox">
      {mode === "personal" && (
        <div
          className="chat-subtabs"
          role="tablist"
          aria-label={t("messages.tabRequests")}
        >
          <button
            type="button"
            role="tab"
            data-subtab="incoming"
            aria-selected={subTab === "incoming"}
            className="chat-tab-btn"
            onClick={() => setSubTab("incoming")}
          >
            <span>{t("messages.incomingTab")}</span>
            {incoming.length > 0 && (
              <span className="chat-tab-count">{incoming.length}</span>
            )}
          </button>
          <button
            type="button"
            role="tab"
            data-subtab="outgoing"
            aria-selected={subTab === "outgoing"}
            className="chat-tab-btn"
            onClick={() => setSubTab("outgoing")}
          >
            <span>{t("messages.outgoingTab")}</span>
            {personalOutgoing.length > 0 && (
              <span className="chat-tab-count">{personalOutgoing.length}</span>
            )}
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="chat-gate-error">
          {error}
        </p>
      )}

      {items.length === 0 ? (
        <p className="chat-req-empty" role="status">
          {mode === "fanpage"
            ? t("messages.emptyFanpageOutgoing")
            : showingIncoming
              ? t("messages.emptyIncoming")
              : t("messages.emptyOutgoing")}
        </p>
      ) : (
        <ul className="chat-req-list">
          {items.map((req) => {
            const { label, isFanpage } = resolveDisplayTitle(req, showingIncoming);
            const busy = pendingId === req.id;
            const openKey = resolveOpenKey(req, showingIncoming);
            return (
              <li
                key={req.id}
                className="chat-req-card"
                data-testid="chat-request-card"
                data-request-id={req.id}
              >
                <div className="chat-req-card-head">
                  <span className="chat-req-identity">
                    <span>{label}</span>
                    {isFanpage && (
                      <span className="chat-official-badge">
                        <BadgeCheck size={12} aria-hidden="true" />
                        <span>{t("fanpage.officialBadge")}</span>
                      </span>
                    )}
                  </span>
                  <span
                    className="chat-req-status"
                    data-request-status={req.status}
                  >
                    {req.status === "PENDING" && <Clock size={11} aria-hidden="true" />}
                    {req.status === "ACCEPTED" && <Check size={11} aria-hidden="true" />}
                    {req.status === "REJECTED" && <X size={11} aria-hidden="true" />}
                    <span>{statusLabel(req.status)}</span>
                  </span>
                </div>

                {req.note && <p className="chat-req-note">{req.note}</p>}

                <div className="chat-req-actions">
                  {showingIncoming && req.status === "PENDING" && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        data-action="accept-chat-request"
                        data-request-id={req.id}
                        className="primary-btn h-auto rounded-full"
                        disabled={busy}
                        onClick={() => void onAccept(req)}
                      >
                        <Check size={13} aria-hidden="true" />
                        <span>{t("messages.acceptRequest")}</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-action="reject-chat-request"
                        data-request-id={req.id}
                        className="secondary-btn h-auto rounded-full"
                        disabled={busy}
                        onClick={() => void onReject(req)}
                      >
                        <X size={13} aria-hidden="true" />
                        <span>{t("messages.rejectRequest")}</span>
                      </Button>
                    </>
                  )}

                  {req.status === "ACCEPTED" && openKey && (
                    <Button
                      type="button"
                      size="sm"
                      data-action="open-accepted-conversation"
                      data-request-id={req.id}
                      className="primary-btn h-auto rounded-full"
                      onClick={() => onOpenConversation(openKey)}
                    >
                      <MessageSquare size={13} aria-hidden="true" />
                      <span>{t("messages.openConversation")}</span>
                    </Button>
                  )}

                  {!showingIncoming && req.status === "REJECTED" && onRetry && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      data-action="retry-chat-request"
                      data-request-id={req.id}
                      className="secondary-btn h-auto rounded-full"
                      onClick={() => onRetry(req.recipientId)}
                    >
                      <RotateCcw size={13} aria-hidden="true" />
                      <span>{t("messages.retryRequest")}</span>
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
