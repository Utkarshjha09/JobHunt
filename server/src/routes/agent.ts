import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { readScoped, requireAuth, signScoped } from "../auth.js";
import { prisma } from "../db.js";
import { env } from "../env.js";
import { withTaskBudget } from "../taskQueue.js";

export default async function agentRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);

  // "Run now" — the worker also runs every hour on its own.
  app.post("/agent/run", async (req, reply) => {
    const { task, created } = await withTaskBudget(req, async (tx) => {
      const pending = await tx.task.findFirst({ where: { userId: req.userId, type: "run_agent", status: { in: ["queued", "running"] } } });
      if (pending) return { task: pending, created: false };
      return { task: await tx.task.create({ data: { userId: req.userId, type: "run_agent" } }), created: true };
    });
    return reply.code(created ? 201 : 200).send(task);
  });

  for (const type of ["tailor", "apply"]) {
    app.post<{ Params: { id: string } }>(`/jobs/:id/${type}`, async (req, reply) => {
      if (type === "apply") z.object({}).parse(req.body ?? {});
      const jobId = req.params.id;
      const task = await withTaskBudget(req, async (tx) => {
        const job = await tx.job.findFirst({ where: { id: jobId, userId: req.userId }, select: { id: true } });
        if (!job) return null;
        const pending = await tx.task.findFirst({
          where: { userId: req.userId, type, status: { in: ["queued", "running"] }, payload: { equals: { jobId } } },
        });
        return pending ?? tx.task.create({ data: { userId: req.userId, type, payload: { jobId } } });
      });
      return task ?? reply.code(404).send({ error: "Not found" });
    });
  }

  app.get<{ Params: { id: string } }>("/tasks/:id", async (req, reply) => {
    const t = await prisma.task.findFirst({ where: { id: req.params.id, userId: req.userId } });
    return t ?? reply.code(404).send({ error: "Not found" });
  });

  // A 5-minute link to one tailored document, so the phone's browser can open it without the sign-in token.
  app.get<{ Params: { id: string } }>("/documents/:id/link", async (req, reply) => {
    const d = await prisma.document.findFirst({ where: { id: req.params.id, userId: req.userId }, select: { id: true } });
    if (!d) return reply.code(404).send({ error: "Not found" });
    const sig = signScoped("file", { doc: d.id, sub: req.userId, sessionVersion: String(req.sessionVersion) }, "5m");
    reply.header("Cache-Control", "no-store");
    return { url: `${env.publicUrl}/files/${d.id}?sig=${sig}` };
  });
}

export async function publicFileRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string }; Querystring: { sig?: string } }>("/files/:id", async (req, reply) => {
    const link = readScoped(req.query.sig ?? "", "file");
    if (link?.doc !== req.params.id) {
      return reply.code(403).send({ error: "This link has expired. Open it again from the app." });
    }
    const d = await prisma.document.findUnique({ where: { id: req.params.id }, include: { user: { select: { tokenVersion: true } } } });
    if (!d) return reply.code(404).send({ error: "Not found" });
    if (link.sub !== d.userId || link.sessionVersion !== String(d.user.tokenVersion)) {
      return reply.code(403).send({ error: "This link has expired. Open it again from the app." });
    }
    reply.header("Content-Type", d.kind === "resume_pdf" ? "application/pdf" : "text/plain; charset=utf-8");
    // The name can come from an upload: keep it to safe characters so it can't break the header.
    const name = d.filename.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "file";
    reply.header("Content-Disposition", `inline; filename="${name}"`);
    reply.header("Cache-Control", "private, no-store");
    reply.header("Referrer-Policy", "no-referrer");
    return reply.send(Buffer.from(d.content));
  });
}
