import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { Nav } from "./nav";
import { CommandPalette } from "./command-palette";
import { LiveSyncProvider } from "./live-sync";

export const metadata: Metadata = {
  title: "Helpdesk",
  description: "A self-running helpdesk for small support teams: automations sort, answer and flag; people handle the rest.",
};

// The nav depends on the visitor's session and the runtime gate state, so no page may be prerendered at build time.
export const dynamic = "force-dynamic";

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet" />
      </head>
      <body>
        <LiveSyncProvider>
          <Nav />
          <CommandPalette />
          {children}
        </LiveSyncProvider>
      </body>
    </html>
  );
}
