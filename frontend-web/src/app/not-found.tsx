"use client";

import Link from "next/link";
import { useSocial } from "@/components/social-provider";

export default function NotFound() {
  const social = useSocial();
  const hasSession = Boolean(social?.session);

  return (
    <div className="empty-state" data-testid="not-found-page">
      <h2>Không tìm thấy trang này</h2>
      <p>
        Liên kết có thể đã thay đổi hoặc không còn tồn tại. Bạn có thể quay lại bảng tin hoặc khám phá địa điểm.
      </p>
      <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
        <Link className="primary-btn" href={hasSession ? "/" : "/places"}>
          {hasSession ? "Về bảng tin" : "Khám phá địa điểm"}
        </Link>
        {hasSession ? (
          <Link className="secondary-btn" href="/places">
            Khám phá địa điểm
          </Link>
        ) : (
          <Link className="secondary-btn" href="/login">
            Đăng nhập
          </Link>
        )}
      </div>
    </div>
  );
}
