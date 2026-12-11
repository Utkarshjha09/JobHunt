import type { Dashboard } from "./api";

export const GUEST_PREVIEW_ENABLED = process.env.EXPO_PUBLIC_GUEST_PREVIEW === "true";

export const GUEST_USER = {
  id: "guest-preview",
  name: "Guest",
  email: "guest@example.invalid",
  onboarded: true,
};

const EMPTY_DASHBOARD: Dashboard = {
  range: "today",
  counts: {
    applied: 0, appliedByAgent: 0, emailsReceived: 0, emailsSent: 0, hrReplies: 0, needsReview: 0, upcoming: 0,
  },
  byPlatform: [],
  applied: [],
  needsReview: [],
  events: [],
  recentEmails: [],
  lastRun: null,
};

export function guestPreviewData(request: string): unknown {
  const [path, query] = request.split("?", 2);
  switch (path) {
    case "/dashboard":
      return { ...EMPTY_DASHBOARD, range: new URLSearchParams(query).get("range") ?? EMPTY_DASHBOARD.range };
    case "/me":
      return { ...GUEST_USER, timezone: "Asia/Kolkata", digestHour: 8 };
    case "/settings":
      return {
        llmProvider: "openrouter", llmModel: "", hasLlmKey: false, hasSerpApiKey: false,
        candidate: {}, preferences: {}, autoSubmit: false, autoEmailHr: false, dailyApplyLimit: 5, agentEnabled: false,
      };
    case "/companies":
    case "/connections":
    case "/cover-letters":
    case "/emails":
    case "/events":
    case "/profiles":
    case "/notifications":
      return [];
    default:
      return undefined;
  }
}
