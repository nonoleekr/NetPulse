import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";

function hostnameOf(url: string) {
  try { return new URL(url).hostname; } catch { return null; }
}

const trustedHostnames = new Set(["localhost", "127.0.0.1", "[::1]", hostnameOf(config.webOrigin)]);

function isTrusted(url: string) {
  const hostname = hostnameOf(url);
  return hostname !== null && trustedHostnames.has(hostname);
}

/**
 * The API has no login: it trusts whoever can reach it on this computer. A web page open in a
 * browser here can reach it too, so requests must name this computer (Host), and a page that
 * sends one must be served by this computer (Origin). Browsers leave Origin out of some
 * requests, such as images, and mark those as cross-site instead. Tools such as curl send neither.
 */
export function requireLocalRequest(request: Request, response: Response, next: NextFunction) {
  const { host, origin } = request.headers;
  if (!host || !isTrusted(`http://${host}`)) {
    response.status(403).json({ error: { code: "HOST_NOT_ALLOWED", message: "This address is not allowed" } });
    return;
  }
  const fromAnotherSite = origin === undefined ? request.headers["sec-fetch-site"] === "cross-site" : !isTrusted(origin);
  if (fromAnotherSite) {
    response.status(403).json({ error: { code: "ORIGIN_NOT_ALLOWED", message: "This page is not allowed to use the API" } });
    return;
  }
  next();
}
