import type { Metadata, Viewport } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { DemoNotice } from "@/components/DemoNotice.tsx";
import { ATTRIBUTION } from "@/domain/wording.ts";
import "./globals.css";

export const metadata: Metadata = {
  title: "QLD Route Checker",
  description:
    "Checks a route and a vehicle against Queensland open data and shows the evidence behind every finding.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-AU">
      <body>
        <DemoNotice />
        <main id="main">{children}</main>
        <footer className="site-footer">
          <span>
            By Tomás Jélvez · <a href="https://github.com/tomasjelvez/qld-route-checker">GitHub</a> ·{" "}
            <Link href="/how-it-works">How it works</Link>
          </span>{" "}
          <span>· Data: {ATTRIBUTION.join(" · ")} · Map: OpenFreeMap, © OpenStreetMap contributors</span>
        </footer>
      </body>
    </html>
  );
}
