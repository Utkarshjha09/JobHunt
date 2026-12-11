import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { test } from "node:test";

process.env.NODE_ENV = "test";
process.env.LOG_LEVEL = "silent";
process.env.JWT_SECRET = randomBytes(32).toString("hex");
process.env.ENCRYPTION_KEY = randomBytes(32).toString("hex");
process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:1/test";
process.env.SUPABASE_URL = "https://auth.example.invalid";
process.env.SUPABASE_PUBLISHABLE_KEY = "fixture";
process.env.SIGNUP_ALLOWLIST = "invited@example.test";
process.env.GOOGLE_CLIENT_ID = "fixture.apps.googleusercontent.com";
process.env.GOOGLE_CLIENT_SECRET = "fixture";

const { buildApp } = await import("../dist/index.js");
const { signScoped, signToken } = await import("../dist/auth.js");
const { prisma } = await import("../dist/db.js");

test("invite-only registration asks for verified Google sign-in", async (t) => {
  const app = await buildApp();
  t.after(() => app.close());
  const response = await app.inject({
    method: "POST",
    url: "/auth/register",
    payload: { email: "invited@example.test", name: "Invited User", password: "test password 123" },
  });
  assert.equal(response.statusCode, 403);
  assert.match(response.json().error, /verify your email/);
});

test("a Google identity without an explicit verification claim is rejected", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({
    user: { identities: [{ provider: "google", identity_data: { sub: "fixture", email: "invited@example.test" } }] },
  }));
  const app = await buildApp();
  t.after(() => app.close());
  const response = await app.inject({
    method: "POST", url: "/auth/supabase", payload: { code: "fixture-code", codeVerifier: "v".repeat(43) },
  });
  assert.equal(response.statusCode, 401);
});

test("Google sign-in cannot bind a password account by email", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({
    user: { identities: [{
      provider: "google", identity_data: { sub: "fixture-google-id", email: "invited@example.test", email_verified: true },
    }] },
  }));
  prisma.$use((params, next) => {
    if (params.model !== "User") return next(params);
    if (params.action === "findUnique" && params.args.where.email === "invited@example.test") return { id: "password-owner" };
    if (params.action === "findUnique" && params.args.where.googleSubject === "fixture-google-id") return null;
    if (params.action === "updateMany" && params.args.where.id === "password-owner") {
      assert.equal(params.args.where.passwordHash, "");
      return { count: 0 };
    }
    return next(params);
  });
  const app = await buildApp();
  t.after(() => app.close());
  const response = await app.inject({
    method: "POST", url: "/auth/supabase", payload: { code: "fixture-code", codeVerifier: "v".repeat(43) },
  });
  assert.equal(response.statusCode, 409);
});

test("document URLs expire when the owning session version changes", async (t) => {
  prisma.$use((params, next) => params.model === "Document" && params.action === "findUnique"
    ? { id: "doc", userId: "owner", user: { tokenVersion: 4 }, kind: "resume_tex", filename: "resume.tex", content: Buffer.from("fixture") }
    : next(params));
  const app = await buildApp();
  t.after(() => app.close());
  const link = (sessionVersion) => "/files/doc?sig=" + signScoped("file", { doc: "doc", sub: "owner", sessionVersion }, "5m");
  const fresh = await app.inject(link("4"));
  assert.equal(fresh.statusCode, 200);
  assert.equal(fresh.headers["cache-control"], "private, no-store");
  assert.equal((await app.inject(link("3"))).statusCode, 403);
});

test("Gmail start saves a verifier for the signed PKCE challenge", async (t) => {
  let verifier;
  prisma.$use((params, next) => {
    if (params.model === "User" && params.action === "findUnique") return { tokenVersion: 4 };
    if (params.model === "User" && params.action === "update") {
      verifier = params.args.data.gmailConnectVerifier;
      assert.equal(params.args.where.tokenVersion, 4);
      return { id: "owner" };
    }
    return next(params);
  });
  const app = await buildApp();
  t.after(() => app.close());
  const response = await app.inject({ url: "/oauth/google/start", headers: { authorization: "Bearer " + signToken("owner", 4) } });
  assert.equal(response.statusCode, 200);
  const url = new URL(response.json().url);
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("code_challenge"), createHash("sha256").update(verifier).digest("base64url"));
  assert.equal(response.headers["cache-control"], "no-store");
});
