import { ProviderKinds } from "@hiramake/protocol";
import { describe, test } from "bun:test";
import { Effect, Schema } from "effect";
import type { View } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import settingsSvg from "@tabler/icons/outline/settings.svg" with { type: "text" };
import starFilledSvg from "@tabler/icons/filled/star.svg" with { type: "text" };
import { defineIcon, Icon, type IconOptions } from "../src/renderer/components/icon/Icon";
import { ProviderLogo, ProviderName } from "../src/renderer/components/icon/ProviderLogo";

const makeHost = (render: (h: Html.H<never>) => View.Input<never>) =>
  Html.component({
    name: "IconHost",
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: ($) => $.model,
    view: (h) => h.div.children(render(h)),
  });

describe("Icon", () => {
  test("renders decorative icon by default", () => {
    Effect.gen(function* () {
      const Host = makeHost((h) => Icon(h, settingsSvg));
      const s = yield* HtmlScene.make(Host, {});
      s.expect(Locator.tag("svg")).toHaveAttributes({
        viewBox: "0 0 24 24",
        width: "16",
        height: "16",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.5",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "aria-hidden": "true",
      });
      s.expect(Locator.tag("svg")).toHaveAttribute("role", false);
      s.expect(Locator.tag("path")).toHaveCount(2);
    }).pipe(Effect.scoped, Effect.runSync);
  });

  test("renders standalone accessible icon when label is provided", () => {
    Effect.gen(function* () {
      const Host = makeHost((h) => Icon(h, settingsSvg, { label: "Settings" }));
      const s = yield* HtmlScene.make(Host, {});
      const img = HtmlLocator.role("img", { name: "Settings" });
      s.expect(img).toExist();
      s.expect(img).toHaveAttributes({
        role: "img",
        "aria-label": "Settings",
      });
      s.expect(img).toHaveAttribute("aria-hidden", false);
    }).pipe(Effect.scoped, Effect.runSync);
  });

  test("supports numeric and string CSS sizes", () => {
    Effect.gen(function* () {
      const Host = makeHost((h) => [
        Icon(h, settingsSvg, { size: 20 }).attr("data-testid", "num-size"),
        Icon(h, settingsSvg, { size: "1.25em" }).attr("data-testid", "css-size"),
      ]);
      const s = yield* HtmlScene.make(Host, {});
      s.expect(Locator.testId("num-size")).toHaveAttributes({ width: "20", height: "20" });
      s.expect(Locator.testId("css-size")).toHaveAttributes({ width: "1.25em", height: "1.25em" });
    }).pipe(Effect.scoped, Effect.runSync);
  });

  test("strokeWidth overrides the default of 1.5", () => {
    Effect.gen(function* () {
      const Host = makeHost((h) => Icon(h, settingsSvg, { strokeWidth: 2 }));
      const s = yield* HtmlScene.make(Host, {});
      s.expect(Locator.tag("svg")).toHaveAttribute("stroke-width", "2");
    }).pipe(Effect.scoped, Effect.runSync);
  });

  test("fills a filled icon without stroking it", () => {
    Effect.gen(function* () {
      const Host = makeHost((h) => Icon(h, starFilledSvg));
      const s = yield* HtmlScene.make(Host, {});
      s.expect(Locator.tag("svg")).toHaveAttribute("fill", "currentColor");
      s.expect(Locator.tag("svg")).toHaveAttribute("stroke", false);
      s.expect(Locator.tag("path")).toHaveCount(1);
    }).pipe(Effect.scoped, Effect.runSync);
  });

  test("renders nested SVG elements such as g, defs, clipPath, and rect", () => {
    const nestedSvg = `<svg viewBox="0 0 24 24" fill="none">
  <g clip-path="url(#a)"><path d="M0 0h24"/><path d="M0 12h24"/></g>
  <defs><clipPath id="a"><rect width="24" height="24"/></clipPath></defs>
</svg>`;
    Effect.gen(function* () {
      const Host = makeHost((h) => Icon(h, nestedSvg));
      const s = yield* HtmlScene.make(Host, {});
      s.expect(Locator.tag("g")).toHaveCount(1);
      s.expect(Locator.tag("defs")).toHaveCount(1);
      s.expect(Locator.tag("clipPath")).toHaveCount(1);
      s.expect(Locator.tag("rect")).toHaveCount(1);
      s.expect(Locator.inside(Locator.tag("g"), Locator.tag("path"))).toHaveCount(2);
    }).pipe(Effect.scoped, Effect.runSync);
  });

  test("allows builder chaining for class, style, and attributes", () => {
    Effect.gen(function* () {
      const Host = makeHost((h) =>
        Icon(h, settingsSvg)
          .class("custom-icon")
          .style({ color: "var(--color-bl)" })
          .attr("data-testid", "settings-icon"),
      );
      const s = yield* HtmlScene.make(Host, {});
      const el = Locator.testId("settings-icon");
      s.expect(el).toHaveAttribute("class", /(^| )custom-icon$/);
      s.expect(el).toHaveStyle({ color: "var(--color-bl)" });
    }).pipe(Effect.scoped, Effect.runSync);
  });

  test("defineIcon pre-parses SVG, applies defaults, and preserves unspecified defaults on override", () => {
    Effect.gen(function* () {
      const SettingsIcon = defineIcon(settingsSvg, { size: 20, strokeWidth: 2, label: "Settings" });
      const overrideOpts: IconOptions = { size: 28 };
      const Host = makeHost((h) => [
        SettingsIcon(h).attr("data-testid", "def"),
        SettingsIcon(h, overrideOpts).attr("data-testid", "ov"),
      ]);
      const s = yield* HtmlScene.make(Host, {});
      s.expect(Locator.testId("def")).toHaveAttributes({
        width: "20",
        height: "20",
        "stroke-width": "2",
        role: "img",
        "aria-label": "Settings",
      });
      s.expect(Locator.testId("ov")).toHaveAttributes({
        width: "28",
        height: "28",
        "stroke-width": "2",
        role: "img",
        "aria-label": "Settings",
      });
    }).pipe(Effect.scoped, Effect.runSync);
  });
});

describe("ProviderLogo", () => {
  test("shows each provider's own image, named by its label", () => {
    Effect.gen(function* () {
      const Host = makeHost((h) =>
        ProviderKinds.map((provider) => ProviderLogo(h, provider, { size: "14px", label: provider })),
      );
      const s = yield* HtmlScene.make(Host, {});
      for (const provider of ProviderKinds) {
        s.expect(HtmlLocator.role("img", { name: provider })).toHaveAttribute("src", new RegExp(`${provider}.*\\.svg`));
      }
    }).pipe(Effect.scoped, Effect.runSync);
  });

  test("ProviderName hides the logo from assistive tech and shows the name", () => {
    Effect.gen(function* () {
      const Host = makeHost((h) => ProviderName(h, "antigravity").attr("data-testid", "name"));
      const s = yield* HtmlScene.make(Host, {});
      s.expect(Locator.testId("name")).toHaveText("Antigravity");
      s.expect(Locator.tag("img")).toHaveAttribute("alt", "");
    }).pipe(Effect.scoped, Effect.runSync);
  });
});
