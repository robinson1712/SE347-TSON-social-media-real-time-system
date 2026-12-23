type Frame = { command: string; headers: Record<string, string>; body: string };
const escapeHeader = (value: string) => value.replace(/\\/g, "\\\\").replace(/\r/g, "\\r").replace(/\n/g, "\\n").replace(/:/g, "\\c");
const unescapeHeader = (value: string) => value.replace(/\\([nrc\\])/g, (_, key: string) => ({ n: "\n", r: "\r", c: ":", "\\": "\\" })[key]!);

export function encodeFrame(command: string, headers: Record<string, string> = {}, body = "") {
  const values = { ...headers, ...(body ? { "content-length": String(new TextEncoder().encode(body).length) } : {}) };
  return `${command}\n${Object.entries(values).map(([key, value]) => `${escapeHeader(key)}:${escapeHeader(value)}`).join("\n")}\n\n${body}\0`;
}
export function parseFrames(input: string): { frames: Frame[]; rest: string } {
  const frames: Frame[] = [];
  let rest = input;
  while (true) {
    rest = rest.replace(/^[\r\n]+/, "");
    const end = rest.indexOf("\0");
    if (end < 0) break;
    const raw = rest.slice(0, end).replace(/\r\n/g, "\n");
    rest = rest.slice(end + 1);
    const split = raw.indexOf("\n\n");
    if (split < 0) throw new Error("STOMP frame không hợp lệ.");
    const [command, ...lines] = raw.slice(0, split).split("\n");
    const headers: Record<string, string> = {};
    for (const line of lines) {
      const colon = line.indexOf(":");
      if (colon >= 0) {
        const key = unescapeHeader(line.slice(0, colon));
        if (!(key in headers)) headers[key] = unescapeHeader(line.slice(colon + 1));
      }
    }
    const body = raw.slice(split + 2);
    if (headers["content-length"] && Number(headers["content-length"]) !== new TextEncoder().encode(body).length) throw new Error("STOMP content-length không hợp lệ.");
    frames.push({ command, headers, body });
  }
  return { frames, rest };
}

export type StompConnectionState = "connected" | "connecting" | "disconnected";
export type StompSubscription = {
  id: string;
  destination: string;
  onMessage: (message: unknown) => void;
};

