import { afterEach } from "bun:test";

const replaced = new Map<string, PropertyDescriptor | undefined>();

/** Sets a global for the rest of the test. */
export const setGlobal = (name: string, value: unknown) => {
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

/** Runs `load` with `saved` as what `localStorage` has under every key. */
export const withSaved = <A>(saved: string | null, load: () => A): A => {
  setGlobal("localStorage", { getItem: () => saved });
  return load();
};

/** A `localStorage` in memory, set for the rest of the test. */
export const memoryStorage = () => {
  const items = new Map<string, string>();
  setGlobal("localStorage", {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
    removeItem: (key: string) => items.delete(key),
  });
  return items;
};
