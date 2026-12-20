"use client";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

function messageOf(body: unknown, status: number): { message: string; code?: string } {
  if (body && typeof body === "object") {
    const b = body as { message?: unknown; code?: string };
    const m = Array.isArray(b.message) ? b.message.join(" ") : typeof b.message === "string" ? b.message : typeof b.message === "object" && b.message ? (b.message as { message?: string }).message : undefined;
    const code = b.code ?? (typeof b.message === "object" && b.message ? (b.message as { code?: string }).code : undefined);
    if (m) return { message: m, ...(code ? { code } : {}) };
  }
  return { message: status >= 500 ? "Something went wrong on our side. Please try again." : `Request failed (${status}).` };
}

/** Call the API on this origin. Session cookies are sent automatically. */
export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown; raw?: Blob } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init.method ?? "GET",
    credentials: "same-origin",
    headers: init.raw ? { "content-type": init.raw.type || "application/octet-stream" } : init.body !== undefined ? { "content-type": "application/json" } : {},
    body: init.raw ?? (init.body !== undefined ? JSON.stringify(init.body) : null),
  });
  if (res.status === 401 && typeof window !== "undefined" && !window.location.pathname.startsWith("/sign-in")) {
    window.location.href = `/sign-in?returnTo=${encodeURIComponent(window.location.pathname + window.location.search)}`;
    throw new ApiError("Please sign in.", 401);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const body = text ? (JSON.parse(text) as unknown) : undefined;
  if (!res.ok) {
    const { message, code } = messageOf(body, res.status);
    throw new ApiError(message, res.status, code);
  }
  return body as T;
}
