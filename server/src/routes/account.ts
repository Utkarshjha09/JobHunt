import bcrypt from "bcryptjs";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { loginLimit, requireAuth, signToken } from "../auth.js";
import { encrypt } from "../crypto.js";
import { prisma } from "../db.js";
import { IANAZone } from "luxon";
import { env, signupAllowed } from "../env.js";
import { withTaskBudget } from "../taskQueue.js";

const DEFAULT_LETTER = `Dear {{hr_name}},

I am writing to apply for the {{role}} position at {{company}}. I have attached my resume, tailored to this role.

[Two or three sentences on the most relevant thing you have done, with a number if you have one.]

I would welcome the chance to talk about how I can contribute to {{company}}. Thank you for your time.

Best regards,
{{my_name}}`;

type UserRow = { id: string; email: string; name: string; timezone: string; digestHour: number; onboardedAt: Date | null; passwordHash: string };
function publicUser(u: UserRow) {
  return {
    id: u.id, email: u.email, name: u.name, timezone: u.timezone, digestHour: u.digestHour, onboarded: !!u.onboardedAt,
    hasPassword: !!u.passwordHash, // false = signs in with Google only
  };
}

const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 12);
const newPassword = z.string().min(8).refine((value) => Buffer.byteLength(value, "utf8") <= 72, "Use at most 72 UTF-8 bytes.");

/** What every new account starts with: candidate details and a default cover letter. */
function newUserData(name: string, email: string, passwordHash: string) {
  return {
    email,
    name,
    passwordHash,
    settings: { create: { candidate: { first_name: name.split(" ")[0], last_name: name.split(" ").slice(1).join(" "), email } } },
    coverLetters: { create: { name: "Default — to HR", audience: "hr", body: DEFAULT_LETTER, isDefault: true } },
  };
}

/** Supabase may only send the sign-in result to this app's own scheme (plus Expo Go's exp:// while developing). */
function allowedReturn(url: string): boolean {
  return url.startsWith(`${env.appScheme}://`) || (!env.isProd && url.startsWith("exp://"));
}

type SupabaseIdentity = { provider: string; identity_data?: { sub?: string; email?: string; email_verified?: boolean; full_name?: string; name?: string } };
type SupabaseUser = { identities?: SupabaseIdentity[] };

/**
 * Exchanges the one-time code Supabase gave the app (PKCE: only the app knows the verifier) and returns
 * the Google identity behind it. The email must come from a verified Google identity, not just any
 * Supabase user, so an email/password sign-up on the Supabase project can't pose as someone else.
 */
async function googleIdentityFromSupabase(code: string, codeVerifier: string) {
  const res = await fetch(`${env.supabaseUrl}/auth/v1/token?grant_type=pkce`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: env.supabaseKey },
    body: JSON.stringify({ auth_code: code, code_verifier: codeVerifier }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) return null;
  const { user } = (await res.json()) as { user?: SupabaseUser };
  const google = user?.identities?.find((i) => i.provider === "google");
  const identity = google?.identity_data;
  if (identity?.email_verified !== true || typeof identity.sub !== "string" || !identity.sub) return null;
  const parsed = z.string().email().max(254).safeParse(identity.email);
  if (!parsed.success) return null;
  const email = parsed.data.toLowerCase();
  const name = identity.full_name ?? identity.name ?? email.split("@")[0];
  return { email, subject: identity.sub, name: name.slice(0, 100) };
}

