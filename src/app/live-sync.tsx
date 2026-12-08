"use client";

import { createContext, type ReactNode, useContext, useEffect, useState } from "react";

export type LiveSnapshot = {
  readonly type: string;
  readonly at: string;
  readonly instance: {
    readonly startedAt: string;
    readonly polls: number;
    readonly broadcasts: number;
    readonly connections: number;
  };
  readonly counts: {
    readonly new: number;
    readonly in_progress: number;
    readonly answered: number;
    readonly closed: number;
    readonly total: number;
  };
  readonly tickets: readonly {
    readonly id: string;
    readonly title: string;
    readonly status: string;
    readonly priority: string;
    readonly category: string;
    readonly needsHuman: boolean;
    readonly createdAt: string;
    readonly updatedAt: string;
  }[];
};

type LiveSyncState = {
  readonly version: number;
  readonly connected: boolean;
  readonly snapshot: LiveSnapshot | null;
  readonly lastChangeAt: string | null;
  readonly error: string;
};

const LiveSyncContext = createContext<LiveSyncState>({
  version: 0, connected: false, snapshot: null, lastChangeAt: null, error: "",
});

function socketUrl(): string {
  // A Netlify Server can't share a site with a full-stack framework adapter,
  // so production points at a companion server-only site when one is configured.
  const configured = process.env.NEXT_PUBLIC_LIVE_WS_URL;
  if (configured && /^wss?:\/\//.test(configured)) return configured;
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  // Netlify's CLI sends every local request to the server, so on localhost a
  // developer can point the page at it explicitly with ?ws=. Ignored elsewhere.
  const isLocal = /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname);
  const override = isLocal ? new URLSearchParams(window.location.search).get("ws") : null;
  return override && /^wss?:\/\//.test(override)
    ? override
    : `${protocol}//${window.location.host}/live-api/ws`;
}

export function LiveSyncProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<LiveSyncState>({
    version: 0, connected: false, snapshot: null, lastChangeAt: null, error: "",
  });

  useEffect(() => {
    let disposed = false;
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;

    function connect() {
      socket = new WebSocket(socketUrl());
      socket.onopen = () => {
        if (!disposed) setState((s) => ({ ...s, connected: true, error: "" }));
      };
      socket.onmessage = (event) => {
        if (disposed) return;
        try {
          const message = JSON.parse(event.data as string) as { type?: string; message?: string } & Partial<LiveSnapshot>;
          if (message.type === "error") {
            setState((s) => ({ ...s, error: message.message ?? "Live feed error." }));
            return;
          }
          if (!message.counts || !Array.isArray(message.tickets)) return;
          const snap = message as unknown as LiveSnapshot;
          setState((s) => ({
            ...s,
            snapshot: snap,
            error: "",
            version: message.type === "hello" ? s.version : s.version + 1,
            lastChangeAt: message.type === "hello" ? s.lastChangeAt : snap.at,
          }));
        } catch {
          /* ignore malformed frames */
        }
      };
      socket.onclose = (event) => {
        if (disposed) return;
        setState((s) => ({ ...s, connected: false }));
        retry = setTimeout(connect, event.code === 1012 ? 0 : 1500);
      };
      socket.onerror = () => {};
    }

    connect();
    return () => {
      disposed = true;
      if (retry) clearTimeout(retry);
      socket?.close();
    };
  }, []);

  return <LiveSyncContext.Provider value={state}>{children}</LiveSyncContext.Provider>;
}

/** Add `version` to a data-fetch effect's dependencies to refetch on a push. */
export function useLiveSync(): LiveSyncState {
  return useContext(LiveSyncContext);
}
