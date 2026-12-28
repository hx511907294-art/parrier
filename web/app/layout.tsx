import type { Metadata, Viewport } from "next";
import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import type { ReactNode } from "react";
import { Shell } from "@/components/shell";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Parrier", template: "%s | Parrier" },
  robots: { index: false, follow: false },
};
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0b0c0e" },
    { media: "(prefers-color-scheme: light)", color: "#f6f6f4" },
  ],
};

/** Sets data-mode, which lib/theme.ts reads and changes, before anything is drawn. */
const themeScript = `(()=>{const m=matchMedia("(prefers-color-scheme: dark)");const f=()=>{let t;try{t=localStorage.theme}catch{}document.documentElement.dataset.mode=t==="light"||t==="dark"?t:m.matches?"dark":"light"};f();m.addEventListener("change",f);addEventListener("storage",f)})()`;

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
