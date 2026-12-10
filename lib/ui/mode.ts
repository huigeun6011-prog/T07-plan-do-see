export type Mode = "view" | "edit";

// The home page mode a URL asks for: only `?edit=1` opens the edit mode.
export const modeOfSearch = (search: string): Mode => (new URLSearchParams(search).get("edit") === "1" ? "edit" : "view");

// The address shown for each mode.
export const urlOfMode = (mode: Mode): string => (mode === "edit" ? "/?edit=1" : "/");

// A click on the switch: the new URL to push, or null when the mode is already shown.
export const switchTo = (current: Mode, next: Mode): string | null => (current === next ? null : urlOfMode(next));

// Back/forward: follow the address, but only on the home path (other paths are Next's business).
export function modeOnPop(pathname: string, search: string, current: Mode): Mode {
  return pathname === "/" ? modeOfSearch(search) : current;
}

// A plain left click may be handled on the client; ctrl/cmd/shift/alt or other buttons keep the browser's link behaviour.
export const isPlainClick = (e: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): boolean =>
  e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

// Returning to the view from the editor: the server data may be newer than the last render, so refresh it in the background.
export const shouldRefreshOnSwitch = (from: Mode, to: Mode): boolean => from === "edit" && to === "view";
