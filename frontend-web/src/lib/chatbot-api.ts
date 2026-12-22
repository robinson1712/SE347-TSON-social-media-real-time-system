/* Transport · authenticated SSE client · connect one turn to the chatbot API. */

import { ApiError, api, type ApiClient, SessionChangedError } from "./api-client.ts";
import { isCoordinate, parseChatbotEvent, type ChatbotEvent, type ChatbotLocation, type ChatbotRequest, type LocationIssue } from "./chatbot-contract.ts";
import type { CopyKey } from "./i18n";

export type ChatbotIssue = { key: CopyKey; retryable: boolean };
export type ChatbotFailure = { status?: number; code?: string };

export function chatbotError(status?: number, code?: string): ChatbotIssue {
  if (status === 429) return { key: "assistant.rateLimited", retryable: true };
  if (status === 401) return { key: "assistant.signIn", retryable: false };
  if (status === 504 && !code) return { key: "assistant.timeout", retryable: true };
  switch (code) {
    case "AI_NOT_CONFIGURED": return { key: "assistant.notConfigured", retryable: false };
    case "QUOTA_EXCEEDED": return { key: "assistant.quotaExceeded", retryable: false };
    case "INVALID_MESSAGE": return { key: "assistant.invalidMessage", retryable: false };
    case "TURN_IN_PROGRESS": return { key: "assistant.turnInProgress", retryable: true };
    case "AI_PROVIDER_ERROR": return { key: "assistant.providerError", retryable: true };
    case "AI_TIMEOUT": return { key: "assistant.timeout", retryable: true };
    case "SERVICE_UNAVAILABLE": return { key: "assistant.serviceUnavailable", retryable: true };
    default: return { key: "assistant.unavailable", retryable: true };
  }
}

export function chatbotFailure(error: unknown): ChatbotFailure {
  return error instanceof ApiError ? { status: error.status, code: error.code } : {};
}

// The whole wait includes reading the browser's permission prompt. Giving up early would count as a refusal.
const LOCATION_TIMEOUT = 30_000;
// A high-accuracy fix can take longer than a network estimate.
const LOCATION_FIX_TIMEOUT = 15_000;
// GeolocationPositionError.PERMISSION_DENIED.
const PERMISSION_DENIED = 1;

type LocationResult = { location: ChatbotLocation } | { issue: LocationIssue };

function asksForNearbyPlaces(message: string): boolean {
  const folded = message.toLowerCase().replace(/đ/g, "d").normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ");
  // Skip temporal uses of "gần đây", such as "dạo gần đây mình bận" or "review gần đây".
  const spatial = folded.replace(/\b(?:(?:dao|moi|review|danh gia) gan day|gan day,? (?:nhat|(?:minh|toi|em) (?:ban|met|hay|thuong|da|dang)))\b/g, "");
  return /\b(?:gan (?:toi|minh|day)|quanh (?:day|minh|toi)|gan cho (?:minh|toi)|vi tri (?:hien tai(?! cua (?:quan|dia diem)\b)|cua (?:minh|toi))|cho (?:minh|toi) dang dung|near me|nearby|around me|my location|current location)\b/.test(spatial);
}

// Every call asks the browser for a new fix (maximumAge 0). The browser itself decides whether to show its
// permission prompt: it only does so while the permission is still "prompt".
function locateForTurn(signal: AbortSignal): Promise<LocationResult> {
  if (signal.aborted) return Promise.resolve({ issue: "timeout" });

  return new Promise(resolve => {
    function finish(result: LocationResult) {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      resolve(result);
    }
    const abort = () => finish({ issue: "timeout" });
    // The browser's timeout may exclude time spent waiting for permission.
    const timer = setTimeout(abort, LOCATION_TIMEOUT);
    signal.addEventListener("abort", abort, { once: true });
    const geolocation = globalThis.navigator?.geolocation;
    if (!geolocation) {
      finish({ issue: "unsupported" });
      return;
    }
    try {
      geolocation.getCurrentPosition(
        ({ coords: { latitude, longitude } }) => finish(
          isCoordinate(latitude, 90) && isCoordinate(longitude, 180)
            ? { location: { latitude, longitude } } : { issue: "timeout" },
        ),
        ({ code }) => finish({ issue: code === PERMISSION_DENIED ? "denied" : "timeout" }),
        { timeout: LOCATION_FIX_TIMEOUT, maximumAge: 0, enableHighAccuracy: true },
      );
    } catch {
      finish({ issue: "unsupported" });
    }
  });
}

