export type Session = { accountId: string; email: string; accessToken: string; refreshToken: string };
const NETWORK_OFFLINE_CODE = "NETWORK_OFFLINE";
type SessionStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export type RequestOptions = Omit<RequestInit, "body"> & {
  body?: unknown;
  anonymous?: boolean;
  retryAuth?: boolean;
  retryRateLimit?: boolean;
};
const SESSION_KEY = "vibesocial.session.v1";
const SIGN_OUT_PREFIX = "vibesocial.signed-out.";
const signOutKey = (accountId: string) => SIGN_OUT_PREFIX + accountId;

export class ApiError extends Error {
  status: number;
  /** Mã lỗi ổn định từ backend (ví dụ PHONE_ALREADY_IN_USE); không có khi backend không gửi. */
  code?: string;
  /** Lỗi theo trường từ backend: tên trường → lý do. */
  fieldErrors?: Record<string, string>;
  /** Chi tiết bổ sung từ backend (ví dụ retryAt, businessStatus, currentVersion). */
  details?: Record<string, unknown>;
  constructor(
    message: string,
    status: number,
    code?: string,
    fieldErrors?: Record<string, string>,
    details?: Record<string, unknown>,
  ) {
    super(message); this.status = status; this.name = "ApiError"; this.code = code; this.fieldErrors = fieldErrors; this.details = details;
  }
}

/** Thông báo tiếng Việt cho lỗi đăng ký/đăng nhập theo mã lỗi của backend. */
export function authErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) {
    const raw = error instanceof Error ? error.message : "";
    if (/failed\s+to\s+fetch|fetch\s+failed|network\s*error|load\s+failed/i.test(raw)) {
      return "Không có kết nối mạng. Hãy kiểm tra kết nối rồi thử lại.";
    }
    return "Không thể kết nối. Hãy thử lại.";
  }
  if (error.code === NETWORK_OFFLINE_CODE) {
    return "Không có kết nối mạng. Hãy kiểm tra kết nối rồi thử lại.";
  }
  if (error.code === "PHONE_ALREADY_IN_USE" || /phone(\s+number)?\s+already\s+(in\s+use|exists|registered)/i.test(error.message)) {
    return "Số điện thoại này đã gắn với một tài khoản đang hoạt động.";
  }
  if (error.code === "EMAIL_ALREADY_IN_USE" || /email\s+already\s+(in\s+use|exists|registered)/i.test(error.message)) {
    return "Email này đã được dùng cho một tài khoản khác.";
  }
  if (error.code === "VALIDATION_ERROR") {
    const fields = Object.keys(error.fieldErrors ?? {});
    const labels: Record<string, string> = { email: "email", phone: "số điện thoại", password: "mật khẩu", fullName: "họ và tên" };
    const named = fields.map(field => labels[field]).filter(Boolean);
    return named.length ? `Vui lòng kiểm tra lại ${named.join(", ")}.` : "Thông tin chưa hợp lệ. Vui lòng kiểm tra lại.";
  }
  if ((error.code === "UNAUTHORIZED" && error.status === 401) || /invalid credentials|bad credentials|unauthorized/i.test(error.message)) {
    return "Email hoặc mật khẩu không đúng, hoặc tài khoản đang bị hạn chế.";
  }
  if (/phone\s+number\s+is\s+required\s+and\s+must\s+be\s+valid/i.test(error.message)) {
    return "Số điện thoại chưa hợp lệ. Hãy kiểm tra lại.";
  }
  if (error.status === 409) {
    return "Email hoặc số điện thoại này đã được sử dụng. Vui lòng kiểm tra lại.";
  }
  return error.message || "Không thể kết nối. Hãy thử lại.";
}
export class SessionChangedError extends Error {
  constructor() { super("Phiên đăng nhập đã thay đổi. Vui lòng thử lại."); this.name = "SessionChangedError"; }
}

