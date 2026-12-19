const isViteDevelopment = window.location.port === "5173";
const api = isViteDevelopment ? "http://localhost:4000/api" : "/api";
export const websocketUrl = isViteDevelopment
  ? "ws://localhost:4000/ws"
  : `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}/ws`;

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${api}${path}`, init);
  } catch {
    throw new Error("The API is unavailable. Check that the backend is running.");
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error?.message ?? "The request could not be completed.");
  return body.data as T;
}

export function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}
