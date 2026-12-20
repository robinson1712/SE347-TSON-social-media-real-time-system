const DEFAULT_FALLBACK_VI = "Hệ thống đang gặp sự cố tạm thời. Vui lòng thử lại sau.";
const MAX_SAFE_ERROR_LENGTH = 280;

/** Stable code the API client puts on a request that never reached the server. */
export const NETWORK_OFFLINE_CODE = "NETWORK_OFFLINE";

const OFFLINE_COPY_VI = "Không có kết nối mạng. Hãy kiểm tra kết nối rồi thử lại.";
const SERVICE_COPY_VI = "Hệ thống đang bận hoặc tạm gián đoạn. Vui lòng thử lại sau ít phút.";
const FETCH_FAILURE = /failed\s+to\s+fetch|fetch\s+failed|network\s*error|load\s+failed|networkerror/i;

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
  /\b(org\.springframework|java\.lang\.|java\.sql\.|java\.io\.|java\.net\.|com\.socialapp\.|com\.vibesocial\.|io\.github\.resilience4j)\b/i,
  /(^|\s)at\s+[a-z0-9_$.]+\([^)]*\)/i,
  /\bcaused\s+by\s*:/i,
  /\b(select\s+.+\s+from\s+|insert\s+into\s+|update\s+\w+\s+set\s+|delete\s+from\s+)/i,
  /\b(relation\s+"[^"]+"\s+does\s+not\s+exist|column\s+"[^"]+"\s+does\s+not\s+exist|duplicate\s+key\s+value\s+violates|violates\s+(foreign\s+key|unique|not-null)\s+constraint)\b/i,
  /^(http|status|error)\s*\d{3}\b/i,
  /\b(http|status(\s+code)?)\s*5\d\d\b/i,
  /^(unexpected\s+token|json\.parse|cannot\s+read\s+propert|cannot\s+destructure|server\s+(error|down|failure|unavailable)|upstream\s+|downstream\s+|proxy\s+error)/i,
  /\bfile\s+"[^"]+",\s+line\s+\d+/i,
];

/** Known server messages worth keeping as guidance, rewritten cleanly in Vietnamese. */
const KNOWN_MESSAGES: readonly { test: RegExp; vi: (match: RegExpMatchArray) => string }[] = [
  {
    test: /not pending/i,
    vi: () => "Lời mời này đã được xử lý trước đó.",
  },
  {
    test: /exceeds the (\d+) character limit|at most (\d+) characters/i,
    vi: (match) => `Nội dung quá dài. Tối đa ${match[1] ?? match[2]} ký tự.`,
  },
  {
    test: /violates community guidelines/i,
    vi: () => "Nội dung này vi phạm tiêu chuẩn cộng đồng.",
  },
  {
    test: /\bcannot (follow|block|send a friend request to) yourself/i,
    vi: () => "Bạn không thể thực hiện thao tác này với chính mình.",
  },
  {
    test: /email\s+already\s+(in\s+use|exists|registered)/i,
    vi: () => "Email này đã được sử dụng. Hãy dùng email khác hoặc đăng nhập.",
  },
  {
    test: /phone(\s+number)?\s+already\s+(in\s+use|exists|registered)/i,
    vi: () => "Số điện thoại này đã được sử dụng. Hãy kiểm tra lại hoặc dùng số khác.",
  },
  {
    test: /phone\s+number\s+is\s+required\s+and\s+must\s+be\s+valid/i,
    vi: () => "Số điện thoại chưa hợp lệ. Hãy kiểm tra lại.",
  },
];

const VIETNAMESE_LETTER = /[ăâđêôơưàáạảãằắặẳẵầấậẩẫèéẹẻẽềếệểễìíịỉĩòóọỏõồốộổỗờớợởỡùúụủũừứựửữỳýỵỷỹ]/i;

function resolveFallback(fallback: string): string {
  const trimmed = typeof fallback === "string" ? fallback.trim() : "";
  return trimmed || DEFAULT_FALLBACK_VI;
}

function readErrorStatus(cause: unknown): number | null {
  if (!cause || typeof cause !== "object") return null;
  const status = (cause as { status?: unknown }).status;
  return typeof status === "number" && Number.isFinite(status) ? status : null;
}

function readErrorCode(cause: unknown): string {
  if (!cause || typeof cause !== "object") return "";
  const code = (cause as { code?: unknown }).code;
  return typeof code === "string" ? code.trim().toUpperCase() : "";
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

/**
 * Offline or temporarily failing service in Vietnamese. Returns null for any other
 * failure so callers can fall through to their own business-error mapping.
 */
export function transportErrorMessage(cause: unknown): string | null {
  const status = readErrorStatus(cause);
  const code = readErrorCode(cause);
  if (code === NETWORK_OFFLINE_CODE) return OFFLINE_COPY_VI;
  if (status === null && cause instanceof Error && FETCH_FAILURE.test(cause.message)) return OFFLINE_COPY_VI;
  if (status !== null && status >= 500) return SERVICE_COPY_VI;
  return null;
}

function offlineMessage(cause: unknown): string | null {
  const transport = transportErrorMessage(cause);
  return transport === SERVICE_COPY_VI ? null : transport;
}

function serverMessageForUser(message: string): string | null {
  for (const known of KNOWN_MESSAGES) {
    const match = message.match(known.test);
    if (match) return known.vi(match);
  }
  return VIETNAMESE_LETTER.test(message) ? message : null;
}

/**
 * Normalizes an API or runtime error into user-safe UI copy.
 * Strips HTTP >= 500 details, Resilience4j/Feign/Spring/SQL/Python traces,
 * network errors, and raw HTTP status phrases while preserving legitimate
 * user-facing 4xx / client validation messages.
 */
export function sanitizeUiError(cause: unknown, fallback = DEFAULT_FALLBACK_VI): string {
  const safeFallback = resolveFallback(fallback);
  const offline = offlineMessage(cause);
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
 * Stricter variant for user actions (login, register, comment, post, friends, chat, profile).
 * Offline and failing service get dedicated copy; HTTP 409 duplicate email/phone and known
 * server messages are localized cleanly; raw 4xx English/internal text falls back to `fallback`.
 */
export function userSafeError(cause: unknown, fallback = DEFAULT_FALLBACK_VI): string {
  const safeFallback = resolveFallback(fallback);
  const transport = transportErrorMessage(cause);
  if (transport) return transport;

  const code = readErrorCode(cause);
  if (code === "EMAIL_ALREADY_IN_USE") {
    return "Email này đã được sử dụng. Hãy dùng email khác hoặc đăng nhập.";
  }
  if (code === "PHONE_ALREADY_IN_USE") {
    return "Số điện thoại này đã được sử dụng. Hãy kiểm tra lại hoặc dùng số khác.";
  }

  const raw = readErrorMessage(cause);
  if (!raw) return safeFallback;

  for (const known of KNOWN_MESSAGES) {
    const match = raw.match(known.test);
    if (match) return known.vi(match);
  }
  if (looksTechnicalOrUnsafe(raw)) return safeFallback;

  const status = readErrorStatus(cause);
  if (status !== null && status >= 400) {
    return serverMessageForUser(raw) ?? safeFallback;
  }
  return raw;
}
