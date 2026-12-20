import type { Metadata, Viewport } from "next";
import "./globals.css";
import SwRegister from "@/components/SwRegister";

// Circular Nuraxo mascot favicon/site icon (user-supplied fox, circle badge).
export const metadata: Metadata = {
  title: "Nuraxo CRM — Agentic CRM by Nuraxtech",
  description: "Sales, Service and Marketing Clouds with autonomous agents. Innovate. Build. Elevate.",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/icons/nuraxo-circle-16.png", sizes: "16x16", type: "image/png" },
      { url: "/icons/nuraxo-circle-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icons/nuraxo-circle-48.png", sizes: "48x48", type: "image/png" },
      { url: "/icons/nuraxo-circle-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/nuraxo-circle-512.png", sizes: "512x512", type: "image/png" },
    ],
    shortcut: "/icons/favicon.ico",
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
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
