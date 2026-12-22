/* Presentation · assistant page · bind the signed-in account to a conversation. */

"use client";

import { ArrowUpRight, MessageSquareText, Plus } from "lucide-react";
import { useRef, useState } from "react";
import { useSocial } from "@/components/social-provider";
import { resolveLocaleTools } from "@/lib/i18n";
import { Composer } from "./composer";
import { MessageList } from "./message-list";
import { useAssistant } from "./use-assistant";
import styles from "./assistant.module.css";

type LocaleTools = ReturnType<typeof resolveLocaleTools>;
const suggestions = ["assistant.suggestStudy", "assistant.suggestNearby"] as const;

export function AssistantPage() {
  const social = useSocial();
  if (!social.session) return null;
  // Remount on account changes so the prior transcript and active request cannot carry over.
  return <Conversation key={social.session.accountId} accountId={social.session.accountId} {...resolveLocaleTools(social)} />;
}

function Conversation({ accountId, locale, t }: { accountId: string; locale: LocaleTools["locale"]; t: LocaleTools["t"] }) {
  const chat = useAssistant(accountId);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);

  function send(question: string) {
    if (chat.send(question)) setDraft("");
    inputRef.current?.focus();
  }

  return (
    <section className={styles.page} aria-labelledby="assistant-title">
      <header className={styles.header}>
        <h1 id="assistant-title">{t("nav.assistant")}</h1>
        <button type="button" className={styles.secondary} disabled={!chat.turns.length && !draft} onClick={() => {
          chat.clear();
          setDraft("");
          inputRef.current?.focus();
        }}><Plus size={16} aria-hidden="true" />{t("assistant.newConversation")}</button>
      </header>
      <div className={styles.panel}>
        {chat.turns.length ? (
          <MessageList locale={locale} t={t} turns={chat.turns} onRetry={() => {
            chat.retry();
            inputRef.current?.focus();
          }} />
        ) : (
          <div className={styles.empty}>
            <span className={styles.emptyIcon}><MessageSquareText aria-hidden="true" size={20} strokeWidth={1.75} /></span>
            <h2>{t("assistant.emptyTitle")}</h2>
            <ul className={styles.suggestions}>
              {suggestions.map(key => <li key={key}>
                <button type="button" onClick={() => send(t(key))}>{t(key)}<ArrowUpRight size={16} aria-hidden="true" /></button>
              </li>)}
            </ul>
          </div>
        )}
        <Composer t={t} draft={draft} inputRef={inputRef} streaming={chat.streaming} onDraft={setDraft}
          onSend={() => send(draft)} onStop={() => {
            chat.stop();
            inputRef.current?.focus();
          }} />
      </div>
    </section>
  );
}
