/* Presentation · transcript · render streamed answer text, results and turn state. */

import { MessageSquareText } from "lucide-react";
import { useEffect, useRef } from "react";
import { chatbotError } from "@/lib/chatbot-api";
import type { resolveLocaleTools } from "@/lib/i18n";
import { AnswerMarkdown } from "./answer-markdown";
import { ComparisonTable } from "./comparison-table";
import { PlaceChips } from "./place-chips";
import type { AssistantTurn } from "./use-assistant";
import styles from "./assistant.module.css";

type LocaleTools = ReturnType<typeof resolveLocaleTools>;

const LOCATION_COPY = {
  denied: "assistant.locationDenied",
  timeout: "assistant.locationTimeout",
  unsupported: "assistant.locationUnsupported",
} as const;

export function MessageList({ turns, locale, t, onRetry }: Pick<LocaleTools, "locale" | "t"> & {
  turns: AssistantTurn[];
  onRetry: () => void;
}) {
  const numbers = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const transcript = useRef<HTMLOListElement>(null);
  const followAnswer = useRef(true);
  const prevTurnCount = useRef(turns.length);

  const latest = turns.at(-1);
  useEffect(() => {
    if (turns.length > prevTurnCount.current) {
      followAnswer.current = true;
    }
    prevTurnCount.current = turns.length;
    const list = transcript.current;
    if (list && followAnswer.current) list.scrollTop = list.scrollHeight;
  }, [turns.length, latest?.text, latest?.status, latest?.locating, latest?.places, latest?.comparison, latest?.locationIssue, latest?.phase]);

  return (
    <ol ref={transcript} className={styles.messages} tabIndex={0} aria-label={t("assistant.conversation")}
      onScroll={({ currentTarget: list }) => {
        // Keep new text visible unless the reader has scrolled back in the transcript.
        followAnswer.current = list.scrollHeight - list.clientHeight - list.scrollTop < 36;
      }}>
      {turns.map((turn, index) => {
        const issue = turn.phase === "failed" ? chatbotError(turn.failure?.status, turn.failure?.code) : null;
        return <li className={styles.turn} key={turn.id}>
          <p className={styles.userBubble}><span className="sr-only">{t("assistant.you")}{" "}</span>{turn.question}</p>
          <article className={styles.response} aria-label={t("nav.assistant")}>
            <MessageSquareText className={styles.avatar} size={26} strokeWidth={1.75} aria-hidden="true" />
            <div className={styles.responseBody}>
              {turn.phase === "streaming" && !turn.text && <p className={styles.progress} role="status">
                <span aria-hidden="true" />{turn.locating ? t("assistant.locating") : turn.status || t("assistant.waiting")}
              </p>}
              <div aria-live="polite" aria-relevant="additions text">
                {turn.text && <div className={styles.answer}><AnswerMarkdown text={turn.text} /></div>}
              </div>
              <PlaceChips places={turn.places} locale={locale} t={t} numbers={numbers} />
              <ComparisonTable places={turn.comparison} t={t} numbers={numbers} />
              {turn.locationIssue && <div className={styles.failure}>
                <p className={styles.notice} role="alert">{t(LOCATION_COPY[turn.locationIssue])}</p>
                {turn.phase === "complete" && turn.locationIssue !== "unsupported" && index === turns.length - 1 && (
                  <button type="button" className={styles.secondary} onClick={onRetry}>{t("assistant.locationRetry")}</button>
                )}
              </div>}
              {turn.phase === "stopped" && <p className={styles.notice} role="status">{t("assistant.stopped")}</p>}
              {issue && <div className={styles.failure}>
                <p className={styles.notice} role="alert">{t(issue.key)}</p>
                {issue.retryable && index === turns.length - 1 && (
                  <button type="button" className={styles.secondary} onClick={onRetry}>{t("shell.retry")}</button>
                )}
              </div>}
            </div>
          </article>
        </li>;
      })}
    </ol>
  );
}
