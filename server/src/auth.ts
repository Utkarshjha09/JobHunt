import type { FastifyReply, FastifyRequest } from "fastify";
import jwt from "jsonwebtoken";
import { prisma } from "./db.js";
import { env } from "./env.js";

declare module "fastify" {
  interface FastifyRequest {
    userId: string;
    sessionVersion: number;
  }
}

const ALG: jwt.Algorithm = "HS256";
export const loginLimit = { max: 10, timeWindow: "1 minute", keyGenerator: (req: FastifyRequest) => `ip:${req.ip}` };

/**
 * A session token. `v` is the user's token version: raising it (password change) signs out every device.
 * Session tokens never carry `purpose`; short-lived tokens for one job (OAuth state, file links) always do,
 * so one kind can never be used as the other.
 */
export function signToken(userId: string, tokenVersion = 0): string {
  return jwt.sign({ sub: userId, v: tokenVersion }, env.jwtSecret, { algorithm: ALG, expiresIn: "30d" });
}

function verifySession(token: string): { sub: string; v: number } {
  const p = jwt.verify(token, env.jwtSecret, { algorithms: [ALG] }) as jwt.JwtPayload;
  if (!p.sub || p.purpose !== undefined || p.doc !== undefined) throw new Error("not a session token");
  return { sub: p.sub, v: typeof p.v === "number" ? p.v : 0 };
}

/** User id from a session token (signature and expiry only; requireAuth also checks it wasn't revoked). */
export function verifyToken(token: string): string {
  return verifySession(token).sub;
}

/** A short-lived token for one purpose only (OAuth state, a file link). */
export function signScoped(purpose: string, data: Record<string, string>, expiresIn: jwt.SignOptions["expiresIn"]): string {
  return jwt.sign({ ...data, purpose }, env.jwtSecret, { algorithm: ALG, expiresIn });
}

/** The token's data if it is valid and was made for `purpose`, else null. */
export function readScoped(token: string, purpose: string): Record<string, unknown> | null {
  try {
    const p = jwt.verify(token, env.jwtSecret, { algorithms: [ALG] }) as jwt.JwtPayload;
    return p.purpose === purpose ? p : null;
  } catch {
    return null;
  }
}

export async function requireAuth(req: FastifyRequest, reply: FastifyReply) {
  const h = req.headers.authorization ?? "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : "";
  try {
    const { sub, v } = verifySession(token);
    // Deleted accounts and tokens from before a password change stop working at once.
    const user = await prisma.user.findUnique({ where: { id: sub }, select: { tokenVersion: true } });
    if (!user || user.tokenVersion !== v) throw new Error("revoked");
    req.userId = sub;
    req.sessionVersion = v;
  } catch {
    return reply.code(401).send({ error: "Please sign in again." });
  }
}
