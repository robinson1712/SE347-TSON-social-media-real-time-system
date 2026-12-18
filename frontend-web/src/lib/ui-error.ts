const DEFAULT_FALLBACK_VI = "Hệ thống đang gặp sự cố tạm thời. Vui lòng thử lại sau.";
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

function resolveFallback(fallback: string): string {
  const trimmed = typeof fallback === "string" ? fallback.trim() : "";
  return trimmed || DEFAULT_FALLBACK_VI;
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

export function sanitizeUiError(cause: unknown, fallback = DEFAULT_FALLBACK_VI): string {
  const safeFallback = resolveFallback(fallback);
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
