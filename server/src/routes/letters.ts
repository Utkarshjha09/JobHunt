import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth } from "../auth.js";
import { prisma } from "../db.js";
import { env } from "../env.js";
import { fillTemplate, sendMail } from "../gmail.js";
import { withTaskBudget } from "../taskQueue.js";

const letterBody = z.object({
  name: z.string().min(1),
  audience: z.enum(["hr", "company"]).default("hr"),
  subject: z.string().min(1).default("Application for {{role}} at {{company}}"),
  body: z.string().min(1),
  isDefault: z.boolean().optional(),
});

export default async function letterRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);

  app.get("/cover-letters", async (req) =>
    prisma.coverLetter.findMany({ where: { userId: req.userId }, orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }] }),
  );

  async function clearDefault(userId: string, audience: string) {
    await prisma.coverLetter.updateMany({ where: { userId, audience }, data: { isDefault: false } });
  }

  app.post("/cover-letters", async (req) => {
    const data = letterBody.parse(req.body);
    if (data.isDefault) await clearDefault(req.userId, data.audience);
    return prisma.coverLetter.create({ data: { ...data, userId: req.userId } });
  });

  app.put<{ Params: { id: string } }>("/cover-letters/:id", async (req) => {
    const data = letterBody.partial().parse(req.body);
    const existing = await prisma.coverLetter.findFirstOrThrow({ where: { id: req.params.id, userId: req.userId } });
    if (data.isDefault) await clearDefault(req.userId, data.audience ?? existing.audience);
    return prisma.coverLetter.update({ where: { id: existing.id }, data });
  });

  app.delete<{ Params: { id: string } }>("/cover-letters/:id", async (req) => {
    await prisma.coverLetter.deleteMany({ where: { id: req.params.id, userId: req.userId } });
    return { ok: true };
  });

  // AI-written letter. The worker does the LLM call; the app polls GET /tasks/:id.
  app.post("/cover-letters/generate", async (req) => {
    const body = z
      .object({ jobId: z.string().optional(), audience: z.enum(["hr", "company"]).default("hr"), instructions: z.string().optional() })
      .parse(req.body);
    return withTaskBudget(req, (tx) => tx.task.create({ data: { userId: req.userId, type: "cover_letter", payload: body } }));
  });

  // Preview the default (or chosen) letter filled in for a job, ready to edit and send.
  app.get<{ Querystring: { jobId?: string; companyId?: string; letterId?: string; audience?: string } }>(
    "/compose",
    async (req) => {
      const { jobId, companyId, letterId, audience = "hr" } = req.query;
      const user = await prisma.user.findUniqueOrThrow({ where: { id: req.userId } });
      const job = jobId ? await prisma.job.findFirst({ where: { id: jobId, userId: req.userId }, include: { company: true } }) : null;
      const company = job?.company ?? (companyId ? await prisma.company.findFirst({ where: { id: companyId, userId: req.userId } }) : null);
      const letter =
        (letterId && (await prisma.coverLetter.findFirst({ where: { id: letterId, userId: req.userId } }))) ||
        (await prisma.coverLetter.findFirst({ where: { userId: req.userId, audience, isDefault: true } })) ||
        (await prisma.coverLetter.findFirst({ where: { userId: req.userId }, orderBy: { isDefault: "desc" } }));
      const vars = { company: company?.name, role: job?.title ?? "the open role", hr_name: "Hiring Team", my_name: user.name };
      const resume = jobId
        ? await prisma.document.findFirst({ where: { jobId, userId: req.userId, kind: "resume_pdf" }, select: { id: true, filename: true } })
        : null;
      return {
        to: company?.hrEmail ?? "",
        subject: fillTemplate(letter?.subject ?? "Application for {{role}} at {{company}}", vars),
        body: fillTemplate(letter?.body ?? "", vars),
        letterId: letter?.id ?? null,
        attachment: resume,
      };
    },
  );

  app.post("/emails/send", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const body = z
      .object({
        to: z.string().email(),
        subject: z.string().min(1),
        body: z.string().min(1),
        jobId: z.string().optional(),
        companyId: z.string().optional(),
        attachResume: z.boolean().default(true),
      })
      .parse(req.body);
    const job = body.jobId ? await prisma.job.findFirst({ where: { id: body.jobId, userId: req.userId } }) : null;
    // Never trust a company id from the request: it must be one of yours.
    const ownCompany = !job && body.companyId
      ? await prisma.company.findFirst({ where: { id: body.companyId, userId: req.userId }, select: { id: true } })
      : null;
    const companyId = job?.companyId ?? ownCompany?.id ?? null;
    const doc =
      body.attachResume && body.jobId
        ? await prisma.document.findFirst({ where: { jobId: body.jobId, userId: req.userId, kind: "resume_pdf" } })
        : null;
    // Nothing has been sent yet if Gmail isn't connected or set up: say so plainly instead of "check Gmail Sent".
    const gmail = await prisma.connection.findFirst({ where: { userId: req.userId, provider: "gmail", status: "connected" }, select: { tokenEnc: true } });
    if (!gmail?.tokenEnc) return reply.code(400).send({ error: "Connect Gmail first (Profile → Connections)." });
    if (!env.googleClientId || !env.googleClientSecret) {
      return reply.code(400).send({ error: "Gmail isn't set up on this server yet." });
    }
    try {
      const sent = await sendMail(req.userId, {
        to: body.to,
        subject: body.subject,
        body: body.body,
        attachment: doc ? { filename: doc.filename, content: Buffer.from(doc.content) } : undefined,
      });
      await prisma.emailMessage.create({
        data: {
          userId: req.userId, gmailId: sent.id ?? `sent-${Date.now()}`, threadId: sent.threadId, direction: "out",
          fromAddr: "me", toAddr: body.to, subject: body.subject, snippet: body.body.slice(0, 200), sentAt: new Date(),
          kind: "application_confirmation", platform: "Email to HR", summary: `Sent to ${body.to}`, companyId, jobId: job?.id,
        },
      });
      if (job && !job.appliedAt) {
        await prisma.job.update({
          where: { id: job.id },
          data: { status: "applied", appliedAt: new Date(), appliedVia: "Email to HR", appliedBy: "you" },
        });
      }
      if (companyId) {
        await prisma.company.update({ where: { id: companyId }, data: { hrEmail: body.to, hrEmailApproved: true, stage: "applied" } });
        await prisma.activity.create({
          data: { userId: req.userId, companyId, jobId: job?.id, type: "email_out", platform: "Email to HR", message: `Emailed ${body.to}: ${body.subject}` },
        });
      }
      return { ok: true, id: sent.id };
    } catch {
      req.log.warn("Gmail send or local delivery recording failed");
      return reply.code(502).send({ error: "Could not confirm the message. Check Gmail Sent before retrying." });
    }
  });
}
