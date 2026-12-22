import type { Locale } from "./i18n.ts";

const DEFAULT_FALLBACK_VI = "Hệ thống đang gặp sự cố tạm thời. Vui lòng thử lại sau.";
const DEFAULT_FALLBACK_EN = "Something went wrong. Please try again shortly.";
const MAX_SAFE_ERROR_LENGTH = 280;

const RAW_HTTP_STATUS_PHRASE =
  /^(bad request|unauthorized|forbidden|not found|method not allowed|not acceptable|request timeout|conflict|gone|payload too large|unsupported media type|unprocessable entity|too many requests|internal server error|not implemented|bad gateway|service unavailable|gateway timeout)$/i;

const TECHNICAL_LEAK_PATTERNS: readonly RegExp[] = [
  /internal\s+(server\s+)?error/i,
  /no\s+fallback\s+available/i,
  /unable\s+to\s+find\s+instance/i,
  /service\s+(is\s+)?(temporarily\s+)?unavailable/i,
  /bad\s+gateway|gateway\s+timeout/i,
  /call\s*not\s*permitted|circuit\s*breaker|resilience4j/i,
  /failed\s+to\s+fetch|fetch\s+failed|network\s*error|load\s+failed/i,
  /econnrefused|econnreset|etimedout|enotfound|ehostunreach|socket\s+hang\s+up/i,
  /connection\s+(refused|reset|timed\s+out)|timeout\s+exceeded/i,
  /request\s+failed(\s+with\s+status|\s*[:(]|\s*$)/i,
  /\b(exception|stack\s*trace|traceback|nullpointer|illegalstate|illegalargument|runtimeexception)\b/i,
  /\b(typeerror|referenceerror|syntaxerror|rangeerror|keyerror|valueerror|attributeerror|indexerror)\b/i,
  /\b(feign|hibernate|jdbc|sqlstate|sqlalchemy|psycopg2?|pydantic|uvicorn|fastapi|netty|tomcat|jetty)\b/i,
  /\b(org\.springframework|io\.github\.resilience4j)\b/i,
  /\b(java\.lang|java\.sql|java\.io|java\.net|com\.vibesocial|com\.socialapp)\./i,
  /(^|\s)at\s+[a-z0-9_$.]+\([^)]*\)/i,
  /\bcaused\s+by\s*:/i,
  /\b(select\s+.+\s+from\s+|insert\s+into\s+|update\s+\w+\s+set\s+|delete\s+from\s+)/i,
  /\b(relation\s+"[^"]+"\s+does\s+not\s+exist|column\s+"[^"]+"\s+does\s+not\s+exist|duplicate\s+key\s+value\s+violates|violates\s+(foreign\s+key|unique|not-null)\s+constraint)\b/i,
  /^(http|status|error)\s*\d{3}\b/i,
  /\bhttp\s*\d{3}\b/i,
  /\bstatus(\s+code)?\s*5\d\d\b/i,
  /gateway\s*\/\s*proxy/i,
  /^(unexpected\s+token|json\.parse|cannot\s+read\s+propert|cannot\s+destructure|server\s+(error|down|failure|unavailable)|upstream\s+|downstream\s+|proxy\s+error)/i,
  /\bfile\s+"[^"]+",\s+line\s+\d+/i,
];

function resolveFallback(fallback: string, locale?: Locale): string {
  const trimmed = typeof fallback === "string" ? fallback.trim() : "";
  if (trimmed) return trimmed;
  return locale === "en" ? DEFAULT_FALLBACK_EN : DEFAULT_FALLBACK_VI;
}

function readErrorStatus(cause: unknown): number | null {
  if (!cause || typeof cause !== "object") return null;
  const status = (cause as { status?: unknown }).status;
  return typeof status === "number" && Number.isFinite(status) ? status : null;
}

function readErrorMessage(cause: unknown): string {
  if (typeof cause === "string") return cause.trim();
  if (!cause || typeof cause !== "object") return "";
  const message = (cause as { message?: unknown }).message;
  return typeof message === "string" ? message.trim() : "";
}