export default async function accountRoutes(app: FastifyInstance) {
  app.post("/auth/register", { config: { rateLimit: loginLimit } }, async (req, reply) => {
    const body = z
      .object({ email: z.string().trim().email().max(254), password: newPassword, name: z.string().trim().min(1).max(100) })
      .parse(req.body);
    const email = body.email.toLowerCase();
    if (!signupAllowed(email)) {
      return reply.code(403).send({ error: "Sign-up is invite-only on this server. Ask its owner to add your email." });
    }
    if (env.signupAllowlist.length) {
      return reply.code(403).send({ error: "Use Continue with Google to verify your email for invite-only sign-up." });
    }
    if (await prisma.user.findUnique({ where: { email } })) {
      return reply.code(409).send({ error: "An account with this email already exists." });
    }
    const user = await prisma.user.create({ data: newUserData(body.name, email, await bcrypt.hash(body.password, 12)) });
    return { token: signToken(user.id, user.tokenVersion), user: publicUser(user) };
  });

  // "Continue with Google", step 1: the Supabase page the app opens. The app made the PKCE pair and
  // sends only the challenge; Supabase returns a one-time code to `redirect`.
  app.get<{ Querystring: { redirect?: string; challenge?: string } }>(
    "/auth/google/url",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { redirect, challenge } = z
        .object({ redirect: z.string().max(300).refine(allowedReturn, "Bad return address."), challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
        .parse(req.query);
      if (!env.supabaseUrl || !env.supabaseKey) {
        return reply.code(400).send({ error: "Google sign-in isn't set up on this server yet." });
      }
      // Supabase returns to this server (an https address on the Site URL's domain, which Supabase always
      // allows), and /auth/google/return forwards into the app. So the app's own shadow:// address doesn't
      // have to be on Supabase's Redirect URLs list.
      const bounce = `${env.publicUrl}/auth/google/return?to=${encodeURIComponent(redirect)}`;
      const q = new URLSearchParams({
        provider: "google",
        redirect_to: bounce,
        code_challenge: challenge,
        code_challenge_method: "s256",
        prompt: "select_account",
      });
      return { url: `${env.supabaseUrl}/auth/v1/authorize?${q}` };
    },
  );

  // Supabase sends the browser here with ?code=… (or ?error=…); pass it straight on to the app.
  // Only to this app's own address, and the code is useless without the verifier the app kept (PKCE).
  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/auth/google/return",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const to = req.query.to ?? "";
      if (!allowedReturn(to)) return reply.code(400).send({ error: "Bad return address." });
      const pass = new URLSearchParams();
      for (const k of ["code", "error", "error_code", "error_description"]) {
        const v = req.query[k];
        if (typeof v === "string" && v.length <= 1000) pass.set(k, v);
      }
      reply.header("Cache-Control", "no-store");
      return reply.redirect(`${to}${to.includes("?") ? "&" : "?"}${pass}`);
    },
  );

  // Step 2: the app sends the code and its verifier; we check the Google identity and sign in or sign up.
  app.post("/auth/supabase", { config: { rateLimit: loginLimit } }, async (req, reply) => {
    const body = z.object({ code: z.string().min(10).max(500), codeVerifier: z.string().min(43).max(128) }).parse(req.body);
    if (!env.supabaseUrl || !env.supabaseKey) return reply.code(400).send({ error: "Google sign-in isn't set up on this server yet." });
    const g = await googleIdentityFromSupabase(body.code, body.codeVerifier).catch((e) => {
      req.log.error(e, "supabase code exchange failed");
      return null;
    });
    if (!g) return reply.code(401).send({ error: "Google sign-in didn't go through. Try again." });
    let user = await prisma.user.findUnique({ where: { googleSubject: g.subject } });
    if (!user) {
      const existing = await prisma.user.findUnique({ where: { email: g.email } });
      if (existing) {
        // Existing Google-only accounts have no other sign-in method. Bind the verified subject once.
        const bound = await prisma.user.updateMany({
          where: { id: existing.id, passwordHash: "", googleSubject: null },
          data: { googleSubject: g.subject },
        });
        user = await prisma.user.findUnique({ where: { googleSubject: g.subject } });
        if ((!bound.count && user?.id !== existing.id) || !user) {
          return reply.code(409).send({ error: "This email is associated with a different sign-in method. Use your original sign-in method." });
        }
      } else if (!signupAllowed(g.email)) {
        return reply.code(403).send({ error: "Sign-up is invite-only on this server. Ask its owner to add your email." });
      } else {
        user = await prisma.user.create({ data: { ...newUserData(g.name, g.email, ""), googleSubject: g.subject } });
      }
    }
    return { token: signToken(user.id, user.tokenVersion), user: publicUser(user) };
  });

  app.post("/auth/login", { config: { rateLimit: loginLimit } }, async (req, reply) => {
    const body = z.object({ email: z.string().trim().max(254), password: z.string().max(200) }).parse(req.body);
    const user = await prisma.user.findUnique({ where: { email: body.email.toLowerCase() } });
    // Compare against a dummy hash when the user doesn't exist, so response time doesn't reveal registered emails.
    const ok = await bcrypt.compare(body.password, user?.passwordHash || DUMMY_HASH);
    if (!user?.passwordHash || !ok) {
      return reply.code(401).send({ error: "Wrong email or password." });
    }
    return { token: signToken(user.id, user.tokenVersion), user: publicUser(user) };
  });

  app.register(async (r) => {
    r.addHook("preHandler", requireAuth);

    r.get("/me", async (req) => publicUser(await prisma.user.findUniqueOrThrow({ where: { id: req.userId } })));

    r.put("/me", async (req) => {
      const { onboarded, ...body } = z
        .object({
          name: z.string().trim().min(1).max(100).optional(),
          timezone: z.string().refine((tz) => IANAZone.isValidZone(tz), "unknown time zone").optional(),
          digestHour: z.number().int().min(0).max(23).optional(),
          onboarded: z.boolean().optional(),
        })
        .parse(req.body);
      const user = await prisma.user.update({
        where: { id: req.userId },
        data: { ...body, ...(onboarded ? { onboardedAt: new Date() } : {}) },
      });
      return publicUser(user);
    });

    r.put("/me/password", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req, reply) => {
      const body = z.object({ current: z.string().max(200), next: newPassword }).parse(req.body);
      const user = await prisma.user.findUniqueOrThrow({ where: { id: req.userId } });
      if (!user.passwordHash) return reply.code(400).send({ error: "This account signs in with Google, so it has no password." });
      if (!(await bcrypt.compare(body.current, user.passwordHash))) return reply.code(400).send({ error: "Your current password is wrong." });
      // Signs out every other device; this one gets a fresh token.
      const updated = await prisma.user.update({
        where: { id: req.userId, tokenVersion: req.sessionVersion },
        data: { passwordHash: await bcrypt.hash(body.next, 12), tokenVersion: { increment: 1 }, gmailConnectVerifier: null },
      });
      return { ok: true, token: signToken(updated.id, updated.tokenVersion) };
    });

    // Delete the account and everything in it (Google Play requires this). Asks for the password again;
    // Google-only accounts have none, so they type their email to confirm instead.
    r.delete("/me", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req, reply) => {
      const body = z.object({ password: z.string().max(200).optional(), confirmEmail: z.string().max(254).optional() }).parse(req.body ?? {});
      const user = await prisma.user.findUniqueOrThrow({ where: { id: req.userId } });
      if (user.passwordHash) {
        if (!(await bcrypt.compare(body.password ?? "", user.passwordHash))) return reply.code(400).send({ error: "Wrong password." });
      } else if ((body.confirmEmail ?? "").trim().toLowerCase() !== user.email) {
        return reply.code(400).send({ error: "Type your account's email address to confirm." });
      }
      await prisma.user.delete({ where: { id: req.userId } }); // every table cascades from users
      return { ok: true };
    });

    // Sign-up step: upload your resume (PDF, Word .docx, LaTeX .tex or text). The worker reads it with your
    // AI provider and returns your details, screening answers and job profiles for you to check.
    r.post("/resume/upload", { bodyLimit: 15 * 1024 * 1024 }, async (req, reply) => {
      const body = z
        .object({ filename: z.string().min(1).max(200), mimeType: z.string().optional(), data: z.string().min(10) })
        .parse(req.body);
      if (!/\.(pdf|docx|tex|txt)$/i.test(body.filename)) {
        return reply.code(400).send({ error: "Upload a PDF, Word (.docx), LaTeX (.tex) or text file." });
      }
      const content = Buffer.from(body.data, "base64");
      if (content.length > 10 * 1024 * 1024) return reply.code(400).send({ error: "That file is over 10 MB." });
      const settings = await prisma.settings.findUnique({ where: { userId: req.userId } });
      if (!settings?.llmApiKeyEnc && !env.sharedAi) {
        return reply.code(400).send({ error: "Add your AI provider key first; it reads the resume." });
      }
      return withTaskBudget(req, async (tx) => {
        const doc = await tx.document.create({
          data: { userId: req.userId, kind: "resume_source", filename: body.filename, content },
        });
        return tx.task.create({ data: { userId: req.userId, type: "parse_resume", payload: { documentId: doc.id } } });
      });
    });

    r.put("/me/push-token", async (req) => {
      const { token } = z.object({ token: z.string().max(300).nullable() }).parse(req.body);
      await prisma.user.update({ where: { id: req.userId }, data: { pushToken: token } });
      return { ok: true };
    });

    r.get("/settings", async (req) => {
      const s = await prisma.settings.upsert({ where: { userId: req.userId }, create: { userId: req.userId }, update: {} });
      const { llmApiKeyEnc, serpApiKeyEnc, ...rest } = s;
      return { ...rest, hasLlmKey: !!llmApiKeyEnc, hasSerpApiKey: !!serpApiKeyEnc, sharedAi: env.sharedAi, sharedSearch: env.sharedSearch };
    });

    r.put("/settings", async (req) => {
      const body = z
        .object({
          llmProvider: z.enum(["openrouter", "openai", "gemini", "anthropic"]).optional(),
          llmModel: z.string().min(1).optional(),
          llmApiKey: z.string().optional(),
          clearLlmKey: z.boolean().optional(), // go back to the server's shared AI
          serpApiKey: z.string().optional(),
          candidate: z.record(z.string(), z.any()).optional(),
          preferences: z.record(z.string(), z.any()).optional(),
          autoSubmit: z.boolean().optional(),
          autoEmailHr: z.boolean().optional(),
          dailyApplyLimit: z.number().int().min(0).max(100).optional(),
          agentEnabled: z.boolean().optional(),
        })
        .parse(req.body);
      const { llmApiKey, clearLlmKey, serpApiKey, ...rest } = body;
      const data: Record<string, unknown> = { ...rest };
      if (llmApiKey) data.llmApiKeyEnc = encrypt(llmApiKey);
      else if (clearLlmKey) data.llmApiKeyEnc = null;
      if (serpApiKey) data.serpApiKeyEnc = encrypt(serpApiKey);
      await prisma.settings.upsert({ where: { userId: req.userId }, create: { userId: req.userId, ...data }, update: data });
      return { ok: true };
    });

    // Resumes (one LaTeX source per job profile)
    r.get("/profiles", async (req) =>
      prisma.profile.findMany({ where: { userId: req.userId }, orderBy: { createdAt: "asc" } }),
    );

    const profileBody = z.object({
      name: z.string().min(1),
      titleKeywords: z.array(z.string()).default([]),
      latex: z.string().min(20, "Paste the full .tex source"),
    });
    r.post("/profiles", async (req) => prisma.profile.create({ data: { ...profileBody.parse(req.body), userId: req.userId } }));
    r.put<{ Params: { id: string } }>("/profiles/:id", async (req) => {
      await prisma.profile.updateMany({ where: { id: req.params.id, userId: req.userId }, data: profileBody.partial().parse(req.body) });
      return { ok: true };
    });
    r.delete<{ Params: { id: string } }>("/profiles/:id", async (req) => {
      await prisma.profile.deleteMany({ where: { id: req.params.id, userId: req.userId } });
      return { ok: true };
    });
  });
}
