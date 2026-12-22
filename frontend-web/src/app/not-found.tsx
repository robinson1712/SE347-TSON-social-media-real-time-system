"use client";

import Link from "next/link";
import { useEffect } from "react";
import { useSocial } from "@/components/social-provider";
import { resolveLocaleTools } from "@/lib/i18n";

export default function NotFound() {
  const social = useSocial();
  const { locale } = resolveLocaleTools(social);
  const isEn = locale === "en";
  const hasSession = Boolean(social?.session);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.title = isEn ? "Page not found · VibeSocial" : "Không tìm thấy trang · VibeSocial";
  }, [isEn]);

  return (
    <div className="empty-state" data-testid="not-found-page">
      {hasSession ? (
        <h2>{isEn ? "Page not found" : "Không tìm thấy trang này"}</h2>
      ) : (
        <h1>{isEn ? "Page not found" : "Không tìm thấy trang này"}</h1>
      )}
      <p>
        {isEn
          ? "The link may have changed or been removed. Head back to explore places or your feed."
          : "Liên kết có thể đã thay đổi hoặc không còn tồn tại. Bạn có thể quay lại bảng tin hoặc khám phá địa điểm."}
      </p>
      <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
        <Link className="primary-btn" href={hasSession ? "/" : "/places"}>
          {isEn
            ? hasSession
              ? "Back to feed"
              : "Explore places"
            : hasSession
              ? "Về bảng tin"
              : "Khám phá địa điểm"}
        </Link>
        {hasSession ? (
          <Link className="secondary-btn" href="/places">
            {isEn ? "Explore places" : "Khám phá địa điểm"}
          </Link>
        ) : (
          <Link className="secondary-btn" href="/login">
            {isEn ? "Sign in" : "Đăng nhập"}
          </Link>
        )}
      </div>
    </div>
  );
}