export class ApiClient {
  readonly baseUrl: string;
  private session: Session | null = null;
  private epoch = 0;
  private refreshPromise: Promise<void> | null = null;
  private authMeInFlight: {
    epoch: number;
    controller: AbortController;
    consumers: number;
    promise: Promise<unknown>;
  } | null = null;
  private listeners = new Set<() => void>();
  private storage?: SessionStorage;
  private logoutStorage?: SessionStorage;
  private logoutMarker: string | null = null;
  constructor(options: { baseUrl?: string; storage?: SessionStorage; logoutStorage?: SessionStorage } = {}) {
    this.baseUrl = (options.baseUrl ?? "").replace(/\/$/, "");
    this.storage = options.storage;
    this.logoutStorage = options.logoutStorage;
  }
  getSession() { return this.session; }
  getVersion() { return this.epoch; }
  subscribe(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  private browserStorage() {
    if (this.storage) return this.storage;
    try { return typeof window === "undefined" ? undefined : window.sessionStorage; } catch { return undefined; }
  }
  private sharedStorage() {
    return this.logoutStorage ?? (typeof window === "undefined" ? undefined : window.localStorage);
  }
  private readLogoutMarker(accountId: string) {
    try { return this.sharedStorage()?.getItem(signOutKey(accountId)); }
    catch { return undefined; }
  }
  checkLogout() {
    if (!this.session) return;
    const marker = this.readLogoutMarker(this.session.accountId);
    if (marker !== undefined && marker !== this.logoutMarker) this.setSession(null);
  }
  watchLogout() {
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(SIGN_OUT_PREFIX)) this.checkLogout();
    };
    const onRestore = () => this.checkLogout();
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onRestore);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onRestore);
    };
  }
  private persist() {
    try {
      if (this.session) this.browserStorage()?.setItem(SESSION_KEY, JSON.stringify({ ...this.session, logoutMarker: this.logoutMarker }));
      else this.browserStorage()?.removeItem(SESSION_KEY);
    } catch { /* Session still works in memory when browser storage is unavailable. */ }
    this.listeners.forEach(listener => listener());
  }
  setSession(session: Session | null, logoutMarker = session ? this.readLogoutMarker(session.accountId) ?? null : null) {
    this.epoch++;
    this.session = session;
    this.logoutMarker = logoutMarker;
    this.refreshPromise = null;
    this.authMeInFlight?.controller.abort();
    this.authMeInFlight = null;
    this.persist();
  }
  restoreSession() {
    try {
      const raw = this.browserStorage()?.getItem(SESSION_KEY);
      const saved: unknown = raw ? JSON.parse(raw) : null;
      if (saved && typeof saved === "object" && ["accountId", "email", "accessToken", "refreshToken"].every(key => typeof (saved as Record<string, unknown>)[key] === "string" && (saved as Record<string, string>)[key])) {
        const { logoutMarker, ...session } = saved as Session & { logoutMarker?: unknown };
        const storedMarker = typeof logoutMarker === "string" ? logoutMarker : null;
        const currentMarker = this.readLogoutMarker(session.accountId);
        this.setSession(currentMarker === undefined || currentMarker === storedMarker ? session : null, storedMarker);
      } else if (raw) {
        this.setSession(null);
      }
    } catch { this.setSession(null); }
  }
  async ensureFreshAccessToken(minTtlSeconds = 30): Promise<void> {
    this.checkLogout();
    const token = this.session?.accessToken;
    if (!token) return;
    const parts = token.split(".");
    if (parts.length !== 3) return;
    try {
      const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
      const raw = typeof atob === "function"
        ? atob(padded)
        : Buffer.from(padded, "base64").toString("utf8");
      const payload = JSON.parse(raw) as { exp?: unknown };
      if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) return;
      if (payload.exp - Date.now() / 1000 <= minTtlSeconds) {
        await this.refresh();
      }
    } catch { /* Opaque or malformed tokens are left untouched. */ }
  }
  private sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    return new Promise((resolve, reject) => {
      const onAbort = () => { clearTimeout(timer); reject(signal?.reason); };
      const timer = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, ms);
      if (typeof timer === "object" && timer && "unref" in timer && typeof (timer as { unref?: () => void }).unref === "function") {
        (timer as { unref: () => void }).unref();
      }
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
  async requestBlob(path: string, options: { signal?: AbortSignal } = {}): Promise<Blob> {
    if (!/^\/api\/media\/[a-zA-Z0-9-]+\/content\/[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(path)) throw new ApiError("Đường dẫn media không hợp lệ.", 0);
    const epoch = this.epoch;
    const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000);
    try {
      // Guests request without a token; the backend serves only PUBLIC post media to guests.
      const fetchMedia = () => fetch(`${this.baseUrl}${path}`, {
        headers: this.session
          ? { Authorization: `Bearer ${this.session.accessToken}`, Accept: "image/*, video/*" }
          : { Accept: "image/*, video/*" },
        signal, cache: "no-store", redirect: "error",
      });
      const accessToken = this.session?.accessToken;
      let response = await fetchMedia();
      if (epoch !== this.epoch) { await response.body?.cancel(); throw new SessionChangedError(); }
      if (response.status === 401 && accessToken) {
        await response.body?.cancel();
        if (accessToken === this.session?.accessToken) await this.refresh();
        if (epoch !== this.epoch) throw new SessionChangedError();
        signal.throwIfAborted();
        response = await fetchMedia();
      }
      if (response.status === 429) {
        const retryAfter = response.headers.get("Retry-After") ?? "1";
        const seconds = Number(retryAfter);
        const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
        if (Number.isFinite(delay) && delay <= 5000) {
          await response.body?.cancel();
          await this.sleepAbortable(Math.max(250, Math.min(2500, delay)), signal);
          if (epoch !== this.epoch) throw new SessionChangedError();
          response = await fetchMedia();
        }
      }
      if (epoch !== this.epoch) { await response.body?.cancel(); throw new SessionChangedError(); }
      // A media ACL denial does not invalidate the login session.
      if (!response.ok) { await response.body?.cancel(); throw new ApiError(`Không tải được media (HTTP ${response.status}).`, response.status); }
      const type = response.headers.get("Content-Type")?.split(";")[0].trim() || "";
      const limit = 50 * 1024 * 1024;
      if (!/^(image|video)\//.test(type) || Number(response.headers.get("Content-Length")) > limit) {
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
      throw new ApiError("Không có kết nối mạng để tải tệp.", 0, NETWORK_OFFLINE_CODE);
    }
  }
  async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    if (!path.startsWith("/api/")) throw new ApiError("Đường dẫn API không hợp lệ.", 0);
    const method = (options.method ?? "GET").toUpperCase();
    const canDedupeAuthMe = path === "/api/auth/me"
      && method === "GET"
      && !options.anonymous
      && options.retryAuth !== false
      && options.body === undefined
      && !options.headers;
    if (canDedupeAuthMe) {
      if (options.signal?.aborted) throw options.signal.reason;
      this.checkLogout();
      const epoch = this.epoch;
      let shared = this.authMeInFlight;
      if (!shared || shared.epoch !== epoch || shared.controller.signal.aborted) {
        const controller = new AbortController();
        const entry = {
          epoch,
          controller,
          consumers: 0,
          promise: this.executeRequest<T>(path, { ...options, signal: controller.signal }).finally(() => {
            if (this.authMeInFlight === entry) this.authMeInFlight = null;
          }),
        };
        this.authMeInFlight = entry;
        shared = entry;
      }
      const entry = shared;
      entry.consumers++;
      return new Promise<T>((resolve, reject) => {
        let settled = false;
        const release = () => {
          if (settled) return;
          settled = true;
          options.signal?.removeEventListener("abort", onAbort);
          entry.consumers--;
          if (entry.consumers <= 0 && !entry.controller.signal.aborted) {
            if (this.authMeInFlight === entry) this.authMeInFlight = null;
            entry.controller.abort();
          }
        };
        const onAbort = () => {
          release();
          reject(options.signal?.reason);
        };
        options.signal?.addEventListener("abort", onAbort, { once: true });
        entry.promise.then(
          value => { if (!settled) { release(); resolve(value as T); } },
          error => { if (!settled) { release(); reject(error); } },
        );
      });
    }
    return this.executeRequest<T>(path, options);
  }
  private async executeRequest<T>(path: string, options: RequestOptions): Promise<T> {
    const { body, anonymous = false, retryAuth = true, retryRateLimit = true, ...init } = options;
    if (!anonymous) this.checkLogout();
    const epoch = this.epoch;
    const accessToken = this.session?.accessToken;
    const headers = new Headers(init.headers);
    headers.set("Accept", "application/json");
    if (!anonymous && this.session) headers.set("Authorization", `Bearer ${this.session.accessToken}`);
    const multipart = typeof FormData !== "undefined" && body instanceof FormData;
    if (body !== undefined && !multipart) headers.set("Content-Type", "application/json");
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        ...init, headers, body: body === undefined ? undefined : multipart ? body as FormData : JSON.stringify(body),
        signal: init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000),
        cache: "no-store",
      });
    } catch (error) {
      if (epoch !== this.epoch) throw new SessionChangedError();
      if (error instanceof Error && error.name === "AbortError") throw error;
      throw new ApiError("Không có kết nối mạng. Kiểm tra kết nối hoặc thử lại.", 0, NETWORK_OFFLINE_CODE);
    }
    if (epoch !== this.epoch) throw new SessionChangedError();
    if (response.status === 401 && !anonymous && retryAuth && this.session) {
      if (accessToken === this.session.accessToken) await this.refresh();
      if (epoch !== this.epoch) throw new SessionChangedError();
      return this.executeRequest<T>(path, { ...options, retryAuth: false });
    }
    if (response.status === 401 && !anonymous && accessToken && accessToken === this.session?.accessToken) {
      this.setSession(null);
      throw new ApiError("Vui lòng đăng nhập lại.", 401);
    }
    if (response.status === 429 && retryRateLimit && (init.method ?? "GET").toUpperCase() === "GET") {
      const retryAfter = response.headers.get("Retry-After") ?? "1";
      const seconds = Number(retryAfter);
      const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
      if (Number.isFinite(delay) && delay <= 5000) {
        await response.body?.cancel().catch(() => {});
        await this.sleepAbortable(Math.max(250, delay), init.signal ?? undefined);
        if (epoch !== this.epoch) throw new SessionChangedError();
        init.signal?.throwIfAborted();
        return this.executeRequest<T>(path, { ...options, retryRateLimit: false });
      }
    }
    if (response.status === 204) return undefined as T;
    let envelope: { success?: boolean; message?: string; data?: T; code?: unknown; errors?: unknown; details?: unknown };
    try { envelope = await response.json(); }
    catch { throw new ApiError(`API không trả JSON (HTTP ${response.status}). Kiểm tra gateway/proxy.`, response.status); }
    if (epoch !== this.epoch) throw new SessionChangedError();
    if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) throw new ApiError("API trả JSON không đúng định dạng.", response.status);
    if (!response.ok || envelope.success !== true) {
      const code = typeof envelope.code === "string" ? envelope.code : undefined;
      const errors = envelope.errors && typeof envelope.errors === "object" && !Array.isArray(envelope.errors)
        ? Object.fromEntries(Object.entries(envelope.errors).filter((entry): entry is [string, string] => typeof entry[1] === "string"))
        : undefined;
      const details = envelope.details && typeof envelope.details === "object" && !Array.isArray(envelope.details)
        ? (envelope.details as Record<string, unknown>)
        : undefined;
      throw new ApiError(envelope.message || `Yêu cầu thất bại (HTTP ${response.status}).`, response.status, code, errors, details);
    }
    return envelope.data as T;
  }
  private async refresh() {
    if (!this.refreshPromise) {
      const epoch = this.epoch;
      const refreshToken = this.session?.refreshToken;
      // changePassword() rotates tokens without a new epoch. A refresh sent with the replaced
      // token is stale: its result (even a 401 from revocation) must not touch the new session;
      // the caller simply retries with the current tokens.
      const superseded = () => epoch === this.epoch && !!this.session && this.session.refreshToken !== refreshToken;
      let promise: Promise<void> | null = null;
      promise = (async () => {
        try {
          if (!refreshToken) throw new ApiError("Vui lòng đăng nhập lại.", 401);
          const tokens = await this.request<{ accessToken: string; refreshToken?: string }>("/api/auth/refresh", {
            method: "POST", body: { refreshToken }, anonymous: true,
          });
          if (epoch !== this.epoch || !this.session) throw new SessionChangedError();
          if (superseded()) return;
          this.session = { ...this.session, ...tokens };
          this.persist();
        } catch (error) {
          if (superseded()) return;
          if (epoch === this.epoch && error instanceof ApiError && (error.status === 401 || error.status === 403)) {
            this.setSession(null);
          }
          throw error;
        } finally {
          if (this.refreshPromise === promise) this.refreshPromise = null;
        }
      })();
      this.refreshPromise = promise;
    }
    return this.refreshPromise;
  }
  async requestPasswordReset(email: string) {
    return this.request<void>("/api/auth/password-reset/request", { method: "POST", anonymous: true, body: { email } });
  }
  async confirmPasswordReset(email: string, otp: string, newPassword: string) {
    return this.request<void>("/api/auth/password-reset/confirm", { method: "POST", anonymous: true, body: { email, otp, newPassword } });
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
  async login(email: string, password: string) {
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
    if (!previous) return;
    try { this.sharedStorage()?.setItem(signOutKey(previous.accountId), crypto.randomUUID()); }
    catch { /* The local session is already cleared. */ }
    try {
      await this.request("/api/auth/logout", {
        method: "POST", anonymous: true,
        body: { refreshToken: previous.refreshToken },
      });
    } catch { /* Local logout must work even when the backend is offline. */ }
  }
}
export const api = new ApiClient({ baseUrl: process.env.NEXT_PUBLIC_API_BASE_URL || "" });
