/* Restore the transcript, stream updates into each turn, then persist completed turns. */

import { useEffect, useRef, useState } from "react";
import { chatbotError, chatbotFailure, streamChatbot, type ChatbotFailure } from "@/lib/chatbot-api";
import {
  mergePlaces, parseChatbotPlaces,
  type ChatbotEvent, type ChatbotHistoryEntry, type ChatbotPlace, type LocationIssue,
} from "@/lib/chatbot-contract";

export type AssistantTurn = {
  id: string;
  question: string;
  text: string;
  status: string;
  locating?: boolean;
  places: ChatbotPlace[];
  comparison: ChatbotPlace[];
  locationIssue?: LocationIssue;
  phase: "streaming" | "complete" | "stopped" | "failed";
  failure?: ChatbotFailure;
};

const HISTORY_LIMIT = 8;
const LOCATION_ISSUES: readonly LocationIssue[] = ["denied", "timeout", "unsupported"];

function readTurns(key: string): AssistantTurn[] {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? "[]");
    if (!Array.isArray(value)) return [];
    const turns: AssistantTurn[] = [];
    for (const row of value) {
      if (!row || typeof row.id !== "string" || typeof row.question !== "string" || typeof row.text !== "string") continue;
      if (!["complete", "stopped", "failed"].includes(row.phase)) continue;
      const places = parseChatbotPlaces(row.places);
      const comparison = parseChatbotPlaces(row.comparison);
      if (!places || !comparison) continue;
      turns.push({
        id: row.id, question: row.question, text: row.text, phase: row.phase, status: "", places, comparison,
        locationIssue: LOCATION_ISSUES.find(issue => issue === row.locationIssue),
        failure: row.phase === "failed" ? {
          status: typeof row.failure?.status === "number" ? row.failure.status : undefined,
          code: typeof row.failure?.code === "string" ? row.failure.code : undefined,
        } : undefined,
      });
    }
    return turns;
  } catch {
    return [];
  }
}

function recentHistory(turns: AssistantTurn[]): ChatbotHistoryEntry[] {
  // Only complete exchanges go back to the model. The API counts user and assistant messages separately.
  return turns.filter(turn => turn.phase === "complete" && turn.text.trim())
    .flatMap<ChatbotHistoryEntry>(turn => [{ role: "user", text: turn.question }, { role: "assistant", text: turn.text }])
    .slice(-HISTORY_LIMIT);
}

function applyEvent(turn: AssistantTurn, event: ChatbotEvent): AssistantTurn {
  switch (event.type) {
    case "status": return { ...turn, status: event.message, locating: false };
    case "location_required":
      return { ...turn, locating: true, locationIssue: undefined, text: "", places: [], comparison: [] };
    case "location_failed": return { ...turn, locating: false, locationIssue: event.issue };
    case "places": return { ...turn, places: mergePlaces(turn.places, event.places) };
    case "comparison": return { ...turn, comparison: mergePlaces([], event.places) };
    case "delta": return { ...turn, text: turn.text + event.text };
    default: return turn;
  }
}

export function useAssistant(accountId: string) {
  const storageKey = `vibesocial.assistant.v1.${accountId}`;
  const [turns, setTurns] = useState(() => readTurns(storageKey));
  const active = useRef<{ id: string; controller: AbortController } | null>(null);
  const streaming = turns.at(-1)?.phase === "streaming";

  useEffect(() => () => { active.current?.controller.abort(); }, []);

  useEffect(() => {
    // Persist terminal turns only so a reload never restores a request with no live stream.
    const terminal = turns.filter(turn => turn.phase !== "streaming");
    try {
      if (terminal.length) sessionStorage.setItem(storageKey, JSON.stringify(terminal));
      else sessionStorage.removeItem(storageKey);
    } catch { /* Keep the conversation usable when browser storage is unavailable or full. */ }
  }, [storageKey, turns]);

  function start(question: string, previous: AssistantTurn[], retryId?: string) {
    const message = question.trim();
    if (active.current || !message) return false;
    const id = retryId ?? crypto.randomUUID();
    const controller = new AbortController();
    const request = { id, controller };
    active.current = request;
    setTurns([...previous, { id, question: message, text: "", status: "", places: [], comparison: [], phase: "streaming" }]);

    function update(transform: (turn: AssistantTurn) => AssistantTurn) {
      if (active.current !== request || controller.signal.aborted) return;
      setTurns(current => current.map(turn => turn.id === id ? transform(turn) : turn));
    }

    // Events update one assistant turn. Stop, clear and unmount prevent late chunks from changing it.
    // On failure, preserve already-received places/comparison cards so the user keeps useful results.
    void streamChatbot({ message, history: recentHistory(previous) }, event => update(turn => applyEvent(turn, event)), controller.signal)
      .then(() => update(turn => ({ ...turn, status: "", locating: false, phase: "complete" })))
      .catch(error => update(turn => ({ ...turn, status: "", locating: false, phase: "failed", failure: chatbotFailure(error) })))
      .finally(() => { if (active.current === request) active.current = null; });
    return true;
  }

  function stop() {
    const request = active.current;
    if (!request) return;
    active.current = null;
    request.controller.abort();
    setTurns(current => current.map(turn => turn.id === request.id
      ? { ...turn, status: "", locating: false, phase: "stopped" } : turn));
  }

  function clear() {
    active.current?.controller.abort();
    active.current = null;
    setTurns([]);
  }

  // Asks the last question again: after a transient failure, or to request the position once more.
  function retry() {
    const turn = turns.at(-1);
    if (!turn || turn.phase === "streaming") return;
    const retryable = turn.phase === "failed"
      ? chatbotError(turn.failure?.status, turn.failure?.code).retryable
      : turn.locationIssue !== undefined;
    if (retryable) start(turn.question, turns.slice(0, -1), turn.id);
  }

  return { turns, streaming, send: (question: string) => start(question, turns), retry, stop, clear };
}
