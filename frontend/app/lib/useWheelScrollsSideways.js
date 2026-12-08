"use client";

import { useEffect } from "react";

/**
 * Over a horizontally scrolling element, the mouse wheel moves it left/right instead of
 * scrolling the page (wheel down = right). At either end the wheel goes back to scrolling the
 * page, so the page never gets stuck under the pointer. Sideways trackpad gestures and
 * Shift+wheel keep their native behaviour.
 *
 * getScroller: () => the scrolling element (or null); re-attached when `deps` change.
 */
export function useWheelScrollsSideways(getScroller, deps) {
  useEffect(() => {
    const el = getScroller();
    if (!el) return;
    function onWheel(e) {
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;   // already sideways
      const max = el.scrollWidth - el.clientWidth;
      if (max <= 0 || e.deltaY === 0) return;
      const atStart = el.scrollLeft <= 0, atEnd = el.scrollLeft >= max - 1;
      if ((e.deltaY < 0 && atStart) || (e.deltaY > 0 && atEnd)) return;  // let the page scroll
      e.preventDefault();
      const step = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * el.clientWidth : e.deltaY;
      el.scrollLeft += step;
    }
    // passive: false — React's onWheel is passive and can't stop the page from scrolling
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
}