// Matches CRLF, LF or a final CR. Skips ordinary text.
const FINAL_LINE_BREAK = /\r\n|\r|\n/g;
// Matches CRLF and LF. Skips a CR at the end of a chunk until the next read.
const BUFFERED_LINE_BREAK = /\r\n|\r(?=[\s\S])|\n/g;

export async function* parseChatbotStream(body: ReadableStream<Uint8Array>): AsyncGenerator<ChatbotEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let type = "";
  let data: string[] = [];
  let ended = false;

  try {
    while (!ended) {
      const { done, value } = await reader.read();
      ended = done;
      buffer += decoder.decode(value, { stream: !done });
      let offset = 0;

      // A trailing CR may be half of CRLF. Keep it with the unfinished line until the next read.
      for (const newline of buffer.matchAll(done ? FINAL_LINE_BREAK : BUFFERED_LINE_BREAK)) {
        const line = buffer.slice(offset, newline.index);
        offset = newline.index + newline[0].length;
        if (!line) {
          let payload: unknown;
          try { payload = JSON.parse(data.join("\n")); } catch { /* Ignore an invalid frame. */ }
          const event = parseChatbotEvent(type, payload);
          type = "";
          data = [];
          if (event) yield event;
        } else {
          const separator = line.indexOf(":");
          const field = separator < 0 ? line : line.slice(0, separator);
          let content = separator < 0 ? "" : line.slice(separator + 1);
          if (content.startsWith(" ")) content = content.slice(1);
          if (field === "event") type = content;
          if (field === "data") data.push(content);
        }
      }
      buffer = buffer.slice(offset);
    }
  } finally {
    if (!ended) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function streamChatbot(
  request: ChatbotRequest,
  onEvent: (event: ChatbotEvent) => void,
  signal: AbortSignal,
  client: ApiClient = api,
): Promise<void> {
  // A late stream from an old session must not update the current transcript.
  const epoch = client.getVersion();
  const checkActive = () => {
    signal.throwIfAborted();
    if (client.getVersion() !== epoch) throw new SessionChangedError();
  };
  const locate = async (): Promise<ChatbotRequest> => {
    checkActive();
    onEvent({ type: "location_required" });
    // NFR-15: keep the browser fix in this turn's POST body only.
    const result = await locateForTurn(signal);
    checkActive();
    if ("location" in result) return { ...request, location: result.location };
    onEvent({ type: "location_failed", issue: result.issue });
    return { ...request, locationDenied: true };
  };
  const send = async (body: string, accessToken: string | undefined) => {
    checkActive();
    if (!accessToken) throw new ApiError("Chatbot session unavailable", 401);
    const response = await fetch(`${client.baseUrl}/api/chatbot/messages`, {
      method: "POST",
      headers: {
        Accept: "text/event-stream",
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body,
      cache: "no-store",
      redirect: "error",
      signal,
    });
    if (client.getVersion() !== epoch || signal.aborted) await response.body?.cancel().catch(() => {});
    checkActive();
    return response;
  };

  async function read(payload: ChatbotRequest): Promise<boolean> {
    const body = JSON.stringify(payload);
    const accessToken = client.getSession()?.accessToken;
    let response = await send(body, accessToken);
    if (response.status === 401 && accessToken) {
      await response.body?.cancel().catch(() => {});
      checkActive();
      await client.refreshAfterUnauthorized(accessToken, epoch);
      response = await send(body, client.getSession()?.accessToken);
    }
    const mediaType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (!response.ok || !response.body || mediaType !== "text/event-stream") {
      await response.body?.cancel().catch(() => {});
      throw new ApiError("Chatbot stream unavailable", response.status);
    }

    // Wait for done so the server has finished accounting for the first request before resending.
    let needsLocation = false;
    for await (const event of parseChatbotStream(response.body)) {
      checkActive();
      if (event.type === "error") throw new ApiError("Chatbot turn failed", response.status, event.code);
      if (event.type === "location_required") {
        needsLocation = true;
      } else if (event.type === "done") {
        if (!needsLocation) onEvent(event);
        return needsLocation;
      } else if (!needsLocation) {
        onEvent(event);
      }
    }
    checkActive();
    throw new ApiError("Chatbot stream ended early", response.status);
  }

  checkActive();
  const fastPath = !request.location && !request.locationDenied &&
    Boolean(client.getSession()?.accessToken) && asksForNearbyPlaces(request.message);
  const first = fastPath ? await locate() : request;
  if (await read(first)) {
    if (first.location || first.locationDenied || !client.getSession()?.accessToken || await read(await locate())) {
      throw new ApiError("Chatbot requested location again", 200);
    }
  }
}
