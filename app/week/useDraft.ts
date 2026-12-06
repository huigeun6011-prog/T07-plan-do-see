"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { DRAFT_KEY, emptyDraft, parseDraft, type Draft } from "../../lib/ui/draft";

// The draft lives in state and in localStorage; `restored` is the draft found at load.
export function useDraft(owner: string) {
  const storageKey = `${DRAFT_KEY}:${owner}`;
  const [draft, setDraftState] = useState<Draft>(emptyDraft);
  const current = useRef(draft);
  const [restored, setRestored] = useState<Draft | null>(null);
  const ready = useRef(false);

  useEffect(() => {
    let found: Draft | null = null;
    try {
      const text = localStorage.getItem(storageKey);
      found = parseDraft(text);
      if (text && !found) localStorage.removeItem(storageKey); // malformed or from an unknown version: start clean
    } catch {}
    if (found) {
      current.current = found;
      setDraftState(found);
      setRestored(found);
    }
    ready.current = true;
  }, [storageKey]);
  const setDraft = useCallback((next: Draft | ((d: Draft) => Draft)) => {
    const n = typeof next === "function" ? next(current.current) : next;
    current.current = n;
    setDraftState(n);
    if (ready.current) {
      try {
        if (JSON.stringify(n) === JSON.stringify(emptyDraft())) localStorage.removeItem(storageKey);
        else localStorage.setItem(storageKey, JSON.stringify(n));
      } catch {}
    }
  }, [storageKey]);
  // Capture can arrive before a previous draft edit has rendered.
  return { draft, setDraft, restored, getDraft: () => current.current };
}
