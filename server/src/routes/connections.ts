import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { google } from "googleapis";
import { z } from "zod";
import { readScoped, requireAuth, signScoped } from "../auth.js";
import { encrypt } from "../crypto.js";
import { prisma } from "../db.js";
import { env } from "../env.js";
import { GMAIL_SCOPES, oauthClient } from "../gmail.js";

const gmailChallenge = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

/**
 * How each platform is connected.
 *  oauth   – real sign-in; we hold a token (Gmail).
 *  email   – no public API, and their terms forbid bots. We track them through the emails they send
 *            you ("Your application was sent to…", test invites, interview mails). You apply there yourself.
 *  search  – used to discover jobs; the agent applies on the company's own form it links to.
 */
export const PLATFORMS = [
  { id: "gmail", name: "Gmail", mode: "oauth", note: "Reads job mail, counts HR replies, sends cover letters." },
  { id: "google_jobs", name: "Google Jobs", mode: "search", note: "Finds roles across sites (needs a SerpApi key in Settings). The agent applies on the company form it links to." },
  { id: "linkedin", name: "LinkedIn", mode: "email", note: "Tracked from LinkedIn's emails. Apply there yourself — bots get accounts restricted." },
  { id: "naukri", name: "Naukri", mode: "email", note: "Tracked from Naukri's emails and recruiter messages." },
  { id: "indeed", name: "Indeed", mode: "email", note: "Tracked from Indeed's emails." },
  { id: "glassdoor", name: "Glassdoor", mode: "email", note: "Tracked from Glassdoor's emails." },
  { id: "wellfound", name: "Wellfound", mode: "email", note: "Tracked from Wellfound's emails." },
  { id: "unstop", name: "Unstop", mode: "email", note: "Tracks hiring challenges, quizzes and assessments from Unstop emails." },
  { id: "hackerearth", name: "HackerEarth", mode: "email", note: "Tracks hiring challenges and test invites." },
  { id: "gradpartner", name: "GradPartner", mode: "email", note: "Tracks sessions, classes and referrals from GradPartner emails." },
  { id: "internshala", name: "Internshala", mode: "email", note: "Tracked from Internshala's emails." },
] as const;

export default async function connectionRoutes(app: FastifyInstance) {
  // Google redirects the browser here — no Bearer header, so the user is carried in `state`.
  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>("/oauth/google/callback", async (req, reply) => {
    const back = (status: string) => reply.redirect(`${env.appScheme}://connections?gmail=${status}`);
    reply.header("Cache-Control", "no-store");
    if (req.query.error || !req.query.code || !req.query.state) return back("cancelled");
    const state = readScoped(req.query.state, "gmail_connect");
    if (typeof state?.sub !== "string" || typeof state.challenge !== "string") return back("expired");
    const userId = state.sub;
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { gmailConnectVerifier: true } });
    const verifier = user?.gmailConnectVerifier;
    if (!verifier || gmailChallenge(verifier) !== state.challenge) return back("expired");
    try {
      const client = oauthClient();
      const { tokens } = await client.getToken({ code: req.query.code, codeVerifier: verifier });
      client.setCredentials(tokens);
      const profile = await google.gmail({ version: "v1", auth: client }).users.getProfile({ userId: "me" });
      const data = { account: profile.data.emailAddress, tokenEnc: encrypt(JSON.stringify(tokens)) };
      const linked = await prisma.$transaction(async (tx) => {
        const consumed = await tx.user.updateMany({
          where: { id: userId, gmailConnectVerifier: verifier },
          data: { gmailConnectVerifier: null },
        });
        if (!consumed.count) return false;
        await tx.connection.upsert({
          where: { userId_provider: { userId, provider: "gmail" } },
          create: { userId, provider: "gmail", ...data },
          update: { status: "connected", ...data },
        });
        return true;
      });
      return back(linked ? "connected" : "expired");
    } catch {
      req.log.warn("Gmail connection could not be completed");
      return back("cancelled");
    }
  });

  app.register(async (r) => {
    r.addHook("preHandler", requireAuth);

    r.get("/connections", async (req) => {
      const rows = await prisma.connection.findMany({ where: { userId: req.userId } });
      return PLATFORMS.map((p) => {
        const c = rows.find((x) => x.provider === p.id);
        return { ...p, connected: !!c && c.status === "connected", account: c?.account ?? null, lastSyncAt: c?.lastSyncAt ?? null };
      });
    });

    // Returns the Google consent URL; the app opens it in a browser.
    r.get("/oauth/google/start", async (req, reply) => {
      const verifier = randomBytes(32).toString("base64url");
      const challenge = gmailChallenge(verifier);
      const url = new URL(oauthClient().generateAuthUrl({
        access_type: "offline",
        prompt: "consent",
        scope: GMAIL_SCOPES,
        state: signScoped("gmail_connect", { sub: req.userId, challenge }, "10m"),
      }));
      url.searchParams.set("code_challenge", challenge);
      url.searchParams.set("code_challenge_method", "S256");
      await prisma.user.update({ where: { id: req.userId, tokenVersion: req.sessionVersion }, data: { gmailConnectVerifier: verifier } });
      reply.header("Cache-Control", "no-store");
      return { url: url.toString() };
    });

    // Turn on tracking for an email-tracked or search platform (optionally with your profile URL).
    r.post<{ Params: { provider: string } }>("/connections/:provider", async (req, reply) => {
      const p = PLATFORMS.find((x) => x.id === req.params.provider);
      if (!p || p.mode === "oauth") return reply.code(400).send({ error: "Use the Gmail sign-in for this one." });
      const { account } = z.object({ account: z.string().optional() }).parse(req.body ?? {});
      await prisma.connection.upsert({
        where: { userId_provider: { userId: req.userId, provider: p.id } },
        create: { userId: req.userId, provider: p.id, account: account ?? null },
        update: { status: "connected", account: account ?? undefined },
      });
      return { ok: true };
    });

    r.delete<{ Params: { provider: string } }>("/connections/:provider", async (req) => {
      await prisma.$transaction(async (tx) => {
        if (req.params.provider === "gmail") {
          await tx.user.update({ where: { id: req.userId, tokenVersion: req.sessionVersion }, data: { gmailConnectVerifier: null } });
        }
        await tx.connection.deleteMany({ where: { userId: req.userId, provider: req.params.provider } });
      });
      return { ok: true };
    });
  });
}
