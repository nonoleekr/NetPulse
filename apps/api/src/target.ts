import { lookup } from "node:dns/promises";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { config } from "./config.js";

const localAddresses = new Set(["127.0.0.1", "::1"]);
type ResolveAll = (
  hostname: string,
  options: { all: true; verbatim: true },
) => Promise<Array<{ address: string; family: number }>>;
export type ResolveTarget = (rawUrl: string) => Promise<{ url: string; address: string }>;

export function pinnedLookup(address: string): LookupFunction {
  const family = address.includes(":") ? 6 : 4;
  return ((_hostname, options, callback) => {
    if (typeof options === "object" && options.all) {
      callback(null, [{ address, family }]);
      return;
    }
    callback(null, address, family);
  }) as LookupFunction;
}

/** One spelling per address, so `0:0:0:0:0:0:0:1` is checked as `::1`. */
export function canonicalAddress(address: string) {
  if (!address.includes(":")) return address;
  try { return new URL(`http://[${address}]`).hostname.slice(1, -1); } catch { return address; }
}

const privateIpv4Ranges: Array<[string, number]> = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 16], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3],
];
const reservedIpv6Ranges: Array<[string, number]> = [
  ["::", 96], ["64:ff9b:1::", 48], ["2001::", 32], ["2002::", 16],
  ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
];
const blockedAddresses = new BlockList();
for (const [network, prefix] of reservedIpv6Ranges) blockedAddresses.addSubnet(network, prefix, "ipv6");
for (const [network, prefix] of privateIpv4Ranges) {
  blockedAddresses.addSubnet(network, prefix, "ipv4");
  // IPv6 can carry an IPv4 address in its last 32 bits: IPv4-mapped, and NAT64.
  for (const carrier of ["::ffff:", "64:ff9b::"]) blockedAddresses.addSubnet(`${carrier}${network}`, 96 + prefix, "ipv6");
}

/** Anything that is not a plain IP address, such as one with a zone (`fe80::1%eth0`), counts as reserved. */
function isPrivateOrReserved(address: string) {
  const family = address.includes("%") ? 0 : isIP(address);
  return !family || blockedAddresses.check(address, family === 6 ? "ipv6" : "ipv4");
}

export async function validateHost(host: string) {
  const addresses = isIP(host)
    ? [{ address: canonicalAddress(host), family: host.includes(":") ? 6 : 4 }]
    : await lookup(host, { all: true, verbatim: true });
  if (!addresses.length) throw new Error("Target hostname did not resolve");
  if (!config.allowLocalTargets && addresses.some(({ address }) => isPrivateOrReserved(address))) {
    throw new Error("Private, loopback, and reserved targets are blocked");
  }
  if (config.allowLocalTargets && addresses.some(({ address }) => isPrivateOrReserved(address)
    && !localAddresses.has(address))) {
    throw new Error("Only loopback targets are allowed for local fixtures");
  }
  return addresses;
}

export async function validateHttpTarget(
  rawUrl: string,
  resolve: ResolveAll = lookup,
) {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("Target must be a valid URL");
  }

  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("Only HTTP and HTTPS URLs are supported");
  }
  if (url.username || url.password) {
    throw new Error("Target credentials are not supported");
  }
  if (url.port && (Number(url.port) < 1 || Number(url.port) > 65535)) {
    throw new Error("Target port must be between 1 and 65535");
  }
  if (url.pathname.length > 1024 || url.search.length > 1024) {
    throw new Error("Target URL is too long");
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(hostname)
    ? [{ address: hostname, family: hostname.includes(":") ? 6 : 4 }]
    : await resolve(hostname, { all: true, verbatim: true });
  if (!addresses.length) throw new Error("Target hostname did not resolve");
  const onlyLocal = addresses.every(({ address }) => localAddresses.has(address));
  if (onlyLocal && config.allowLocalTargets) return { url: url.toString(), address: addresses[0].address };
  if (addresses.some(({ address }) => isPrivateOrReserved(address))) throw new Error("Private, loopback, and reserved targets are blocked");
  return { url: url.toString(), address: addresses[0].address };
}
