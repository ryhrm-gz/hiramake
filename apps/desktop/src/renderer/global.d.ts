/// <reference types="@rsbuild/core/types" />
import type { HiramakeBridge } from "../preload/api";

declare global {
  interface Window {
    readonly hiramake: HiramakeBridge;
  }
}

export {};
