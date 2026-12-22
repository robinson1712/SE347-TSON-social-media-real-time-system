/** Per-region load state kept by the social provider. A missing key means "not requested yet". */
export type LoadRegion = "feed" | "notifications" | "friends" | "requests" | "suggestions" | "conversations";
export type LoadState = { loaded: boolean; failed: boolean; retrying: boolean };
export type LoadStates = Record<string, LoadState>;
export type RegionStatus = "loading" | "error" | "ready";

/**
 * "ready" means loaded successfully (an empty list is then truly empty). Without any
 * load map (legacy callers and mocks) the screens keep their previous behaviour.
 */
export function regionStatus(states: LoadStates | undefined, key: string): RegionStatus {
  if (!states) return "ready";
  const state = states[key];
  if (!state) return "loading";
  if (state.failed) return "error";
  return state.loaded ? "ready" : "loading";
}
