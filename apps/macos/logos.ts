import { cp } from "node:fs/promises";
import { join } from "node:path";

const here = import.meta.dir;

/**
 * Puts each provider's logo into the app's `Resources`, by the provider's name. Antigravity's is the UI's SVG as WebKit
 * draws it, without the margin around the mark: AppKit leaves out its blurs, and with them its colors.
 */
export const copyLogos = (resources: string) =>
  Promise.all([
    cp(join(here, "../web/src/components/icon/claude.svg"), join(resources, "claude.svg")),
    cp(join(here, "Resources/antigravity.png"), join(resources, "antigravity.png")),
  ]);
