import type {
  GeoPoint,
  GeocodeOutcome,
  PlaceSuggestion,
} from "./google-maps-loader.ts";
import { isValidGeoPoint, normalizeCoordinate } from "./leaflet-map.ts";

export const VIETNAM_BBOX = {
  minLon: 102.1,
  minLat: 8.1,
  maxLon: 109.5,
  maxLat: 23.4,
} as const;

export const HCMC_GEOCODE_BIAS = {
  lat: 10.7769,
  lon: 106.7009,
} as const;

export type GeocodedCandidate = {
  placeId: string;
  description: string;
  mainText: string;
  secondaryText: string;
  street?: string;
  houseNumber?: string;
  district?: string;
  city?: string;
  state?: string;
  point: GeoPoint;
};

export type GeocodeProxyResponse = {
  status: "OK" | "ZERO_RESULTS";
  items: GeocodedCandidate[];
};

export type PhotonFeatureProperties = {
  osm_type?: unknown;
  osm_id?: unknown;
  name?: unknown;
  housenumber?: unknown;
  street?: unknown;
  suburb?: unknown;
  district?: unknown;
  county?: unknown;
  city?: unknown;
  state?: unknown;
  country?: unknown;
  countrycode?: unknown;
};

export type PhotonFeature = {
  geometry?: {
    coordinates?: unknown;
  };
  properties?: PhotonFeatureProperties;
};

export type PhotonPayload = {
  features?: unknown;
};

export type ParsedQueryAddress = {
  houseNumber: string | null;
  hasRoadPrefix: boolean;
  streetPhrase: string;
  streetTokens: string[];
  areaTokens: string[];
  requestedDistrict: string | null;
  requestedProvince: string | null;
};

export type CandidateMatchKind = "exact" | "street_only" | "partial_token" | "mismatch";

const ROAD_PREFIX_RE = /^(?:duong|d|pho|hem|ngo|kiet|so|cong\s+truong|street|st|road|rd|avenue|ave|lane|ln)\s+/;
// Only split comma-less suffixes on unambiguous admin keywords:
// - Diacritic-preserving Vietnamese admin words ("quận", "phường", "huyện", "thị xã", "thị trấn", "thành phố", "tỉnh" except "tỉnh lộ")
//   so street words like "Quán", "Phương"/"Phượng", "Huyền", "Tình" are NEVER misread as admin prefixes.
// - Unambiguous ASCII/abbreviated suffixes ("quan 5", "q.5", "q5", "p.4", "tp.hcm", "tphcm", "tp ...").
const TRAILING_ADMIN_SPLIT_NFC_RE =
  /\s+(?:(?:quận|phường|huyện|thị\s+xã|thị\s+trấn|thành\s+phố)\s+.+|tỉnh\s+(?!lộ(?:\s|$)).+|(?:quan|phuong|q|p)\s*\.?\s*\d+\b.*|(?:thanh\s+pho|tp\.?|tx\.?)\s+.+|(?:tphcm|tp\.?\s*hcm))$/i;

const GENERIC_AREA_TOKENS = new Set([
  "quan", "q", "phuong", "p", "thanh", "pho", "tp", "tphcm", "hcm", "viet", "nam", "vn", "district", "ward", "city", "tinh", "huyen", "thi", "xa", "tx",
]);

const COUNTRY_ONLY_SEGMENTS = new Set(["viet nam", "vietnam", "vn"]);
const POSTAL_CODE_RE = /^\d{4,6}$/;
const WARD_PREFIX_RE = /^(?:phuong|p\s*\d+|p\s+|xa\s+|thi\s+tran\s+|ward\s+)/;

const DISTINCTIVE_TOKEN_STOPWORDS = new Set([
  "duong", "pho", "hem", "ngo", "kiet", "so", "cong", "xa", "phuong", "quan", "huyen", "tinh",
  "thanh", "viet", "nam", "khong", "co", "that", "gia", "moi", "truong", "nha", "khu", "cho",
  "street", "road", "avenue", "lane", "ward", "district", "city",
]);

