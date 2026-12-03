"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { displayId } from "@/lib/format";

interface PaletteItem {
  id: string;
  label: string;
  hint?: string;
  icon: string;
  group: string;
  action: () => void;
}

const VIEWS: Omit<PaletteItem, "action">[] = [
  { id: "v-queue", label: "Queue", hint: "/", icon: "Q", group: "Views" },
  { id: "v-stats", label: "Stats", hint: "/stats", icon: "S", group: "Views" },
  { id: "v-auto", label: "Automations", hint: "/automations", icon: "A", group: "Views" },
];

const COMMANDS: Omit<PaletteItem, "action">[] = [
  { id: "c-new", label: "New ticket", hint: "/tickets/new", icon: "+", group: "Commands" },
  { id: "c-export", label: "Export JSON", hint: "download", icon: "↓", group: "Commands" },
];

function isSubstring(needle: string, haystack: string): boolean {
  return haystack.toLowerCase().includes(needle.toLowerCase());
}

function fuzzy(needle: string, haystack: string): boolean {
  const lower = haystack.toLowerCase();
  const n = needle.toLowerCase();
  let hi = 0;
  for (let i = 0; i < n.length; i++) {
    const found = lower.indexOf(n[i], hi);
    if (found < 0) return false;
    hi = found + 1;
  }
  return true;
}

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const router = useRouter();

  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
    setActive(0);
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setOpen((prev) => !prev);
      }
    }
    function onTrigger() {
      setOpen(true);
    }
    window.addEventListener("keydown", onKey);
    document.querySelectorAll("[data-cmdk-trigger]").forEach((el) =>
      el.addEventListener("click", onTrigger)
    );
    return () => {
      window.removeEventListener("keydown", onKey);
      document.querySelectorAll("[data-cmdk-trigger]").forEach((el) =>
        el.removeEventListener("click", onTrigger)
      );
    };
  }, []);

  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const items: PaletteItem[] = [];

  const ticketData = typeof window !== "undefined" ? (window as unknown as Record<string, unknown>).__hdTickets as Array<{ id: string; title: string }> | undefined : undefined;
  if (ticketData) {
    for (const t of ticketData) {
      items.push({
        id: t.id,
        label: `${displayId(t.id)} ${t.title}`,
        icon: "#",
        group: "Tickets",
        action: () => { router.push(`/tickets/${t.id}`); close(); },
      });
    }
  }

  for (const v of VIEWS) {
    items.push({ ...v, action: () => { router.push(v.hint!); close(); } });
  }
  for (const c of COMMANDS) {
    if (c.id === "c-export") {
      items.push({ ...c, action: () => { window.location.href = "/api/tickets/export"; close(); } });
    } else {
      items.push({ ...c, action: () => { router.push(c.hint!); close(); } });
    }
  }

  const needle = query.trim();
  const filtered = needle ? items.filter((it) => fuzzy(needle, it.label)) : items;

  const groups: Record<string, PaletteItem[]> = {};
  for (const it of filtered) {
    (groups[it.group] ??= []).push(it);
  }
  if (needle) {
    for (const list of Object.values(groups)) {
      list.sort((a, b) => {
        const aSub = isSubstring(needle, a.label) ? 0 : 1;
        const bSub = isSubstring(needle, b.label) ? 0 : 1;
        return aSub - bSub;
      });
    }
  }

  const flatList = Object.values(groups).flat();
  const clampedActive = Math.min(active, Math.max(0, flatList.length - 1));

  function onInputKey(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, flatList.length - 1)); }
    if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    if (e.key === "Enter" && flatList[clampedActive]) { e.preventDefault(); flatList[clampedActive].action(); }
    if (e.key === "Escape") { e.preventDefault(); close(); }
  }

  if (!open) return null;

  let idx = -1;
  return (
    <div className="palette-scrim" onClick={(e) => { if (e.target === e.currentTarget) close(); }} role="dialog" aria-label="Command palette">
      <div className="palette-panel">
        <input ref={inputRef} className="palette-input" placeholder="Search tickets, views, commands…" value={query} onChange={(e) => { setQuery(e.target.value); setActive(0); }} onKeyDown={onInputKey} />
        <div className="palette-results">
          {Object.entries(groups).map(([group, list]) => (
            <div key={group}>
              <div className="palette-group">{group}</div>
              {list.map((it) => {
                idx++;
                const myIdx = idx;
                return (
                  <button key={it.id} className={`palette-opt${myIdx === clampedActive ? " palette-opt-active" : ""}`} onClick={it.action} onMouseEnter={() => setActive(myIdx)}>
                    <span className="palette-icon">{it.icon}</span>
                    <span>{it.label}</span>
                    {it.hint ? <span className="hint">{it.hint}</span> : null}
                  </button>
                );
              })}
            </div>
          ))}
          {flatList.length === 0 ? <p className="status-msg">No results</p> : null}
        </div>
      </div>
    </div>
  );
}
