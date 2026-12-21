import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { BossCell } from "../app/components/BossCell";

const render = (doping: string | null, over: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(BossCell, {
  title: "하드 스우", label: "하드 스우", kind: "boss", monthly: false, done: false, minutes: 12, reward: null, imageUrl: null, doping, onClick: () => {}, ...over,
}));

it("the time line icon follows the doping level and the old bottom-left plate is gone", () => {
  expect(render("base")).not.toContain("data-dp");
  expect(render("콜렉터")).toContain('data-dp="c"');
  expect(render("풀도핑")).toContain('data-dp="f"');
  for (const d of ["base", "콜렉터", "풀도핑"]) expect(render(d)).not.toContain("pd-dope");
});

it("a doping boss without minutes shows the icon alone; a plain one shows nothing", () => {
  expect(render("풀도핑", { minutes: null })).toContain('<span class="pd-tm" aria-hidden="true"><svg');
  expect(render("base", { minutes: null })).toContain('<span class="pd-tm" aria-hidden="true"></span>');
});

it("the clear-time button carries the doping icon in its plan side only", () => {
  const html = render("콜렉터", { done: true, clearTime: "01:02" });
  expect(html).toMatch(/pd-clearplan"><svg[^>]*data-dp="c"/);
  expect(html).toMatch(/pd-clearactual">01:02</);
});

it("non-boss cells never show a doping icon", () => {
  expect(render("풀도핑", { kind: "mission" })).not.toContain("data-dp");
});
