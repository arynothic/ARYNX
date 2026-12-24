"use client";

import { useSyncExternalStore } from "react";

const change = "arynx-preference-changed";

function subscribe(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener(change, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(change, listener);
  };
}

export function getPreference(key: string, fallback: string) {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

export function usePreference(key: string, fallback: string) {
  return useSyncExternalStore(subscribe, () => getPreference(key, fallback), () => fallback);
}

export function setPreference(key: string, value: string) {
  localStorage.setItem(key, value);
  window.dispatchEvent(new Event(change));
}
