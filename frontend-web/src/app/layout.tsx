import type { Metadata } from "next";
import { Be_Vietnam_Pro, Plus_Jakarta_Sans } from "next/font/google";
import { SocialProvider } from "@/components/social-provider";
import { AntdProvider } from "@/components/antd-provider";
import { AppShell } from "@/components/app-shell";
import "./globals.css";

const beVietnamPro = Be_Vietnam_Pro({
  subsets: ["vietnamese", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-be-vietnam",
  display: "swap",
});

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["vietnamese", "latin"],
  weight: ["500", "600", "700", "800"],
  variable: "--font-display-sans",
  display: "swap",
});

export const metadata: Metadata = {
  title: "VibeSocial — Modern Social Platform",
  description: "A place for friends, conversations and everyday discoveries.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="vi"
      className={`${beVietnamPro.variable} ${plusJakartaSans.variable}`}
      suppressHydrationWarning
    >
      <body>
        <SocialProvider>
          <AntdProvider>
            <AppShell>{children}</AppShell>
          </AntdProvider>
        </SocialProvider>
      </body>
    </html>
  );
}
