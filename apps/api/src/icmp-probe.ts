import { spawn } from "node:child_process";
import type { ProbeResult } from "./probe-types.js";
import { validateHost } from "./target.js";

function commandForPlatform() {
  if (process.platform === "win32") return { command: "ping.exe", args: (address: string, timeoutMs: number) => ["-n", "1", "-w", String(timeoutMs), address] };
  return { command: "ping", args: (address: string) => ["-c", "1", "-W", "1", "--", address] };
}

export function parseIcmpLatency(output: string) {
  const match = output.match(/(?:time[=<]\s*|Average = )(\d+(?:\.\d+)?)/i);
  return match ? Math.round(Number(match[1])) : null;
}

export async function probeIcmp(host: string, timeoutMs: number): Promise<ProbeResult> {
  let address: string;
  try {
    // Checked on every run, because the settings or the name's address may have changed.
    [{ address }] = await validateHost(host);
  } catch (error) {
    return {
      success: false,
      latencyMs: null,
      errorCode: "DNS_ERROR",
      errorMessage: error instanceof Error ? error.message : "The target could not be resolved",
    };
  }
  const started = performance.now();
  const { command, args } = commandForPlatform();
  return new Promise((resolve) => {
    const child = spawn(command, args(address, timeoutMs), { shell: false, windowsHide: true });
    let output = "";
    let settled = false;
    const timer = setTimeout(() => {
      child.kill();
      finish({ success: false, latencyMs: null, errorCode: "TIMEOUT", errorMessage: `Timed out after ${timeoutMs}ms` });
    }, timeoutMs + 250);
    const finish = (result: ProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    child.stderr.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    child.once("error", (error) => finish({
      success: false,
      latencyMs: null,
      errorCode: error.message.includes("ENOENT") ? "UNSUPPORTED" : "PERMISSION",
      errorMessage: error.message.includes("ENOENT") ? "The system ping utility is unavailable" : "ICMP probing is not permitted",
    }));
    child.once("close", (code) => {
      if (code === 0) {
        finish({ success: true, latencyMs: parseIcmpLatency(output) ?? Math.max(0, Math.round(performance.now() - started)) });
      } else {
        finish({ success: false, latencyMs: null, errorCode: "UNREACHABLE", errorMessage: "The host did not respond to ICMP" });
      }
    });
  });
}
