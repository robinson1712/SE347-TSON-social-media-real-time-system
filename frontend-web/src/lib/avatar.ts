import { assetUrl } from "./adapters.ts";

const AVATAR_PALETTES: readonly string[] = [
  "#2f2b26", // smoked bronze
  "#262933", // charcoal slate
  "#25303b", // deep steel blue
  "#342d2b", // espresso umber
  "#2b2a33", // obsidian graphite
  "#3a3228", // warm taupe charcoal
];

function hashSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function extractMonogramInitials(name?: string): string {
  const tokens = (name ?? "").trim().match(/[\p{L}\p{N}]+/gu) ?? [];
  if (!tokens.length) return "VS";
  if (tokens.length === 1) {
    return Array.from(tokens[0] ?? "").slice(0, 2).join("").toLocaleUpperCase("vi") || "VS";
  }
  const first = Array.from(tokens[0] ?? "")[0] ?? "";
  const last = Array.from(tokens[tokens.length - 1] ?? "")[0] ?? "";
  const initials = `${first}${last}`.toLocaleUpperCase("vi");
  return initials || "VS";
}

export function monogramAvatarDataUrl(name?: string): string {
  const trimmed = (name ?? "").trim();
  const initials = extractMonogramInitials(trimmed);
  const bg = AVATAR_PALETTES[hashSeed(trimmed || initials) % AVATAR_PALETTES.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="${bg}"/><text x="50%" y="52%" dominant-baseline="central" text-anchor="middle" fill="#ffffff" font-family="Be Vietnam Pro, system-ui, sans-serif" font-size="24" font-weight="600" letter-spacing="-0.01em">${initials}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function isPlaceholderAvatar(value?: string): boolean {
  const trimmed = value?.trim();
  if (!trimmed) return true;
  return (
    trimmed.includes("share_avatar_circle.png") ||
    trimmed.startsWith("http://fixture/") ||
    /\/media\/avatar\.png(?:$|[?#])/i.test(trimmed)
  );
}

export function resolveAvatarSrc(avatar?: string, name?: string): string {
  if (isPlaceholderAvatar(avatar)) return monogramAvatarDataUrl(name);
  const resolved = assetUrl(avatar);
  return isPlaceholderAvatar(resolved) ? monogramAvatarDataUrl(name) : resolved;
}
