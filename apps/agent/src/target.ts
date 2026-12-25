import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

/** One spelling per address, so `0:0:0:0:0:0:0:1` is checked as `::1`. */
function canonicalAddress(address: string) {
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
export function isPrivateOrReserved(address: string) {
  const family = address.includes("%") ? 0 : isIP(address);
  return !family || blockedAddresses.check(address, family === 6 ? "ipv6" : "ipv4");
}

export async function validateHost(host: string, allowLoopback = false) {
  const clean = host.replace(/^\[|\]$/g, "");
  const addresses = isIP(clean) ? [{ address: canonicalAddress(clean), family: clean.includes(":") ? 6 : 4 }] : await lookup(clean, { all: true, verbatim: true });
  if (!addresses.length) throw new Error("Target hostname did not resolve");
  for (const { address } of addresses) {
    if (allowLoopback && ["127.0.0.1", "::1"].includes(address)) continue;
    if (isPrivateOrReserved(address)) throw new Error("Private, loopback, and reserved targets are blocked");
  }
  return addresses[0];
}

export async function validateHttpTarget(raw: string, allowLoopback = false) {
  const url = new URL(raw);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Only credential-free HTTP(S) targets are supported");
  if (url.pathname.length > 1024 || url.search.length > 1024) throw new Error("Target URL is too long");
  return { url, address: (await validateHost(url.hostname, allowLoopback)).address };
}