function looksTechnicalOrUnsafe(message: string): boolean {
  if (!message || message.length > MAX_SAFE_ERROR_LENGTH) return true;
  if (/^[<{[]/.test(message)) return true;
  if (/[\r\n]/.test(message)) return true;
  if (RAW_HTTP_STATUS_PHRASE.test(message)) return true;
  return TECHNICAL_LEAK_PATTERNS.some((pattern) => pattern.test(message));
}

const OFFLINE_COPY = {
  vi: "Không có kết nối mạng. Hãy kiểm tra kết nối rồi thử lại.",
  en: "No connection. Check your network and try again.",
} as const;
const SERVICE_COPY = {
  vi: "Hệ thống đang bận hoặc tạm gián đoạn. Vui lòng thử lại sau ít phút.",
  en: "The system is busy or temporarily unavailable. Please try again in a few minutes.",
} as const;

/** Stable code the API client puts on a request that never reached the server. */
export const NETWORK_OFFLINE_CODE = "NETWORK_OFFLINE";

const FETCH_FAILURE = /failed\s+to\s+fetch|fetch\s+failed|network\s*error|load\s+failed|networkerror/i;

const localeKey = (locale?: Locale) => (locale === "en" ? "en" : "vi");

/**
 * Offline or temporarily failing service, in the chosen language. Returns null for any other
 * failure so callers can fall through to their own business-error mapping.
 */
export function transportErrorMessage(cause: unknown, locale?: Locale): string | null {
  const lang = localeKey(locale);
  const status = readErrorStatus(cause);
  const code = cause && typeof cause === "object" ? (cause as { code?: unknown }).code : undefined;
  if (code === NETWORK_OFFLINE_CODE) return OFFLINE_COPY[lang];
  if (status === null && cause instanceof Error && FETCH_FAILURE.test(cause.message)) return OFFLINE_COPY[lang];
  if (status !== null && status >= 500) return SERVICE_COPY[lang];
  return null;
}

/** Known server messages worth keeping as guidance, rewritten in the chosen language. */
const KNOWN_MESSAGES: readonly { test: RegExp; vi: (m: RegExpMatchArray) => string; en: (m: RegExpMatchArray) => string }[] = [
  {
    test: /not pending/i,
    vi: () => "Lời mời này đã được xử lý trước đó.",
    en: () => "This request has already been handled.",
  },
  {
    test: /exceeds the (\d+) character limit|at most (\d+) characters/i,
    vi: (m) => `Nội dung quá dài. Tối đa ${m[1] ?? m[2]} ký tự.`,
    en: (m) => `Too long. Maximum ${m[1] ?? m[2]} characters.`,
  },
  {
    test: /violates community guidelines/i,
    vi: () => "Nội dung này vi phạm tiêu chuẩn cộng đồng.",
    en: () => "This content violates the community guidelines.",
  },
  {
    test: /\bcannot (follow|block|send a friend request to) yourself/i,
    vi: () => "Bạn không thể thực hiện thao tác này với chính mình.",
    en: () => "You cannot do this to yourself.",
  },
  {
    test: /email\s+already\s+(in\s+use|exists|registered)/i,
    vi: () => "Email này đã được sử dụng. Hãy dùng email khác hoặc đăng nhập.",
    en: () => "This email is already in use. Use another email or sign in.",
  },
  {
    test: /phone(\s+number)?\s+already\s+(in\s+use|exists|registered)/i,
    vi: () => "Số điện thoại này đã được sử dụng. Hãy kiểm tra lại hoặc dùng số khác.",
    en: () => "This phone number is already in use. Check it or use another number.",
  },
  {
    test: /phone\s+number\s+is\s+required\s+and\s+must\s+be\s+valid/i,
    vi: () => "Số điện thoại chưa hợp lệ. Hãy kiểm tra lại.",
    en: () => "Please enter a valid phone number.",
  },
];

const VIETNAMESE_LETTER = /[ăâđêôơưàáạảãằắặẳẵầấậẩẫèéẹẻẽềếệểễìíịỉĩòóọỏõồốộổỗờớợởỡùúụủũừứựửữỳýỵỷỹ]/i;
// English server text is kept only when it reads as input guidance and exposes no field, header or id name.
const EN_GUIDANCE = /\b(must|at least|required|maximum|too (long|short|large|many)|not allowed|unsupported file)\b/i;
const EN_INTERNAL = /[a-z][A-Z]|[A-Za-z]+-[A-Z][a-z]+|\b(header|parameter|query|payload|token|id)\b/;

/** A message the server (4xx) wrote: keep only text that is meant for this user, in this language. */
function serverMessageForUser(message: string, locale: Locale | undefined): string | null {
  const lang = localeKey(locale);
  for (const known of KNOWN_MESSAGES) {
    const match = message.match(known.test);
    if (match) return known[lang](match);
  }
  if (lang === "vi") return VIETNAMESE_LETTER.test(message) ? message : null;
  if (VIETNAMESE_LETTER.test(message)) return null;
  return EN_GUIDANCE.test(message) && !EN_INTERNAL.test(message) ? message : null;
}

function offlineMessage(cause: unknown, locale?: Locale): string | null {
  const transport = transportErrorMessage(cause, locale);
  return transport === SERVICE_COPY[localeKey(locale)] ? null : transport;
}

/**
 * Normalizes an API or runtime error into user-safe UI copy.
 *
 * Strips HTTP >= 500 details, Resilience4j/Feign/Spring/SQL/Python traces,
 * network errors, and raw HTTP status phrases while preserving legitimate
 * user-facing 4xx / client validation messages. Use `userSafeError` for user actions.
 */
export function sanitizeUiError(
  cause: unknown,
  fallback: string,
  locale?: Locale,
): string {
  const safeFallback = resolveFallback(fallback, locale);
  const offline = offlineMessage(cause, locale);
  if (offline) return offline;
  const status = readErrorStatus(cause);
  if (status !== null && status >= 500) {
    return safeFallback;
  }

  const raw = readErrorMessage(cause);
  if (!raw || looksTechnicalOrUnsafe(raw)) {
    return safeFallback;
  }

  return raw;
}

/**
 * Stricter variant for the user's own actions (login, comment, post, friends, chat, profile).
 * Offline and failing service get their own copy in the chosen language; a server 4xx message
 * is shown only when it is guidance for this user in this language, otherwise `fallback`.
 */
export function userSafeError(
  cause: unknown,
  fallback: string,
  locale?: Locale,
): string {
  const safeFallback = resolveFallback(fallback, locale);
  const transport = transportErrorMessage(cause, locale);
  if (transport) return transport;

  const raw = readErrorMessage(cause);
  if (!raw) return safeFallback;
  const known = KNOWN_MESSAGES.find((entry) => entry.test.test(raw));
  if (known) return known[localeKey(locale)](raw.match(known.test)!);
  if (looksTechnicalOrUnsafe(raw)) return safeFallback;

  const status = readErrorStatus(cause);
  if (status !== null && status >= 400) {
    return serverMessageForUser(raw, locale) ?? safeFallback;
  }
  return raw;
}
