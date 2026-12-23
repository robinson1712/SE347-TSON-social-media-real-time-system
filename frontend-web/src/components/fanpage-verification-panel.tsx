"use client";

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  CheckCircle2,
  CircleAlert,
  ImagePlus,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import "@/app/pages/fanpage.css";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  listMyVerifications,
  searchPlaces,
  submitPageVerification,
  uploadFanpageMedia,
} from "@/lib/fanpage-api";
import {
  EVIDENCE_TYPES,
  FANPAGE_EVIDENCE_MAX_FILES,
  FANPAGE_IMAGE_TYPES,
  isVerifiablePlaceStatus,
  mapFanpageError,
  requiredEvidenceTypesForCategory,
  validateFanpageImageFile,
  validateVerificationDraft,
  type EvidenceType,
  type FanpageDto,
  type VerificationDto,
  type VerificationStatus,
} from "@/lib/fanpage-contract";
import {
  DEFAULT_LOCALE,
  resolveLocaleTools,
  translate,
  type CopyKey,
  type Locale,
} from "@/lib/i18n";
import {
  businessStatusLabel,
  categoryDisplayName,
  type PlaceDetail,
} from "@/lib/place-contract";
import { useSocial } from "./social-provider";

type DraftEvidenceItem = {
  localId: string;
  type: EvidenceType;
  file: File | null;
  previewUrl: string;
  mediaId?: string;
};

function safeLocale(social: unknown): {
  locale: Locale;
  t: (key: CopyKey, params?: Record<string, string | number>) => string;
} {
  if (typeof resolveLocaleTools === "function") {
    return resolveLocaleTools(
      social as { locale?: unknown; setLocale?: (next: Locale) => void },
    );
  }
  return {
    locale: DEFAULT_LOCALE,
    t: (key, params) =>
      typeof translate === "function"
        ? translate(DEFAULT_LOCALE, key, params)
        : String(key),
  };
}

function evidenceTypeLabel(type: EvidenceType, locale: Locale): string {
  const isEn = locale === "en";
  switch (type) {
    case "SPACE":
      return isEn ? "Venue space photo" : "Ảnh không gian quán";
    case "MENU":
      return isEn ? "Menu photo" : "Ảnh thực đơn";
    case "CATALOG":
      return isEn ? "Product catalog photo" : "Ảnh danh mục sản phẩm";
    case "LICENSE":
      return isEn ? "Business license" : "Giấy phép kinh doanh";
    default:
      return type;
  }
}

function verificationStatusText(
  status: VerificationStatus,
  t: (key: CopyKey) => string,
): string {
  switch (status) {
    case "APPROVED":
      return t("fanpage.statusApproved");
    case "REJECTED":
      return t("fanpage.statusRejected");
    case "CONFLICT":
      return t("fanpage.statusConflict");
    default:
      return t("fanpage.statusPending");
  }
}

async function hasValidImageSignature(file: File): Promise<boolean> {
  if (typeof file.slice !== "function" || typeof file.arrayBuffer !== "function") {
    return true;
  }
  try {
    const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    if (bytes.length < 4) return false;
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const isPng =
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47;
    const isGif =
      bytes[0] === 0x47 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x38;
    const isWebp =
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50;
    if (!isJpeg && !isPng && !isGif && !isWebp) return false;
    if (typeof createImageBitmap === "function") {
      const bitmap = await createImageBitmap(file);
      bitmap.close();
    }
    return true;
  } catch {
    return false;
  }
}

