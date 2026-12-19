"use client";
import { useSyncExternalStore } from "react";

// Match the default Tailwind md breakpoint without a separate resize handler.
const query = "(width < 48rem)";
function subscribe(notify: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
}
function getSnapshot() {
  return window.matchMedia(query).matches;
}
export function useIsMobile() {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
