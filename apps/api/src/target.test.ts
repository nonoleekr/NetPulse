import { describe, expect, it } from "vitest";
import { validateHost, validateHttpTarget } from "./target.js";

describe("HTTP target validation", () => {
  it("allows a public target", async () => {
    await expect(validateHttpTarget("https://example.com")).resolves.toMatchObject({ url: "https://example.com/" });
  });

  it("rejects loopback by default", async () => {
    await expect(validateHttpTarget("http://127.0.0.1:4001")).rejects.toThrow("blocked");
  });

  it.each(["not a url", "ftp://example.com", "http://user:pass@example.com"])(
    "rejects invalid target %s",
    async (url) => {
      await expect(validateHttpTarget(url)).rejects.toThrow();
    },
  );

  it.each(["::", "::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "ff02::1"])("rejects unsafe IPv6 address %s", async (address) => {
    await expect(validateHttpTarget(`http://[${address}]:4001`)).rejects.toThrow("blocked");
  });

  it.each(["0:0:0:0:0:0:0:1", "0:0:0:0:0:ffff:7f00:1"])("rejects the expanded IPv6 host %s", async (host) => {
    await expect(validateHost(host)).rejects.toThrow("blocked");
  });

  it.each([
    "::1%1", "::%1", "::ffff:7f00:1%1", "fe80::1%eth0", "::127.0.0.1", "64:ff9b::7f00:1", "64:ff9b::c0a8:101",
    "2002:7f00:1::", "2001::1", "fd00::1", "fec0::1", "10.0.0.1", "100.64.0.1", "169.254.169.254", "172.31.0.1", "192.168.1.1", "198.19.0.1", "255.255.255.255",
  ])("rejects the private or reserved host %s", async (host) => {
    await expect(validateHost(host)).rejects.toThrow("blocked");
    await expect(validateHttpTarget("https://names.example", async () => [{ address: host, family: 4 }])).rejects.toThrow("blocked");
  });

  it.each(["8.8.8.8", "100.128.0.1", "172.32.0.1", "2606:4700:4700::1111", "::ffff:808:808", "64:ff9b::808:808"])("allows the public host %s", async (host) => {
    await expect(validateHost(host)).resolves.toMatchObject([{ address: host }]);
  });

  it("uses one validated address, preventing a DNS rebinding result from being used by the caller", async () => {
    let calls = 0;
    const resolve = async () => {
      calls += 1;
      return [{ address: calls === 1 ? "93.184.216.34" : "127.0.0.1", family: 4 }];
    };
    const target = await validateHttpTarget("https://rebind.example", resolve);
    expect(target.address).toBe("93.184.216.34");
    expect(calls).toBe(1);
  });

  it("does not allow the local override when NODE_ENV is unset", async () => {
    const original = process.env.NODE_ENV;
    const flag = process.env.NETPULSE_ALLOW_LOCAL_TARGETS;
    delete process.env.NODE_ENV;
    process.env.NETPULSE_ALLOW_LOCAL_TARGETS = "true";
    await expect(validateHttpTarget("http://127.0.0.1:4001")).rejects.toThrow("blocked");
    if (original === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = original;
    if (flag === undefined) delete process.env.NETPULSE_ALLOW_LOCAL_TARGETS;
    else process.env.NETPULSE_ALLOW_LOCAL_TARGETS = flag;
  });
});