type Options = {
  url: () => string;
  /** JWT sent as the `auth.<jwt>` WebSocket subprotocol, the only form api-gateway accepts for upgrades. */
  accessToken?: () => string;
  beforeConnect?: (context: { attempt: number; hadConnected: boolean }) => Promise<void> | void;
  destination?: string;
  onMessage?: (message: unknown) => void;
  subscriptions?: StompSubscription[];
  onStatus?: (connected: boolean) => void;
  onStateChange?: (state: StompConnectionState) => void;
  onError?: (message: string) => void;
  reconnectDelay?: number;
  keepaliveMs?: number;
};
export class StompConnection {
  private options: Options;
  private socket: WebSocket | null = null;
  private connected = false;
  private stopped = false;
  private buffer = "";
  private pending: Promise<void> | null = null;
  private resolve?: () => void;
  private reject?: (error: Error) => void;
  private retry?: ReturnType<typeof setTimeout>;
  private timeout?: ReturnType<typeof setTimeout>;
  private heartbeat?: ReturnType<typeof setInterval>;
  private connectToken = 0;
  private failedAttempts = 0;
  private hadConnected = false;
  constructor(options: Options) { this.options = options; }
  isConnected() { return this.connected; }
  isConnecting() { return this.pending !== null; }
  private resolvedSubscriptions(): StompSubscription[] {
    if (this.options.subscriptions?.length) {
      const seen = new Set<string>();
      const unique: StompSubscription[] = [];
      for (const sub of this.options.subscriptions) {
        if (!sub.destination || seen.has(sub.destination)) continue;
        seen.add(sub.destination);
        unique.push(sub);
      }
      return unique;
    }
    if (this.options.destination && this.options.onMessage) {
      return [{ id: "user-events", destination: this.options.destination, onMessage: this.options.onMessage }];
    }
    return [];
  }
  connect(): Promise<void> {
    if (this.connected) return Promise.resolve();
    if (this.pending) return this.pending;
    this.stopped = false;
    clearTimeout(this.retry);
    this.retry = undefined;
    const runToken = ++this.connectToken;
    this.pending = new Promise<void>((resolve, reject) => { this.resolve = resolve; this.reject = reject; });
    const pending = this.pending;
    this.options.onStateChange?.("connecting");
    const openSocket = () => {
      if (this.stopped || this.connectToken !== runToken) return;
      let url: string;
      let socket: WebSocket;
      try {
        url = this.options.url();
        const token = this.options.accessToken?.();
        socket = new WebSocket(url, ["v12.stomp", "v11.stomp", "v10.stomp", ...(token ? [`auth.${token}`] : [])]);
      } catch (error) {
        this.failed(error instanceof Error ? error.message : "Không mở được chat.");
        return;
      }
      const subs = this.resolvedSubscriptions();
      const byId = new Map(subs.map(sub => [sub.id, sub.onMessage]));
      const byDestination = new Map(subs.map(sub => [sub.destination, sub.onMessage]));
      this.socket = socket;
      this.buffer = "";
      this.timeout = setTimeout(() => { if (this.socket === socket && !this.connected) socket.close(); }, 10_000);
      socket.onopen = () => {
        if (this.socket !== socket) return;
        socket.send(encodeFrame("CONNECT", { "accept-version": "1.2", host: new URL(url).hostname, "heart-beat": "10000,10000" }));
      };
      socket.onmessage = event => {
        if (this.socket !== socket || this.stopped) return;
        try {
          if (typeof event.data !== "string") throw new Error("STOMP yêu cầu text frame.");
          this.buffer += event.data;
          if (this.buffer.length > 262_144) throw new Error("STOMP frame vượt giới hạn.");
          const { frames, rest } = parseFrames(this.buffer);
          this.buffer = rest;
          for (const frame of frames) {
            if (frame.command === "CONNECTED") {
              clearTimeout(this.timeout);
              this.connected = true;
              this.hadConnected = true;
              this.failedAttempts = 0;
              for (const sub of subs) {
                socket.send(encodeFrame("SUBSCRIBE", { id: sub.id, destination: sub.destination, ack: "auto" }));
              }
              const serverReceiveMs = Number(frame.headers["heart-beat"]?.split(",")[1] || 0);
              const keepaliveMs = this.options.keepaliveMs ?? 25_000;
              const heartbeatMs = serverReceiveMs > 0 ? Math.max(10_000, serverReceiveMs) : keepaliveMs;
              if (heartbeatMs > 0) this.heartbeat = setInterval(() => { if (socket.readyState === WebSocket.OPEN) socket.send("\n"); }, heartbeatMs);
              this.resolve?.(); this.pending = null; this.resolve = undefined; this.reject = undefined;
              this.options.onStatus?.(true);
              this.options.onStateChange?.("connected");
            } else if (frame.command === "MESSAGE") {
              const payload = JSON.parse(frame.body);
              const handler =
                (frame.headers.subscription ? byId.get(frame.headers.subscription) : undefined) ??
                (frame.headers.destination ? byDestination.get(frame.headers.destination) : undefined) ??
                this.options.onMessage;
              handler?.(payload);
            } else if (frame.command === "ERROR") {
              throw new Error(frame.headers.message || frame.body || "Backend từ chối thao tác realtime.");
            }
          }
        } catch (error) {
          this.options.onError?.(error instanceof Error ? error.message : "Lỗi realtime.");
          socket.close();
        }
      };
      socket.onerror = () => { /* Close carries the single reconnect/error transition. */ };
      socket.onclose = () => { if (this.socket === socket) this.failed("Realtime mất kết nối. Đang thử kết nối lại."); };
    };
    if (this.options.beforeConnect) {
      const attempt = this.failedAttempts;
      const hadConnected = this.hadConnected;
      Promise.resolve()
        .then(() => this.options.beforeConnect!({ attempt, hadConnected }))
        .then(
          () => openSocket(),
          error => {
            if (this.stopped || this.connectToken !== runToken) return;
            this.failed(error instanceof Error ? error.message : "Chưa làm mới được phiên realtime.");
          },
        );
    } else {
      openSocket();
    }
    return pending;
  }
  reconnect(): Promise<void> {
    clearTimeout(this.retry);
    this.retry = undefined;
    if (this.connected) return Promise.resolve();
    return this.connect();
  }
  private failed(message: string) {
    const wasConnected = this.connected;
    clearTimeout(this.timeout); clearInterval(this.heartbeat);
    this.connected = false; this.socket = null;
    if (!wasConnected) this.failedAttempts += 1;
    this.reject?.(new Error(message));
    this.pending = null; this.resolve = undefined; this.reject = undefined;
    this.options.onStatus?.(false);
    this.options.onStateChange?.("disconnected");
    if (!this.stopped) this.retry = setTimeout(() => { void this.connect().catch(() => {}); }, this.options.reconnectDelay ?? 5000);
  }
  send(destination: string, payload: unknown) {
    if (!this.connected || this.socket?.readyState !== WebSocket.OPEN) throw new Error("Chat chưa kết nối. Nội dung của bạn vẫn được giữ lại.");
    const body = JSON.stringify(payload);
    if (new TextEncoder().encode(body).length > 60_000) throw new Error("Tin nhắn vượt giới hạn kích thước.");
    this.socket.send(encodeFrame("SEND", { destination, "content-type": "application/json" }, body));
  }
  disconnect() {
    this.connectToken += 1;
    this.stopped = true;
    this.failedAttempts = 0;
    this.hadConnected = false;
    clearTimeout(this.retry); clearTimeout(this.timeout); clearInterval(this.heartbeat);
    this.retry = undefined;
    const socket = this.socket;
    this.socket = null;
    this.connected = false;
    this.reject?.(new Error("Chat đã ngắt kết nối."));
    this.pending = null; this.resolve = undefined; this.reject = undefined;
    if (socket) { socket.onclose = null; socket.close(); }
    this.options.onStatus?.(false);
    this.options.onStateChange?.("disconnected");
  }
}
