import "dotenv/config";

/** Fails fast at startup with a clear message instead of misbehaving later. */
function need(name: string, check?: (v: string) => string | null): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`Missing env var ${name} (see .env.example)`);
  const problem = check?.(v);
  if (problem) throw new Error(`Env var ${name}: ${problem}`);
  return v;
}

const list = (v?: string) => (v ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
const isProd = process.env.NODE_ENV === "production";

export const env = {
  isProd,
  port: Number(process.env.PORT ?? 4000),
  publicUrl: (process.env.PUBLIC_URL ?? "http://localhost:4000").replace(/\/+$/, ""), // https URL the phone and Google can reach
  jwtSecret: need("JWT_SECRET", (v) => (v.length < 32 ? "use at least 32 random characters" : null)),
  // 64 hex chars, shared with the Python worker
  encryptionKey: need("ENCRYPTION_KEY", (v) => (/^[0-9a-f]{64}$/i.test(v) ? null : "must be 64 hex characters (32 bytes)")),
  googleClientId: process.env.GOOGLE_CLIENT_ID ?? "",
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
  appScheme: process.env.APP_SCHEME ?? "shadow",
  // "Continue with Google" goes through Supabase Auth (Google is set up in the Supabase dashboard).
  supabaseUrl: (process.env.SUPABASE_URL ?? "").replace(/\/+$/, ""),
  supabaseKey: process.env.SUPABASE_PUBLISHABLE_KEY ?? "", // public key; Data API access is locked down by RLS
  // Server-wide AI + search keys. Users without their own key use these (the keys never leave the server).
  sharedAi: process.env.OPENROUTER_FREE_ONLY?.trim().toLowerCase() === "true"
    ? !!(process.env.SHARED_OPENROUTER_API_KEY?.trim() || (process.env.SHARED_LLM_PROVIDER?.trim().toLowerCase() === "openrouter" && process.env.SHARED_LLM_API_KEY?.trim()))
    : ["SHARED_LLM_PROVIDER", "SHARED_LLM_MODEL", "SHARED_LLM_API_KEY"].every(name => process.env[name]?.trim())
    || ["GEMINI", "OPENAI", "OPENROUTER"].some(provider => process.env[`SHARED_${provider}_API_KEY`]?.trim()),
  sharedSearch: !!process.env.SHARED_SERPAPI_KEY,
  // Who may create an account. ALLOW_SIGNUPS=false closes sign-up; SIGNUP_ALLOWLIST limits it to
  // listed emails or @domains (e.g. "me@gmail.com,@mycollege.edu"). Empty list = anyone.
  allowSignups: (process.env.ALLOW_SIGNUPS ?? "true").toLowerCase() !== "false",
  signupAllowlist: list(process.env.SIGNUP_ALLOWLIST),
  // Behind a reverse proxy (Caddy, Render, Railway…) so rate limits see the real client IP.
  trustProxy: (process.env.TRUST_PROXY ?? (isProd ? "true" : "false")).toLowerCase() === "true",
  // The mobile app doesn't need CORS. Only list web origins here if you add a web client.
  corsOrigins: list(process.env.CORS_ORIGINS),
};

if (isProd && !env.publicUrl.startsWith("https://")) {
  console.warn("[env] PUBLIC_URL is not https. Google sign-in and phones outside your Wi-Fi need an https address.");
}

export function signupAllowed(email: string): boolean {
  if (!env.allowSignups) return false;
  if (!env.signupAllowlist.length) return true;
  const e = email.toLowerCase();
  return env.signupAllowlist.some((rule) => (rule.startsWith("@") ? e.endsWith(rule) : e === rule));
}
