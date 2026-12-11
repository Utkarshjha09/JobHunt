import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { readScoped, requireAuth, signScoped } from "../auth.js";
import { prisma } from "../db.js";
import { env } from "../env.js";

export default async function agentRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);

  // "Run now" — the worker also runs every hour on its own.
  app.post("/agent/run", async (req, reply) => {
    const pending = await prisma.task.findFirst({ where: { userId: req.userId, type: "run_agent", status: { in: ["queued", "running"] } } });
    if (pending) return pending;
    return reply.code(201).send(await prisma.task.create({ data: { userId: req.userId, type: "run_agent" } }));
  });

  app.post<{ Params: { id: string } }>("/jobs/:id/tailor", async (req) =>
    prisma.task.create({ data: { userId: req.userId, type: "tailor", payload: { jobId: req.params.id } } }),
  );

  app.post<{ Params: { id: string } }>("/jobs/:id/apply", async (req) => {
    z.object({}).parse(req.body ?? {});
    return prisma.task.create({ data: { userId: req.userId, type: "apply", payload: { jobId: req.params.id } } });
  });

  app.get<{ Params: { id: string } }>("/tasks/:id", async (req, reply) => {
    const t = await prisma.task.findFirst({ where: { id: req.params.id, userId: req.userId } });
    return t ?? reply.code(404).send({ error: "Not found" });
  });

  // A 5-minute link to one tailored document, so the phone's browser can open it without the sign-in token.
  app.get<{ Params: { id: string } }>("/documents/:id/link", async (req, reply) => {
    const d = await prisma.document.findFirst({ where: { id: req.params.id, userId: req.userId }, select: { id: true } });
    if (!d) return reply.code(404).send({ error: "Not found" });
    const sig = signScoped("file", { doc: d.id }, "5m");
    return { url: `${env.publicUrl}/files/${d.id}?sig=${sig}` };
  });
}

export async function publicFileRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string }; Querystring: { sig?: string } }>("/files/:id", async (req, reply) => {
    if (readScoped(req.query.sig ?? "", "file")?.doc !== req.params.id) {
      return reply.code(403).send({ error: "This link has expired. Open it again from the app." });
    }
    const d = await prisma.document.findUnique({ where: { id: req.params.id } });
    if (!d) return reply.code(404).send({ error: "Not found" });
    reply.header("Content-Type", d.kind === "resume_pdf" ? "application/pdf" : "text/plain; charset=utf-8");
    // The name can come from an upload: keep it to safe characters so it can't break the header.
    const name = d.filename.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "file";
    reply.header("Content-Disposition", `inline; filename="${name}"`);
    reply.header("Cache-Control", "private, no-store");
    return reply.send(Buffer.from(d.content));
  });
}
