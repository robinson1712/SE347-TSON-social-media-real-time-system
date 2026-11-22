export type PlacePin = { latitude: number; longitude: number };

export const placeCategories = [
  ["cafe", "Café"],
  ["restaurant-food", "Nhà hàng / Quán ăn"],
  ["fashion-store", "Cửa hàng thời trang"],
] as const;

export const proposalImageTypes = ["image/jpeg", "image/png", "image/gif", "image/webp"];

export function isValidPin(pin: PlacePin): boolean {
  return Number.isFinite(pin.latitude) && Number.isFinite(pin.longitude)
    && Math.abs(pin.latitude) <= 90 && Math.abs(pin.longitude) <= 180;
}

export function buildPlaceProposal({
  name, category, address, pin, imageIds,
}: {
  name: string;
  category: string;
  address: string;
  pin: PlacePin | null;
  imageIds: string[];
}) {
  const cleanName = name.trim();
  const cleanAddress = address.trim();
  if (!cleanName) throw new Error("Nhập tên địa điểm.");
  if (!placeCategories.some(([id]) => id === category)) throw new Error("Chọn danh mục chính.");
  if (!imageIds.length || imageIds.length > 20 || imageIds.some(id => !id) || new Set(imageIds).size !== imageIds.length) {
    throw new Error("Chọn từ 1 đến 20 ảnh khác nhau.");
  }
  if (pin && !isValidPin(pin)) throw new Error("Tọa độ ghim không hợp lệ. Hãy chọn lại vị trí.");
  if (!cleanAddress && !pin) throw new Error("Nhập địa chỉ hoặc chọn vị trí trên bản đồ.");
  return {
    name: cleanName,
    primaryCategoryId: category,
    imageIds,
    ...(cleanAddress ? { address: cleanAddress } : {}),
    ...(pin ? { latitude: pin.latitude, longitude: pin.longitude } : {}),
  };
}
