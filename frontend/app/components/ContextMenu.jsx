"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import styles from "./Popover.module.css";

/**
 * Right-click menu at the cursor, styled like the Popover menus.
 *
 *   const { openMenu, menu } = useContextMenu();
 *   <td onContextMenu={(e) => openMenu(e, { title: "Machinery", items: [{ label: "Open Basket", href, newTab: true }] })}>
 *   {menu}
 *
 * openMenu(event, { title?, items }) prevents the browser's own menu. Items:
 *   { label, href, newTab? } — a real link, so the browser opens the new tab itself
 *   { label, onClick, disabled? } — a button
 * Opened from the keyboard (menu key, Shift+F10: no cursor position), it opens at the focused
 * element. Closes on a click outside, Escape, scroll, resize or when the window loses focus;
 * focus then returns to the element the menu was opened from.
 */
export function useContextMenu() {
  const [state, setState] = useState(null); // { x, y, title, items, trigger }

  const openMenu = useCallback((event, { title, items }) => {
    event.preventDefault();
    let { clientX: x, clientY: y } = event;
    const trigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    if (!x && !y && trigger) {
      const r = trigger.getBoundingClientRect();
      x = r.left + Math.min(r.width / 2, 24);
      y = r.bottom;
    }
    setState({ x, y, title, items, trigger });
  }, []);

  const close = useCallback((restoreFocus = true) => {
    setState((s) => {
      if (restoreFocus && s?.trigger?.isConnected) s.trigger.focus({ preventScroll: true });
      return null;
    });
  }, []);

  const menu = state && <Menu {...state} onClose={close} />;
  return { openMenu, menu, closeMenu: close };
}

function Menu({ x, y, title, items, onClose }) {
  const ref = useRef(null);

  // Keep the menu inside the viewport (flip left of / above the cursor near the edges). It is
  // measured hidden and placed on the element before the browser paints, so it never jumps.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const margin = 8;
    el.style.left = `${x + width + margin > window.innerWidth ? Math.max(margin, x - width) : x}px`;
    el.style.top = `${y + height + margin > window.innerHeight ? Math.max(margin, y - height) : y}px`;
    el.style.visibility = "visible";
    el.querySelector("a, button:not(:disabled)")?.focus({ preventScroll: true });
  }, [x, y]);

  useEffect(() => {
    const down = (e) => { if (!ref.current?.contains(e.target)) onClose(false); };
    const key = (e) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(true); }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const list = [...ref.current.querySelectorAll("a, button:not(:disabled)")];
        const i = list.indexOf(document.activeElement);
        list[(i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]?.focus();
      }
    };
    const away = () => onClose(false);
    // Capture, so a right-click elsewhere closes this one before the next opens
    document.addEventListener("mousedown", down, true);
    document.addEventListener("keydown", key);
    window.addEventListener("scroll", away, true);
    window.addEventListener("resize", away);
    window.addEventListener("blur", away);
    return () => {
      document.removeEventListener("mousedown", down, true);
      document.removeEventListener("keydown", key);
      window.removeEventListener("scroll", away, true);
      window.removeEventListener("resize", away);
      window.removeEventListener("blur", away);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={title}
      className={styles.panel}
      onContextMenu={(e) => e.preventDefault()}
      style={{ position: "fixed", left: x, top: y, minWidth: 180, maxWidth: 280, visibility: "hidden", zIndex: 50 }}
    >
      {title && <div className={styles.groupTitle} style={{ textTransform: "none", letterSpacing: 0, fontSize: 11.5 }}>{title}</div>}
      {items.map((item) =>
        item.href && !item.disabled ? (
          <a
            key={item.label}
            role="menuitem"
            href={item.href}
            target={item.newTab ? "_blank" : undefined}
            rel={item.newTab ? "noopener noreferrer" : undefined}
            className={styles.item}
            style={{ textDecoration: "none" }}
            onClick={() => onClose(false)}
          >
            {item.label}
          </a>
        ) : (
          <button
            key={item.label}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            className={styles.item}
            onClick={() => { onClose(true); item.onClick?.(); }}
          >
            {item.label}
          </button>
        ),
      )}
    </div>
  );
}