// Canonical Vietnam province/city aliases (sorted longest-first at lookup time).
const PROVINCE_ALIASES: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["ho-chi-minh", ["thanh pho ho chi minh", "ho chi minh city", "tp ho chi minh", "ho chi minh", "tphcm", "tp hcm", "hcm", "sai gon", "saigon"]],
  ["ha-noi", ["thanh pho ha noi", "tp ha noi", "ha noi", "hanoi"]],
  ["hue", ["thanh pho hue", "thua thien hue", "tp hue", "hue"]],
  ["da-nang", ["thanh pho da nang", "tp da nang", "da nang", "danang"]],
  ["can-tho", ["thanh pho can tho", "tp can tho", "can tho"]],
  ["hai-phong", ["thanh pho hai phong", "tp hai phong", "hai phong", "haiphong"]],
  ["dong-nai", ["thanh pho dong nai", "tinh dong nai", "dong nai", "bien hoa"]],
  ["binh-duong", ["tinh binh duong", "binh duong", "thu dau mot", "di an", "thuan an"]],
  ["lam-dong", ["tinh lam dong", "lam dong", "da lat", "dalat", "bao loc"]],
  ["khanh-hoa", ["tinh khanh hoa", "khanh hoa", "nha trang", "cam ranh"]],
  ["ba-ria-vung-tau", ["ba ria vung tau", "vung tau", "ba ria"]],
  ["quang-nam", ["quang nam", "hoi an", "tam ky"]],
  ["quang-ninh", ["quang ninh", "ha long", "halong"]],
  ["kien-giang", ["kien giang", "phu quoc", "rach gia"]],
  ["an-giang", ["an giang", "long xuyen", "chau doc"]],
  ["bac-giang", ["bac giang"]],
  ["bac-kan", ["bac kan"]],
  ["bac-lieu", ["bac lieu"]],
  ["bac-ninh", ["bac ninh"]],
  ["ben-tre", ["ben tre"]],
  ["binh-dinh", ["binh dinh", "quy nhon"]],
  ["binh-phuoc", ["binh phuoc"]],
  ["binh-thuan", ["binh thuan", "phan thiet", "mui ne"]],
  ["ca-mau", ["ca mau"]],
  ["cao-bang", ["cao bang"]],
  ["dak-lak", ["dak lak", "buon ma thuot"]],
  ["dak-nong", ["dak nong"]],
  ["dien-bien", ["dien bien phu", "dien bien"]],
  ["dong-thap", ["dong thap", "cao lanh"]],
  ["gia-lai", ["gia lai", "pleiku"]],
  ["ha-giang", ["ha giang"]],
  ["ha-nam", ["ha nam"]],
  ["ha-tinh", ["ha tinh"]],
  ["hai-duong", ["hai duong"]],
  ["hau-giang", ["hau giang"]],
  ["hoa-binh", ["hoa binh"]],
  ["hung-yen", ["hung yen"]],
  ["kon-tum", ["kon tum"]],
  ["lai-chau", ["lai chau"]],
  ["lang-son", ["lang son"]],
  ["lao-cai", ["lao cai", "sa pa", "sapa"]],
  ["long-an", ["long an", "tan an"]],
  ["nam-dinh", ["nam dinh"]],
  ["nghe-an", ["nghe an", "thanh pho vinh", "tp vinh"]],
  ["ninh-binh", ["ninh binh"]],
  ["ninh-thuan", ["ninh thuan", "phan rang"]],
  ["phu-tho", ["phu tho", "viet tri"]],
  ["phu-yen", ["phu yen", "tuy hoa"]],
  ["quang-binh", ["quang binh", "dong hoi"]],
  ["quang-ngai", ["quang ngai"]],
  ["quang-tri", ["quang tri", "dong ha"]],
  ["soc-trang", ["soc trang"]],
  ["son-la", ["son la"]],
  ["tay-ninh", ["tay ninh"]],
  ["thai-binh", ["thai binh"]],
  ["thai-nguyen", ["thai nguyen"]],
  ["thanh-hoa", ["thanh hoa"]],
  ["tien-giang", ["tien giang", "my tho"]],
  ["tra-vinh", ["tra vinh"]],
  ["tuyen-quang", ["tuyen quang"]],
  ["vinh-long", ["vinh long"]],
  ["vinh-phuc", ["vinh phuc"]],
  ["yen-bai", ["yen bai"]],
];

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.normalize("NFC").trim() : "";
}

