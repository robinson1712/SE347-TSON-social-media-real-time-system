"use client";

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Clock, ImagePlus, MapPin, Search, ShieldCheck, Trash2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  createFanpage,
  searchPlaces,
  submitPageVerification,
  uploadFanpageMedia,
} from "@/lib/fanpage-api";
import {
  CANONICAL_AMENITIES_FALLBACK,
  FANPAGE_IMAGE_TYPES,
  isVerifiablePlaceStatus,
  mapFanpageError,
  requiredEvidenceTypesForCategory,
  validateCreateFanpageInput,
  validateFanpageImageFile,
  validateVerificationDraft,
  type EvidenceItem,
  type EvidenceType,
  type FanpageDto,
} from "@/lib/fanpage-contract";
import {
  DEFAULT_LOCALE,
  resolveLocaleTools,
  translate,
  type CopyKey,
  type Locale,
} from "@/lib/i18n";
import { PROPOSAL_CATEGORIES } from "@/lib/proposal-contract";
import type { PlaceDetail } from "@/lib/place-contract";
import { useSocial } from "./social-provider";

const FANPAGE_CATEGORY_VI: Record<string, string> = {
  cafe: "Cà phê",
  "restaurant-food": "Nhà hàng / Ẩm thực",
  "fashion-store": "Cửa hàng thời trang",
};

function fanpageCategoryLabel(id: string, fallback: string, locale: Locale): string {
  return locale === "en" ? fallback : (FANPAGE_CATEGORY_VI[id] ?? fallback);
}

function evidenceLabel(type: EvidenceType, locale: Locale): string {
  const isEn = locale === "en";
  switch (type) {
    case "SPACE":
      return isEn ? "Venue / space photo" : "Ảnh không gian quán / cửa hàng";
    case "MENU":
      return isEn ? "Menu photo" : "Ảnh thực đơn (Menu)";
    case "CATALOG":
      return isEn ? "Product catalog photo" : "Ảnh catalog / sản phẩm";
    case "LICENSE":
      return isEn ? "Business license / lease (optional)" : "Giấy phép / hợp đồng mặt bằng (tùy chọn)";
    default:
      return type;
  }
}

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

