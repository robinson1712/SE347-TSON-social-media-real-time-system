"use client";

import { useState, type FormEvent } from "react";
import { BadgeCheck, Check, Clock, Lock, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  CHAT_REQUEST_NOTE_MAX_LENGTH,
  validateChatRequestNote,
  type ChatRequestView,
  type ThreadAccessState,
} from "@/lib/chat-request-contract";
import { translate, type Locale } from "@/lib/i18n";

export function ChatRequestGate({
  state,
  targetName,
  isFanpage = false,
  locale,
  pending = false,
  error = "",
  onSendRequest,
  onAccept,
  onReject,
}: {
  state: Exclude<ThreadAccessState, { kind: "active" } | { kind: "blocked" }>;
  targetName: string;
  isFanpage?: boolean;
  locale: Locale;
  pending?: boolean;
  error?: string;
  onSendRequest: (note: string) => Promise<void> | void;
  onAccept: (req: ChatRequestView) => Promise<void> | void;
  onReject: (req: ChatRequestView) => Promise<void> | void;
}) {
  const [note, setNote] = useState("");
  const [localError, setLocalError] = useState("");
  const t = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) =>
    translate(locale, key, params);

  if (state.kind === "fanpage_revoked") {
    return (
      <section className="chat-gate" data-testid="chat-request-gate" data-gate-kind="fanpage_revoked" role="status">
        <div className="chat-gate-header">
          <h3 className="chat-gate-title">
            <Lock size={15} className="inline-block mr-1.5 align-text-bottom" aria-hidden="true" />
            {targetName}
          </h3>
          {isFanpage && (
            <span className="chat-official-badge">
              <BadgeCheck size={12} aria-hidden="true" />
              <span>{t("fanpage.officialBadge")}</span>
            </span>
          )}
        </div>
        <p className="chat-gate-copy">{t("messages.gateRevokedFanpage")}</p>
      </section>
    );
  }

  if (state.kind === "incoming_request") {
    return (
      <section className="chat-gate" data-testid="chat-request-gate" data-gate-kind="incoming_request">
        <div className="chat-gate-header">
          <h3 className="chat-gate-title">{t("messages.gatePendingIncoming")}</h3>
          <span className="chat-req-status" data-request-status="PENDING">
            <Clock size={11} aria-hidden="true" />
            <span>{t("messages.statusPending")}</span>
          </span>
        </div>
        <p className="chat-gate-copy">
          {targetName}
          {isFanpage ? ` · ${t("fanpage.officialBadge")}` : ""}
        </p>
        {state.request.note && (
          <p className="chat-gate-note-preview">{state.request.note}</p>
        )}
        {error && (
          <p role="alert" className="chat-gate-error">
            {error}
          </p>
        )}
        <div className="chat-req-actions">
          <Button
            type="button"
            data-action="accept-chat-request"
            className="primary-btn h-auto rounded-full"
            disabled={pending}
            onClick={() => void onAccept(state.request)}
          >
            <Check size={14} aria-hidden="true" />
            <span>{t("messages.acceptRequest")}</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            data-action="reject-chat-request"
            className="secondary-btn h-auto rounded-full"
            disabled={pending}
            onClick={() => void onReject(state.request)}
          >
            <X size={14} aria-hidden="true" />
            <span>{t("messages.rejectRequest")}</span>
          </Button>
        </div>
      </section>
    );
  }

  if (state.kind === "outgoing_request") {
    return (
      <section className="chat-gate" data-testid="chat-request-gate" data-gate-kind="outgoing_request" role="status">
        <div className="chat-gate-header">
          <h3 className="chat-gate-title">{t("messages.gatePendingOutgoing")}</h3>
          <span className="chat-req-status" data-request-status="PENDING">
            <Clock size={11} aria-hidden="true" />
            <span>{t("messages.statusPending")}</span>
          </span>
        </div>
        <p className="chat-gate-copy">{t("messages.gateWaitingDetail")}</p>
        {state.request.note && (
          <p className="chat-gate-note-preview">{state.request.note}</p>
        )}
      </section>
    );
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validationError = validateChatRequestNote(note, locale);
    if (validationError) {
      setLocalError(validationError);
      return;
    }
    setLocalError("");
    void onSendRequest(note.trim());
  }

  const displayedError = localError || error;

  return (
    <section className="chat-gate" data-testid="chat-request-gate" data-gate-kind="request_required">
      <div className="chat-gate-header">
        <h3 className="chat-gate-title">{t("messages.gateTitle")}</h3>
      </div>
      <p className="chat-gate-copy">
        {state.hasHistory
          ? t("messages.gateHistoryHint")
          : state.lastRejected
            ? t("messages.gateRejectedHint")
            : t("messages.gateSubtitle")}
      </p>
      <form className="chat-gate-form" data-form="chat-request" onSubmit={handleSubmit}>
        <label htmlFor="chat-request-note">{t("messages.noteLabel")}</label>
        <Textarea
          id="chat-request-note"
          name="note"
          rows={3}
          maxLength={CHAT_REQUEST_NOTE_MAX_LENGTH}
          disabled={pending}
          value={note}
          placeholder={t("messages.notePlaceholder")}
          onChange={(event) => {
            setNote(event.target.value);
            if (localError) setLocalError("");
          }}
        />
        {displayedError && (
          <p role="alert" className="chat-gate-error">
            {displayedError}
          </p>
        )}
        <div className="chat-gate-footer">
          <span className="chat-gate-counter">
            {t("messages.noteLimit", { count: note.trim().length })}
          </span>
          <Button
            type="submit"
            data-action="send-chat-request"
            className="primary-btn h-auto rounded-full"
            disabled={pending}
          >
            <Send size={14} aria-hidden="true" />
            <span>
              {pending
                ? t("messages.sendingRequest")
                : state.lastRejected
                  ? t("messages.retryRequest")
                  : t("messages.sendRequest")}
            </span>
          </Button>
        </div>
      </form>
    </section>
  );
}
