import { describe, expect, it } from "vitest";
import { modeOfSearch, modeOnPop, switchTo, urlOfMode } from "../lib/ui/mode";

it("mode from the URL", () => {
  expect(modeOfSearch("?edit=1")).toBe("edit");
  expect(modeOfSearch("")).toBe("view");
  expect(modeOfSearch("?edit=0")).toBe("view");
  expect(modeOfSearch("?x=2&edit=1")).toBe("edit");
  expect(modeOfSearch("?day=1")).toBe("view"); // the day panel is not a mode
});
it("URL per mode and switch target", () => {
  expect(urlOfMode("view")).toBe("/");
  expect(urlOfMode("edit")).toBe("/?edit=1");
  expect(switchTo("view", "edit")).toBe("/?edit=1");
  expect(switchTo("edit", "view")).toBe("/");
  expect(switchTo("edit", "edit")).toBeNull();
});
it("popstate follows the address on / only", () => {
  expect(modeOnPop("/", "?edit=1", "view")).toBe("edit");
  expect(modeOnPop("/", "", "edit")).toBe("view");
  expect(modeOnPop("/export", "", "edit")).toBe("edit");
});

import { isPlainClick } from "../lib/ui/mode";
it("only a plain left click is handled on the client", () => {
  const k = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
  expect(isPlainClick(k)).toBe(true);
  expect(isPlainClick({ ...k, ctrlKey: true })).toBe(false);
  expect(isPlainClick({ ...k, altKey: true })).toBe(false);
  expect(isPlainClick({ ...k, button: 1 })).toBe(false);
});

import { shouldRefreshOnSwitch } from "../lib/ui/mode";
describe("shouldRefreshOnSwitch", () => {
  it("refreshes only when going from edit to view", () => {
    expect(shouldRefreshOnSwitch("edit", "view")).toBe(true);
    expect(shouldRefreshOnSwitch("view", "edit")).toBe(false);
    expect(shouldRefreshOnSwitch("view", "view")).toBe(false);
  });
});
