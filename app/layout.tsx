import type { Metadata, Viewport } from "next";
import "./globals.css";
import SwRegister from "@/components/SwRegister";

export const metadata: Metadata = {
  title: "Nuraxo CRM — Agentic CRM by Nuraxtech",
  description: "Sales, Service and Marketing Clouds with autonomous agents. Innovate. Build. Elevate.",
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = { themeColor: "#000a4d", width: "device-width", initialScale: 1 };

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
