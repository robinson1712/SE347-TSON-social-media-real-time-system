"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  MapPin,
  PenSquare,
  RefreshCw,
  Search,
  XCircle,
} from "lucide-react";
import { ApiError, SessionChangedError, api } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import {
  ProposalLocationPicker,
  type PlaceSuggestion,
  type ProposalLocationPickerControls,
  type ProposalPoint,
} from "@/components/proposal-location-picker";
import { useSocial } from "@/components/social-provider";
import { DEFAULT_LOCALE, resolveLocaleTools, translate, type CopyKey, type Locale } from "@/lib/i18n";
import { sanitizeUiError } from "@/lib/ui-error";
import {
  PROPOSAL_CATEGORIES,
  isValidCoordinatePair,
  matchesCreatedProposal,
  parseProposalList,
  parseProposalView,
  parseUploadResponse,
  validateProposalAddress,
  type CreateProposalBody,
  type ProposalView,
} from "@/lib/proposal-contract";
import {
  loadRecentPendingProposals,
  openComposerDraftForProposal,
  rememberPendingProposal,
  syncRecentPendingProposals,
} from "@/lib/place-post-contract";

const PROPOSAL_CATEGORY_VI: Record<string, string> = {
  cafe: "Cà phê",
  "restaurant-food": "Nhà hàng / Ẩm thực",
  "fashion-store": "Cửa hàng thời trang",
};

const AUTOCOMPLETE_DEBOUNCE_MS = 280;

function proposalCategoryLabel(id: string, fallback: string, isEn: boolean): string {
  return isEn ? fallback : (PROPOSAL_CATEGORY_VI[id] ?? fallback);
}

function formatProposalDate(value: string, isEn: boolean): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(isEn ? "en-US" : "vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

type UploadedMedia = { id: string; url: string };
type FrozenProposalRequest = { key: string; body: CreateProposalBody };
const imageTypes = ["image/jpeg", "image/png", "image/gif", "image/webp"];
const pendingStorageKey = (accountId: string) => `vibesocial.proposal.pending.${accountId}`;

function getSessionStorage(): Storage | undefined {
  try {
    return typeof window === "undefined" ? undefined : window.sessionStorage;
  } catch {
    return undefined;
  }
}

function currentAccountId(): string | undefined {
  if (typeof api.getSession !== "function") return undefined;
  const accountId = api.getSession()?.accountId;
  return typeof accountId === "string" && accountId.trim() ? accountId : undefined;
}

function parseFrozenRequest(raw: string | null): FrozenProposalRequest | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const { key, body } = parsed as { key?: unknown; body?: unknown };
    if (typeof key !== "string" || key.trim().length === 0 || key.length > 128) return null;
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    const { name, primaryCategoryId, imageIds, address, latitude, longitude } = body as Record<string, unknown>;
    if (typeof name !== "string" || !name.trim() || name.trim().length > 255) return null;
    if (typeof primaryCategoryId !== "string" || !PROPOSAL_CATEGORIES.some(item => item.id === primaryCategoryId)) return null;
    if (
      !Array.isArray(imageIds) ||
      imageIds.length < 1 ||
      imageIds.length > 20 ||
      !imageIds.every(id => typeof id === "string" && id.trim().length > 0) ||
      new Set(imageIds).size !== imageIds.length
    ) {
      return null;
    }
    if (address !== undefined && (typeof address !== "string" || !address.trim())) return null;
    const hasLat = latitude !== undefined;
    const hasLon = longitude !== undefined;
    if (hasLat !== hasLon) return null;
    if (hasLat && !isValidCoordinatePair(latitude, longitude)) return null;
    if (address === undefined && !hasLat) return null;
    const normalizedBody: CreateProposalBody = {
      name: name.trim(),
      primaryCategoryId,
      imageIds: [...imageIds],
      ...(address !== undefined ? { address: address.normalize("NFC").trim() } : {}),
      ...(hasLat ? { latitude: latitude as number, longitude: longitude as number } : {}),
    };
    return { key, body: normalizedBody };
  } catch {
    return null;
  }
}

function savePendingRequest(accountId: string | undefined, frozen: FrozenProposalRequest) {
  if (!accountId) return;
  try {
    getSessionStorage()?.setItem(pendingStorageKey(accountId), JSON.stringify(frozen));
  } catch { /* Memory pendingRequest still protects the active page when storage is unavailable. */ }
}

function clearPendingRequest(accountId: string | undefined) {
  if (!accountId) return;
  try {
    getSessionStorage()?.removeItem(pendingStorageKey(accountId));
  } catch { /* Best-effort cleanup. */ }
}

async function isActualImage(file: File) {
  if (!imageTypes.includes(file.type) || file.size === 0 || file.size > 10 * 1024 * 1024) return false;
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const signature = file.type === "image/png" ? bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)
    : file.type === "image/jpeg" ? bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
    : file.type === "image/gif" ? bytes.length >= 6 && ["GIF87a", "GIF89a"].includes(String.fromCharCode(...bytes.slice(0, 6)))
    : bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
  if (!signature) return false;
  const bitmap = await createImageBitmap(file);
  try { return bitmap.width > 0 && bitmap.height > 0; }
  finally { bitmap.close(); }
}

function safeLocale(social: unknown): {
  locale: Locale;
  t: (key: CopyKey, params?: Record<string, string | number>) => string;
} {
  if (typeof resolveLocaleTools === "function") {
    const tools = resolveLocaleTools(social as { locale?: unknown; setLocale?: (next: Locale) => void });
    return { locale: tools.locale, t: tools.t };
  }
  return {
    locale: DEFAULT_LOCALE,
    t: (key, params) => (typeof translate === "function" ? translate(DEFAULT_LOCALE, key, params) : String(key)),
  };
}

