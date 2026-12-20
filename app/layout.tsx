import type { Metadata, Viewport } from "next";
import "./globals.css";
import SwRegister from "@/components/SwRegister";

// Circular Nuraxo "N" favicon (inline SVG, Nuraxtech blue-to-dark-grey gradient
// with a premium light ring; matches the navy/blue theme in globals.css).
const FAVICON =
  "data:image/svg+xml," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5ea8ff"/><stop offset=".55" stop-color="#0066ff"/><stop offset="1" stop-color="#0a1830"/></linearGradient></defs><circle cx="32" cy="32" r="30" fill="url(#g)"/><circle cx="32" cy="32" r="28.5" fill="none" stroke="#93c0ff" stroke-opacity=".65" stroke-width="1.5"/><text x="32" y="43" font-family="Arial,Helvetica,sans-serif" font-size="32" font-weight="900" fill="#ffffff" text-anchor="middle">N</text></svg>`,
  );

export const metadata: Metadata = {
  title: "Nuraxo CRM — Agentic CRM by Nuraxtech",
  description: "Sales, Service and Marketing Clouds with autonomous agents. Innovate. Build. Elevate.",
  manifest: "/manifest.webmanifest",
  icons: { icon: FAVICON, shortcut: FAVICON, apple: FAVICON },
};

// Navy matches the premium Nuraxtech header / auth hero (globals.css --navy).
export const viewport: Viewport = {
  themeColor: "#0a1830",
  colorScheme: "light",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <SwRegister />
      </body>
    </html>
  );
}