export function FanpageVerificationPanel({
  page,
  isOwner,
  onSubmitted,
}: {
  page: FanpageDto;
  isOwner: boolean;
  onSubmitted?: (verification: VerificationDto) => void;
}) {
  const social = useSocial();
  const { locale, t } = safeLocale(social);

  const [history, setHistory] = useState<VerificationDto[]>([]);
  const [places, setPlaces] = useState<PlaceDetail[]>([]);
  const [placeQuery, setPlaceQuery] = useState("");
  const [selectedPlace, setSelectedPlace] = useState<PlaceDetail | null>(null);
  const [businessCategory, setBusinessCategory] = useState("");
  const [evidenceType, setEvidenceType] = useState<EvidenceType>("SPACE");
  const [evidenceItems, setEvidenceItems] = useState<DraftEvidenceItem[]>([]);
  const [businessRegistration, setBusinessRegistration] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const previewUrlsRef = useRef<string[]>([]);
  const evidenceSeqRef = useRef(0);

  useEffect(() => {
    let alive = true;
    void listMyVerifications(0, 50)
      .then((res) => {
        if (alive) {
          setHistory(res.content.filter((item) => item.fanpageId === page.id));
        }
      })
      .catch(() => {
        /* non-blocking history lookup */
      });
    if (isOwner) {
      void searchPlaces("", 0, 20)
        .then((res) => {
          if (alive) setPlaces(res.content);
        })
        .catch(() => {
          /* non-blocking initial place search */
        });
    }
    return () => {
      alive = false;
    };
  }, [page.id, isOwner]);

  useEffect(() => {
    return () => {
      for (const url of previewUrlsRef.current) {
        if (url.startsWith("blob:")) URL.revokeObjectURL(url);
      }
      previewUrlsRef.current = [];
    };
  }, []);

  async function handleSearchPlaces() {
    setError("");
    try {
      const res = await searchPlaces(placeQuery, 0, 20);
      setPlaces(res.content);
    } catch (cause) {
      setError(mapFanpageError(cause, "general", locale));
    }
  }

  async function handleFileSelect(event: ChangeEvent<HTMLInputElement>) {
    setError("");
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    if (evidenceItems.length >= FANPAGE_EVIDENCE_MAX_FILES) {
      setError(
        locale === "en"
          ? `Maximum ${FANPAGE_EVIDENCE_MAX_FILES} evidence images allowed.`
          : `Chỉ được đính kèm tối đa ${FANPAGE_EVIDENCE_MAX_FILES} ảnh minh chứng.`,
      );
      return;
    }

    const fileError = validateFanpageImageFile(file, locale);
    if (fileError) {
      setError(fileError);
      return;
    }

    const validImage = await hasValidImageSignature(file);
    if (!validImage) {
      setError(
        locale === "en"
          ? "Selected file is not a valid image."
          : "Tệp đã chọn không phải là ảnh hợp lệ.",
      );
      return;
    }

    const previewUrl =
      typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
        ? URL.createObjectURL(file)
        : "";
    if (previewUrl) previewUrlsRef.current.push(previewUrl);
    const item: DraftEvidenceItem = {
      localId: `ev-${++evidenceSeqRef.current}`,
      type: evidenceType,
      file,
      previewUrl,
    };
    setEvidenceItems((prev) => [...prev, item]);
  }

  function handleRemoveEvidence(localId: string) {
    setEvidenceItems((prev) => {
      const target = prev.find((item) => item.localId === localId);
      if (target?.previewUrl?.startsWith("blob:")) {
        URL.revokeObjectURL(target.previewUrl);
        previewUrlsRef.current = previewUrlsRef.current.filter(
          (url) => url !== target.previewUrl,
        );
      }
      return prev.filter((item) => item.localId !== localId);
    });
  }

  const requiredTypes = requiredEvidenceTypesForCategory(
    selectedPlace?.primaryCategoryId,
    businessCategory,
  );
  const presentTypes = new Set(evidenceItems.map((item) => item.type));
  const selectedPlaceBlocked =
    selectedPlace !== null &&
    !isVerifiablePlaceStatus(selectedPlace.businessStatus);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setNotice("");

    const draftValidation = validateVerificationDraft(
      {
        placeId: selectedPlace?.id ?? "",
        placeBusinessStatus: selectedPlace?.businessStatus,
        placeCategory: selectedPlace?.primaryCategoryId,
        businessCategory,
        evidence: evidenceItems.map((item) => ({
          mediaId: item.mediaId ?? item.localId,
          type: item.type,
        })),
        contactEmail,
        contactPhone,
      },
      locale,
    );

    if (draftValidation) {
      setError(draftValidation);
      return;
    }

    if (!selectedPlace) return;
    setSubmitting(true);
    try {
      const uploadedItems: DraftEvidenceItem[] = [];
      for (const item of evidenceItems) {
        if (item.mediaId) {
          uploadedItems.push(item);
          continue;
        }
        if (!item.file) {
          throw new Error(
            locale === "en"
              ? "Missing evidence file to upload."
              : "Thiếu tệp ảnh minh chứng để tải lên.",
          );
        }
        const uploaded = await uploadFanpageMedia(item.file, "PAGE");
        uploadedItems.push({ ...item, mediaId: uploaded.id });
      }
      setEvidenceItems(uploadedItems);

      const submitted = await submitPageVerification(page.id, {
        placeId: selectedPlace.id,
        businessCategory: businessCategory.trim() || undefined,
        evidence: uploadedItems.map((item) => ({
          mediaId: item.mediaId as string,
          type: item.type,
        })),
        businessRegistration: businessRegistration.trim() || undefined,
        contactPhone: contactPhone.trim() || undefined,
        contactEmail: contactEmail.trim() || undefined,
        note: note.trim() || undefined,
      });

      setHistory((prev) => [submitted, ...prev]);
      setNotice(t("fanpage.verifySubmittedOk"));
      onSubmitted?.(submitted);
    } catch (cause) {
      setError(mapFanpageError(cause, "submit_verification", locale));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex flex-col gap-4 min-w-0">
      <div className="bento-shell">
        <section className="bento-core p-4 sm:p-5 flex flex-col gap-4">
          <h2
            className="m-0 text-base font-bold"
            style={{ color: "var(--text-main)" }}
          >
            {t("fanpage.verifyHeading")}
          </h2>

          {!isOwner ? (
            <div role="status" className="fanpage-status-banner fanpage-wrap">
              {t("fanpage.verifyOwnerOnly")}
            </div>
          ) : (
            <>
              {error && (
                <div role="alert" className="fanpage-alert fanpage-wrap">
                  {error}
                </div>
              )}
              {notice && (
                <div role="status" className="fanpage-status-banner fanpage-wrap">
                  {notice}
                </div>
              )}

              {/* Place Search & Picker */}
              <div className="flex flex-col gap-2">
                <label
                  htmlFor="fanpage-verify-place-search"
                  className="text-xs font-semibold uppercase tracking-wide"
                  style={{ color: "var(--text-sub)" }}
                >
                  {t("fanpage.verifyPlaceSearchLabel")}
                </label>
                <div className="flex flex-wrap sm:flex-nowrap gap-2">
                  <Input
                    id="fanpage-verify-place-search"
                    value={placeQuery}
                    onChange={(event) => setPlaceQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void handleSearchPlaces();
                      }
                    }}
                    placeholder={t("fanpage.verifyPlaceSearchPlaceholder")}
                    className="fanpage-input flex-1"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    className="rounded-full shrink-0"
                    onClick={() => void handleSearchPlaces()}
                  >
                    <Search size={14} aria-hidden="true" />
                    <span>{t("fanpage.searchSubmit")}</span>
                  </Button>
                </div>

                {places.length > 0 && (
                  <div
                    role="listbox"
                    aria-label={t("fanpage.verifySelectPlace")}
                    className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-1"
                  >
                    {places.map((place) => {
                      const active = selectedPlace?.id === place.id;
                      const blocked = !isVerifiablePlaceStatus(place.businessStatus);
                      return (
                        <button
                          key={place.id}
                          type="button"
                          role="option"
                          aria-selected={active}
                          data-testid={`verify-place-option-${place.id}`}
                          onClick={() => {
                            setSelectedPlace(place);
                            setError("");
                          }}
                          className="text-left rounded-2xl border p-3 flex flex-col gap-1 cursor-pointer min-w-0"
                          style={{
                            backgroundColor: active
                              ? "var(--accent-soft)"
                              : "var(--surface-subtle)",
                            borderColor: active
                              ? "var(--border-accent)"
                              : "var(--border-subtle)",
                            color: "var(--text-main)",
                          }}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="font-bold text-sm fanpage-wrap">
                              {place.name}
                            </span>
                            <span
                              className="fanpage-status-pill"
                              data-status={blocked ? "CLOSED" : "APPROVED"}
                            >
                              {businessStatusLabel(place.businessStatus, locale)}
                            </span>
                          </div>
                          <span
                            className="text-xs fanpage-wrap"
                            style={{ color: "var(--text-sub)" }}
                          >
                            {categoryDisplayName(place.primaryCategoryId, locale, place.primaryCategory?.name)} ·{" "}
                            {place.location.address}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <form
                data-form="fanpage-verification"
                onSubmit={handleSubmit}
                className="flex flex-col gap-4"
              >
                {selectedPlace && (
                  <div
                    className="rounded-2xl border p-3 text-xs flex flex-wrap items-center justify-between gap-2"
                    style={{
                      backgroundColor: "var(--surface-subtle)",
                      borderColor: "var(--border-accent)",
                    }}
                  >
                    <span className="font-semibold fanpage-wrap">
                      {t("fanpage.verifySelectedPlace")}: {selectedPlace.name}
                    </span>
                    <span
                      className="fanpage-status-pill"
                      data-status={selectedPlaceBlocked ? "CLOSED" : "APPROVED"}
                    >
                      {businessStatusLabel(selectedPlace.businessStatus, locale)}
                    </span>
                  </div>
                )}

                {selectedPlaceBlocked && (
                  <div role="alert" className="fanpage-alert fanpage-wrap">
                    {t("fanpage.verifyClosedWarning")}
                  </div>
                )}

              {/* Business Category Override */}
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="fanpage-verify-category"
                  className="text-xs font-semibold uppercase tracking-wide"
                  style={{ color: "var(--text-sub)" }}
                >
                  {t("fanpage.verifyCategoryLabel")}
                </label>
                <Input
                  id="fanpage-verify-category"
                  value={businessCategory}
                  onChange={(event) => setBusinessCategory(event.target.value)}
                  placeholder={
                    locale === "en"
                      ? "e.g. Café, Restaurant, Fashion"
                      : "Ví dụ: Cà phê, Ẩm thực, Thời trang"
                  }
                  className="fanpage-input"
                />
              </div>

              {/* Dynamic BR-15 Checklist */}
              <div
                data-testid="fanpage-br15-checklist"
                className="rounded-2xl border p-3.5 flex flex-col gap-2"
                style={{
                  backgroundColor: "var(--surface-subtle)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <div className="text-xs font-bold uppercase tracking-wide">
                  {t("fanpage.verifyChecklistTitle")}
                </div>
                {requiredTypes.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {requiredTypes.map((type) => {
                      const satisfied = presentTypes.has(type);
                      return (
                        <span
                          key={type}
                          className="fanpage-status-pill"
                          data-status={satisfied ? "APPROVED" : "PENDING"}
                        >
                          {satisfied ? (
                            <CheckCircle2 size={12} aria-hidden="true" />
                          ) : (
                            <CircleAlert size={12} aria-hidden="true" />
                          )}
                          {evidenceTypeLabel(type, locale)}
                        </span>
                      );
                    })}
                  </div>
                ) : (
                  <p className="m-0 text-xs" style={{ color: "var(--text-sub)" }}>
                    {t("fanpage.verifyChecklistGeneric")}
                  </p>
                )}
              </div>

              {/* Evidence Upload Controls */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="fanpage-evidence-type"
                    className="text-xs font-semibold uppercase tracking-wide"
                    style={{ color: "var(--text-sub)" }}
                  >
                    {t("fanpage.verifyEvidenceTypeLabel")}
                  </label>
                  <select
                    id="fanpage-evidence-type"
                    data-testid="fanpage-evidence-type"
                    value={evidenceType}
                    onChange={(event) =>
                      setEvidenceType(event.target.value as EvidenceType)
                    }
                    className="fanpage-select"
                    disabled={submitting}
                  >
                    {EVIDENCE_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {evidenceTypeLabel(type, locale)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="fanpage-evidence-file"
                    className="text-xs font-semibold uppercase tracking-wide"
                    style={{ color: "var(--text-sub)" }}
                  >
                    {t("fanpage.verifyEvidenceUploadLabel")} ({evidenceItems.length}/
                    {FANPAGE_EVIDENCE_MAX_FILES})
                  </label>
                  <input
                    id="fanpage-evidence-file"
                    data-testid="fanpage-evidence-file"
                    type="file"
                    accept={FANPAGE_IMAGE_TYPES.join(",")}
                    onChange={(event) => void handleFileSelect(event)}
                    className="fanpage-input"
                    disabled={submitting}
                  />
                </div>
              </div>

              {evidenceItems.length > 0 && (
                <div className="fanpage-evidence-grid">
                  {evidenceItems.map((item) => (
                    <div
                      key={item.localId}
                      className="rounded-2xl border p-2 flex flex-col gap-2 min-w-0"
                      style={{
                        backgroundColor: "var(--surface-subtle)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      {item.previewUrl ? (
                        <img
                          src={item.previewUrl}
                          alt={item.type}
                          className="w-full h-24 object-cover rounded-xl block"
                        />
                      ) : (
                        <div className="w-full h-24 rounded-xl flex items-center justify-center">
                          <ImagePlus size={20} aria-hidden="true" />
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-bold">{evidenceTypeLabel(item.type, locale)}</span>
                        <button
                          type="button"
                          aria-label={t("fanpage.verifyEvidenceRemove")}
                          onClick={() => handleRemoveEvidence(item.localId)}
                          className="p-1 rounded-full border-0 bg-transparent cursor-pointer"
                          style={{ color: "var(--danger)" }}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Optional Business Details */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="fanpage-verify-reg"
                    className="text-xs font-semibold uppercase tracking-wide"
                    style={{ color: "var(--text-sub)" }}
                  >
                    {t("fanpage.verifyRegLabel")}
                  </label>
                  <Input
                    id="fanpage-verify-reg"
                    value={businessRegistration}
                    onChange={(event) =>
                      setBusinessRegistration(event.target.value)
                    }
                    className="fanpage-input"
                    disabled={submitting}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="fanpage-verify-phone"
                    className="text-xs font-semibold uppercase tracking-wide"
                    style={{ color: "var(--text-sub)" }}
                  >
                    {t("fanpage.verifyPhoneLabel")}
                  </label>
                  <Input
                    id="fanpage-verify-phone"
                    value={contactPhone}
                    onChange={(event) => setContactPhone(event.target.value)}
                    className="fanpage-input"
                    disabled={submitting}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="fanpage-verify-email"
                    className="text-xs font-semibold uppercase tracking-wide"
                    style={{ color: "var(--text-sub)" }}
                  >
                    {t("fanpage.verifyEmailLabel")}
                  </label>
                  <Input
                    id="fanpage-verify-email"
                    type="email"
                    value={contactEmail}
                    onChange={(event) => setContactEmail(event.target.value)}
                    className="fanpage-input"
                    disabled={submitting}
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="fanpage-verify-note"
                  className="text-xs font-semibold uppercase tracking-wide"
                  style={{ color: "var(--text-sub)" }}
                >
                  {t("fanpage.verifyNoteLabel")}
                </label>
                <Textarea
                  id="fanpage-verify-note"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  rows={2}
                  className="fanpage-textarea"
                  disabled={submitting}
                />
              </div>

              <div>
                <Button
                  type="submit"
                  data-testid="fanpage-verify-submit"
                  className="rounded-full"
                  disabled={submitting || selectedPlaceBlocked}
                  style={{
                    backgroundColor: "var(--accent)",
                    color: "var(--accent-fg)",
                  }}
                >
                  <Upload size={14} aria-hidden="true" />
                  <span>
                    {submitting
                      ? t("fanpage.verifySubmitting")
                      : t("fanpage.verifySubmit")}
                  </span>
                </Button>
              </div>
            </form>
            </>
          )}
        </section>
      </div>

      {/* Verification History */}
      <div className="bento-shell">
        <section className="bento-core p-4 sm:p-5 flex flex-col gap-3">
          <h3
            className="m-0 text-sm font-bold uppercase tracking-wide"
            style={{ color: "var(--text-sub)" }}
          >
            {t("fanpage.verifyHistoryHeading")}
          </h3>
          {history.length === 0 ? (
            <p className="m-0 text-sm" style={{ color: "var(--text-sub)" }}>
              {t("fanpage.verifyHistoryEmpty")}
            </p>
          ) : (
            <div className="flex flex-col gap-2.5">
              {history.map((item) => (
                <div
                  key={item.id}
                  data-testid="fanpage-verification-history-item"
                  className="rounded-2xl border p-3 flex flex-col gap-1.5 min-w-0"
                  style={{
                    backgroundColor: "var(--surface-subtle)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold tabular-nums fanpage-wrap">
                      {t("fanpage.verifyHistoryPlace", {
                        placeId:
                          places.find((p) => p.id === item.placeId)?.name ||
                          (item.placeId.length > 8 ? `#${item.placeId.slice(0, 8)}` : item.placeId),
                      })}
                    </span>
                    <span
                      className="fanpage-status-pill"
                      data-status={item.status}
                    >
                      {verificationStatusText(item.status, t)}
                    </span>
                  </div>
                  {item.rejectionReason && (
                    <p
                      className="m-0 text-xs fanpage-wrap"
                      style={{ color: "var(--danger)" }}
                    >
                      {item.rejectionReason}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