export function PlaceProposalForm() {
  const social = useSocial();
  const { locale, t } = safeLocale(social);
  const isEn = locale === "en";
  const [name, setName] = useState("");
  const [primaryCategoryId, setPrimaryCategoryId] = useState("");
  const [address, setAddress] = useState("");
  const [coordinates, setCoordinates] = useState<ProposalPoint | null>(null);
  const [pickerOpen, setPickerOpen] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [uploadedMedia, setUploadedMedia] = useState<UploadedMedia | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);

  // Google Places Autocomplete / Geocoding / Reverse-Geocoding state
  const [pickerStatus, setPickerStatus] = useState<"loading" | "ready" | "unconfigured" | "error">("loading");
  const [mapProvider, setMapProvider] = useState<"google" | "leaflet">("google");
  const [geocoding, setGeocoding] = useState(false);
  const [geocodeHint, setGeocodeHint] = useState("");
  const [geocodeError, setGeocodeError] = useState("");
  const [verifiedAddress, setVerifiedAddress] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [reverseSuggestion, setReverseSuggestion] = useState<string | null>(null);

  // "Đề xuất của tôi" / "My proposals" state
  const [myProposals, setMyProposals] = useState<ProposalView[]>([]);
  const [myProposalsLoading, setMyProposalsLoading] = useState(false);
  const [myProposalsError, setMyProposalsError] = useState("");

  const imageInput = useRef<HTMLInputElement>(null);
  const pickerControls = useRef<ProposalLocationPickerControls | null>(null);
  const requestId = useRef<string | null>(null);
  const lastRejectedBody = useRef<string | null>(null);
  const pendingRequest = useRef<FrozenProposalRequest | null>(null);
  const latestCoordinates = useRef<ProposalPoint | null>(null);
  const addressRef = useRef("");
  const addressSourceRef = useRef<"user" | "geocode" | "reverse">("user");
  const verifiedAddressRef = useRef<string | null>(null);
  const suggestSeq = useRef(0);
  const myProposalsSeq = useRef(0);
  const imageVersion = useRef(0);
  const imageValidating = useRef(false);
  const submitting = useRef(false);
  const alive = useRef(true);
  const objectUrl = useRef("");

  const isEnRef = useRef(isEn);
  useEffect(() => {
    isEnRef.current = isEn;
  }, [isEn]);

  const loadMyProposals = useCallback(async () => {
    const accountId = currentAccountId();
    if (!accountId || typeof api.request !== "function") return;
    const seq = ++myProposalsSeq.current;
    const epoch = api.getVersion();
    setMyProposalsLoading(true);
    setMyProposalsError("");
    try {
      const raw = await api.request<unknown>("/api/place-proposals/me?page=0&size=20");
      if (!alive.current || seq !== myProposalsSeq.current || api.getVersion() !== epoch) return;
      const parsed = parseProposalList(raw);
      if (!parsed) {
        const cached = loadRecentPendingProposals(accountId, getSessionStorage());
        setMyProposals(cached);
        return;
      }
      setMyProposals(parsed);
      syncRecentPendingProposals(accountId, parsed, getSessionStorage());
    } catch (cause) {
      if (!alive.current || seq !== myProposalsSeq.current || api.getVersion() !== epoch) return;
      if (cause instanceof SessionChangedError) return;
      if (cause instanceof ApiError && (cause.status === 404 || cause.status === 501)) {
        const cached = loadRecentPendingProposals(accountId, getSessionStorage());
        setMyProposals(cached);
        return;
      }
      const cached = loadRecentPendingProposals(accountId, getSessionStorage());
      if (cached.length > 0) setMyProposals(cached);
      const lang: Locale = isEnRef.current ? "en" : "vi";
      setMyProposalsError(
        sanitizeUiError(
          cause,
          lang === "en" ? "Could not load your proposals." : "Không thể tải danh sách đề xuất của bạn.",
          lang,
        ),
      );
    } finally {
      if (alive.current && seq === myProposalsSeq.current && api.getVersion() === epoch) {
        setMyProposalsLoading(false);
      }
    }
  }, []);

  function handlePickerStatusChange(status: { phase: "loading" | "ready" | "error"; message: string }) {
    const next: "loading" | "ready" | "unconfigured" | "error" =
      status.phase === "ready"
        ? "ready"
        : status.phase === "error"
          ? status.message.includes("not configured") || status.message.includes("chưa được cấu hình")
            ? "unconfigured"
            : "error"
          : "loading";
    setPickerStatus(prev => (prev === next ? prev : next));
    if (pickerControls.current?.provider) {
      const nextProvider = pickerControls.current.provider;
      setMapProvider(prev => (prev === nextProvider ? prev : nextProvider));
    }
  }

  function selectPoint(point: ProposalPoint | null) {
    if (submitting.current || pendingRequest.current) return;
    latestCoordinates.current = point;
    setCoordinates(point);
    if (!point) {
      verifiedAddressRef.current = null;
      setVerifiedAddress(null);
      setGeocodeHint("");
      setReverseSuggestion(null);
    }
  }

  function updateAddressField(nextValue: string, source: "user" | "geocode" | "reverse") {
    addressRef.current = nextValue;
    addressSourceRef.current = source;
    setAddress(nextValue);
    if (source === "user") {
      verifiedAddressRef.current = null;
      setVerifiedAddress(null);
      setGeocodeHint("");
      setGeocodeError("");
      setReverseSuggestion(null);
      if (nextValue.trim().length < 3) {
        setSuggestions([]);
        setSuggestionsOpen(false);
      }
    }
  }

  function handleReverseGeocode(formattedAddress: string, point: ProposalPoint) {
    if (!alive.current || submitting.current || pendingRequest.current) return;
    const current = latestCoordinates.current;
    if (!current || current.latitude !== point.latitude || current.longitude !== point.longitude) return;
    const trimmed = formattedAddress.trim();
    if (!trimmed) return;

    if (!addressRef.current.trim() || addressSourceRef.current === "reverse") {
      updateAddressField(trimmed, "reverse");
      verifiedAddressRef.current = trimmed;
      setVerifiedAddress(trimmed);
      setReverseSuggestion(null);
      setGeocodeError("");
      setGeocodeHint(
        isEnRef.current
          ? "Filled street address from your map pin. You can edit it if needed."
          : "Đã tự điền địa chỉ theo ghim bản đồ. Bạn có thể chỉnh sửa nếu cần.",
      );
    } else if (addressRef.current.trim() !== trimmed) {
      setReverseSuggestion(trimmed);
    }
  }

  async function geocodeCurrentAddress() {
    if (submitting.current || pendingRequest.current || geocoding) return;
    const query = addressRef.current.normalize("NFC").trim();
    setGeocodeError("");
    setGeocodeHint("");
    setSuggestions([]);
    setSuggestionsOpen(false);
    if (!query) {
      setGeocodeError(
        isEn ? "Enter an address first to search on the map." : "Vui lòng nhập địa chỉ trước khi tìm trên bản đồ.",
      );
      return;
    }
    const syntaxError = validateProposalAddress(query, locale);
    if (syntaxError) {
      setGeocodeError(syntaxError);
      return;
    }
    if (!pickerControls.current || pickerStatus !== "ready") return;
    setGeocoding(true);
    try {
      const outcome = await pickerControls.current.geocodeAddress(query);
      if (!alive.current) return;
      if (outcome.ok) {
        const isLeaflet = pickerControls.current?.provider === "leaflet";
        latestCoordinates.current = outcome.point;
        setCoordinates(outcome.point);
        const finalAddress = (outcome.formattedAddress || query).normalize("NFC");
        updateAddressField(finalAddress, "geocode");
        verifiedAddressRef.current = finalAddress;
        setVerifiedAddress(finalAddress);
        setReverseSuggestion(null);
        setError("");
        setGeocodeHint(
          isEn
            ? isLeaflet
              ? "Location pinned on the map. Drag the pin if you want to fine-tune it."
              : "Location pinned on Google Maps. Drag the pin if you want to fine-tune it."
            : isLeaflet
              ? "Đã ghim vị trí trên bản đồ. Bạn có thể kéo ghim để chỉnh chính xác hơn."
              : "Đã ghim vị trí trên Google Maps. Bạn có thể kéo ghim để chỉnh chính xác hơn.",
        );
      } else if (outcome.reason === "ambiguous") {
        setSuggestions(outcome.suggestions);
        setSuggestionsOpen(outcome.suggestions.length > 0);
        setGeocodeHint(
          isEn
            ? "Could not match the exact house number or area. Pick a nearby suggestion below or drop a pin directly on the map."
            : "Chưa khớp chính xác số nhà hoặc khu vực. Chọn gợi ý gần nhất bên dưới hoặc đặt ghim trực tiếp trên bản đồ.",
        );
      } else if (outcome.reason === "rate_limited") {
        setGeocodeError(
          isEn
            ? "Too many address lookups. Please wait a few seconds and try again, or drop a pin directly on the map."
            : "Bạn đang tra cứu địa chỉ quá nhanh. Vui lòng thử lại sau vài giây hoặc đặt ghim trực tiếp trên bản đồ.",
        );
      } else if (outcome.reason === "zero_results") {
        const isLeaflet = pickerControls.current?.provider === "leaflet";
        setGeocodeError(
          isEn
            ? isLeaflet
              ? "No matching location found on the map. Check the spelling or drop a pin directly on the map."
              : "No matching location found on Google Maps. Check the spelling or drop a pin directly on the map."
            : isLeaflet
              ? "Không tìm thấy địa chỉ này trên bản đồ. Kiểm tra lại địa chỉ hoặc nhấp trực tiếp lên bản đồ để đặt ghim."
              : "Không tìm thấy địa chỉ này trên Google Maps. Kiểm tra lại địa chỉ hoặc nhấp trực tiếp lên bản đồ để đặt ghim.",
        );
      } else {
        setGeocodeHint(
          isEn
            ? "Automatic address lookup is unavailable. You can drop a pin on the map or submit your street address manually."
            : "Tạm thời không tra cứu được địa chỉ tự động. Bạn có thể đặt ghim trên bản đồ hoặc gửi trực tiếp với địa chỉ đã nhập.",
        );
      }
    } finally {
      if (alive.current) setGeocoding(false);
    }
  }

  async function pickSuggestion(item: PlaceSuggestion) {
    if (submitting.current || pendingRequest.current || geocoding) return;
    setSuggestions([]);
    setSuggestionsOpen(false);
    setGeocodeError("");
    setGeocodeHint("");
    updateAddressField(item.description, "geocode");
    if (!pickerControls.current || pickerStatus !== "ready") return;
    setGeocoding(true);
    try {
      const outcome = await pickerControls.current.selectPrediction(item.placeId);
      if (!alive.current) return;
      if (outcome.ok) {
        const isLeaflet = pickerControls.current?.provider === "leaflet";
        latestCoordinates.current = outcome.point;
        setCoordinates(outcome.point);
        const finalAddress = outcome.formattedAddress || item.description;
        updateAddressField(finalAddress, "geocode");
        verifiedAddressRef.current = finalAddress;
        setVerifiedAddress(finalAddress);
        setReverseSuggestion(null);
        setError("");
        setGeocodeHint(
          isEn
            ? isLeaflet
              ? "Location pinned from map suggestion."
              : "Location pinned from Google Places."
            : isLeaflet
              ? "Đã ghim vị trí từ gợi ý bản đồ."
              : "Đã ghim vị trí từ gợi ý Google Maps.",
        );
      } else {
        await geocodeCurrentAddress();
      }
    } finally {
      if (alive.current) setGeocoding(false);
    }
  }

  function handleAddressBlur() {
    setSuggestionsOpen(false);
    if (submitting.current || pendingRequest.current || geocoding) return;
    if (!pickerOpen || pickerStatus !== "ready") return;
    if (addressSourceRef.current !== "user" || latestCoordinates.current) return;
    const query = addressRef.current.normalize("NFC").trim();
    if (!query || verifiedAddressRef.current === query) return;
    if (validateProposalAddress(query, locale)) return;
    void geocodeCurrentAddress();
  }

  function handleAddressKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      setSuggestionsOpen(false);
      return;
    }
    if (event.key === "Enter" && pickerStatus === "ready" && addressRef.current.trim()) {
      event.preventDefault();
      if (suggestionsOpen && suggestions.length > 0) {
        void pickSuggestion(suggestions[0]);
      } else {
        void geocodeCurrentAddress();
      }
    }
  }

  // Fetch autocomplete suggestions when typing while Google Maps is ready
  useEffect(() => {
    if (pickerStatus !== "ready" || busy || uncertain || addressSourceRef.current !== "user") {
      return;
    }
    const trimmed = address.trim();
    if (trimmed.length < 3) {
      return;
    }
    const seq = ++suggestSeq.current;
    const timer = setTimeout(() => {
      const controls = pickerControls.current;
      if (!controls) return;
      void controls.getSuggestions(trimmed).then(list => {
        if (!alive.current || seq !== suggestSeq.current) return;
        setSuggestions(list);
        setSuggestionsOpen(list.length > 0);
      });
    }, AUTOCOMPLETE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [address, pickerStatus, busy, uncertain]);

  useEffect(() => {
    alive.current = true;
    let active = true;
    void Promise.resolve().then(() => {
      if (!active || !alive.current) return;
      void loadMyProposals();
      if (submitting.current || pendingRequest.current) return;
      const accountId = currentAccountId();
      const storage = getSessionStorage();
      if (!accountId || !storage) return;
      const raw = storage.getItem(pendingStorageKey(accountId));
      const restored = parseFrozenRequest(raw);
      if (restored) {
        pendingRequest.current = restored;
        requestId.current = restored.key;
        latestCoordinates.current =
          restored.body.latitude !== undefined && restored.body.longitude !== undefined
            ? { latitude: restored.body.latitude, longitude: restored.body.longitude }
            : null;
        setName(restored.body.name);
        setPrimaryCategoryId(restored.body.primaryCategoryId);
        const restoredAddress = restored.body.address ?? "";
        addressRef.current = restoredAddress;
        setAddress(restoredAddress);
        setCoordinates(latestCoordinates.current);
        setUploadedMedia({ id: restored.body.imageIds[0], url: "" });
        setUncertain(true);
        setError(
          isEnRef.current
            ? "Submission result is uncertain. Your draft is preserved; retry with the same request key."
            : "Kết quả gửi chưa xác định. Bản nháp đã được giữ lại; hãy thử gửi lại với cùng khóa yêu cầu.",
        );
      } else if (raw !== null) {
        clearPendingRequest(accountId);
      }
    });
    return () => {
      active = false;
      alive.current = false;
      URL.revokeObjectURL(objectUrl.current);
    };
  }, [loadMyProposals]);

  function previewImage(selected: File | null) {
    URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = selected ? URL.createObjectURL(selected) : "";
    setPreviewUrl(objectUrl.current);
  }

  async function selectImage(event: ChangeEvent<HTMLInputElement>) {
    if (submitting.current || pendingRequest.current) return;
    const input = event.currentTarget, selected = input.files?.[0] ?? null;
    const version = ++imageVersion.current;
    const epoch = api.getVersion();
    imageValidating.current = !!selected;
    requestId.current = null;
    lastRejectedBody.current = null;
    setError(""); setNotice(""); setUploadedMedia(null); setFile(null); previewImage(null);
    if (!selected) return;
    let valid = false;
    try { valid = await isActualImage(selected); } catch { /* Unreadable files are rejected like invalid images. */ }
    if (!alive.current || version !== imageVersion.current || api.getVersion() !== epoch) return;
    imageValidating.current = false;
    if (!valid) {
      input.value = "";
      setError(
        isEn
          ? "Select a valid JPEG, PNG, GIF, or WebP image up to 10 MB."
          : "Chọn ảnh JPEG, PNG, GIF hoặc WebP hợp lệ tối đa 10 MB.",
      );
      return;
    }
    setFile(selected);
    previewImage(selected);
  }

  function clearDraft(proposal: ProposalView, accountId: string | undefined) {
    pendingRequest.current = null;
    lastRejectedBody.current = null;
    clearPendingRequest(accountId);
    // Cache the PENDING proposal so the SHARE/REVIEW composer can pick it immediately.
    if (accountId) rememberPendingProposal(accountId, proposal, getSessionStorage());
    setName("");
    setPrimaryCategoryId("");
    addressRef.current = "";
    addressSourceRef.current = "user";
    verifiedAddressRef.current = null;
    setAddress("");
    setVerifiedAddress(null);
    setGeocodeHint("");
    setGeocodeError("");
    setSuggestions([]);
    setSuggestionsOpen(false);
    setReverseSuggestion(null);
    setCoordinates(null);
    latestCoordinates.current = null;
    setFile(null);
    setUploadedMedia(null);
    setUncertain(false);
    requestId.current = null;
    previewImage(null);
    if (imageInput.current) imageInput.current.value = "";
    setError("");
    setNotice(isEn ? "Proposal submitted and confirmed by the server." : "Đã gửi đề xuất và máy chủ đã xác nhận.");
    setMyProposals(prev => [proposal, ...prev.filter(item => item.id !== proposal.id)]);
    void loadMyProposals();
    return proposal;
  }

  function openComposerWithProposal(proposal: ProposalView) {
    if (proposal.status !== "PENDING") return;
    const accountId = currentAccountId();
    if (accountId) rememberPendingProposal(accountId, proposal, getSessionStorage());
    if (typeof social?.setComposerDraft === "function") {
      social.setComposerDraft(current => openComposerDraftForProposal(current, proposal));
    }
    if (typeof social?.openComposer === "function") {
      social.openComposer();
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const existingFrozen = pendingRequest.current;
    let resolvedPoint = latestCoordinates.current;
    let placeAddress = address.normalize("NFC").trim();

    if (!existingFrozen) {
      if (imageValidating.current) {
        setError(
          isEn
            ? "Validating image. Please submit again once the image is ready."
            : "Đang kiểm tra ảnh. Vui lòng gửi lại khi ảnh sẵn sàng.",
        );
        return;
      }
      const placeName = name.trim(), placeCategory = primaryCategoryId.trim();
      setError(""); setNotice(""); setGeocodeError("");
      if (!placeName || !placeCategory || !PROPOSAL_CATEGORIES.some(item => item.id === placeCategory)) {
        setError(isEn ? "Enter a place name and category." : "Vui lòng nhập tên địa điểm và danh mục.");
        return;
      }
      if (file && imageInput.current?.files?.[0] !== file) {
        setError(
          isEn
            ? "The selected image changed. Check the image and submit again."
            : "Ảnh đã chọn vừa thay đổi. Kiểm tra lại ảnh rồi gửi lại.",
        );
        return;
      }
      if (!file && !uploadedMedia) {
        setError(isEn ? "Select a place image before submitting." : "Vui lòng chọn ảnh địa điểm trước khi gửi.");
        return;
      }
      if (!placeAddress && !resolvedPoint) {
        setError(
          isEn
            ? "Enter a street address or select a map pin."
            : "Vui lòng nhập địa chỉ đường hoặc chọn ghim trên bản đồ.",
        );
        return;
      }
      if (placeAddress) {
        const addressIssue = validateProposalAddress(placeAddress, locale);
        if (addressIssue) {
          setError(addressIssue);
          return;
        }
      }
    } else {
      setError(""); setNotice("");
    }

    submitting.current = true; setBusy(true);
    const epoch = api.getVersion();
    const accountId = currentAccountId();
    const current = () => alive.current && api.getVersion() === epoch;
    let creating = false;
    let activeRequest: FrozenProposalRequest | null = existingFrozen;
    try {
      if (!activeRequest) {
        // When Google Maps is ready and the user typed an address without dropping a pin,
        // verify & geocode the address so non-existent gibberish addresses are blocked.
        // If Geocoding is unavailable (e.g. zero-key Leaflet fallback or disabled API), allow manual street-address submit.
        if (
          placeAddress &&
          !resolvedPoint &&
          pickerOpen &&
          pickerStatus === "ready" &&
          verifiedAddressRef.current !== placeAddress
        ) {
          const outcome = pickerControls.current
            ? await pickerControls.current.geocodeAddress(placeAddress)
            : ({ ok: false, reason: "unavailable" } as const);
          if (!current()) return;
          if (!outcome.ok) {
            if (outcome.reason === "ambiguous") {
              setSuggestions(outcome.suggestions);
              setSuggestionsOpen(outcome.suggestions.length > 0);
              setError(
                isEn
                  ? "Could not match the exact house number or area. Pick a suggestion below or drop a pin directly on the map before submitting."
                  : "Chưa khớp chính xác số nhà hoặc khu vực. Vui lòng chọn một gợi ý bên dưới hoặc đặt ghim trực tiếp trên bản đồ trước khi gửi.",
              );
              return;
            }
            if (outcome.reason === "rate_limited") {
              setError(
                isEn
                  ? "Address lookup is temporarily rate-limited. Wait a few seconds and retry, or drop a pin directly on the map."
                  : "Tra cứu địa chỉ tạm thời vượt giới hạn lượt gọi. Vui lòng thử lại sau vài giây hoặc đặt ghim trực tiếp trên bản đồ.",
              );
              return;
            }
            if (outcome.reason === "zero_results") {
              const isLeaflet = pickerControls.current?.provider === "leaflet";
              setError(
                isEn
                  ? isLeaflet
                    ? "Could not verify this address on the map. Pick a suggestion, enter a real address, or drop a pin on the map."
                    : "Could not verify this address on Google Maps. Pick a suggestion, enter a real address, or drop a pin on the map."
                  : isLeaflet
                    ? "Không tìm thấy địa chỉ này trên bản đồ. Vui lòng chọn từ gợi ý, nhập địa chỉ có thật hoặc đặt ghim trực tiếp trên bản đồ."
                    : "Không tìm thấy địa chỉ này trên Google Maps. Vui lòng chọn từ gợi ý, nhập địa chỉ có thật hoặc đặt ghim trực tiếp trên bản đồ.",
              );
              return;
            }
          } else {
            resolvedPoint = outcome.point;
            latestCoordinates.current = outcome.point;
            setCoordinates(outcome.point);
            verifiedAddressRef.current = placeAddress;
            setVerifiedAddress(placeAddress);
            placeAddress = addressRef.current.normalize("NFC").trim() || placeAddress;
          }
        }

        const placeName = name.trim(), placeCategory = primaryCategoryId.trim();
        let media = uploadedMedia;
        if (!media && file) {
          const form = new FormData();
          form.append("file", file);
          form.append("purpose", "POST");
          const rawMedia = await api.request<unknown>("/api/media/upload", { method: "POST", body: form });
          if (!current()) return;
          const parsedMedia = parseUploadResponse(rawMedia);
          if (!parsedMedia) {
            throw new Error(
              isEn ? "Invalid image upload response." : "Phản hồi tải ảnh lên không hợp lệ.",
            );
          }
          media = parsedMedia;
          setUploadedMedia(media);
        }
        if (!media) {
          throw new Error(
            isEn
              ? "Uploaded image was not found. Please select the image again."
              : "Không tìm thấy ảnh đã tải lên. Vui lòng chọn lại ảnh.",
          );
        }

        const body: CreateProposalBody = {
          name: placeName,
          primaryCategoryId: placeCategory,
          imageIds: [media.id],
          ...(placeAddress ? { address: placeAddress } : {}),
          ...(resolvedPoint ? { latitude: resolvedPoint.latitude, longitude: resolvedPoint.longitude } : {}),
        };
        const serializedBody = JSON.stringify(body);
        if (lastRejectedBody.current !== null && lastRejectedBody.current !== serializedBody) {
          requestId.current = null;
          lastRejectedBody.current = null;
        }
        const key = requestId.current ?? (requestId.current = window.crypto.randomUUID());
        activeRequest = { key, body };
        pendingRequest.current = activeRequest;
        savePendingRequest(accountId, activeRequest);
      }

      creating = true;
      const rawProposal = await api.request<unknown>("/api/place-proposals", {
        method: "POST",
        headers: { "Idempotency-Key": activeRequest.key },
        body: activeRequest.body,
      });
      if (!current()) {
        pendingRequest.current = existingFrozen;
        return;
      }
      const proposal = parseProposalView(rawProposal);
      if (!proposal || !matchesCreatedProposal(proposal, activeRequest.body)) {
        throw new Error(
          isEn ? "Invalid proposal creation response." : "Phản hồi tạo đề xuất từ máy chủ không hợp lệ.",
        );
      }
      clearDraft(proposal, accountId);
    } catch (cause) {
      if (!current() || cause instanceof SessionChangedError) {
        pendingRequest.current = existingFrozen;
        return;
      }
      if (
        creating &&
        cause instanceof ApiError &&
        cause.status >= 400 &&
        cause.status < 500 &&
        cause.status !== 408 &&
        cause.status !== 409 &&
        cause.status !== 429
      ) {
        pendingRequest.current = null;
        clearPendingRequest(accountId);
        lastRejectedBody.current = activeRequest ? JSON.stringify(activeRequest.body) : null;
        setUncertain(false);
        setError(
          sanitizeUiError(
            cause,
            isEn ? "Proposal could not be saved. Please check your details." : "Không thể lưu đề xuất. Vui lòng kiểm tra lại thông tin.",
            locale,
          ),
        );
      } else if (creating) {
        setUncertain(true);
        if (cause instanceof ApiError && cause.status === 409) {
          setError(
            isEn
              ? "Request key was already used with different data; your draft is preserved to avoid duplicate submission."
              : "Khóa yêu cầu đã được dùng cho dữ liệu khác; bản nháp được giữ lại để tránh gửi trùng.",
          );
        } else {
          setError(
            isEn
              ? "Submission result is uncertain. Your draft is preserved; retry with the same request key."
              : "Kết quả gửi chưa xác định. Bản nháp đã được giữ lại; hãy thử gửi lại với cùng khóa yêu cầu.",
          );
        }
      } else {
        setError(
          sanitizeUiError(
            cause,
            isEn ? "Unable to submit proposal. Please try again." : "Không thể gửi đề xuất. Vui lòng thử lại.",
            locale,
          ),
        );
      }
    } finally {
      if (current()) {
        submitting.current = false;
        setBusy(false);
      }
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <section className="bento-shell w-full" aria-labelledby="proposal-heading">
        <div className="bento-core space-y-5 p-5 sm:p-6">
          <header className="space-y-1.5">
            <h2 id="proposal-heading" className="sr-only">
              {isEn ? "Suggest a place" : t("proposals.pageTitle")}
            </h2>
            <p className="page-intro !mb-1">
              {isEn
                ? "Add a photo and either an address or a map pin."
                : "Thêm ảnh và địa chỉ hoặc ghim trên bản đồ."}
            </p>
            <p className="text-xs text-muted-foreground m-0">
              {isEn
                ? "Moderators review each proposal before it appears publicly."
                : "Quản trị viên duyệt đề xuất trước khi hiển thị công khai."}
            </p>
          </header>
          <form data-form="place-proposal" className="space-y-5" onSubmit={submit}>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="proposal-image" className="!my-0 !block text-sm !font-medium">
                {isEn ? "Place image *" : "Ảnh địa điểm *"}
              </label>
              <div
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed px-4 py-3"
                style={{
                  borderColor: "var(--border-strong)",
                  backgroundColor: "var(--surface-subtle)",
                }}
              >
                <div className="min-w-0 flex-1">
                  <p className="m-0 text-sm font-medium break-words" style={{ color: "var(--text-main)" }}>
                    {file
                      ? file.name
                      : isEn
                        ? "Photo required: JPEG, PNG, GIF or WebP, up to 10 MB"
                        : "Bắt buộc có ảnh: JPEG, PNG, GIF hoặc WebP, tối đa 10 MB"}
                  </p>
                  <p className="m-0 text-xs" style={{ color: "var(--text-sub)" }}>
                    {file
                      ? `${Math.max(1, Math.round(file.size / 1024))} KB`
                      : isEn
                        ? "Helps reviewers verify the right branch."
                        : "Giúp quản trị viên xác minh đúng chi nhánh."}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || uncertain}
                  onClick={() => imageInput.current?.click()}
                  className="rounded-lg px-3.5 min-h-[40px] text-xs font-semibold shrink-0"
                >
                  {file ? (isEn ? "Change photo" : "Đổi ảnh") : isEn ? "Choose photo" : "Chọn ảnh"}
                </Button>
                <input
                  ref={imageInput}
                  id="proposal-image"
                  name="image"
                  type="file"
                  accept="image/jpeg,image/png,image/gif,image/webp"
                  aria-label={t("proposals.imageLabel")}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? "proposal-form-error" : undefined}
                  className="sr-only"
                  onChange={event => void selectImage(event)}
                  disabled={busy || uncertain}
                />
              </div>
              {previewUrl && <img src={previewUrl} alt={t("proposals.imageAlt")} className="max-h-64 max-w-full self-start rounded-xl object-cover border border-border" />}
              {!previewUrl && uploadedMedia && (
                <p data-preserved-media={uploadedMedia.id} className="text-sm text-muted-foreground">
                  {isEn
                    ? "Uploaded photo preserved and ready to retry."
                    : "Đã giữ lại ảnh đã tải lên và sẵn sàng gửi lại."}
                </p>
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="proposal-name" className="!my-0 !block text-sm !font-medium">
                {isEn ? "Place name *" : `${t("proposals.nameLabel")} *`}
              </label>
              <input
                id="proposal-name"
                name="name"
                placeholder={isEn ? "e.g. Goc San Coffee…" : "Ví dụ: Cà phê Góc Sân…"}
                aria-label={t("proposals.nameLabel")}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "proposal-form-error" : undefined}
                className="w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/30"
                value={name}
                onChange={event => {
                  if (!submitting.current && !pendingRequest.current) setName(event.target.value);
                }}
                disabled={busy || uncertain}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="proposal-category" className="!my-0 !block text-sm !font-medium">
                {isEn ? "Category *" : `${t("proposals.categoryLabel")} *`}
              </label>
              <select
                id="proposal-category"
                name="primaryCategoryId"
                aria-label={t("proposals.categoryLabel")}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "proposal-form-error" : undefined}
                className="w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/30"
                value={primaryCategoryId}
                onChange={event => {
                  if (!submitting.current && !pendingRequest.current) setPrimaryCategoryId(event.target.value);
                }}
                disabled={busy || uncertain}
              >
                <option value="">{isEn ? "Select a category" : "Chọn danh mục"}</option>
                {PROPOSAL_CATEGORIES.map(item => (
                  <option key={item.id} value={item.id}>
                    {proposalCategoryLabel(item.id, item.label, isEn)}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="proposal-address" className="!my-0 !block text-sm !font-medium">
                {isEn ? "Address (required without a pin)" : "Địa chỉ (bắt buộc nếu chưa ghim)"}
              </label>
              <div className="relative">
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    id="proposal-address"
                    name="address"
                    autoComplete="off"
                    placeholder={
                      isEn
                        ? "e.g. 18B Nguyen Thi Minh Khai, District 1…"
                        : "Ví dụ: 18B Nguyễn Thị Minh Khai, Quận 1…"
                    }
                    aria-label={t("proposals.addressLabel")}
                    aria-invalid={error || geocodeError ? true : undefined}
                    aria-describedby={error ? "proposal-form-error" : undefined}
                    className="w-full flex-1 rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/30"
                    value={address}
                    onChange={event => {
                      if (!submitting.current && !pendingRequest.current) {
                        updateAddressField(event.target.value, "user");
                      }
                    }}
                    onKeyDown={handleAddressKeyDown}
                    onBlur={handleAddressBlur}
                    disabled={busy || uncertain}
                  />
                  {pickerOpen && pickerStatus === "ready" && (
                    <Button
                      type="button"
                      variant="outline"
                      data-action="geocode-address"
                      disabled={busy || uncertain || geocoding || !address.trim()}
                      onMouseDown={event => event.preventDefault()}
                      onClick={() => void geocodeCurrentAddress()}
                      className="rounded-xl px-3.5 min-h-[42px] text-xs font-semibold shrink-0 gap-1.5"
                    >
                      <Search size={14} aria-hidden="true" />
                      <span>
                        {geocoding
                          ? isEn
                            ? "Locating…"
                            : "Đang tìm…"
                          : isEn
                            ? "Find on map"
                            : "Tìm trên bản đồ"}
                      </span>
                    </Button>
                  )}
                </div>

                {suggestionsOpen && suggestions.length > 0 && (
                  <ul
                    role="listbox"
                    data-testid="address-suggestions"
                    aria-label={isEn ? "Address suggestions" : "Gợi ý địa chỉ"}
                    className="mt-1.5 max-h-56 overflow-y-auto rounded-xl border p-1 shadow-lg list-none m-0 space-y-0.5"
                    style={{
                      backgroundColor: "var(--surface-solid)",
                      borderColor: "var(--border-strong)",
                    }}
                  >
                    {suggestions.map(item => (
                      <li key={item.placeId} role="presentation">
                        <button
                          type="button"
                          role="option"
                          aria-selected={false}
                          data-place-id={item.placeId}
                          onMouseDown={event => event.preventDefault()}
                          onClick={() => void pickSuggestion(item)}
                          className="w-full rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-[var(--surface-subtle)] flex items-start gap-2 cursor-pointer border-0 bg-transparent"
                          style={{ color: "var(--text-main)" }}
                        >
                          <MapPin
                            size={14}
                            className="mt-0.5 shrink-0"
                            style={{ color: "var(--accent-ink)" }}
                            aria-hidden="true"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block font-medium leading-snug">{item.mainText}</span>
                            {item.secondaryText && (
                              <span
                                className="block text-xs leading-snug truncate"
                                style={{ color: "var(--text-sub)" }}
                              >
                                {item.secondaryText}
                              </span>
                            )}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {verifiedAddress && coordinates && (
                <p
                  data-testid="address-verified-hint"
                  className="m-0 inline-flex items-center gap-1.5 text-xs font-medium"
                  style={{ color: "var(--status-open)" }}
                >
                  <CheckCircle2 size={13} aria-hidden="true" />
                  <span>
                    {geocodeHint ||
                      (mapProvider === "leaflet"
                        ? isEn
                          ? "Verified on the map."
                          : "Đã xác minh vị trí trên bản đồ."
                        : isEn
                          ? "Verified on Google Maps."
                          : "Đã xác minh vị trí trên Google Maps.")}
                  </span>
                </p>
              )}

              {!verifiedAddress && geocodeHint && (
                <p className="m-0 text-xs text-muted-foreground">{geocodeHint}</p>
              )}

              {geocodeError && (
                <p role="alert" data-testid="geocode-error" className="m-0 text-xs text-destructive">
                  {geocodeError}
                </p>
              )}

              {reverseSuggestion && (
                <div
                  data-testid="reverse-geocode-suggestion"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs"
                  style={{
                    backgroundColor: "var(--surface-subtle)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-main)",
                  }}
                >
                  <span className="min-w-0 flex-1 break-words">
                    {isEn ? "Address from map pin: " : "Địa chỉ theo ghim bản đồ: "}
                    <strong>{reverseSuggestion}</strong>
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-action="apply-reverse-address"
                    className="h-7 rounded-full px-3 text-xs shrink-0"
                    onClick={() => {
                      const accepted = reverseSuggestion;
                      updateAddressField(accepted, "reverse");
                      verifiedAddressRef.current = accepted;
                      setVerifiedAddress(accepted);
                      setReverseSuggestion(null);
                      setGeocodeHint(
                        isEn ? "Updated address from map pin." : "Đã cập nhật địa chỉ theo ghim bản đồ.",
                      );
                    }}
                  >
                    {isEn ? "Use this address" : "Dùng địa chỉ này"}
                  </Button>
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                className="rounded-full"
                data-action="toggle-proposal-map"
                aria-expanded={pickerOpen}
                aria-controls="proposal-location"
                onClick={() => setPickerOpen(open => !open)}
                disabled={busy || uncertain}
              >
                {pickerOpen ? (isEn ? "Hide map" : "Ẩn bản đồ") : (isEn ? "Show map" : "Hiện bản đồ")}
              </Button>
              {coordinates && (
                <Button
                  type="button"
                  variant="outline"
                  className="rounded-full"
                  data-action="remove-proposal-pin"
                  onClick={() => selectPoint(null)}
                  disabled={busy || uncertain}
                >
                  {isEn ? "Remove pin" : "Bỏ ghim"}
                </Button>
              )}
            </div>

            <div
              id="proposal-location"
              data-selected-location={coordinates ? "true" : "false"}
              data-picker-status={pickerOpen ? pickerStatus : "closed"}
              className={
                pickerOpen
                  ? [
                      "space-y-3",
                      "[&_section]:!border-[var(--border-subtle)] [&_section]:!bg-[var(--surface-subtle)]",
                      pickerStatus === "error"
                        ? "[&_[role='alert']]:!text-[var(--danger)]"
                        : "[&_[role='alert']]:!text-[var(--text-sub)]",
                    ].join(" ")
                  : undefined
              }
            >
              {pickerOpen && (
                <ProposalLocationPicker
                  value={coordinates}
                  onChange={selectPoint}
                  disabled={busy || uncertain}
                  locale={locale}
                  onStatusChange={handlePickerStatusChange}
                  onReverseGeocode={handleReverseGeocode}
                  controlsRef={pickerControls}
                />
              )}
              {!pickerOpen && coordinates && (
                <p className="rounded-xl border border-border bg-background px-3 py-2 text-sm font-medium tabular-nums">
                  {isEn ? "Selected pin:" : "Ghim đã chọn:"} {coordinates.latitude}, {coordinates.longitude}
                </p>
              )}
            </div>

            {error && (
              <p
                id="proposal-form-error"
                role="alert"
                className="rounded-xl border border-destructive/25 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive"
              >
                {error}
              </p>
            )}
            {uncertain && (
              <p role="status" className="rounded-xl border border-border bg-secondary/50 px-3.5 py-2.5 text-sm text-muted-foreground">
                {isEn
                  ? "Draft is temporarily locked to replay the same request key."
                  : "Bản nháp đang tạm khóa để gửi lại cùng khóa yêu cầu."}
              </p>
            )}
            {notice && (
              <p role="status" className="rounded-xl border border-border bg-secondary/50 px-3.5 py-2.5 text-sm font-medium">
                {notice}
              </p>
            )}
            <Button
              type="submit"
              className="rounded-full px-5 font-semibold disabled:opacity-50"
              style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}
              data-action="submit-proposal"
              disabled={busy || geocoding}
            >
              {busy
                ? (isEn ? "Sending…" : t("proposals.submitting"))
                : uncertain
                  ? (isEn ? "Retry with same request key" : "Thử lại với cùng khóa yêu cầu")
                  : (isEn ? "Submit proposal" : t("proposals.submit"))}
            </Button>
          </form>
        </div>
      </section>

      <section
        className="bento-shell w-full"
        data-testid="my-proposals-section"
        aria-labelledby="my-proposals-heading"
      >
        <div className="bento-core space-y-4 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <h2
                id="my-proposals-heading"
                className="m-0 text-base font-bold tracking-tight"
                style={{ color: "var(--text-main)" }}
              >
                {isEn ? "My proposals" : "Đề xuất của tôi"}
              </h2>
              <p className="m-0 text-xs" style={{ color: "var(--text-sub)" }}>
                {isEn
                  ? "Track review status or draft a post attached to your pending proposals."
                  : "Theo dõi trạng thái duyệt hoặc viết bài chờ gắn với các đề xuất đang chờ duyệt của bạn."}
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-action="refresh-my-proposals"
              disabled={myProposalsLoading}
              onClick={() => void loadMyProposals()}
              className="rounded-full text-xs gap-1.5"
            >
              <RefreshCw size={13} aria-hidden="true" />
              <span>{isEn ? "Refresh" : "Làm mới"}</span>
            </Button>
          </div>

          {myProposalsLoading && myProposals.length === 0 && (
            <p className="m-0 text-sm text-muted-foreground">
              {isEn ? "Loading your proposals…" : "Đang tải đề xuất của bạn…"}
            </p>
          )}

          {myProposalsError && (
            <p className="m-0 text-sm text-destructive">{myProposalsError}</p>
          )}

          {!myProposalsLoading && !myProposalsError && myProposals.length === 0 && (
            <p
              data-testid="my-proposals-empty"
              className="m-0 rounded-xl border border-dashed px-4 py-4 text-sm text-muted-foreground"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              {isEn
                ? "You haven't submitted any place proposals yet."
                : "Bạn chưa gửi đề xuất địa điểm nào."}
            </p>
          )}

          {myProposals.length > 0 && (
            <ul
              data-testid="my-proposals-list"
              className="m-0 list-none space-y-2.5 p-0"
            >
              {myProposals.map(item => {
                const catEntry = PROPOSAL_CATEGORIES.find(c => c.id === item.primaryCategoryId);
                const catLabel = proposalCategoryLabel(
                  item.primaryCategoryId,
                  catEntry?.label ?? item.primaryCategoryId,
                  isEn,
                );
                const createdLabel = formatProposalDate(item.createdAt, isEn);
                const isPending = item.status === "PENDING";
                const isApproved = item.status === "APPROVED";
                const isRejected = item.status === "REJECTED";

                return (
                  <li
                    key={item.id}
                    data-my-proposal-id={item.id}
                    data-proposal-status={item.status}
                    className="rounded-xl border p-3.5 space-y-2"
                    style={{
                      backgroundColor: "var(--surface-subtle)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="m-0 text-sm font-semibold break-words" style={{ color: "var(--text-main)" }}>
                          {item.name}
                        </p>
                        <p className="m-0 text-xs break-words" style={{ color: "var(--text-sub)" }}>
                          {catLabel}
                          {item.address
                            ? ` · ${item.address}`
                            : item.latitude !== undefined && item.longitude !== undefined
                              ? ` · ${item.latitude.toFixed(4)}, ${item.longitude.toFixed(4)}`
                              : ""}
                          {createdLabel ? ` · ${createdLabel}` : ""}
                        </p>
                      </div>

                      <span
                        data-testid="proposal-status-pill"
                        className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold shrink-0"
                        style={
                          isApproved
                            ? { backgroundColor: "var(--status-open-soft)", color: "var(--status-open)" }
                            : isRejected
                              ? {
                                  backgroundColor: "color-mix(in srgb, var(--danger) 12%, transparent)",
                                  color: "var(--danger)",
                                }
                              : { backgroundColor: "var(--score-amber-soft)", color: "var(--score-amber)" }
                        }
                      >
                        {isApproved ? (
                          <CheckCircle2 size={12} aria-hidden="true" />
                        ) : isRejected ? (
                          <XCircle size={12} aria-hidden="true" />
                        ) : (
                          <Clock size={12} aria-hidden="true" />
                        )}
                        <span>
                          {isApproved
                            ? isEn ? "Approved" : "Đã duyệt"
                            : isRejected
                              ? isEn ? "Rejected" : "Bị từ chối"
                              : isEn ? "Pending review" : "Đang chờ duyệt"}
                        </span>
                      </span>
                    </div>

                    {isRejected && item.rejectionReason && (
                      <p
                        data-testid="proposal-rejection-reason"
                        className="m-0 rounded-lg border px-3 py-1.5 text-xs break-words"
                        style={{
                          borderColor: "color-mix(in srgb, var(--danger) 30%, var(--border-subtle))",
                          backgroundColor: "color-mix(in srgb, var(--danger) 8%, var(--surface-solid))",
                          color: "var(--text-main)",
                        }}
                      >
                        <strong>{isEn ? "Rejection reason: " : "Lý do từ chối: "}</strong>
                        {item.rejectionReason}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {isPending && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          data-action="write-post-for-proposal"
                          data-proposal-id={item.id}
                          onClick={() => openComposerWithProposal(item)}
                          className="rounded-full text-xs gap-1.5"
                        >
                          <PenSquare size={12} aria-hidden="true" />
                          <span>{isEn ? "Write a post for this proposal" : "Viết bài cho đề xuất này"}</span>
                        </Button>
                      )}
                      {isApproved && item.placeId && (
                        <Link
                          href={`/places/${encodeURIComponent(item.placeId)}`}
                          data-testid="approved-proposal-place-link"
                          className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold no-underline hover:underline"
                          style={{
                            borderColor: "var(--border-accent)",
                            backgroundColor: "var(--accent-soft)",
                            color: "var(--accent-ink)",
                          }}
                        >
                          <span>{isEn ? "View approved place" : "Xem địa điểm đã duyệt"}</span>
                          <ExternalLink size={12} aria-hidden="true" />
                        </Link>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