export function FanpageCreateDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (page: FanpageDto) => void;
}) {
  const router = useRouter();
  const social = useSocial();
  const { locale, t } = safeLocale(social);
  const isEn = locale === "en";

  // Keep the first 5 state slots stable for existing test harnesses.
  const [name, setName] = useState("");
  const [category, setCategory] = useState<string>("cafe");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  // Mandatory SRS UC-FAN-01 / BR-15 / BR-18 onboarding fields
  const [placeQuery, setPlaceQuery] = useState("");
  const [places, setPlaces] = useState<PlaceDetail[]>([]);
  const [loadingPlaces, setLoadingPlaces] = useState(false);
  const [selectedPlace, setSelectedPlace] = useState<PlaceDetail | null>(null);
  const [openingHours, setOpeningHours] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [selectedAmenities, setSelectedAmenities] = useState<string[]>([]);
  const [evidenceFiles, setEvidenceFiles] = useState<Partial<Record<EvidenceType, File>>>({});
  const createdPageRef = useRef<FanpageDto | null>(null);
  const uploadedEvidenceRef = useRef<EvidenceItem[] | null>(null);

  const requiredEvidence = requiredEvidenceTypesForCategory(
    selectedPlace?.primaryCategoryId,
    category,
  );
  const secondaryEvidenceType: EvidenceType = requiredEvidence.includes("CATALOG")
    ? "CATALOG"
    : "MENU";

  function handleOpenChange(nextOpen: boolean) {
    setError("");
    if (!nextOpen) {
      createdPageRef.current = null;
      uploadedEvidenceRef.current = null;
    }
    onOpenChange(nextOpen);
  }

  useEffect(() => {
    if (!open) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active) setError("");
    });
    return () => {
      active = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open || typeof searchPlaces !== "function") return;
    let active = true;
    const timer = setTimeout(() => {
      setLoadingPlaces(true);
      void searchPlaces(placeQuery, 0, 12)
        .then((res) => {
          if (active && res && Array.isArray(res.content)) {
            setPlaces(res.content);
          }
        })
        .catch(() => {
          if (active) setPlaces([]);
        })
        .finally(() => {
          if (active) setLoadingPlaces(false);
        });
    }, 150);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [open, placeQuery]);

  function toggleAmenity(amenityId: string) {
    setSelectedAmenities((prev) =>
      prev.includes(amenityId)
        ? prev.filter((item) => item !== amenityId)
        : [...prev, amenityId],
    );
  }

  function handleSelectPlace(place: PlaceDetail) {
    setSelectedPlace(place);
    setError("");
    if (
      place.primaryCategoryId &&
      PROPOSAL_CATEGORIES.some((item) => item.id === place.primaryCategoryId)
    ) {
      setCategory(place.primaryCategoryId);
    }
  }

  function handleEvidenceFileChange(type: EvidenceType, event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const fileErr = validateFanpageImageFile(file, locale);
    if (fileErr) {
      setError(fileErr);
      return;
    }
    setError("");
    uploadedEvidenceRef.current = null;
    setEvidenceFiles((prev) => ({ ...prev, [type]: file }));
  }

  function removeEvidenceFile(type: EvidenceType) {
    uploadedEvidenceRef.current = null;
    setEvidenceFiles((prev) => {
      const next = { ...prev };
      delete next[type];
      return next;
    });
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");

    const baseValidation = validateCreateFanpageInput(
      { name, category, description },
      locale,
    );
    if (baseValidation) {
      setError(baseValidation);
      return;
    }

    if (description.trim().length < 10) {
      setError(
        isEn
          ? "Please enter a brief description of at least 10 characters."
          : "Vui lòng nhập mô tả giới thiệu quán tối thiểu 10 ký tự.",
      );
      return;
    }

    if (!selectedPlace) {
      setError(
        isEn
          ? "Please select the branch Place this Fanpage represents."
          : "Vui lòng chọn địa điểm (chi nhánh) mà Fanpage đại diện.",
      );
      return;
    }

    if (!openingHours.trim()) {
      setError(
        isEn
          ? "Please provide opening hours (e.g. 07:00 – 22:00 daily)."
          : "Vui lòng nhập giờ mở cửa của quán (ví dụ: 07:00 – 22:00 hằng ngày).",
      );
      return;
    }

    if (!contactPhone.trim()) {
      setError(
        isEn
          ? "Please provide a contact phone number for verification."
          : "Vui lòng nhập số điện thoại liên hệ để xác minh chủ quán.",
      );
      return;
    }

    const obsoleteSecondaryType: EvidenceType = secondaryEvidenceType === "CATALOG" ? "MENU" : "CATALOG";
    const attachedEntries = (Object.entries(evidenceFiles) as [EvidenceType, File | undefined][]).filter(
      (entry): entry is [EvidenceType, File] => Boolean(entry[1]) && entry[0] !== obsoleteSecondaryType,
    );
    const draftEvidence: EvidenceItem[] = attachedEntries.map(([type], idx) => ({
      mediaId: `draft-${idx}`,
      type,
    }));

    const verificationValidation = validateVerificationDraft(
      {
        placeId: selectedPlace.id,
        placeBusinessStatus: selectedPlace.businessStatus,
        placeCategory: selectedPlace.primaryCategoryId,
        businessCategory: category,
        evidence: draftEvidence,
        contactPhone: contactPhone.trim(),
      },
      locale,
    );
    if (verificationValidation) {
      setError(verificationValidation);
      return;
    }

    setSubmitting(true);
    let stage: "upload_media" | "create_fanpage" | "submit_verification" = "upload_media";
    try {
      // 1. Upload required BR-15 evidence photos first (reusing prior uploads on retry).
      let uploadedEvidence = uploadedEvidenceRef.current;
      if (!uploadedEvidence) {
        const nextUploaded: EvidenceItem[] = [];
        for (const [type, file] of attachedEntries) {
          const uploaded = await uploadFanpageMedia(file, "PAGE");
          nextUploaded.push({ mediaId: uploaded.id, type });
        }
        uploadedEvidence = nextUploaded;
        uploadedEvidenceRef.current = nextUploaded;
      }

      // 2. Create the Fanpage record once; reuse its ID if verification submission fails and user retries.
      stage = "create_fanpage";
      let created = createdPageRef.current;
      if (!created) {
        created = await createFanpage({
          name: name.trim(),
          category: category || undefined,
          description: description.trim(),
        });
        createdPageRef.current = created;
      }

      // 3. Submit Official Fanpage verification bundle (Place + BR-15 evidence + opening hours & amenities note)
      stage = "submit_verification";
      const amenityLabels = selectedAmenities
        .map((id) => CANONICAL_AMENITIES_FALLBACK.find((a) => a.id === id)?.name ?? id)
        .join(", ");
      const noteParts = [
        `${isEn ? "Opening hours" : "Giờ mở cửa"}: ${openingHours.trim()}`,
        amenityLabels ? `${isEn ? "Amenities" : "Tiện ích"}: ${amenityLabels}` : "",
      ].filter(Boolean);

      if (typeof submitPageVerification === "function") {
        await submitPageVerification(created.id, {
          placeId: selectedPlace.id,
          evidence: uploadedEvidence,
          businessCategory: category,
          contactPhone: contactPhone.trim(),
          note: noteParts.join(" · "),
        });
      }

      createdPageRef.current = null;
      uploadedEvidenceRef.current = null;
      setName("");
      setCategory("cafe");
      setDescription("");
      setSelectedPlace(null);
      setPlaceQuery("");
      setOpeningHours("");
      setContactPhone("");
      setSelectedAmenities([]);
      setEvidenceFiles({});
      onOpenChange(false);
      onCreated?.(created);
      router.push(`/pages/${encodeURIComponent(created.id)}`);
    } catch (cause) {
      setError(mapFanpageError(cause, stage, locale));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        data-testid="fanpage-create-dialog"
        className="sm:max-w-2xl max-h-[90dvh] overflow-y-auto rounded-[24px] border"
        style={{
          backgroundColor: "var(--surface-card)",
          color: "var(--text-main)",
          borderColor: "var(--border-strong)",
        }}
      >
        <DialogHeader>
          <DialogTitle className="text-lg font-bold">
            {t("fanpage.createTitle")}
          </DialogTitle>
          <DialogDescription style={{ color: "var(--text-sub)" }}>
            {isEn
              ? "Provide branch details, opening hours, and required venue/menu (or catalog) photos. Your Fanpage will be sent for Admin verification before receiving the Official badge."
              : "Cung cấp đầy đủ thông tin quán, giờ mở cửa và ảnh không gian + thực đơn (hoặc catalog) bắt buộc. Hồ sơ sẽ được gửi Admin duyệt trước khi kích hoạt Official Fanpage."}
          </DialogDescription>
        </DialogHeader>

        <form
          onSubmit={handleSubmit}
          data-form="fanpage-create"
          className="flex flex-col gap-4"
        >
          {error && (
            <div role="alert" className="fanpage-alert fanpage-wrap">
              {error}
            </div>
          )}

          {/* Section 1: Place selection */}
          <div
            className="rounded-2xl border p-3.5 space-y-2.5"
            style={{
              backgroundColor: "var(--surface-subtle)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div className="flex items-center gap-1.5 text-xs font-bold" style={{ color: "var(--text-main)" }}>
              <MapPin size={14} style={{ color: "var(--accent)" }} aria-hidden="true" />
              <span>
                {isEn ? "1. Select branch Place *" : "1. Chọn địa điểm chi nhánh cần đại diện *"}
              </span>
            </div>

            {selectedPlace ? (
              <div
                className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2"
                style={{
                  backgroundColor: "var(--surface-card)",
                  borderColor: "var(--accent)",
                }}
              >
                <div className="min-w-0">
                  <p className="m-0 text-sm font-bold truncate" style={{ color: "var(--text-main)" }}>
                    {selectedPlace.name}
                  </p>
                  <p className="m-0 text-xs truncate" style={{ color: "var(--text-sub)" }}>
                    {selectedPlace.location.address}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelectedPlace(null)}
                  disabled={submitting}
                >
                  {isEn ? "Change" : "Đổi quán"}
                </Button>
              </div>
            ) : (
              <>
                <div className="relative">
                  <Search
                    size={14}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
                    style={{ color: "var(--text-sub)" }}
                    aria-hidden="true"
                  />
                  <Input
                    value={placeQuery}
                    onChange={(event) => setPlaceQuery(event.target.value)}
                    placeholder={
                      isEn ? "Search branch by name or address…" : "Tìm tên quán hoặc địa chỉ chi nhánh…"
                    }
                    className="fanpage-input"
                    style={{ paddingLeft: "2.25rem" }}
                    disabled={submitting}
                  />
                </div>
                <div className="max-h-36 overflow-y-auto space-y-1.5 pr-0.5">
                  {loadingPlaces ? (
                    <p className="m-0 text-xs px-1" style={{ color: "var(--text-sub)" }}>
                      {isEn ? "Loading places…" : "Đang tìm địa điểm…"}
                    </p>
                  ) : places.length === 0 ? (
                    <p className="m-0 text-xs px-1" style={{ color: "var(--text-sub)" }}>
                      {isEn
                        ? "No matching places found. Propose the place first in Proposals."
                        : "Không tìm thấy địa điểm phù hợp. Nếu quán chưa có trên hệ thống, hãy gửi Đề xuất địa điểm trước."}
                    </p>
                  ) : (
                    places.map((place) => {
                      const verifiable = isVerifiablePlaceStatus(place.businessStatus);
                      return (
                        <button
                          key={place.id}
                          type="button"
                          disabled={!verifiable || submitting}
                          onClick={() => handleSelectPlace(place)}
                          className="w-full text-left rounded-xl border px-3 py-2 flex items-center justify-between gap-2 cursor-pointer disabled:opacity-50 transition-colors hover:border-[var(--accent)]"
                          style={{
                            backgroundColor: "var(--surface-card)",
                            borderColor: "var(--border-subtle)",
                          }}
                        >
                          <div className="min-w-0">
                            <span className="block text-xs font-bold truncate" style={{ color: "var(--text-main)" }}>
                              {place.name}
                            </span>
                            <span className="block text-[11px] truncate" style={{ color: "var(--text-sub)" }}>
                              {place.location.address}
                            </span>
                          </div>
                          <span
                            className="shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
                            style={{
                              backgroundColor: "var(--accent-soft)",
                              color: "var(--accent-ink)",
                            }}
                          >
                            {verifiable
                              ? fanpageCategoryLabel(place.primaryCategoryId, place.primaryCategoryId, locale)
                              : isEn
                                ? "Closed"
                                : "Đã đóng"}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </div>

          {/* Section 2: Basic info */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="fanpage-create-name"
                className="text-xs font-semibold"
                style={{ color: "var(--text-main)" }}
              >
                {t("fanpage.nameLabel")} *
              </label>
              <Input
                id="fanpage-create-name"
                name="name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={t("fanpage.namePlaceholder")}
                className="fanpage-input"
                maxLength={120}
                disabled={submitting}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="fanpage-create-category"
                className="text-xs font-semibold"
                style={{ color: "var(--text-main)" }}
              >
                {t("fanpage.categoryLabel")} *
              </label>
              <select
                id="fanpage-create-category"
                name="category"
                value={category}
                onChange={(event) => setCategory(event.target.value)}
                className="fanpage-select"
                disabled={submitting}
              >
                {PROPOSAL_CATEGORIES.map((item) => (
                  <option key={item.id} value={item.id}>
                    {fanpageCategoryLabel(item.id, item.label, locale)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="fanpage-create-description"
              className="text-xs font-semibold"
              style={{ color: "var(--text-main)" }}
            >
              {t("fanpage.descriptionLabel")} *
            </label>
            <Textarea
              id="fanpage-create-description"
              name="description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={
                isEn
                  ? "Introduce the venue, signature drinks/dishes or style (min 10 chars)…"
                  : "Giới thiệu phong cách quán, món nổi bật hoặc dòng sản phẩm chính (tối thiểu 10 ký tự)…"
              }
              className="fanpage-textarea"
              rows={2}
              maxLength={500}
              disabled={submitting}
            />
          </div>

          {/* Section 3: Opening hours, phone & amenities */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="fanpage-create-hours"
                className="inline-flex items-center gap-1 text-xs font-semibold"
                style={{ color: "var(--text-main)" }}
              >
                <Clock size={12} style={{ color: "var(--accent)" }} aria-hidden="true" />
                {isEn ? "Opening hours *" : "Giờ mở cửa *"}
              </label>
              <Input
                id="fanpage-create-hours"
                name="openingHours"
                value={openingHours}
                onChange={(event) => setOpeningHours(event.target.value)}
                placeholder={isEn ? "e.g. 07:00 – 22:00 daily" : "Ví dụ: 07:00 – 22:00 hằng ngày"}
                className="fanpage-input"
                maxLength={120}
                disabled={submitting}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="fanpage-create-phone"
                className="text-xs font-semibold"
                style={{ color: "var(--text-main)" }}
              >
                {isEn ? "Contact phone *" : "Số điện thoại liên hệ *"}
              </label>
              <Input
                id="fanpage-create-phone"
                name="contactPhone"
                value={contactPhone}
                onChange={(event) => setContactPhone(event.target.value)}
                placeholder="0901 234 567"
                className="fanpage-input"
                maxLength={20}
                disabled={submitting}
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold" style={{ color: "var(--text-main)" }}>
              {isEn ? "Self-declared amenities (optional)" : "Tiện ích tại quán (tự khai)"}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {CANONICAL_AMENITIES_FALLBACK.map((amenity) => {
                const active = selectedAmenities.includes(amenity.id);
                return (
                  <button
                    key={amenity.id}
                    type="button"
                    aria-pressed={active}
                    disabled={submitting}
                    onClick={() => toggleAmenity(amenity.id)}
                    className="rounded-full px-2.5 py-1 text-xs font-medium border cursor-pointer transition-colors"
                    style={
                      active
                        ? {
                            backgroundColor: "var(--accent)",
                            borderColor: "var(--accent)",
                            color: "var(--accent-fg)",
                          }
                        : {
                            backgroundColor: "var(--surface-subtle)",
                            borderColor: "var(--border-subtle)",
                            color: "var(--text-main)",
                          }
                    }
                  >
                    {amenity.name}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Section 4: Required BR-15 evidence photos */}
          <div
            className="rounded-2xl border p-3.5 space-y-2.5"
            style={{
              backgroundColor: "var(--surface-subtle)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold" style={{ color: "var(--text-main)" }}>
                <ShieldCheck size={14} style={{ color: "var(--accent)" }} aria-hidden="true" />
                {isEn
                  ? "Required verification photos *"
                  : "Ảnh minh chứng bắt buộc theo lĩnh vực *"}
              </span>
              <span className="text-[11px]" style={{ color: "var(--text-sub)" }}>
                JPEG / PNG / WebP · ≤ 10 MB
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {(["SPACE", secondaryEvidenceType] as EvidenceType[]).map((type) => {
                const file = evidenceFiles[type];
                const inputId = `fanpage-evidence-${type.toLowerCase()}`;
                return (
                  <div
                    key={type}
                    className="rounded-xl border p-3 flex flex-col justify-between gap-2"
                    style={{
                      backgroundColor: "var(--surface-card)",
                      borderColor: file ? "var(--status-open)" : "var(--border-subtle)",
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold leading-snug" style={{ color: "var(--text-main)" }}>
                        {evidenceLabel(type, locale)} *
                      </span>
                      {file && (
                        <CheckCircle2 size={15} className="shrink-0" style={{ color: "var(--status-open)" }} aria-hidden="true" />
                      )}
                    </div>

                    {file ? (
                      <div className="flex items-center justify-between gap-2 text-xs" style={{ color: "var(--text-sub)" }}>
                        <span className="truncate">{file.name}</span>
                        <button
                          type="button"
                          onClick={() => removeEvidenceFile(type)}
                          disabled={submitting}
                          aria-label={isEn ? "Remove image" : "Xóa ảnh"}
                          className="p-1 rounded-lg border-0 bg-transparent cursor-pointer"
                          style={{ color: "var(--danger)" }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ) : (
                      <label
                        htmlFor={inputId}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-dashed px-3 py-2 text-xs font-semibold cursor-pointer"
                        style={{
                          borderColor: "var(--border-strong)",
                          color: "var(--accent-ink)",
                        }}
                      >
                        <ImagePlus size={14} aria-hidden="true" />
                        <span>{isEn ? "Upload image" : "Chọn ảnh tải lên"}</span>
                      </label>
                    )}
                    <input
                      id={inputId}
                      type="file"
                      accept={FANPAGE_IMAGE_TYPES.join(",")}
                      className="sr-only"
                      disabled={submitting}
                      onChange={(event) => handleEvidenceFileChange(type, event)}
                    />
                  </div>
                );
              })}
            </div>

            {/* Optional license/lease upload */}
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-xs" style={{ color: "var(--text-sub)" }}>
                {evidenceLabel("LICENSE", locale)}
              </span>
              {evidenceFiles.LICENSE ? (
                <div className="inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: "var(--text-main)" }}>
                  <span className="truncate max-w-[180px]">{evidenceFiles.LICENSE.name}</span>
                  <button
                    type="button"
                    aria-label={isEn ? "Remove license photo" : "Xóa ảnh giấy phép"}
                    onClick={() => removeEvidenceFile("LICENSE")}
                    disabled={submitting}
                    className="p-1 rounded-lg border-0 bg-transparent cursor-pointer"
                    style={{ color: "var(--danger)" }}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </button>
                </div>
              ) : (
                <label
                  htmlFor="fanpage-evidence-license"
                  className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold cursor-pointer"
                  style={{
                    backgroundColor: "var(--surface-card)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-main)",
                  }}
                >
                  <ImagePlus size={12} aria-hidden="true" />
                  <span>{isEn ? "Add photo" : "Thêm ảnh"}</span>
                </label>
              )}
              <input
                id="fanpage-evidence-license"
                type="file"
                accept={FANPAGE_IMAGE_TYPES.join(",")}
                className="sr-only"
                disabled={submitting}
                onChange={(event) => handleEvidenceFileChange("LICENSE", event)}
              />
            </div>
          </div>

          <DialogFooter className="gap-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              onClick={() => handleOpenChange(false)}
              disabled={submitting}
            >
              {t("fanpage.cancel")}
            </Button>
            <Button
              type="submit"
              data-testid="fanpage-create-submit"
              disabled={submitting}
              style={{
                backgroundColor: "var(--accent)",
                color: "var(--accent-fg)",
              }}
            >
              {submitting
                ? t("fanpage.creating")
                : isEn
                  ? "Create & Submit for Verification"
                  : "Tạo & Gửi hồ sơ xác minh"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
