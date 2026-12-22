import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { env } from "@/env";
import "./globals.css";

export const generateMetadata = (): Metadata => ({
  // Turns photo paths into full addresses for link previews on WhatsApp and Facebook.
  metadataBase: new URL(env().APP_URL),
  title: { default: "Melinda's Kitchen", template: "%s | Melinda's Kitchen" },
  description:
    "A studio-based bakery in Faerie Glen, Pretoria. Wedding cakes, celebration cakes and baked treats, all made to order.",
});

/**
 * Every page reads live data (prices, stock, settings, theme), and the Docker build has no
 * database, so nothing is pre-rendered at build time.
 */
export const dynamic = "force-dynamic";

export const viewport: Viewport = { themeColor: "#ffffff" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-ZA">
      <body>{children}</body>
    </html>
  );
}
