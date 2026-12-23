export const PROPOSAL_CATEGORIES = [
  { id: "cafe", label: "Café" },
  { id: "restaurant-food", label: "Restaurant/Food" },
  { id: "fashion-store", label: "Fashion Store" },
] as const;

export type ProposalCategoryId = (typeof PROPOSAL_CATEGORIES)[number]["id"];
export type ProposalStatus = "PENDING" | "APPROVED" | "REJECTED";

export type ProposalView = {
  id: string;
  status: ProposalStatus;
  name: string;
  primaryCategoryId: string;
  secondaryCategoryIds?: string[];
  imageIds: string[];
  address?: string;
  latitude?: number;
  longitude?: number;
  createdAt: string;
  placeId?: string;
  rejectionReason?: string;
};

export type CreateProposalBody = {
  name: string;
  primaryCategoryId: string;
  imageIds: string[];
  secondaryCategoryIds?: string[];
  address?: string;
  latitude?: number;
  longitude?: number;
};

export type ApproveProposalBody = {
  decision: "APPROVE";
  location: {
    address: string;
    latitude: number;
    longitude: number;
  };
  areaId?: string;
  priceLevel?: string;
};

export type ProposalMediaMetadata = {
  id: string;
  url: string;
  contentType?: string;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonBlankString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isUniqueNonBlankStrings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isNonBlankString) && new Set(value).size === value.length;
}

export function isValidCoordinatePair(latitude: unknown, longitude: unknown): boolean {
  return (
    typeof latitude === "number" &&
    typeof longitude === "number" &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180
  );
}

const UNICODE_LETTER_RE = /\p{L}/gu;
const REPEATED_CHAR_RUN_RE = /([\p{L}\p{P}\p{S}])\1{3,}/u;
const REPEATED_CYCLE_RE = /^(.{1,3})\1{2,}$/iu;
const UNICODE_VOWEL_RE = /[aeiouyàáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹ]/iu;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const ALLOWED_ADDRESS_CHAR_RE = /[\p{L}\p{N},./\-()'&+#°]/u;
const KEYBOARD_SMASH_SUBSTRINGS = [
  "asdf",
  "sdfg",
  "dfgh",
  "fghj",
  "ghjk",
  "hjkl",
  "qwer",
  "wert",
  "erty",
  "rtyu",
  "tyui",
  "yuio",
  "uiop",
  "zxcv",
  "xcvb",
  "cvbn",
  "vbnm",
  "qazw",
  "wsxe",
  "edcr",
  "rfvt",
  "tgby",
  "yhnu",
  "ujmi",
  "ikol",
];

function looksLikeGibberishToken(token: string): boolean {
  const cleaned = token.toLowerCase().replace(/[^a-z\p{L}]/gu, "");
  if (!cleaned) return false;
  if (REPEATED_CYCLE_RE.test(cleaned)) return true;
  if (cleaned.length >= 4 && KEYBOARD_SMASH_SUBSTRINGS.some(seq => cleaned.includes(seq))) {
    return true;
  }
  if (cleaned.length >= 5 && /^[a-z]+$/.test(cleaned) && !UNICODE_VOWEL_RE.test(cleaned)) {
    return true;
  }
  return false;
}

export function isPlausibleProposalAddress(raw: string): boolean {
  if (typeof raw !== "string") return false;
  const trimmed = raw.normalize("NFC").trim();
  if (trimmed.length < 5 || trimmed.length > 255) return false;
  if (CONTROL_CHAR_RE.test(trimmed)) return false;

  const letters = trimmed.match(UNICODE_LETTER_RE) ?? [];
  if (letters.length < 2) return false;

  if (REPEATED_CHAR_RUN_RE.test(trimmed.toLowerCase())) return false;

  const distinctLetters = new Set(letters.map(ch => ch.toLowerCase()));
  if (letters.length >= 4 && distinctLetters.size < 2) return false;

  const nonSpaceChars = [...trimmed].filter(ch => !/\s/.test(ch));
  const allowedCount = nonSpaceChars.filter(ch => ALLOWED_ADDRESS_CHAR_RE.test(ch)).length;
  if (nonSpaceChars.length > 0 && allowedCount / nonSpaceChars.length < 0.7) return false;

  const compact = trimmed.replace(/\s+/g, "");
  if (REPEATED_CYCLE_RE.test(compact)) return false;

  const tokens = trimmed.split(/[\s,]+/).filter(Boolean);
  const hasDigits = /\d/.test(trimmed);
  if (!hasDigits && tokens.length > 0 && tokens.every(looksLikeGibberishToken)) {
    return false;
  }

  return true;
}

export function validateProposalAddress(
  raw: string,
  locale: "vi" | "en" = "vi",
): string | null {
  const trimmed = typeof raw === "string" ? raw.normalize("NFC").trim() : "";
  if (!trimmed) return null;
  if (trimmed.length < 5) {
    return locale === "en"
      ? "Enter a complete street address (at least 5 characters)."
      : "Vui lòng nhập địa chỉ cụ thể (tối thiểu 5 ký tự).";
  }
  if (!isPlausibleProposalAddress(trimmed)) {
    return locale === "en"
      ? "Address looks invalid. Enter a real street address (e.g. 18B Nguyen Thi Minh Khai, District 1)."
      : "Địa chỉ không hợp lệ. Vui lòng nhập địa chỉ có thật (ví dụ: 18B Nguyễn Thị Minh Khai, Quận 1).";
  }
  return null;
}

export function parseProposalView(value: unknown): ProposalView | null {
  if (!isPlainObject(value)) return null;
  const {
    id,
    status,
    name,
    primaryCategoryId,
    secondaryCategoryIds,
    imageIds,
    address,
    latitude,
    longitude,
    createdAt,
    placeId,
    rejectionReason,
  } = value;

  if (!isNonBlankString(id) || !isNonBlankString(name) || !isNonBlankString(primaryCategoryId) || !isNonBlankString(createdAt)) {
    return null;
  }
  if (status !== "PENDING" && status !== "APPROVED" && status !== "REJECTED") {
    return null;
  }
  if (!isUniqueNonBlankStrings(imageIds) || imageIds.length < 1 || imageIds.length > 20) {
    return null;
  }
  if (secondaryCategoryIds !== undefined) {
    if (!isUniqueNonBlankStrings(secondaryCategoryIds) || secondaryCategoryIds.includes(primaryCategoryId)) {
      return null;
    }
  }
  if (address !== undefined && !isNonBlankString(address)) {
    return null;
  }

  const hasLat = latitude !== undefined;
  const hasLon = longitude !== undefined;
  if (hasLat !== hasLon) return null;
  if (hasLat && !isValidCoordinatePair(latitude, longitude)) return null;
  if (address === undefined && !hasLat) return null;

  if (status === "PENDING") {
    if (placeId !== undefined) return null;
  } else if (status === "APPROVED") {
    if (!isNonBlankString(placeId) || address === undefined || !hasLat) return null;
  } else {
    if (placeId !== undefined) return null;
    if (rejectionReason !== undefined && typeof rejectionReason !== "string") return null;
  }

  if (rejectionReason !== undefined && typeof rejectionReason !== "string") {
    return null;
  }

  const parsed: ProposalView = {
    id,
    status,
    name,
    primaryCategoryId,
    imageIds: [...imageIds],
    createdAt,
  };
  if (secondaryCategoryIds !== undefined) parsed.secondaryCategoryIds = [...secondaryCategoryIds];
  if (address !== undefined) parsed.address = address;
  if (hasLat) {
    parsed.latitude = latitude as number;
    parsed.longitude = longitude as number;
  }
  if (placeId !== undefined) parsed.placeId = placeId as string;
  if (rejectionReason !== undefined) parsed.rejectionReason = rejectionReason;
  return parsed;
}

export function parseProposalList(value: unknown): ProposalView[] | null {
  const rawItems = Array.isArray(value)
    ? value
    : isPlainObject(value) && Array.isArray(value.content)
      ? value.content
      : null;
  if (!rawItems) return null;
  const parsed: ProposalView[] = [];
  for (const item of rawItems) {
    const view = parseProposalView(item);
    if (!view) return null;
    parsed.push(view);
  }
  return parsed;
}

function sameStringSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const sortedA = [...a].sort();
  const sortedB = [...b].sort();
  return sortedA.every((value, index) => value === sortedB[index]);
}

