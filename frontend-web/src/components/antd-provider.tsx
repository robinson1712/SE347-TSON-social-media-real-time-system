"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { App as AntdApp, ConfigProvider, theme as antdTheme } from "antd";
import { useSocial } from "./social-provider";

export function AntdProvider({ children }: { children: ReactNode }) {
  const { theme: mode } = useSocial();
  const isDark = mode !== "light";
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(mq.matches);
    const frame = window.requestAnimationFrame(update);
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", update);
      return () => {
        window.cancelAnimationFrame(frame);
        mq.removeEventListener("change", update);
      };
    }
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const themeConfig = useMemo(
    () => ({
      algorithm: isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
      token: {
        motion: !reducedMotion,
        colorPrimary: isDark ? "#d6b685" : "#8c6a3b",
        colorInfo: isDark ? "#7da8cc" : "#3b6b94",
        colorSuccess: isDark ? "#7da8cc" : "#3b6b94",
        colorWarning: isDark ? "#d6b685" : "#82591b",
        colorError: isDark ? "#ff758f" : "#b42c43",
        colorBgBase: isDark ? "#0c0d10" : "#f2f0ec",
        colorBgContainer: isDark ? "#14151a" : "#ffffff",
        colorBgElevated: isDark ? "#191a20" : "#ffffff",
        colorText: isDark ? "#f4f1ec" : "#171614",
        colorTextSecondary: isDark ? "#98948d" : "#5c5852",
        colorBorder: isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(23, 22, 20, 0.12)",
        colorBorderSecondary: isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(23, 22, 20, 0.08)",
        borderRadius: 12,
        borderRadiusLG: 18,
        borderRadiusSM: 8,
        controlHeight: 38,
        fontFamily: 'var(--font-bento-sans, "Be Vietnam Pro", system-ui, sans-serif)',
      },
      components: {
        Button: {
          primaryColor: isDark ? "#11100e" : "#ffffff",
          defaultBg: isDark ? "rgba(255, 255, 255, 0.04)" : "rgba(23, 22, 20, 0.04)",
          defaultBorderColor: isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(23, 22, 20, 0.14)",
          defaultColor: isDark ? "#f4f1ec" : "#171614",
          fontWeight: 600,
          controlHeight: 38,
          controlHeightLG: 44,
          borderRadius: 12,
          borderRadiusLG: 14,
        },
        Modal: {
          contentBg: isDark ? "#14151a" : "#ffffff",
          headerBg: "transparent",
          borderRadiusLG: 20,
        },
        Segmented: {
          trackBg: isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(23, 22, 20, 0.05)",
          trackPadding: 4,
          itemColor: isDark ? "#98948d" : "#5c5852",
          itemHoverColor: isDark ? "#f4f1ec" : "#171614",
          itemSelectedBg: isDark ? "#d6b685" : "#1c1b19",
          itemSelectedColor: isDark ? "#11100e" : "#f7f4ef",
          borderRadius: 999,
          borderRadiusSM: 999,
        },
        Card: {
          colorBgContainer: isDark ? "#14151a" : "#ffffff",
          headerBg: "transparent",
          headerFontSize: 14,
          headerFontSizeSM: 14,
          headerHeight: 48,
          headerHeightSM: 44,
          borderRadiusLG: 14,
        },
        Tag: {
          borderRadiusSM: 999,
        },
        Input: {
          activeBorderColor: isDark ? "#d6b685" : "#8c6a3b",
          hoverBorderColor: isDark ? "rgba(214, 182, 133, 0.45)" : "rgba(140, 106, 59, 0.45)",
          borderRadius: 12,
        },
      },
    }),
    [isDark, reducedMotion],
  );

  return (
    <ConfigProvider theme={themeConfig}>
      <AntdApp>{children}</AntdApp>
    </ConfigProvider>
  );
}
