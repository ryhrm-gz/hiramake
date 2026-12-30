import type { NetworkInterfaceInfo } from "node:os";

export interface Addresses {
  /** In the local networks, the one of the first adapter first. */
  readonly local: ReadonlyArray<string>;
  /** In the user's tailnet. */
  readonly tailscale: string | null;
}

/** 100.64.0.0/10, out of which Tailscale gives each machine an address that stays. */
const isTailscale = (address: string): boolean => {
  const [first, second] = address.split(".").map(Number);
  return first === 100 && second !== undefined && second >= 64 && second < 128;
};

/** Where a phone can reach this machine, out of what `networkInterfaces` of `node:os` tells. */
export const addressesOf = (interfaces: NodeJS.Dict<ReadonlyArray<NetworkInterfaceInfo>>): Addresses => {
  const found = Object.entries(interfaces)
    .flatMap(([name, infos]) => (infos ?? []).map((info) => ({ name, info })))
    .filter(({ info }) => info.family === "IPv4" && !info.internal && !info.address.startsWith("169.254."))
    .toSorted((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
  return {
    // Every other adapter is a tunnel or the network of a virtual machine.
    local: found.filter(({ name }) => /^en\d+$/.test(name)).map(({ info }) => info.address),
    tailscale: found.find(({ info }) => isTailscale(info.address))?.info.address ?? null,
  };
};
