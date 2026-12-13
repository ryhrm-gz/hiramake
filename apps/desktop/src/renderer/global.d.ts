/// <reference types="@rsbuild/core/types" />
import type { AdeBridge } from "../preload/api"

declare global {
  interface Window {
    readonly ade: AdeBridge
  }
}

export {}
