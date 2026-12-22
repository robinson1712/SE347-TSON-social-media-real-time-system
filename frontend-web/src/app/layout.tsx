import type { Metadata } from "next";
import { Be_Vietnam_Pro, Plus_Jakarta_Sans } from "next/font/google";
import { AntdRegistry } from "@ant-design/nextjs-registry";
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

const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem("vibesocial.theme.mode");if(t==="light"||t==="dark"){var d=document.documentElement;d.dataset.theme=t;d.classList.toggle("dark",t==="dark");}}catch(e){}})();`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="vi"
      data-theme="dark"
      className={`dark ${beVietnamPro.variable} ${plusJakartaSans.variable}`}
      suppressHydrationWarning
    >
      <body>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <AntdRegistry>
          <SocialProvider>
            <AntdProvider>
              <AppShell>{children}</AppShell>
            </AntdProvider>
          </SocialProvider>
        </AntdRegistry>
      </body>
    </html>
  );
}
