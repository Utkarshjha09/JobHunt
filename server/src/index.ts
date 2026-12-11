import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { ZodError } from "zod";
import { verifyToken } from "./auth.js";
import { prisma } from "./db.js";
import { env } from "./env.js";
import accountRoutes from "./routes/account.js";
import agentRoutes, { publicFileRoutes } from "./routes/agent.js";
import connectionRoutes from "./routes/connections.js";
import dataRoutes from "./routes/data.js";
import letterRoutes from "./routes/letters.js";
import notificationRoutes from "./routes/notifications.js";

export async function buildApp() {
  const app = Fastify({
    trustProxy: env.trustProxy,
    bodyLimit: 1024 * 1024, // 1 MB; the resume upload route raises its own limit
    requestTimeout: 60_000,
    logger: {
      level: process.env.LOG_LEVEL ?? "info",
      // Never write tokens, passwords or keys to the logs.
      redact: ["req.headers.authorization", "req.headers.cookie", "req.query.sig", "req.query.state", "req.query.code"],
      serializers: {
        // Sign-in callbacks and file links carry one-time codes and signatures in the address: log only the path.
        req: (req) => {
          const url = /^\/(auth|oauth|files)\//.test(req.url) ? req.url.split("?")[0] : req.url;
          return { method: req.method, url, host: req.host, remoteAddress: req.ip };
        },
      },
    },
  });

  await app.register(helmet, { contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: "same-site" } });
  // The phone app sends no Origin header and needs no CORS. Web origins only if you list them.
  await app.register(cors, { origin: env.corsOrigins.length ? env.corsOrigins : false });
  // A ceiling for everything (per signed-in user, else per IP); login/sign-up set tighter limits on their routes.
  await app.register(rateLimit, {
    global: true,
    max: 300,
    timeWindow: "1 minute",
    keyGenerator: (req) => {
      const h = req.headers.authorization ?? "";
      if (h.startsWith("Bearer ")) {
        try {
          return `u:${verifyToken(h.slice(7))}`;
        } catch {
          /* fall through to IP */
        }
      }
      return `ip:${req.ip}`;
    },
    errorResponseBuilder: (_req, ctx) => ({ statusCode: 429, error: `Too many requests. Try again in ${Math.ceil(ctx.ttl / 1000)} seconds.` }),
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ") });
    }
    const code = (err as { statusCode?: number }).statusCode ?? 500;
    if (code >= 500) req.log.error(err);
    // Never leak internals on a 5xx; 4xx messages are written for people.
    return reply.code(code).send({ error: code >= 500 ? "Something went wrong on the server. Try again." : (err as Error).message });
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: "Not found." }));

  // Liveness + readiness: also checks the database answers.
  app.get("/health", { config: { rateLimit: false } }, async (_req, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return { ok: true, sharedAi: env.sharedAi };
    } catch {
      return reply.code(503).send({ ok: false, error: "database unreachable" });
    }
  });

  await app.register(accountRoutes);
  await app.register(connectionRoutes);
  await app.register(dataRoutes);
  await app.register(notificationRoutes);
  await app.register(letterRoutes);
  await app.register(agentRoutes);
  await app.register(publicFileRoutes);
  return app;
}

// Start the server unless imported by tests.
if (process.env.NODE_ENV !== "test") {
  const app = await buildApp();
  const shutdown = async (signal: string) => {
    app.log.info(`${signal} received, finishing in-flight requests`);
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    await app.close();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));
  await app.listen({ port: env.port, host: "0.0.0.0" });
}
