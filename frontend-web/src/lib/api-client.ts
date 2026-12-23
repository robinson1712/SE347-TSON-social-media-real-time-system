export type Session = { accountId: string; email: string; accessToken: string; refreshToken: string };
type SessionStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export type RequestOptions = Omit<RequestInit, "body"> & { body?: unknown; anonymous?: boolean; retryAuth?: boolean };
const SESSION_KEY = "vibesocial.session.v1";
const RECENT_PROPOSALS_PREFIX = "vibesocial.recentProposals.";
export const DEFAULT_MAX_STARTUP_WAIT_MS = 15_000;

function decodeJwtExpMs(token: string): number | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const decoded =
      typeof atob === "function"
        ? atob(padded)
        : Buffer.from(padded, "base64").toString("utf8");
    const payload = JSON.parse(decoded) as { exp?: unknown };
    return typeof payload.exp === "number" && Number.isFinite(payload.exp)
      ? payload.exp * 1000
      : null;
  } catch {
    return null;
  }
}

export class ApiError extends Error {
  status: number;
  code?: string;
  readonly details?: Record<string, unknown>;
  constructor(message: string, status: number, code?: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    if (code) this.code = code;
    if (details) this.details = details;
    this.name = "ApiError";
  }
}
export class SessionChangedError extends Error {
  constructor() { super("Phiên đăng nhập đã thay đổi. Vui lòng thử lại."); this.name = "SessionChangedError"; }
}

const ALLOWED_BLOB_DOCUMENT_TYPES = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/zip",
  "application/x-zip-compressed",
  "application/octet-stream",
  "text/plain",
]);