function foldForCompare(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    // Handle both Vietnamese Đ/đ (U+0110/U+0111) and Icelandic Eth Ð/ð (U+00D0/U+00F0) sometimes used in OSM Vietnam data.
    .replace(/[đĐðÐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsWholePhrase(haystack: string, needle: string): boolean {
  if (!haystack || !needle) return false;
  return new RegExp(`(?:^|\\s)${escapeRegExp(needle)}(?:$|\\s)`).test(haystack);
}

export function detectVietnamProvince(text: string): string | null {
  const folded = foldForCompare(text);
  if (!folded) return null;
  // Prefer the rightmost province match (Vietnamese addresses place province last), breaking ties by longest alias.
  let bestCanonical: string | null = null;
  let bestEnd = -1;
  let bestLen = -1;
  for (const [canonical, aliases] of PROVINCE_ALIASES) {
    for (const alias of aliases) {
      const re = new RegExp(`(?:^|\\s)(${escapeRegExp(alias)})(?=$|\\s)`, "g");
      let match = re.exec(folded);
      while (match) {
        const start = match.index + (match[0].length - match[1].length);
        const end = start + match[1].length;
        if (end > bestEnd || (end === bestEnd && match[1].length > bestLen)) {
          bestCanonical = canonical;
          bestEnd = end;
          bestLen = match[1].length;
        }
        match = re.exec(folded);
      }
    }
  }
  return bestCanonical;
}

export function detectCandidateProvince(candidate: GeocodedCandidate): string | null {
  // Check structured city/state fields ONLY (never shop/POI name like "Bánh mì Hà Nội").
  const fromCity = detectVietnamProvince(candidate.city ?? "");
  if (fromCity) return fromCity;
  const fromState = detectVietnamProvince(candidate.state ?? "");
  if (fromState) return fromState;
  if (!candidate.city && !candidate.state) {
    return detectVietnamProvince(candidate.district ?? "");
  }
  return null;
}

const ADMIN_WRAPPER_PHRASE_RE =
  /(?:^|\s)(?:thanh\s+pho|tp|tinh|thi\s+xa|tx|city|province)(?=$|\s)/g;

function stripProvinceAliases(foldedText: string): string {
  let work = foldedText;
  for (const [, aliases] of PROVINCE_ALIASES) {
    for (const alias of aliases) {
      work = work
        .replace(new RegExp(`(?:^|\\s)${escapeRegExp(alias)}(?=$|\\s)`, "g"), " ")
        .replace(/\s+/g, " ")
        .trim();
    }
  }
  return work
    .replace(ADMIN_WRAPPER_PHRASE_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripStreetPrefixes(foldedHead: string): {
  houseNumber: string | null;
  hasRoadPrefix: boolean;
  streetPhrase: string;
} {
  let houseNumber: string | null = null;
  let hasRoadPrefix = false;
  let streetWork = foldedHead;

  // Require remaining street text after house number so numbered roads like "3/2, Quận 10" are not parsed as empty streets.
  const leadingNum = streetWork.match(
    /^(?:(so|hem|ngo|kiet)\s+)?(\d+[a-z]?(?:\/\d+[a-z]?)*)\s+(.+)$/,
  );
  if (leadingNum) {
    if (leadingNum[1] && leadingNum[1] !== "so") {
      hasRoadPrefix = true;
    }
    houseNumber = leadingNum[2];
    streetWork = leadingNum[3].trim();
  }

  // Strip generic road prefixes like "duong", "d" (from "Đ."), "pho", "hem", "cong truong".
  let previous = "";
  while (streetWork && streetWork !== previous) {
    previous = streetWork;
    const stripped = streetWork.replace(ROAD_PREFIX_RE, "").trim();
    if (stripped !== streetWork) {
      hasRoadPrefix = true;
      streetWork = stripped;
    }
  }

  return { houseNumber, hasRoadPrefix, streetPhrase: streetWork };
}

function hasValidStreetHead(foldedHead: string): boolean {
  const { hasRoadPrefix, streetPhrase } = stripStreetPrefixes(foldedHead);
  if (!streetPhrase) return false;
  if (/^(?:duong|d|pho|hem|ngo|kiet|so|street|st|road|rd|avenue|ave|lane|ln)$/.test(streetPhrase)) {
    return false;
  }
  if (!hasRoadPrefix && /^\d+[a-z]?$/.test(streetPhrase)) {
    return false;
  }
  return true;
}

function extractRequestedProvince(
  trailingAreaFolded: string[],
  hasExplicitCommas: boolean,
): string | null {
  // Scan right-to-left (provinces appear at the end of Vietnamese addresses) and ignore ward segments like
  // "Phường Bình Thuận" or "Phường Nguyễn Thái Bình" so wards named after provinces never hijack province detection.
  for (let i = trailingAreaFolded.length - 1; i >= 0; i--) {
    let segment = trailingAreaFolded[i].trim();
    if (!segment || COUNTRY_ONLY_SEGMENTS.has(segment) || POSTAL_CODE_RE.test(segment)) continue;
    if (WARD_PREFIX_RE.test(segment)) {
      if (hasExplicitCommas) continue;
      // For comma-less suffixes like "phuong binh thuan quan 7" or "phuong 4 quan 5 tp hcm",
      // strip the leading ward name up to the district/city keyword before checking for province.
      const afterWard = segment.match(
        /\b(?:quan|q\s*\d|huyen|thi\s+xa|tx|thanh\s+pho|tp|tphcm|tinh)\b.+$/,
      );
      if (!afterWard) continue;
      segment = afterWard[0];
    }
    const province = detectVietnamProvince(segment);
    if (province) return province;
  }
  return null;
}

function extractRequestedDistrict(trailingAreaFolded: string[]): string | null {
  let fallbackSegment: string | null = null;

  for (const rawSegment of trailingAreaFolded) {
    const segment = rawSegment.trim();
    if (!segment || COUNTRY_ONLY_SEGMENTS.has(segment) || POSTAL_CODE_RE.test(segment)) continue;

    // 1. Explicit numbered district anywhere in the segment: "quan 1", "q 5", "q10", "district 1".
    const numberedMatch = segment.match(/(?:^|\s)(?:quan|district|q)\s*(\d+)\b/);
    if (numberedMatch) {
      return `quan ${numberedMatch[1]}`;
    }

    // 2. Explicit named district/county/town prefix: "quan binh thanh", "q binh thanh", "h binh chanh", "thi xa ...".
    const namedAdminMatch = segment.match(
      /(?:^|\s)(?:quan|q|huyen|h|thi\s+xa|tx)\s+([a-z0-9 ]+)$/,
    );
    if (namedAdminMatch) {
      const cleaned = stripProvinceAliases(namedAdminMatch[1]).trim();
      if (cleaned) return cleaned;
    }

    const subCityMatch = segment.match(/^(?:thanh\s+pho|tp)\s+([a-z0-9 ]+)$/);
    if (subCityMatch && !detectVietnamProvince(segment)) {
      const cleaned = stripProvinceAliases(subCityMatch[1]).trim();
      if (cleaned) return cleaned;
    }

    // 3. Skip pure province segments (e.g. "tp hcm", "ha noi", "hue", "da nang", "tp nha trang").
    if (detectVietnamProvince(segment) && !stripProvinceAliases(segment)) {
      continue;
    }

    // 4. Prefer non-ward bare district segments (e.g. "binh thanh", "thu duc", "hoan kiem", "go vap").
    if (!WARD_PREFIX_RE.test(segment)) {
      const cleaned = stripProvinceAliases(segment).trim();
      if (cleaned && !COUNTRY_ONLY_SEGMENTS.has(cleaned) && !POSTAL_CODE_RE.test(cleaned)) {
        fallbackSegment = cleaned;
      }
    }
  }

  return fallbackSegment;
}

export function extractAddressParts(query: string): ParsedQueryAddress {
  const normalized = cleanText(query);
  const segments = normalized
    .split(",")
    .map(part => part.trim())
    .filter(Boolean);
  const hasExplicitCommas = segments.length > 1;
  const primaryRaw = segments[0] ?? normalized;
  let primaryFolded = foldForCompare(primaryRaw);
  let trailingAreaFolded = segments.slice(1).map(foldForCompare).filter(Boolean);

  // Handle comma-less addresses using diacritic-preserving matching on primaryRaw so street names containing
  // "Quán", "Phương"/"Phượng", "Huyền", or "Tình" are never split as admin prefixes.
  if (!hasExplicitCommas) {
    const adminMatch = primaryRaw.match(TRAILING_ADMIN_SPLIT_NFC_RE);
    if (adminMatch && adminMatch.index !== undefined && adminMatch.index > 0) {
      const splitIndex = adminMatch.index;
      const suffixFolded = foldForCompare(primaryRaw.slice(splitIndex));
      const headFolded = foldForCompare(primaryRaw.slice(0, splitIndex));
      if (headFolded && suffixFolded && hasValidStreetHead(headFolded)) {
        primaryFolded = headFolded;
        trailingAreaFolded = [suffixFolded];
      }
    }
  }

  const { houseNumber, hasRoadPrefix, streetPhrase } = stripStreetPrefixes(primaryFolded);

  const streetTokens = streetPhrase
    .split(" ")
    .filter(token => token.length > 0);

  const requestedProvince = extractRequestedProvince(trailingAreaFolded, hasExplicitCommas);
  const requestedDistrict = extractRequestedDistrict(trailingAreaFolded);
  const areaTokens = trailingAreaFolded
    .flatMap(seg => seg.split(" "))
    .filter(token => token.length >= 2 && !GENERIC_AREA_TOKENS.has(token));

  return {
    houseNumber,
    hasRoadPrefix,
    streetPhrase,
    streetTokens,
    areaTokens,
    requestedDistrict,
    requestedProvince,
  };
}

export function shouldApplyHcmcBias(query: string): boolean {
  const { requestedProvince } = extractAddressParts(query);
  return !requestedProvince || requestedProvince === "ho-chi-minh";
}

export function buildPhotonSearchParams(query: string, limit: number): URLSearchParams {
  return new URLSearchParams({
    q: query,
    ...(shouldApplyHcmcBias(query)
      ? { lat: String(HCMC_GEOCODE_BIAS.lat), lon: String(HCMC_GEOCODE_BIAS.lon) }
      : {}),
    bbox: `${VIETNAM_BBOX.minLon},${VIETNAM_BBOX.minLat},${VIETNAM_BBOX.maxLon},${VIETNAM_BBOX.maxLat}`,
    limit: String(limit),
  });
}

export function candidateMatchesDistrict(
  candidate: GeocodedCandidate,
  requestedDistrict: string,
): boolean {
  const areaFields = foldForCompare(
    [candidate.district ?? "", candidate.city ?? "", candidate.state ?? ""].join(" "),
  );
  if (!areaFields) return false;
  if (containsWholePhrase(areaFields, requestedDistrict)) return true;

  const numbered = requestedDistrict.match(/^quan\s+(\d+)$/);
  if (numbered) {
    const num = numbered[1];
    return (
      containsWholePhrase(areaFields, `district ${num}`) ||
      containsWholePhrase(areaFields, `q ${num}`) ||
      containsWholePhrase(areaFields, `q${num}`)
    );
  }
  return false;
}

function candidateMatchesProvince(
  candidate: GeocodedCandidate,
  requestedProvince: string,
): boolean {
  if (detectCandidateProvince(candidate) === requestedProvince) return true;
  // Support merged provinces represented under candidate.district (e.g. "Bình Dương, Thành phố Hồ Chí Minh").
  return detectVietnamProvince(candidate.district ?? "") === requestedProvince;
}

function candidateHasHouseNumber(candidate: GeocodedCandidate, expectedHouseNumber: string): boolean {
  const expected = foldForCompare(expectedHouseNumber);
  if (!expected) return true;

  const candidateNum = foldForCompare(candidate.houseNumber ?? "");
  if (candidateNum) {
    if (candidateNum === expected) return true;
    const candidateParts = candidateNum.split(/[\s-]+/).filter(Boolean);
    if (candidateParts.includes(expected)) return true;
  }

  // Match alley/house numbers embedded directly in street or mainText (e.g. "Hẻm 88 Võ Văn Ngân").
  const streetAndMain = foldForCompare([candidate.street ?? "", candidate.mainText].join(" "));
  return containsWholePhrase(streetAndMain, expected);
}

export function matchGeocodeCandidate(
  query: string,
  candidate: GeocodedCandidate,
): CandidateMatchKind {
  const parsed = extractAddressParts(query);
  if (!parsed.streetPhrase) {
    return "mismatch";
  }

  const foldedStreet = foldForCompare(candidate.street ?? "");
  const foldedMain = foldForCompare(candidate.mainText);
  const streetAndMainText = [foldedStreet, foldedMain].filter(Boolean).join(" ");
  if (!streetAndMainText) {
    return "mismatch";
  }

  // When the user typed a house number or road prefix ("Đường Đồng Nai", "191 Điện Biên Phủ") and
  // the candidate has a structured street field, match strictly against that street so POIs named after
  // a street/province (e.g. "Mắt Kính Điện Biên Phủ" on Phạm Văn Đồng) or city/state fields do not falsely match.
  const streetTarget =
    (parsed.houseNumber || parsed.hasRoadPrefix) && foldedStreet
      ? foldedStreet
      : streetAndMainText;

  // For single-token street names (e.g. "Phố Huế" -> "hue", "Đường 3/2" -> "3/2"), require exact equality
  // after stripping road prefixes on the candidate so "Phố Huế" never false-matches "Đường Nguyễn Huệ".
  let streetMatched: boolean;
  if (parsed.streetTokens.length === 1) {
    const candidateNames =
      (parsed.houseNumber || parsed.hasRoadPrefix) && foldedStreet
        ? [foldedStreet]
        : [foldedStreet, foldedMain].filter(Boolean);
    streetMatched = candidateNames.some(
      name => stripStreetPrefixes(name).streetPhrase === parsed.streetPhrase,
    );
  } else {
    streetMatched = containsWholePhrase(streetTarget, parsed.streetPhrase);
  }
  const provinceMismatched = Boolean(
    parsed.requestedProvince && !candidateMatchesProvince(candidate, parsed.requestedProvince),
  );
  const districtMismatched = Boolean(
    !parsed.houseNumber &&
      parsed.requestedDistrict &&
      !candidateMatchesDistrict(candidate, parsed.requestedDistrict),
  );

  if (streetMatched) {
    if (provinceMismatched || districtMismatched) {
      return "street_only";
    }
    if (!parsed.houseNumber) {
      return "exact";
    }
    return candidateHasHouseNumber(candidate, parsed.houseNumber) ? "exact" : "street_only";
  }

  // Partial distinctive token fallback (e.g. "1 Công xã Paris, Quận 1" vs English "1 Paris Commune Square").
  // Requires multi-token street + matching house number (if present) + >=50% distinctive non-stopword tokens (>=4 chars)
  // in streetTarget, and no province conflict — so nonsense like "99999 Đường Không Có Thật" or 1-token collisions fail.
  if (!provinceMismatched && parsed.streetTokens.length >= 2) {
    const distinctiveTokens = parsed.streetTokens.filter(
      token => token.length >= 4 && !DISTINCTIVE_TOKEN_STOPWORDS.has(token),
    );
    if (distinctiveTokens.length > 0) {
      const matchedTokens = distinctiveTokens.filter(token =>
        containsWholePhrase(streetTarget, token),
      );
      const houseOk = !parsed.houseNumber || candidateHasHouseNumber(candidate, parsed.houseNumber);
      if (houseOk && matchedTokens.length > 0 && matchedTokens.length / distinctiveTokens.length >= 0.5) {
        return "partial_token";
      }
    }
  }

  return "mismatch";
}

function areaOverlapScore(
  parsed: ParsedQueryAddress,
  candidate: GeocodedCandidate,
): number {
  let score = 0;
  const candidateProvince = detectCandidateProvince(candidate);
  if (parsed.requestedProvince && candidateMatchesProvince(candidate, parsed.requestedProvince)) {
    score += 10;
  } else if (!parsed.requestedProvince && candidateProvince === "ho-chi-minh") {
    // Keep default HCMC results ranked above distant provinces in ambiguous suggestion lists.
    score += 3;
  }

  if (parsed.requestedDistrict) {
    if (candidateMatchesDistrict(candidate, parsed.requestedDistrict)) {
      score += 6;
    } else if (containsWholePhrase(foldForCompare(candidate.description), parsed.requestedDistrict)) {
      // Whole-phrase match in description (e.g. "TriN Spa - Bình Thạnh") outranks unrelated districts like "Bình Dương".
      score += 2;
    }
  }

  return score;
}

export function isPointInVietnam(point: GeoPoint): boolean {
  return (
    isValidGeoPoint(point) &&
    point.latitude >= VIETNAM_BBOX.minLat &&
    point.latitude <= VIETNAM_BBOX.maxLat &&
    point.longitude >= VIETNAM_BBOX.minLon &&
    point.longitude <= VIETNAM_BBOX.maxLon
  );
}

function appendUniquePart(parts: string[], candidate: string): void {
  const trimmed = cleanText(candidate);
  if (!trimmed) return;
  const foldedCandidate = foldForCompare(trimmed);
  if (!foldedCandidate) return;
  const alreadyCovered = parts.some(existing => {
    const foldedExisting = foldForCompare(existing);
    return (
      foldedExisting === foldedCandidate ||
      foldedExisting.includes(foldedCandidate) ||
      foldedCandidate.includes(foldedExisting)
    );
  });
  if (!alreadyCovered) {
    parts.push(trimmed);
  }
}

export function formatPhotonAddress(props: PhotonFeatureProperties | undefined): {
  description: string;
  mainText: string;
  secondaryText: string;
  street?: string;
  houseNumber?: string;
  district?: string;
  city?: string;
  state?: string;
} {
  if (!props) {
    return { description: "", mainText: "", secondaryText: "" };
  }
  const name = cleanText(props.name);
  const housenumber = cleanText(props.housenumber);
  const street = cleanText(props.street);
  const district = cleanText(props.district) || cleanText(props.suburb) || cleanText(props.county);
  const city = cleanText(props.city);
  const state = cleanText(props.state);

  const streetLine =
    housenumber && street
      ? `${housenumber} ${street}`
      : street || housenumber;

  const primaryParts: string[] = [];
  if (name) appendUniquePart(primaryParts, name);
  if (streetLine) appendUniquePart(primaryParts, streetLine);

  const areaParts: string[] = [];
  for (const field of [props.suburb, props.district, props.county, props.city, props.state]) {
    appendUniquePart(areaParts, cleanText(field));
  }

  const allParts: string[] = [];
  for (const part of [...primaryParts, ...areaParts]) {
    appendUniquePart(allParts, part);
  }

  const mainText = primaryParts[0] || areaParts[0] || "";
  const secondaryParts: string[] = [];
  for (const part of allParts) {
    if (foldForCompare(part) !== foldForCompare(mainText)) {
      secondaryParts.push(part);
    }
  }

  const description = allParts.join(", ");
  const secondaryText = secondaryParts.join(", ");
  return {
    description,
    mainText: mainText || description,
    secondaryText,
    ...(street ? { street } : {}),
    ...(housenumber ? { houseNumber: housenumber } : {}),
    ...(district ? { district } : {}),
    ...(city ? { city } : {}),
    ...(state ? { state } : {}),
  };
}

export function parsePhotonFeatures(payload: unknown): GeocodedCandidate[] {
  if (!payload || typeof payload !== "object") return [];
  const rawFeatures = (payload as PhotonPayload).features;
  if (!Array.isArray(rawFeatures)) return [];

  const results: GeocodedCandidate[] = [];
  const seen = new Set<string>();

  for (let index = 0; index < rawFeatures.length; index++) {
    const feature = rawFeatures[index] as PhotonFeature | null | undefined;
    if (!feature || typeof feature !== "object") continue;
    const coords = feature.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;
    const lon = Number(coords[0]);
    const lat = Number(coords[1]);
    const point: GeoPoint = {
      latitude: normalizeCoordinate(lat),
      longitude: normalizeCoordinate(lon),
    };
    if (!isPointInVietnam(point)) continue;

    const props = feature.properties;
    const countryCode = cleanText(props?.countrycode).toUpperCase();
    if (countryCode && countryCode !== "VN") continue;

    const { description, mainText, secondaryText, street, houseNumber, district, city, state } =
      formatPhotonAddress(props);
    if (!description) continue;

    const dedupeKey = `${foldForCompare(description)}:${point.latitude.toFixed(4)},${point.longitude.toFixed(4)}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const osmType = cleanText(props?.osm_type) || "P";
    const osmId =
      typeof props?.osm_id === "number" || typeof props?.osm_id === "string"
        ? String(props.osm_id)
        : String(index);
    const placeId = `osm:${osmType}:${osmId}:${point.latitude.toFixed(6)},${point.longitude.toFixed(6)}`;

    results.push({
      placeId,
      description,
      mainText,
      secondaryText,
      ...(street ? { street } : {}),
      ...(houseNumber ? { houseNumber } : {}),
      ...(district ? { district } : {}),
      ...(city ? { city } : {}),
      ...(state ? { state } : {}),
      point,
    });
  }

  return results;
}

export function parseGeocodeProxyResponse(payload: unknown): GeocodeProxyResponse | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as { status?: unknown; items?: unknown };
  if (record.status !== "OK" && record.status !== "ZERO_RESULTS") return null;
  if (!Array.isArray(record.items)) return null;

  const items: GeocodedCandidate[] = [];
  for (const raw of record.items) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Partial<GeocodedCandidate>;
    const placeId = cleanText(item.placeId);
    const description = cleanText(item.description);
    const mainText = cleanText(item.mainText) || description;
    const secondaryText = cleanText(item.secondaryText);
    const street = cleanText(item.street);
    const houseNumber = cleanText(item.houseNumber);
    const district = cleanText(item.district);
    const city = cleanText(item.city);
    const state = cleanText(item.state);
    const point = item.point;
    if (!placeId || !description || !point || !isValidGeoPoint(point)) continue;
    items.push({
      placeId,
      description,
      mainText,
      secondaryText,
      ...(street ? { street } : {}),
      ...(houseNumber ? { houseNumber } : {}),
      ...(district ? { district } : {}),
      ...(city ? { city } : {}),
      ...(state ? { state } : {}),
      point: {
        latitude: normalizeCoordinate(point.latitude),
        longitude: normalizeCoordinate(point.longitude),
      },
    });
  }
  return {
    status: items.length > 0 ? "OK" : "ZERO_RESULTS",
    items,
  };
}

export type LeafletGeocoderClient = {
  geocodeAddress(address: string): Promise<GeocodeOutcome>;
  selectPrediction(placeId: string): Promise<GeocodeOutcome>;
  getSuggestions(input: string): Promise<PlaceSuggestion[]>;
  reverseGeocode(point: GeoPoint): Promise<string | null>;
};

const MAX_CACHED_CANDIDATES = 64;

function toSuggestion(item: GeocodedCandidate): PlaceSuggestion {
  return {
    placeId: item.placeId,
    description: item.description,
    mainText: item.mainText,
    secondaryText: item.secondaryText,
  };
}

type ProxyQueryResult =
  | { kind: "ok"; data: GeocodeProxyResponse }
  | { kind: "rate_limited"; retryAfterSeconds?: number }
  | { kind: "unavailable" };

export function createLeafletGeocoderClient({
  endpoint = "/geocode",
  fetchImpl = typeof fetch === "function" ? fetch.bind(globalThis) : undefined,
}: {
  endpoint?: string;
  fetchImpl?: typeof fetch;
} = {}): LeafletGeocoderClient {
  const suggestionCache = new Map<string, GeocodedCandidate>();

  const rememberCandidate = (item: GeocodedCandidate) => {
    if (suggestionCache.has(item.placeId)) {
      suggestionCache.delete(item.placeId);
    }
    suggestionCache.set(item.placeId, item);
    while (suggestionCache.size > MAX_CACHED_CANDIDATES) {
      const oldest = suggestionCache.keys().next().value;
      if (oldest === undefined) break;
      suggestionCache.delete(oldest);
    }
  };

  const queryProxy = async (params: Record<string, string>): Promise<ProxyQueryResult> => {
    if (!fetchImpl) return { kind: "unavailable" };
    const search = new URLSearchParams(params);
    try {
      const response = await fetchImpl(`${endpoint}?${search.toString()}`, {
        method: "GET",
        headers: { Accept: "application/json" },
      });
      if (response.status === 429) {
        const retryHeader = response.headers?.get?.("retry-after");
        const parsedRetry = retryHeader ? Number(retryHeader) : NaN;
        return {
          kind: "rate_limited",
          ...(Number.isFinite(parsedRetry) && parsedRetry > 0
            ? { retryAfterSeconds: Math.ceil(parsedRetry) }
            : {}),
        };
      }
      if (!response.ok) return { kind: "unavailable" };
      const body = await response.json();
      const parsed = parseGeocodeProxyResponse(body);
      return parsed ? { kind: "ok", data: parsed } : { kind: "unavailable" };
    } catch {
      return { kind: "unavailable" };
    }
  };

  return {
    async getSuggestions(input: string): Promise<PlaceSuggestion[]> {
      const trimmed = input.normalize("NFC").trim();
      if (trimmed.length < 3) return [];
      const result = await queryProxy({ mode: "suggest", q: trimmed });
      if (result.kind !== "ok" || result.data.status !== "OK") return [];
      for (const item of result.data.items) {
        rememberCandidate(item);
      }
      return result.data.items.map(toSuggestion);
    },

    async geocodeAddress(address: string): Promise<GeocodeOutcome> {
      const trimmed = address.normalize("NFC").trim();
      if (!trimmed) return { ok: false, reason: "zero_results" };
      const result = await queryProxy({ mode: "search", q: trimmed });
      if (result.kind === "rate_limited") {
        return {
          ok: false,
          reason: "rate_limited",
          ...(result.retryAfterSeconds !== undefined
            ? { retryAfterSeconds: result.retryAfterSeconds }
            : {}),
        };
      }
      if (result.kind !== "ok") return { ok: false, reason: "unavailable" };
      if (result.data.status !== "OK" || result.data.items.length === 0) {
        return { ok: false, reason: "zero_results" };
      }

      const parsed = extractAddressParts(trimmed);
      const exactMatches: GeocodedCandidate[] = [];
      const ambiguousMatches: GeocodedCandidate[] = [];

      for (const item of result.data.items) {
        const match = matchGeocodeCandidate(trimmed, item);
        if (match === "exact") exactMatches.push(item);
        else if (match === "street_only" || match === "partial_token") ambiguousMatches.push(item);
      }

      if (exactMatches.length > 0) {
        exactMatches.sort(
          (a, b) => areaOverlapScore(parsed, b) - areaOverlapScore(parsed, a),
        );
        const best = exactMatches[0];
        rememberCandidate(best);
        return {
          ok: true,
          point: best.point,
          formattedAddress: best.description,
        };
      }

      if (ambiguousMatches.length > 0) {
        ambiguousMatches.sort(
          (a, b) => areaOverlapScore(parsed, b) - areaOverlapScore(parsed, a),
        );
        for (const item of ambiguousMatches) {
          rememberCandidate(item);
        }
        return {
          ok: false,
          reason: "ambiguous",
          suggestions: ambiguousMatches.map(toSuggestion),
        };
      }

      return { ok: false, reason: "zero_results" };
    },

    async selectPrediction(placeId: string): Promise<GeocodeOutcome> {
      const cached = suggestionCache.get(placeId);
      if (cached) {
        return {
          ok: true,
          point: cached.point,
          formattedAddress: cached.description,
        };
      }
      return { ok: false, reason: "unavailable" };
    },

    async reverseGeocode(point: GeoPoint): Promise<string | null> {
      if (!isValidGeoPoint(point)) return null;
      const result = await queryProxy({
        mode: "reverse",
        lat: String(normalizeCoordinate(point.latitude)),
        lng: String(normalizeCoordinate(point.longitude)),
      });
      if (result.kind !== "ok" || result.data.status !== "OK" || result.data.items.length === 0) {
        return null;
      }
      return result.data.items[0].description;
    },
  };
}
