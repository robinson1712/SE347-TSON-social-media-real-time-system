/** PB-31: Fanpage verification per branch (Place). Mirrors fanpage-service rules. */
export type EvidenceKind = "SPACE" | "MENU" | "CATALOG";
export type VerificationStatus = "PENDING" | "APPROVED" | "REJECTED" | "CONFLICT";
export type BusinessSector = "CAFE_FOOD" | "FASHION";

export type VerificationDto = {
  id: string; fanpageId: string; placeId: string; requesterId: string; sector: BusinessSector;
  status: VerificationStatus; evidence: { kind: EvidenceKind; mediaId: string }[];
  requiredEvidence: EvidenceKind[]; evidenceComplete: boolean; decisionReason?: string | null;
  createdAt: string; decidedAt?: string | null;
};

export const evidenceLabels: Record<EvidenceKind, string> = {
  SPACE: "Ảnh không gian",
  MENU: "Ảnh menu",
  CATALOG: "Ảnh catalog / sản phẩm",
};

export const statusLabels: Record<VerificationStatus, string> = {
  PENDING: "Đang chờ duyệt — chưa có quyền Official",
  APPROVED: "Đã duyệt — Fanpage chính thức của chi nhánh",
  REJECTED: "Bị từ chối",
  CONFLICT: "Xung đột — chi nhánh đã có Fanpage chính thức",
};

/** Café, Restaurant/Food need space + menu; Fashion Store needs space + catalog. */
export function requiredEvidence(categoryId: string | undefined): EvidenceKind[] {
  if (categoryId === "cafe" || categoryId === "restaurant-food") return ["SPACE", "MENU"];
  if (categoryId === "fashion-store") return ["SPACE", "CATALOG"];
  return [];
}

export function missingEvidence(required: EvidenceKind[], attached: EvidenceKind[]): EvidenceKind[] {
  return required.filter(kind => !attached.includes(kind));
}

export function buildVerificationRequest(placeId: string, evidence: { kind: EvidenceKind; mediaId: string }[]) {
  const cleanPlace = placeId.trim();
  if (!cleanPlace) throw new Error("Chọn chi nhánh (mã địa điểm) cần xác minh.");
  if (evidence.length > 10) throw new Error("Tối đa 10 ảnh bằng chứng.");
  if (evidence.some(item => !item.mediaId) || new Set(evidence.map(item => item.mediaId)).size !== evidence.length) {
    throw new Error("Ảnh bằng chứng không hợp lệ hoặc bị trùng.");
  }
  return { placeId: cleanPlace, evidence };
}

export function rejectReason(reason: string): string {
  const clean = reason.trim();
  if (!clean) throw new Error("Nhập lý do từ chối.");
  if (clean.length > 1000) throw new Error("Lý do từ chối tối đa 1000 ký tự.");
  return clean;
}