function isAllowedMediaBlobType(rawType: string): boolean {
  const normalized = rawType.toLowerCase();
  if (!normalized || normalized === "image/svg+xml" || normalized.includes("html") || normalized.includes("javascript")) {
    return false;
  }
  if (/^(image|video|audio)\//.test(normalized)) return true;
  return ALLOWED_BLOB_DOCUMENT_TYPES.has(normalized);
}

export class ApiClient {
  readonly baseUrl: string;
  private session: Session | null = null;
  private epoch = 0;
  private refreshPromise: Promise<void> | null = null;
  private listeners = new Set<() => void>();
  private storage?: SessionStorage;
  private now: () => number;
  private refreshBackoffMs: number;
  private maxRefreshBackoffMs: number;
  private startupRetryMs: number;
  private maxStartupWaitMs: number;
  private refreshFailures = 0;
  private refreshRetryAt = 0;
  private lastRefreshError: unknown = null;
  private inflightAuthMe: {
    epoch: number;
    controller: AbortController | null;
    consumers: number;
    settled: boolean;
    promise: Promise<unknown>;
  } | null = null;
  private static readonly MAX_READ_RATE_LIMIT_RETRIES = 3;
  private static readonly MAX_READ_NETWORK_RETRIES = 2;
  constructor(
    options: {
      baseUrl?: string;
      storage?: SessionStorage;
      now?: () => number;
      refreshBackoffMs?: number;
      maxRefreshBackoffMs?: number;
      startupRetryMs?: number;
      maxStartupWaitMs?: number;
    } = {},
  ) {
    this.baseUrl = (options.baseUrl ?? "").replace(/\/$/, "");
    this.storage = options.storage;
    this.now = options.now ?? (() => Date.now());
    this.refreshBackoffMs = Math.max(0, options.refreshBackoffMs ?? 1_000);
    this.maxRefreshBackoffMs = Math.max(this.refreshBackoffMs, options.maxRefreshBackoffMs ?? 30_000);
    this.startupRetryMs = Math.max(1, options.startupRetryMs ?? 5_000);
    this.maxStartupWaitMs = Math.max(0, options.maxStartupWaitMs ?? DEFAULT_MAX_STARTUP_WAIT_MS);
  }
  private resetRefreshBackoff() {
    this.refreshFailures = 0;
    this.refreshRetryAt = 0;
    this.lastRefreshError = null;
  }
  getSession() { return this.session; }
  getVersion() { return this.epoch; }
  subscribe(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  private browserStorage() {
    if (this.storage) return this.storage;
    try { return typeof window === "undefined" ? undefined : window.sessionStorage; } catch { return undefined; }
  }
  private persist() {
    try {
      if (this.session) this.browserStorage()?.setItem(SESSION_KEY, JSON.stringify(this.session));
      else this.browserStorage()?.removeItem(SESSION_KEY);
    } catch { /* Session still works in memory when browser storage is unavailable. */ }
    this.listeners.forEach(listener => listener());
  }
  private clearRecentProposals(accountId?: string) {
    const stores: Array<Pick<Storage, "getItem" | "setItem" | "removeItem"> & Partial<Storage>> = [];
    const primary = this.browserStorage();
    if (primary) stores.push(primary);
    try {
      if (typeof window !== "undefined" && window.sessionStorage && window.sessionStorage !== primary) {
        stores.push(window.sessionStorage);
      }
    } catch { /* ignore */ }
    for (const store of stores) {
      try {
        if (accountId) {
          store.removeItem(`${RECENT_PROPOSALS_PREFIX}${accountId}`);
        }
        if (typeof store.length === "number" && typeof store.key === "function") {
          const toRemove: string[] = [];
          for (let i = 0; i < store.length; i++) {
            const k = store.key(i);
            if (k && k.startsWith(RECENT_PROPOSALS_PREFIX)) {
              toRemove.push(k);
            }
          }
          for (const k of toRemove) {
            store.removeItem(k);
          }
        }
      } catch {
        /* Ignore storage restrictions during logout cleanup. */
      }
    }
  }
  setSession(session: Session | null) {
    this.epoch++;
    this.session = session;
    this.refreshPromise = null;
    if (this.inflightAuthMe) {
      const stale = this.inflightAuthMe;
      this.inflightAuthMe = null;
      stale.settled = true;
      stale.controller?.abort();
    }
    this.resetRefreshBackoff();
    this.persist();
  }
  restoreSession() {
    try {
      const raw = this.browserStorage()?.getItem(SESSION_KEY);
      const saved: unknown = raw ? JSON.parse(raw) : null;
      if (saved && typeof saved === "object" && ["accountId", "email", "accessToken", "refreshToken"].every(key => typeof (saved as Record<string, unknown>)[key] === "string" && (saved as Record<string, string>)[key])) {
        this.setSession(saved as Session);
      }
    } catch { this.setSession(null); }
  }
  async refreshAfterUnauthorized(accessToken: string | undefined, epoch: number) {
    if (epoch !== this.epoch) throw new SessionChangedError();
    // Another request may have refreshed this token while the 401 was in flight.
    if (this.session && accessToken === this.session.accessToken) await this.refresh();
    if (epoch !== this.epoch) throw new SessionChangedError();
  }
  async ensureFreshAccessToken(options: { minTtlMs?: number; force?: boolean } = {}): Promise<string | null> {
    const epoch = this.epoch;
    const current = this.session;
    if (!current) return null;
    const minTtlMs = Math.max(0, options.minTtlMs ?? 60_000);
    const expMs = decodeJwtExpMs(current.accessToken);
    const expiring = expMs !== null && expMs - this.now() <= minTtlMs;
    if (options.force || expiring) {
      await this.refreshAfterUnauthorized(current.accessToken, epoch);
    }
    if (epoch !== this.epoch) throw new SessionChangedError();
    return this.session?.accessToken ?? null;
  }
  private waitWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const abort = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        reject(signal?.reason);
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", abort);
        resolve();
      }, ms);
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
    });
  }
  private retryAfterMs(response: Response, attempt: number): number {
    const header = response.headers.get("Retry-After");
    if (header) {
      const seconds = Number(header);
      if (Number.isFinite(seconds) && seconds > 0) {
        return Math.min(2_500, Math.max(250, Math.round(seconds * 1_000)));
      }
    }
    return Math.min(2_500, 450 * 2 ** attempt);
  }
  async requestBlob(path: string, options: { signal?: AbortSignal; anonymous?: boolean } = {}): Promise<Blob> {
    if (!/^\/api\/media\/[a-zA-Z0-9-]+\/content\/[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(path)) throw new ApiError("Đường dẫn media không hợp lệ.", 0);
    const epoch = this.epoch;
    const anonymous = options.anonymous === true;
    if (!anonymous && !this.session) throw new ApiError("Vui lòng đăng nhập để xem media.", 401);
    const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000);
    try {
      const fetchMedia = () => {
        const headers: Record<string, string> = {
          Accept: "image/*, video/*, audio/*, application/pdf, application/msword, application/vnd.openxmlformats-officedocument.wordprocessingml.document, application/vnd.ms-excel, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/vnd.ms-powerpoint, application/vnd.openxmlformats-officedocument.presentationml.presentation, application/zip, application/octet-stream, */*;q=0.1",
        };
        if (!anonymous && this.session) headers.Authorization = `Bearer ${this.session.accessToken}`;
        return fetch(`${this.baseUrl}${path}`, {
          headers,
          signal, cache: "no-store", redirect: "error",
        });
      };
      const accessToken = this.session?.accessToken;
      let response = await fetchMedia();
      if (epoch !== this.epoch) { await response.body?.cancel(); throw new SessionChangedError(); }
      if (response.status === 401 && !anonymous && this.session) {
        await response.body?.cancel();
        await this.refreshAfterUnauthorized(accessToken, epoch);
        signal.throwIfAborted();
        response = await fetchMedia();
      }
      for (let attempt = 0; attempt < 2 && this.maxStartupWaitMs > 0 && (response.status === 429 || response.status === 502 || response.status === 503 || response.status === 504); attempt++) {
        const delay = this.retryAfterMs(response, attempt);
        await response.body?.cancel();
        await this.waitWithSignal(delay, signal);
        if (epoch !== this.epoch) throw new SessionChangedError();
        response = await fetchMedia();
      }
      if (epoch !== this.epoch) { await response.body?.cancel(); throw new SessionChangedError(); }
      // A media ACL denial does not invalidate the login session.
      if (!response.ok) { await response.body?.cancel(); throw new ApiError(`Không tải được media (HTTP ${response.status}).`, response.status); }
      const type = response.headers.get("Content-Type")?.split(";")[0].trim() || "";
      const limit = 50 * 1024 * 1024;
      if (!isAllowedMediaBlobType(type) || Number(response.headers.get("Content-Length")) > limit) {
        await response.body?.cancel();
        throw new ApiError("Media không đúng định dạng hoặc vượt quá 50 MB.", response.status);
      }
      // ponytail: buffer files up to the existing 50 MB upload ceiling; use an authenticated streaming proxy for larger video.
      const reader = response.body?.getReader();
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      let size = 0;
      if (reader) {
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (epoch !== this.epoch) throw new SessionChangedError();
            if (done) break;
            size += value.byteLength;
            if (size > limit) throw new ApiError("Media vượt quá 50 MB.", response.status);
            chunks.push(value);
          }
        } catch (error) { await reader.cancel().catch(() => {}); throw error; }
        finally { reader.releaseLock(); }
      }
      if (epoch !== this.epoch) throw new SessionChangedError();
      return new Blob(chunks, { type });
    } catch (error) {
      if (epoch !== this.epoch) throw new SessionChangedError();
      if (signal.aborted) throw signal.reason;
      if (error instanceof ApiError || error instanceof SessionChangedError) throw error;
      throw new ApiError("Không có kết nối mạng để tải tệp.", 0, "NETWORK_OFFLINE");
    }
  }
  async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    if (!path.startsWith("/api/")) throw new ApiError("Đường dẫn API không hợp lệ.", 0);
    const method = (options.method ?? "GET").toUpperCase();
    const dedupeAuthMe =
      path === "/api/auth/me" &&
      method === "GET" &&
      !options.anonymous &&
      !options.headers &&
      options.retryAuth !== false &&
      Boolean(this.session);
    if (dedupeAuthMe) {
      if (options.signal?.aborted) {
        return Promise.reject(options.signal.reason);
      }
      const epoch = this.epoch;
      let entry =
        this.inflightAuthMe &&
        this.inflightAuthMe.epoch === epoch &&
        !this.inflightAuthMe.settled &&
        !this.inflightAuthMe.controller?.signal.aborted
          ? this.inflightAuthMe
          : null;
      if (!entry) {
        const controller = typeof AbortController === "function" ? new AbortController() : null;
        const sharedOptions: RequestOptions = { ...options };
        delete sharedOptions.signal;
        if (controller) sharedOptions.signal = controller.signal;
        const created: NonNullable<ApiClient["inflightAuthMe"]> = {
          epoch,
          controller,
          consumers: 0,
          settled: false,
          promise: Promise.resolve(undefined),
        };
        created.promise = this.executeRequest<T>(path, sharedOptions).finally(() => {
          created.settled = true;
          if (this.inflightAuthMe === created) {
            this.inflightAuthMe = null;
          }
        });
        this.inflightAuthMe = created;
        entry = created;
      }
      entry.consumers += 1;
      const currentEntry = entry;
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        currentEntry.consumers = Math.max(0, currentEntry.consumers - 1);
        if (currentEntry.consumers === 0) {
          if (this.inflightAuthMe === currentEntry) {
            this.inflightAuthMe = null;
          }
          if (!currentEntry.settled && !currentEntry.controller?.signal.aborted) {
            currentEntry.controller?.abort();
          }
        }
      };
      const callerSignal = options.signal;
      if (!callerSignal) {
        return (currentEntry.promise as Promise<T>).finally(release);
      }
      return new Promise<T>((resolve, reject) => {
        const onAbort = () => {
          release();
          reject(callerSignal.reason);
        };
        if (callerSignal.aborted) {
          onAbort();
          return;
        }
        callerSignal.addEventListener("abort", onAbort, { once: true });
        (currentEntry.promise as Promise<T>).then(
          value => {
            callerSignal.removeEventListener("abort", onAbort);
            release();
            resolve(value);
          },
          err => {
            callerSignal.removeEventListener("abort", onAbort);
            release();
            reject(err);
          },
        );
      });
    }
    return this.executeRequest<T>(path, options);
  }
  private async executeRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const { body, anonymous = false, retryAuth = true, ...init } = options;
    const epoch = this.epoch;
    const accessToken = this.session?.accessToken;
    const headers = new Headers(init.headers);
    headers.set("Accept", "application/json");
    if (!anonymous && this.session) headers.set("Authorization", `Bearer ${this.session.accessToken}`);
    const multipart = typeof FormData !== "undefined" && body instanceof FormData;
    if (body !== undefined && !multipart) headers.set("Content-Type", "application/json");
    let response: Response;
    let startupProxyFailure = false;
    const retryRead = (init.method ?? "GET").toUpperCase() === "GET";
    const retryUntil = Date.now() + this.maxStartupWaitMs;
    let rateLimitAttempts = 0;
    let networkAttempts = 0;
    try {
      // Retry idempotent GET reads silently on startup 502/503/504, 429 rate-limit bursts, and transient network hiccups; write requests are never replayed.
      for (;;) {
        if (epoch !== this.epoch) throw new SessionChangedError();
        init.signal?.throwIfAborted();
        try {
          response = await fetch(`${this.baseUrl}${path}`, {
            ...init, headers, body: body === undefined ? undefined : multipart ? body as FormData : JSON.stringify(body),
            signal: init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000),
            cache: "no-store",
          });
        } catch (fetchError) {
          if (epoch !== this.epoch) throw new SessionChangedError();
          if (init.signal?.aborted) throw init.signal.reason;
          if (fetchError instanceof Error && fetchError.name === "AbortError") throw fetchError;
          if (retryRead && this.maxStartupWaitMs > 0 && networkAttempts < ApiClient.MAX_READ_NETWORK_RETRIES && Date.now() < retryUntil) {
            const delay = Math.min(450 * 2 ** networkAttempts, Math.max(0, retryUntil - Date.now()));
            networkAttempts += 1;
            await this.waitWithSignal(delay, init.signal ?? undefined);
            continue;
          }
          throw fetchError;
        }
        if (epoch !== this.epoch) throw new SessionChangedError();
        if (retryRead && response.status === 429 && this.maxStartupWaitMs > 0 && rateLimitAttempts < ApiClient.MAX_READ_RATE_LIMIT_RETRIES && Date.now() < retryUntil) {
          const delay = Math.min(this.retryAfterMs(response, rateLimitAttempts), Math.max(0, retryUntil - Date.now()));
          rateLimitAttempts += 1;
          await response.body?.cancel();
          await this.waitWithSignal(delay, init.signal ?? undefined);
          continue;
        }
        startupProxyFailure = retryRead && [502, 503, 504].includes(response.status);
        if (!startupProxyFailure) break;
        const payload = await response.clone().json().catch(() => null);
        // Gateway currently returns message-only errors for connection failures and missing instances.
        const gatewayUnavailable = typeof payload?.message === "string"
          && (payload.message === "Dịch vụ tạm thời không khả dụng. Vui lòng thử lại sau."
            || payload.message.startsWith("Unable to find instance for "));
        if (payload && typeof payload === "object" && payload.success === false && !gatewayUnavailable) {
          startupProxyFailure = false;
          break;
        }
        if (Date.now() >= retryUntil) break;
        await response.body?.cancel();
        await this.waitWithSignal(
          Math.min(this.startupRetryMs, Math.max(0, retryUntil - Date.now())),
          init.signal ?? undefined,
        );
      }
    } catch (error) {
      if (epoch !== this.epoch) throw new SessionChangedError();
      if (init.signal?.aborted) throw init.signal.reason;
      if (error instanceof Error && error.name === "AbortError") throw error;
      throw new ApiError("Không có kết nối mạng. Kiểm tra kết nối hoặc thử lại.", 0, "NETWORK_OFFLINE");
    }
    if (startupProxyFailure) {
      await response.body?.cancel();
      throw new ApiError("Máy chủ đang khởi động hoặc tạm chưa sẵn sàng. Vui lòng thử lại sau.", response.status);
    }
    if (epoch !== this.epoch) throw new SessionChangedError();
    if (response.status === 401 && !anonymous && retryAuth && this.session) {
      await this.refreshAfterUnauthorized(accessToken, epoch);
      return this.executeRequest<T>(path, { ...options, retryAuth: false });
    }
    if (response.status === 204) return undefined as T;
    let envelope: { success?: boolean; message?: string; code?: string; details?: unknown; data?: T };
    try { envelope = await response.json(); }
    catch { throw new ApiError(`API không trả JSON (HTTP ${response.status}). Kiểm tra gateway/proxy.`, response.status); }
    if (epoch !== this.epoch) throw new SessionChangedError();
    if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) throw new ApiError("API trả JSON không đúng định dạng.", response.status);
    if (!response.ok || envelope.success !== true) {
      if (response.status === 401 && !anonymous) this.setSession(null);
      // PB-02 error envelopes carry a stable machine-readable `code` (e.g. INVALID_ATTRIBUTE).
      const code = typeof envelope.code === "string" && envelope.code.trim() ? envelope.code : undefined;
      const details =
        typeof envelope.details === "object" && envelope.details !== null && !Array.isArray(envelope.details)
          ? (envelope.details as Record<string, unknown>)
          : undefined;
      throw new ApiError(envelope.message || `Yêu cầu thất bại (HTTP ${response.status}).`, response.status, code, details);
    }
    return envelope.data as T;
  }
  private async refresh() {
    if (!this.refreshPromise) {
      if (this.refreshRetryAt > 0 && this.now() < this.refreshRetryAt) {
        throw this.lastRefreshError ?? new ApiError("Máy chủ xác thực đang bận. Vui lòng thử lại sau.", 503);
      }
      const epoch = this.epoch;
      const refreshToken = this.session?.refreshToken;
      // changePassword() rotates tokens without a new epoch. A refresh sent with the replaced token is stale:
      // its result (even a 401 from revocation) must not touch the new session.
      const superseded = () => epoch === this.epoch && !!this.session && this.session.refreshToken !== refreshToken;
      this.refreshPromise = (async () => {
        try {
          if (!refreshToken) throw new ApiError("Vui lòng đăng nhập lại.", 401);
          const tokens = await this.request<{ accessToken: string; refreshToken?: string }>("/api/auth/refresh", {
            method: "POST", body: { refreshToken }, anonymous: true,
          });
          if (epoch !== this.epoch || !this.session) throw new SessionChangedError();
          if (superseded()) return;
          this.session = { ...this.session, ...tokens };
          this.resetRefreshBackoff();
          this.persist();
        } catch (error) {
          if (superseded()) return;
          if (epoch === this.epoch) {
            if (error instanceof ApiError && error.status === 401) {
              this.setSession(null);
            } else if (!(error instanceof SessionChangedError)) {
              this.refreshFailures += 1;
              this.lastRefreshError = error;
              const delay = Math.min(this.maxRefreshBackoffMs, this.refreshBackoffMs * 2 ** (this.refreshFailures - 1));
              this.refreshRetryAt = this.now() + delay;
            }
          }
          throw error;
        } finally {
          if (epoch === this.epoch) this.refreshPromise = null;
        }
      })();
    }
    return this.refreshPromise;
  }
  async requestPasswordReset(email: string) {
    return this.request<void>("/api/auth/password-reset/request", { method: "POST", anonymous: true, body: { email } });
  }
  /** Backend revokes every earlier refresh token; this tab continues on the tokens it returns. */
  async changePassword(currentPassword: string, newPassword: string) {
    const epoch = this.epoch;
    const tokens = await this.request<Session>("/api/auth/password/change", { method: "POST", body: { currentPassword, newPassword } });
    if (epoch !== this.epoch || !this.session || this.session.accountId !== tokens.accountId) throw new SessionChangedError();
    // Same account with rotated credentials: like refresh(), keep the epoch so the signed-in UI is not remounted.
    this.session = { ...this.session, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken };
    this.refreshPromise = null;
    this.persist();
    return this.session;
  }
  async confirmPasswordReset(email: string, otp: string, newPassword: string) {
    return this.request<void>("/api/auth/password-reset/confirm", { method: "POST", anonymous: true, body: { email, otp, newPassword } });
  }
  async login(email: string, password: string) {
    // Auth may start before the gateway is ready. Wait with a read so login credentials are sent only once.
    try { await this.request("/api/auth/me", { anonymous: true }); }
    catch (error) { if (!(error instanceof ApiError && error.status === 401)) throw error; }
    const session = await this.request<Session>("/api/auth/login", { method: "POST", body: { email, password }, anonymous: true });
    this.setSession(session);
    return session;
  }
  async register(input: { email: string; password: string; fullName: string; phone: string }) {
    const session = await this.request<Session>("/api/auth/register", { method: "POST", body: input, anonymous: true });
    this.setSession(session);
    return session;
  }
  async logout() {
    const previous = this.session;
    this.setSession(null);
    this.clearRecentProposals(previous?.accountId);
    if (!previous) return;
    try {
      await this.request("/api/auth/logout", {
        method: "POST", anonymous: true,
        headers: { Authorization: `Bearer ${previous.accessToken}` }, body: { refreshToken: previous.refreshToken },
      });
    } catch { /* Local logout must work even when the backend is offline. */ }
  }
}
export const api = new ApiClient({ baseUrl: process.env.NEXT_PUBLIC_API_BASE_URL || "" });
