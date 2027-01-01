import type { Metadata } from "next";
import type { ReactNode } from "react";
import { DemoNotice } from "@/components/DemoNotice.tsx";
import "./globals.css";

export const metadata: Metadata = {
  title: "QLD Route Checker",
  description: "Checks a route and a vehicle against Queensland open data and shows the evidence.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-AU">
      <body>
        <DemoNotice />
        {children}
      </body>
    </html>
  );
}
