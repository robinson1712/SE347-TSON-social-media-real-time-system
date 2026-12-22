/* API contract · event and place validation · check stream and storage inputs before rendering. */

export type ChatbotHistoryEntry = { role: "user" | "assistant"; text: string };
export type ChatbotLocation = { latitude: number; longitude: number };
export type ChatbotRequest = {
  message: string; history: ChatbotHistoryEntry[]; location?: ChatbotLocation; locationDenied?: boolean;
};

type Area = { id: string; name: string };
type Attribute = { attributeId: string; name: string; averageScore: number };
type Usage = { promptTokens: number; completionTokens: number; totalTokens: number };

export type ChatbotPlace = {
  placeId: string;
  name: string;
  link: string;
  rating: number | null;
  reviewCount: number;
  categoryId: string | null;
  address: string | null;
  area: Area | null;
  priceLevel: string | null;
  attributes: Attribute[];
  distanceMeters?: number;
};

// Why the browser gave no position. Raised by the client, never sent by the server.
export type LocationIssue = "denied" | "timeout" | "unsupported";

export type ChatbotEvent =
  | { type: "status"; message: string }
  | { type: "location_required" }
  | { type: "location_failed"; issue: LocationIssue }
  | { type: "places" | "comparison"; places: ChatbotPlace[] }
  | { type: "delta"; text: string }
  | { type: "done"; usage: Usage }
  | { type: "error"; code: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isRating(value: unknown): value is number {
  return typeof value === "number" && value >= 0 && value <= 5;
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

// Matches "/places/cafe". Skips "/places/cafe/reviews".
const PLACE_HREF = /^\/places\/([^/?#\s]+)$/;
// Matches a decoded slash, backslash, whitespace or control character. Skips "cafe-1".
const UNSAFE_DECODED_ID_CHARACTER = /[/\\\s\p{Cc}]/u;

export function isPlaceHref(href: string): boolean {
  const match = PLACE_HREF.exec(href);
  if (!match || match[0] !== href) return false;
  try {
    // Decoded dot segments and separators can change the destination during navigation.
    const id = decodeURIComponent(match[1]);
    return !UNSAFE_DECODED_ID_CHARACTER.test(id) && id !== "." && id !== "..";
  } catch {
    return false;
  }
}

function isArea(value: unknown): value is Area {
  return isRecord(value) && typeof value.id === "string" && typeof value.name === "string";
}

function isAttribute(value: unknown): value is Attribute {
  return isRecord(value) && typeof value.attributeId === "string" && typeof value.name === "string" &&
    isRating(value.averageScore);
}

function parsePlace(value: unknown): ChatbotPlace | null {
  if (!isRecord(value)) return null;
  const { placeId, name, link, rating, reviewCount, categoryId = null, address = null, area = null,
    priceLevel = null, attributes, distanceMeters } = value;
  if (typeof placeId !== "string" || typeof name !== "string" || typeof link !== "string" ||
      link !== `/places/${placeId}` || !isPlaceHref(link) || (rating !== null && !isRating(rating)) ||
      !isCount(reviewCount) || !isNullableString(categoryId) || !isNullableString(address) ||
      (area !== null && !isArea(area)) || !isNullableString(priceLevel) ||
      (distanceMeters !== undefined && !isCount(distanceMeters)) ||
      !Array.isArray(attributes) || !attributes.every(isAttribute)) {
    return null;
  }
  return {
    placeId, name, link, rating, reviewCount, categoryId, address, area, priceLevel, attributes,
    ...(distanceMeters === undefined ? {} : { distanceMeters }),
  };
}

export function parseChatbotPlaces(value: unknown): ChatbotPlace[] | null {
  if (!Array.isArray(value)) return null;
  const places: ChatbotPlace[] = [];
  for (const row of value) {
    const place = parsePlace(row);
    if (!place) return null;
    places.push(place);
  }
  return places;
}

export function isCoordinate(value: unknown, limit: number): value is number {
  return typeof value === "number" && Math.abs(value) <= limit;
}

export function parseChatbotEvent(type: string, value: unknown): ChatbotEvent | null {
  if (!isRecord(value)) return null;
  switch (type) {
    case "status": return typeof value.message === "string" ? { type, message: value.message } : null;
    case "location_required": return Object.keys(value).length === 0 ? { type } : null;
    case "delta": return typeof value.text === "string" ? { type, text: value.text } : null;
    case "error": return typeof value.code === "string" && value.code ? { type, code: value.code } : null;
    case "places":
    case "comparison": {
      const places = parseChatbotPlaces(value.places);
      return places ? { type, places } : null;
    }
    case "done": {
      if (!isRecord(value.usage)) return null;
      const { promptTokens, completionTokens, totalTokens } = value.usage;
      return isCount(promptTokens) && isCount(completionTokens) && isCount(totalTokens)
        ? { type, usage: { promptTokens, completionTokens, totalTokens } } : null;
    }
    default: return null;
  }
}

export function mergePlaces(current: ChatbotPlace[], incoming: ChatbotPlace[]): ChatbotPlace[] {
  const places = new Map(current.map(place => [place.placeId, place]));
  for (const place of incoming) {
    const distanceMeters = place.distanceMeters ?? places.get(place.placeId)?.distanceMeters;
    places.set(place.placeId, distanceMeters === undefined ? place : { ...place, distanceMeters });
  }
  return [...places.values()].sort((a, b) =>
    (a.distanceMeters ?? Number.MAX_SAFE_INTEGER) - (b.distanceMeters ?? Number.MAX_SAFE_INTEGER),
  );
}
