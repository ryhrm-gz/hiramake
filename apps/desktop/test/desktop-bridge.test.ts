import { afterEach, expect, test } from "bun:test";
import { Effect, Layer } from "effect";
import type { HiramakeBridge } from "../src/preload/api";
import { DesktopBridge } from "../src/renderer/services/DesktopBridge";
import { applyTheme, loadPreferences, SavePreferences } from "../src/renderer/services/PreferencesStore";
import { defaultPreferences } from "../src/renderer/state/Preferences";

const config = { serverUrl: "http://127.0.0.1:4100", serverToken: "token", defaultCwd: "/tmp", homeDir: null };

const replaced = new Map<string, PropertyDescriptor | undefined>();

/** Sets a global for the rest of the test. */
const setGlobal = (name: string, value: unknown) => {
  if (!replaced.has(name)) replaced.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
};

afterEach(() => {
  for (const [name, descriptor] of replaced) {
    if (descriptor === undefined) Reflect.deleteProperty(globalThis, name);
    else Object.defineProperty(globalThis, name, descriptor);
  }
  replaced.clear();
});

const withBridge = <A>(use: (bridge: DesktopBridge["Service"]) => Effect.Effect<A>): Promise<A> =>
  DesktopBridge.use(use).pipe(Effect.provide(DesktopBridge.layer(config)), Effect.runPromise);

const preload = (overrides: Partial<HiramakeBridge>): HiramakeBridge => ({
  platform: "darwin",
  getConfig: () => Promise.resolve(config),
  pickDirectory: () => Promise.resolve(null),
  confirm: () => Promise.resolve(false),
  openInEditor: () => Promise.resolve({ ok: true }),
  openInTerminal: () => Promise.resolve({ ok: true }),
  copyText: () => Promise.resolve(),
  setTheme: () => Promise.resolve(),
  ...overrides,
});

test("DesktopBridge passes calls on to the preload script", async () => {
  const calls: Array<unknown> = [];
  setGlobal("window", {
    hiramake: preload({
      pickDirectory: () => Promise.resolve("/repo"),
      confirm: (options) => {
        calls.push(options);
        return Promise.resolve(true);
      },
      copyText: (text) => {
        calls.push(text);
        return Promise.resolve();
      },
    }),
  });
  const options = { message: "Delete?", detail: "Gone", confirmLabel: "Delete" };
  expect(await withBridge((bridge) => bridge.pickDirectory)).toBe("/repo");
  expect(await withBridge((bridge) => bridge.confirm(options))).toBe(true);
  expect(await withBridge((bridge) => bridge.copyText("/repo"))).toEqual({ ok: true });
  expect(calls).toEqual([options, "/repo"]);
});

test("DesktopBridge gives the reason a call was rejected", async () => {
  const reject = () => Promise.reject(new Error("ipc closed"));
  setGlobal("window", { hiramake: preload({ openInEditor: reject, openInTerminal: reject, copyText: reject }) });
  for (const call of [
    (bridge: DesktopBridge["Service"]) => bridge.openInEditor("/repo"),
    (bridge: DesktopBridge["Service"]) => bridge.openInTerminal("/repo"),
    (bridge: DesktopBridge["Service"]) => bridge.copyText("/repo"),
  ]) {
    expect(await withBridge(call)).toEqual({ ok: false, error: "ipc closed" });
  }
});

test("DesktopBridge says what a browser cannot do, and uses the browser's own clipboard and dialog", async () => {
  const copied: Array<string> = [];
  const asked: Array<string> = [];
  setGlobal("window", {});
  setGlobal("navigator", {
    clipboard: {
      writeText: (text: string) => {
        copied.push(text);
        return Promise.resolve();
      },
    },
  });
  setGlobal("confirm", (text: string) => {
    asked.push(text);
    return true;
  });
  expect(await withBridge((bridge) => bridge.pickDirectory)).toBeNull();
  expect(await withBridge((bridge) => bridge.openInEditor("/repo"))).toMatchObject({ ok: false });
  expect(await withBridge((bridge) => bridge.openInTerminal("/repo"))).toMatchObject({ ok: false });
  expect(await withBridge((bridge) => bridge.copyText("/repo"))).toEqual({ ok: true });
  expect(
    await withBridge((bridge) => bridge.confirm({ message: "Delete?", detail: "Gone", confirmLabel: "Delete" })),
  ).toBe(true);
  expect(copied).toEqual(["/repo"]);
  expect(asked).toEqual(["Delete?\n\nGone"]);

  setGlobal("navigator", { clipboard: { writeText: () => Promise.reject(new Error("not allowed")) } });
  expect(await withBridge((bridge) => bridge.copyText("/repo"))).toEqual({ ok: false, error: "not allowed" });
  setGlobal("navigator", {});
  expect(await withBridge((bridge) => bridge.copyText("/repo"))).toMatchObject({ ok: false });
});

test("saved preferences are there at the next start, and set the theme of the page and the window", async () => {
  const items = new Map<string, string>();
  const themes: Array<string> = [];
  const style = { colorScheme: "" };
  setGlobal("localStorage", {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
  });
  setGlobal("document", { documentElement: { style } });
  setGlobal("window", {
    hiramake: preload({
      setTheme: (theme) => {
        themes.push(theme);
        return Promise.resolve();
      },
    }),
  });

  expect(loadPreferences()).toEqual(defaultPreferences);
  const preferences = { ...defaultPreferences, theme: "dark" as const };
  await SavePreferences.make({ preferences }).effect.pipe(
    Effect.provide(SavePreferences.layer.pipe(Layer.provide(DesktopBridge.layer(config)))),
    Effect.runPromise,
  );
  expect(loadPreferences()).toEqual(preferences);
  expect(style.colorScheme).toBe("dark");
  expect(themes).toEqual(["dark"]);

  applyTheme("system");
  expect(style.colorScheme).toBe("light dark");

  for (const key of items.keys()) items.set(key, "{broken");
  expect(loadPreferences()).toEqual(defaultPreferences);
});
