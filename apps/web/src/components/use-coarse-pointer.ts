"use client";

import { useSyncExternalStore } from "react";

const COARSE = "(pointer: coarse)";

/** True on touch screens, where the phone's own date and time pickers are easier than typing. */
export function useCoarsePointer(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = matchMedia(COARSE);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => matchMedia(COARSE).matches,
    () => false,
  );
}
