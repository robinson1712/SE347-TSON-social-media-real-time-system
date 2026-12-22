"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { BadgeCheck, Lock, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { createFanpageReviewReply } from "@/lib/fanpage-api";
import {
  FANPAGE_REPLY_MAX_CHARS,
  mapFanpageError,
  validateFanpageReplyInput,
} from "@/lib/fanpage-contract";
import { DEFAULT_LOCALE, translate, type CopyKey, type Locale } from "@/lib/i18n";
import type { FanpageReviewReply } from "@/lib/place-contract";
import { createIdempotencyKey } from "@/lib/place-post-contract";

export function mergeFanpageReply(
  existing: readonly FanpageReviewReply[],
  incoming: FanpageReviewReply,
): FanpageReviewReply[] {
  const index = existing.findIndex((item) => item.id === incoming.id);
  if (index >= 0) {
    return existing.map((item, i) => (i === index ? incoming : item));
  }
  return [...existing, incoming];
}

function formatReplyTimestamp(iso: string, locale: Locale): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "vi-VN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(parsed);
}

function extractErrorCode(error: unknown): string {
  if (typeof error !== "object" || error === null) return "";
  const rec = error as { code?: unknown; message?: unknown };
  if (typeof rec.code === "string" && rec.code.trim()) {
    return rec.code.trim().toUpperCase();
  }
  return "";
}

function extractErrorStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const rec = error as { status?: unknown };
  return typeof rec.status === "number" ? rec.status : undefined;
}

function extractErrorMessage(error: unknown): string {
  if (typeof error !== "object" || error === null) return "";
  const rec = error as { message?: unknown };
  return typeof rec.message === "string" ? rec.message : "";
}

