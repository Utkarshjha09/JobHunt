import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";
import { GUEST_PREVIEW_ENABLED, guestPreviewData } from "./guestPreview";

const DEFAULT_URL: string = (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl ?? "http://localhost:4000";

let baseUrl = DEFAULT_URL;
let token: string | null = null;
let guestPreview = false;
let onUnauthorized: (() => void) | null = null;

export async function loadSession() {
  const saved = await SecureStore.getItemAsync("server_url");
  // A plain-http address saved while testing on a PC can't work in a build that blocks http,
  // so fall back to the built-in https server (and forget its session, which belonged to that test server).
  const stale = !!saved && saved.startsWith("http://") && DEFAULT_URL.startsWith("https://");
  if (stale) {
    await SecureStore.deleteItemAsync("server_url");
    await SecureStore.deleteItemAsync("token");
  }
  baseUrl = (!stale && saved) || DEFAULT_URL;
  token = await SecureStore.getItemAsync("token");
  return { baseUrl, token };
}

export async function setServerUrl(url: string) {
  baseUrl = url.trim().replace(/\/+$/, "");
  await SecureStore.setItemAsync("server_url", baseUrl);
}

export async function setToken(t: string | null) {
  token = t;
  if (t) await SecureStore.setItemAsync("token", t);
  else await SecureStore.deleteItemAsync("token");
}

export const getServerUrl = () => baseUrl;
export const getToken = () => token;
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);

export function setGuestPreview(active: boolean) {
  guestPreview = GUEST_PREVIEW_ENABLED && active;
}

export class ApiError extends Error {}

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const method = opts.method ?? (opts.body ? "POST" : "GET");
  if (guestPreview) {
    const data = method === "GET" ? guestPreviewData(path) : undefined;
    if (data !== undefined) return data as T;
    throw new ApiError("This action requires signing in. Guest preview is read-only.");
  }

  let res: Response;
  try {
    res = await fetch(baseUrl + path, {
      method,
      headers: {
        ...(opts.body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError(`Can't reach the server at ${baseUrl}. Check the address and your connection.`);
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && token) onUnauthorized?.();
  if (!res.ok) throw new ApiError((data as { error?: string }).error ?? `Request failed (${res.status})`);
  return data as T;
}

/** Poll a worker task until it finishes. */
export async function waitForTask<T = unknown>(id: string, timeoutMs = 240_000): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const t = await api<Task>(`/tasks/${id}`);
    if (t.status === "done") return t.result as T;
    if (t.status === "failed") throw new ApiError(t.error ?? "The agent couldn't finish this.");
    await new Promise((r) => setTimeout(r, 3000));
  }
  throw new ApiError("Still working — check back in a minute.");
}

// ----- types shared by screens -----
export type NotificationItem = {
  id: string;
  title: string;
  body: string;
  source: string;
  target: Record<string, unknown>;
  readAt: string | null;
  createdAt: string;
};

export type CompanyRef = { id: string; name: string };
export type Job = {
  id: string; title: string; location: string; url: string; applyUrl: string; status: string; score: number | null;
  appliedAt: string | null; appliedVia: string | null; appliedBy: string | null; reviewNote: string | null;
  source: string; reasons: string[]; missing: string[]; company: CompanyRef;
};
export type EventItem = {
  id: string; kind: string; title: string; startsAt: string; endsAt: string | null; link: string | null;
  platform: string | null; priority: string; prepPlan: string; company: CompanyRef | null;
};
export type Email = {
  id: string; direction: "in" | "out"; fromAddr: string; toAddr: string; subject: string; snippet: string;
  sentAt: string; kind: string; platform: string | null; summary: string; company: CompanyRef | null;
};
export type Task = { id: string; status: "queued" | "running" | "done" | "failed"; result: unknown; error: string | null };
export type Dashboard = {
  range: string;
  counts: { applied: number; appliedByAgent: number; emailsReceived: number; emailsSent: number; hrReplies: number; needsReview: number; upcoming: number };
  byPlatform: { platform: string; count: number }[];
  applied: Job[]; needsReview: Job[]; events: EventItem[]; recentEmails: Email[];
  lastRun: { at: string; message: string } | null;
};
export type Company = {
  id: string; name: string; careersUrl: string | null; watching: boolean; boardFound: string | null; hrEmail: string | null;
  stage: string; updatedAt: string; matched: number; applied: number; nextEvent: EventItem | null;
  _count: { jobs: number; emails: number };
};
export type Activity = { id: string; type: string; message: string; platform: string | null; createdAt: string };
export type CoverLetter = { id: string; name: string; audience: "hr" | "company"; subject: string; body: string; isDefault: boolean };
export type Platform = {
  id: string; name: string; mode: "oauth" | "email" | "search"; note: string; connected: boolean; account: string | null; lastSyncAt: string | null;
};
export type Profile = { id: string; name: string; titleKeywords: string[]; latex: string };
