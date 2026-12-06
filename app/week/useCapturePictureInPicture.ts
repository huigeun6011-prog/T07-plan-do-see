"use client";

import { useLayoutEffect, useRef, useState } from "react";

const WIDTH = 244;
const COLLAPSED_HEIGHT = 38;
const EXPANDED_HEIGHT = 240;

type PictureInPictureApi = {
  requestWindow(options: { width: number; height: number }): Promise<Window>;
};

function pictureInPictureApi() {
  const api = (window as Window & { documentPictureInPicture?: PictureInPictureApi }).documentPictureInPicture;
  return typeof api?.requestWindow === "function" ? api : undefined;
}

function prepareWindow(doc: Document) {
  doc.title = "보스 자동 측정";
  doc.documentElement.lang = document.documentElement.lang;
  doc.documentElement.className = document.documentElement.className;
  const base = doc.createElement("base");
  base.href = location.href;
  doc.head.append(base);

  for (const node of document.querySelectorAll<HTMLLinkElement | HTMLStyleElement>('link[rel="stylesheet"][href], style')) {
    if (node.sheet?.disabled) continue;
    if (node instanceof HTMLLinkElement && new URL(node.href).origin !== location.origin) continue;
    // Keep links as links to preserve bundle-relative URLs and avoid CSSOM access errors.
    const copy = node.cloneNode(true) as typeof node;
    if (node instanceof HTMLLinkElement) (copy as HTMLLinkElement).href = node.href;
    else if (node.sheet) {
      try {
        copy.textContent = Array.from(node.sheet.cssRules, (rule) => rule.cssText).join("\n");
      } catch {
        // The original inline contents are already on the clone.
      }
    }
    copy.nonce = node.nonce;
    doc.head.append(copy);
  }
  doc.body.style.margin = "0";
  doc.body.style.overflow = "auto"; // Keep the expanded controls reachable if native resize is denied.
  return doc.body.appendChild(doc.createElement("div"));
}

export function useCapturePictureInPicture(scope: string | null) {
  const [supported, setSupported] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState(false);
  const [mount, setMount] = useState<HTMLElement>();
  const current = useRef<{ window: Window; close: () => void } | undefined>(undefined);
  const openingRequest = useRef(false);
  const lifetime = useRef(0);

  useLayoutEffect(() => {
    setSupported(!!pictureInPictureApi());
    setMount(undefined);
    setError(false);
    const leave = () => {
      ++lifetime.current;
      current.current?.close();
      current.current = undefined;
      setMount(undefined);
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      ++lifetime.current;
      current.current?.close();
      current.current = undefined;
    };
  }, [scope]);

  async function open() {
    if (!scope || openingRequest.current) return;
    if (current.current && !current.current.window.closed) return;
    const api = pictureInPictureApi();
    if (!api) return;
    const requestLifetime = lifetime.current;
    openingRequest.current = true;
    setOpening(true);
    setError(false);
    let pip: Window | undefined;
    try {
      pip = await api.requestWindow({ width: WIDTH, height: COLLAPSED_HEIGHT });
      if (requestLifetime !== lifetime.current || pip.closed) {
        pip.close();
        return;
      }
      const host = prepareWindow(pip.document);
      const child = pip;
      const onClose = () => {
        if (current.current?.window !== child) return;
        current.current = undefined;
        setMount(undefined);
      };
      child.addEventListener("pagehide", onClose, { once: true });
      current.current = {
        window: child,
        close: () => {
          child.removeEventListener("pagehide", onClose);
          child.close();
        },
      };
      setMount(host);
    } catch {
      pip?.close();
      if (requestLifetime === lifetime.current) setError(true);
    } finally {
      openingRequest.current = false;
      setOpening(false);
    }
  }

  const resize = (expanded: boolean) => {
    const pip = current.current?.window;
    if (!pip || pip.closed) return;
    try {
      // The content size excludes browser controls. The browser can clamp or ignore this.
      pip.resizeBy(WIDTH - pip.innerWidth, (expanded ? EXPANDED_HEIGHT : COLLAPSED_HEIGHT) - pip.innerHeight);
    } catch {
      // The React menu still expands inside the scrollable document.
    }
  };
  return { supported, opening, error, mount, open, resize };
}