export function FanpageRepliesList({
  replies,
  locale = DEFAULT_LOCALE,
  authenticated = true,
}: {
  replies: readonly FanpageReviewReply[];
  locale?: Locale;
  authenticated?: boolean;
}) {
  if (!replies || replies.length === 0) return null;
  const t = (key: CopyKey, vars?: Record<string, string>) =>
    translate(locale, key, vars);

  return (
    <section
      data-testid="fanpage-replies-list"
      aria-label={t("fanpage.replySectionHeading")}
      className="mt-2.5 flex flex-col gap-2"
    >
      <p
        className="m-0 text-[11px] font-semibold uppercase tracking-wide"
        style={{ color: "var(--accent-ink)" }}
      >
        {t("fanpage.replySectionHeading")}
      </p>
      {replies.map((reply) => (
        <article
          key={reply.id}
          data-testid={`fanpage-reply-${reply.id}`}
          className="rounded-xl border px-3 py-2.5 flex flex-col gap-1.5"
          style={{
            borderColor: "var(--border-accent)",
            backgroundColor: "var(--accent-soft)",
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold border"
                style={{
                  borderColor: "var(--border-accent)",
                  backgroundColor: "var(--surface-card)",
                  color: "var(--accent-ink)",
                }}
              >
                <BadgeCheck size={12} aria-hidden="true" />
                {t("fanpage.replyOfficialBadge")}
              </span>
              {authenticated ? (
                <Link
                  href={`/pages/${encodeURIComponent(reply.fanpageId)}`}
                  className="font-semibold hover:underline truncate"
                  style={{ color: "var(--text-main)" }}
                >
                  {reply.fanpageName ?? t("fanpage.officialFallbackName")}
                </Link>
              ) : (
                <span
                  className="font-semibold truncate"
                  style={{ color: "var(--text-main)" }}
                >
                  {reply.fanpageName ?? t("fanpage.officialFallbackName")}
                </span>
              )}
            </div>
            <time
              dateTime={reply.createdAt}
              className="text-[11px] shrink-0"
              style={{ color: "var(--text-sub)" }}
            >
              {formatReplyTimestamp(reply.createdAt, locale)}
            </time>
          </div>
          <p
            className="m-0 text-sm whitespace-pre-wrap break-words leading-relaxed"
            style={{ color: "var(--text-main)" }}
          >
            {reply.content}
          </p>
        </article>
      ))}
    </section>
  );
}

export function FanpageReplyComposer({
  reviewId,
  fanpageId,
  locale = DEFAULT_LOCALE,
  placeClosed = false,
  onReplyCreated,
  onPlaceClosed,
}: {
  reviewId: string;
  fanpageId: string;
  locale?: Locale;
  placeClosed?: boolean;
  onReplyCreated?: (reply: FanpageReviewReply) => void;
  onPlaceClosed?: () => void;
}) {
  const [content, setContent] = useState("");
  const [pending, setPending] = useState(false);
  const [validationError, setValidationError] = useState("");
  const [errorCause, setErrorCause] = useState<unknown>(null);
  const [submittedOk, setSubmittedOk] = useState(false);
  const idempRef = useRef<{ signature: string; key: string } | null>(null);

  const t = (key: CopyKey, vars?: Record<string, string>) =>
    translate(locale, key, vars);

  if (placeClosed) {
    return (
      <div
        data-testid="fanpage-reply-closed-notice"
        className="mt-2.5 rounded-xl border px-3 py-2 text-xs flex items-center gap-2"
        style={{
          borderColor: "var(--border-subtle)",
          backgroundColor: "var(--surface-subtle)",
          color: "var(--text-sub)",
        }}
      >
        <Lock size={13} aria-hidden="true" />
        <span>{t("fanpage.replyClosedNotice")}</span>
      </div>
    );
  }

  const errorText =
    validationError ||
    (errorCause ? mapFanpageError(errorCause, "reply_review", locale) : "");
  const trimmedLength = content.trim().length;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (pending || placeClosed) return;
    setSubmittedOk(false);
    setErrorCause(null);

    const validation = validateFanpageReplyInput(content, locale);
    if (validation) {
      setValidationError(validation);
      return;
    }
    setValidationError("");

    const trimmed = content.trim();
    const signature = `${reviewId}:${fanpageId}:${trimmed}`;
    const key =
      idempRef.current && idempRef.current.signature === signature
        ? idempRef.current.key
        : createIdempotencyKey();
    idempRef.current = { signature, key };

    setPending(true);
    try {
      const created = await createFanpageReviewReply(
        reviewId,
        { fanpageId, content: trimmed },
        key,
      );
      idempRef.current = null;
      setContent("");
      setSubmittedOk(true);
      onReplyCreated?.(created);
    } catch (cause) {
      const status = extractErrorStatus(cause);
      const code = extractErrorCode(cause);
      const msg = extractErrorMessage(cause);
      if (
        status === 409 &&
        (code === "IDEMPOTENCY_KEY_REUSED" ||
          /IDEMPOTENCY_KEY_REUSED/i.test(msg))
      ) {
        idempRef.current = null;
      }
      if (
        status === 409 &&
        (code === "PLACE_CLOSED" || /PLACE_CLOSED/i.test(msg))
      ) {
        onPlaceClosed?.();
      }
      setErrorCause(cause);
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      data-testid={`fanpage-reply-form-${reviewId}`}
      className="mt-2.5 rounded-xl border p-3 flex flex-col gap-2"
      style={{
        borderColor: "var(--border-accent)",
        backgroundColor: "var(--surface-subtle)",
      }}
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <label
          htmlFor={`fanpage-reply-input-${reviewId}`}
          className="font-semibold"
          style={{ color: "var(--accent-ink)" }}
        >
          {t("fanpage.replyComposerLabel")}
        </label>
        <span
          className="text-[11px] tabular-nums"
          style={{
            color:
              trimmedLength > FANPAGE_REPLY_MAX_CHARS
                ? "var(--danger)"
                : "var(--text-sub)",
          }}
        >
          {trimmedLength}/{FANPAGE_REPLY_MAX_CHARS}
        </span>
      </div>

      <Textarea
        id={`fanpage-reply-input-${reviewId}`}
        data-testid={`fanpage-reply-input-${reviewId}`}
        value={content}
        onChange={(e) => {
          setContent(e.target.value);
          setValidationError("");
          setErrorCause(null);
          setSubmittedOk(false);
        }}
        placeholder={t("fanpage.replyComposerPlaceholder")}
        rows={2}
        disabled={pending}
        className="text-sm resize-y"
        style={{
          backgroundColor: "var(--surface-card)",
          borderColor: "var(--border-subtle)",
          color: "var(--text-main)",
        }}
      />

      {errorText && (
        <p
          role="alert"
          className="m-0 text-xs font-medium"
          style={{ color: "var(--danger)" }}
        >
          {errorText}
        </p>
      )}

      {submittedOk && !errorText && (
        <p
          role="status"
          className="m-0 text-xs font-medium"
          style={{ color: "var(--accent-ink)" }}
        >
          {t("fanpage.replySubmittedOk")}
        </p>
      )}

      <div className="flex justify-end">
        <Button
          type="submit"
          size="sm"
          disabled={pending}
          data-testid={`fanpage-reply-submit-${reviewId}`}
          className="rounded-full text-xs font-semibold gap-1.5"
          style={{
            backgroundColor: "var(--accent)",
            color: "var(--accent-fg)",
          }}
        >
          <Send size={12} aria-hidden="true" />
          <span>
            {pending ? t("fanpage.replySubmitting") : t("fanpage.replySubmit")}
          </span>
        </Button>
      </div>
    </form>
  );
}
