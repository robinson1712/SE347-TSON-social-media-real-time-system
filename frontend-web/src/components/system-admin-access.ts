"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { api } from "@/lib/api-client";
import { sanitizeUiError } from "@/lib/ui-error";

const subscribe = (listener: () => void) => api.subscribe(listener);
const snapshot = () => api.getVersion();

type AccessSnapshot = {
  version: number;
  accountId: string;
  authorized: boolean;
  error: string;
  transient?: boolean;
};

const TRANSIENT_RETRY_DELAYS_MS = [2_000, 5_000] as const;

type InflightAccess = {
  version: number;
  accountId: string;
  controller: AbortController | null;
  consumers: number;
  promise: Promise<AccessSnapshot | null>;
};

let cachedAccess: AccessSnapshot | null = null;
let inflightAccess: InflightAccess | null = null;

function isAbortError(cause: unknown): boolean {
  return (
    typeof cause === "object" &&
    cause !== null &&
    "name" in cause &&
    (cause as { name?: unknown }).name === "AbortError"
  );
}

function getOrStartAccessRequest(version: number, accountId: string): InflightAccess {
  if (
    inflightAccess &&
    inflightAccess.version === version &&
    inflightAccess.accountId === accountId &&
    !inflightAccess.controller?.signal.aborted
  ) {
    inflightAccess.consumers += 1;
    return inflightAccess;
  }

  if (inflightAccess && inflightAccess.version !== version) {
    inflightAccess.controller?.abort();
    inflightAccess = null;
  }

  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const entry: InflightAccess = {
    version,
    accountId,
    controller,
    consumers: 1,
    promise: Promise.resolve(null),
  };

  entry.promise = api
    .request<{ id: string; roles: string[] }>(
      "/api/auth/me",
      controller ? { signal: controller.signal } : undefined,
    )
    .then((me): AccessSnapshot | null => {
      if (controller?.signal.aborted || version !== api.getVersion()) return null;
      if (
        !me ||
        me.id !== accountId ||
        !Array.isArray(me.roles) ||
        !me.roles.every((role) => typeof role === "string")
      ) {
        throw new Error("Invalid authenticated roles response.");
      }
      const next: AccessSnapshot = {
        version,
        accountId,
        authorized: hasSystemAdminRole(me.roles),
        error: "",
      };
      cachedAccess = next;
      return next;
    })
    .catch((cause): AccessSnapshot | null => {
      if (controller?.signal.aborted || isAbortError(cause) || version !== api.getVersion()) {
        return null;
      }
      const status =
        typeof cause === "object" && cause !== null && "status" in cause
          ? Number((cause as { status?: unknown }).status)
          : 0;
      const isPermanentDenial = status === 401 || status === 403;
      const fallbackError = "Không thể kiểm tra quyền quản trị hệ thống. Vui lòng thử lại.";
      const safeError =
        typeof sanitizeUiError === "function"
          ? sanitizeUiError(cause, fallbackError)
          : cause instanceof Error && cause.message.trim()
            ? cause.message
            : fallbackError;
      const next: AccessSnapshot = {
        version,
        accountId,
        authorized: false,
        error: safeError,
        transient: !isPermanentDenial,
      };
      if (isPermanentDenial) {
        cachedAccess = next;
      }
      return next;
    })
    .finally(() => {
      if (inflightAccess === entry) {
        inflightAccess = null;
      }
    });

  inflightAccess = entry;
  return entry;
}

export function hasSystemAdminRole(roles: unknown): boolean {
  return (
    Array.isArray(roles) &&
    (roles.includes("ADMIN") || roles.includes("ROLE_ADMIN"))
  );
}

export function useSystemAdminAccess() {
  const version = useSyncExternalStore(subscribe, snapshot, () => -1);
  const [attemptState, setAttemptState] = useState({ version, count: 0 });
  const attempt = attemptState.version === version ? attemptState.count : 0;
  const [result, setResult] = useState({
    version: -1,
    attempt: -1,
    authorized: false,
    error: "",
  });

  const session = api.getSession();
  const cachedMatch =
    session &&
    cachedAccess &&
    cachedAccess.version === version &&
    cachedAccess.accountId === session.accountId
      ? cachedAccess
      : null;

  useEffect(() => {
    const currentSession = api.getSession();
    if (!currentSession) {
      if (inflightAccess) {
        inflightAccess.controller?.abort();
        inflightAccess = null;
      }
      cachedAccess = null;
      return;
    }

    const accountId = currentSession.accountId;
    if (
      cachedAccess &&
      cachedAccess.version === version &&
      cachedAccess.accountId === accountId
    ) {
      return;
    }

    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleTimer = typeof setTimeout === "function" ? setTimeout : null;
    const cancelTimer = typeof clearTimeout === "function" ? clearTimeout : null;
    const entry = getOrStartAccessRequest(version, accountId);

    void entry.promise.then((resolved) => {
      if (!active || !resolved || version !== api.getVersion()) return;
      setResult({
        version,
        attempt,
        authorized: resolved.authorized,
        error: resolved.error,
      });
      if (
        scheduleTimer &&
        resolved.error &&
        resolved.transient &&
        attempt < TRANSIENT_RETRY_DELAYS_MS.length
      ) {
        retryTimer = scheduleTimer(() => {
          retryTimer = null;
          if (active && version === api.getVersion() && api.getSession()?.accountId === accountId) {
            setAttemptState((prev) => ({
              version,
              count: (prev.version === version ? prev.count : 0) + 1,
            }));
          }
        }, TRANSIENT_RETRY_DELAYS_MS[attempt]);
      }
    });

    return () => {
      active = false;
      if (retryTimer !== null && cancelTimer) {
        cancelTimer(retryTimer);
        retryTimer = null;
      }
      entry.consumers = Math.max(0, entry.consumers - 1);
      if (entry.consumers === 0) {
        if (inflightAccess === entry) {
          inflightAccess = null;
        }
        entry.controller?.abort();
      }
    };
  }, [version, attempt]);

  const settled = Boolean(cachedMatch) || (result.version === version && result.attempt === attempt);
  const authorized = cachedMatch ? cachedMatch.authorized : settled && result.authorized;
  const error = cachedMatch ? cachedMatch.error : settled ? result.error : "";

  return {
    version,
    authorized,
    loading: !!session && !settled,
    error,
    retry: () => {
      if (cachedAccess && cachedAccess.version === version) {
        cachedAccess = null;
      }
      setAttemptState((prev) => ({
        version,
        count: (prev.version === version ? prev.count : 0) + 1,
      }));
    },
  };
}