export function matchesCreatedProposal(proposal: ProposalView, body: CreateProposalBody): boolean {
  if (proposal.status !== "PENDING" || proposal.placeId !== undefined) return false;
  if (proposal.name !== body.name.trim() || proposal.primaryCategoryId !== body.primaryCategoryId) return false;
  if (!sameStringSet(proposal.imageIds, body.imageIds)) {
    return false;
  }
  if (body.secondaryCategoryIds !== undefined) {
    if (!proposal.secondaryCategoryIds || !sameStringSet(proposal.secondaryCategoryIds, body.secondaryCategoryIds)) {
      return false;
    }
  } else if (proposal.secondaryCategoryIds !== undefined && proposal.secondaryCategoryIds.length > 0) {
    return false;
  }
  const expectedAddress = body.address !== undefined ? body.address.normalize("NFC").trim() : undefined;
  const actualAddress = proposal.address !== undefined ? proposal.address.normalize("NFC") : undefined;
  if (actualAddress !== expectedAddress) return false;

  const bodyHasCoords = body.latitude !== undefined || body.longitude !== undefined;
  const proposalHasCoords = proposal.latitude !== undefined || proposal.longitude !== undefined;
  if (bodyHasCoords !== proposalHasCoords) return false;
  if (bodyHasCoords) {
    if (!isValidCoordinatePair(body.latitude, body.longitude) || !isValidCoordinatePair(proposal.latitude, proposal.longitude)) {
      return false;
    }
    if (proposal.latitude !== body.latitude || proposal.longitude !== body.longitude) return false;
  }
  return true;
}

export function parseMediaMetadata(value: unknown, expectedId: string): ProposalMediaMetadata | null {
  if (!isPlainObject(value)) return null;
  const { id, url, contentType } = value;
  if (!isNonBlankString(id) || id !== expectedId || !isNonBlankString(url)) return null;
  if (!url.startsWith("/api/media/") && !/^https?:\/\//.test(url)) return null;
  if (contentType !== undefined && typeof contentType !== "string") return null;
  return contentType !== undefined ? { id, url, contentType } : { id, url };
}

export function parseUploadResponse(value: unknown): { id: string; url: string } | null {
  if (!isPlainObject(value)) return null;
  const { id, url } = value;
  if (!isNonBlankString(id) || !isNonBlankString(url)) return null;
  return { id, url };
}
