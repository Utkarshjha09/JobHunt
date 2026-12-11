import { google } from "googleapis";
import { decrypt, encrypt } from "./crypto.js";
import { prisma } from "./db.js";
import { env } from "./env.js";

// gmail.readonly: count and classify HR replies. gmail.send: send cover letters to HR.
export const GMAIL_SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.send",
  "openid",
  "email",
];

export function oauthClient() {
  if (!env.googleClientId) {
    throw Object.assign(new Error("Gmail sign-in isn't set up on this server yet (GOOGLE_CLIENT_ID is missing)."), { statusCode: 400 });
  }
  return new google.auth.OAuth2(env.googleClientId, env.googleClientSecret, `${env.publicUrl}/oauth/google/callback`);
}

export async function gmailFor(userId: string) {
  const conn = await prisma.connection.findUnique({ where: { userId_provider: { userId, provider: "gmail" } } });
  if (!conn?.tokenEnc) throw new Error("Connect Gmail first (Connections tab).");
  const client = oauthClient();
  client.setCredentials(JSON.parse(decrypt(conn.tokenEnc)));
  client.on("tokens", (t) => {
    const merged = { ...JSON.parse(decrypt(conn.tokenEnc!)), ...t };
    void prisma.connection.updateMany({
      where: { id: conn.id, tokenEnc: conn.tokenEnc },
      data: { tokenEnc: encrypt(JSON.stringify(merged)) },
    }).catch(() => console.warn("Gmail token refresh could not be saved"));
  });
  return { gmail: google.gmail({ version: "v1", auth: client }), account: conn.account ?? "" };
}

function b64url(s: Buffer | string) {
  return Buffer.from(s).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function encodeHeader(s: string) {
  return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString("base64")}?=`;
}

export async function sendMail(
  userId: string,
  opts: { to: string; subject: string; body: string; attachment?: { filename: string; content: Buffer } },
) {
  const { gmail, account } = await gmailFor(userId);
  const boundary = "shadow_" + Date.now().toString(36);
  const lines = [
    `From: ${account}`,
    `To: ${opts.to}`,
    `Subject: ${encodeHeader(opts.subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(opts.body).toString("base64"),
  ];
  if (opts.attachment) {
    const filename = opts.attachment.filename.replace(/[^\w. -]+/g, "_").slice(0, 120) || "resume.pdf";
    lines.push(
      `--${boundary}`,
      `Content-Type: application/pdf; name="${filename}"`,
      `Content-Disposition: attachment; filename="${filename}"`,
      "Content-Transfer-Encoding: base64",
      "",
      opts.attachment.content.toString("base64"),
    );
  }
  lines.push(`--${boundary}--`);
  const res = await gmail.users.messages.send({ userId: "me", requestBody: { raw: b64url(lines.join("\r\n")) } });
  return res.data;
}

export function fillTemplate(text: string, vars: Record<string, string | undefined>) {
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => vars[k] ?? "");
}
