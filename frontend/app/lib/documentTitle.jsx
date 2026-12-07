"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { create } from "zustand";
import { NAV } from "@/app/components/Sidebar";

// The browser tab title: "<page> · PM Workbench". The page title comes from PageHeader; while
// a page has no header yet (loading), the route's Sidebar label stands in.

const APP = "PM Workbench";

const useTitleStore = create((set) => ({
  title: null,
  setTitle: (title) => set({ title }),
}));

/** Makes `title` the tab title while the calling component is mounted. */
export function usePageTitle(title) {
  const setTitle = useTitleStore((s) => s.setTitle);
  useEffect(() => {
    if (typeof title !== "string" || !title.trim()) return undefined;
    setTitle(title.trim());
    return () => setTitle(null);
  }, [title, setTitle]);
}

const ROUTE_LABELS = {
  ...Object.fromEntries(
    NAV.flatMap((section) => section.groups.flatMap((g) => g.items)).filter((i) => !i.soon).map((i) => [i.href, i.label]),
  ),
  "/login": "Sign in",
  "/register": "Create account",
};

/**
 * The tab title; mount once, near the root. Rendered as a <title> element (React places it in
 * the <head>), so the server already sends the route's title. The root layout sets no
 * metadata title, which Next.js would otherwise write over this after every navigation.
 */
export function DocumentTitle() {
  const pathname = usePathname();
  const title = useTitleStore((s) => s.title);
  const label = title ?? ROUTE_LABELS[pathname];
  return <title>{label ? `${label} · ${APP}` : APP}</title>;
}
