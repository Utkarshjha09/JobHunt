import type { FastifyInstance } from "fastify";
import { DateTime } from "luxon";
import { z } from "zod";
import { requireAuth } from "../auth.js";
import { withTaskBudget } from "../taskQueue.js";
import { prisma } from "../db.js";

const jobSelect = {
  id: true, title: true, location: true, url: true, applyUrl: true, status: true, score: true,
  appliedAt: true, appliedVia: true, appliedBy: true, reviewNote: true, source: true, reasons: true, missing: true,
  company: { select: { id: true, name: true } },
} as const;

/** A careers page the worker may fetch: http(s) on a public host name, not an IP or internal name. */
const careersUrl = z
  .string()
  .trim()
  .max(2000)
  .url()
  .refine((u) => {
    // Zod still runs this check when .url() has already failed, so a bad address must not throw here.
    let parsed: URL;
    try { parsed = new URL(u); } catch { return false; }
    const { protocol, hostname } = parsed;
    const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
    return (protocol === "https:" || protocol === "http:") && host.includes(".") && !/^[\d.:]+$/.test(host)
      && !/(^|\.)(localhost|internal|local)$/.test(host);
  }, "Use the company's public careers page address (https://…)");

export default async function dataRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);

  // The morning screen: what happened, and what's coming.
  app.get<{ Querystring: { range?: string } }>("/dashboard", async (req) => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.userId } });
    const now = DateTime.now().setZone(user.timezone);
    const range = req.query.range ?? "24h";
    const since = (range === "today" ? now.startOf("day") : range === "7d" ? now.minus({ days: 7 }) : now.minus({ hours: 24 })).toJSDate();
    const uid = req.userId;

    const [applied, emailsIn, emailsOut, hrReplies, needsReview, events, recentEmails, lastRun, platformRows] = await Promise.all([
      prisma.job.findMany({ where: { userId: uid, appliedAt: { gte: since } }, select: jobSelect, orderBy: { appliedAt: "desc" } }),
      prisma.emailMessage.count({ where: { userId: uid, direction: "in", sentAt: { gte: since }, kind: { not: "other" } } }),
      prisma.emailMessage.count({ where: { userId: uid, direction: "out", sentAt: { gte: since } } }),
      prisma.emailMessage.count({
        where: { userId: uid, direction: "in", sentAt: { gte: since }, kind: { in: ["interview", "assessment", "offer", "needs_reply", "rejection"] } },
      }),
      prisma.job.findMany({ where: { userId: uid, status: "needs_review" }, select: jobSelect, orderBy: { score: "desc" }, take: 20 }),
      prisma.event.findMany({
        where: { userId: uid, startsAt: { gte: now.minus({ hours: 2 }).toJSDate(), lte: now.plus({ days: 7 }).toJSDate() } },
        include: { company: { select: { id: true, name: true } } },
        orderBy: { startsAt: "asc" },
      }),
      prisma.emailMessage.findMany({
        where: { userId: uid, sentAt: { gte: since }, kind: { not: "other" } },
        include: { company: { select: { id: true, name: true } } },
        orderBy: { sentAt: "desc" },
        take: 15,
      }),
      prisma.activity.findFirst({ where: { userId: uid, type: "run" }, orderBy: { createdAt: "desc" } }),
      prisma.job.groupBy({ by: ["appliedVia"], where: { userId: uid, appliedAt: { gte: since } }, _count: true }),
    ]);

    return {
      range,
      since,
      counts: {
        applied: applied.length,
        appliedByAgent: applied.filter((j) => j.appliedBy === "agent").length,
        emailsReceived: emailsIn,
        emailsSent: emailsOut,
        hrReplies,
        needsReview: needsReview.length,
        upcoming: events.length,
      },
      byPlatform: platformRows.map((p) => ({ platform: p.appliedVia ?? "Unknown", count: p._count })),
      applied,
      needsReview,
      events,
      recentEmails,
      lastRun: lastRun ? { at: lastRun.createdAt, message: lastRun.message } : null,
    };
  });

  // ----- companies -----
  app.get("/companies", async (req) => {
    const companies = await prisma.company.findMany({
      where: { userId: req.userId },
      orderBy: { updatedAt: "desc" },
      include: {
        _count: { select: { jobs: true, emails: true } },
        jobs: { where: { status: { in: ["matched", "needs_review", "applied", "assessment", "interview", "offer"] } }, select: { status: true } },
        events: { where: { startsAt: { gte: new Date() } }, orderBy: { startsAt: "asc" }, take: 1 },
      },
    });
    return companies.map(({ jobs, events, ...c }) => ({
      ...c,
      matched: jobs.length,
      applied: jobs.filter((j) => j.status !== "matched" && j.status !== "needs_review").length,
      nextEvent: events[0] ?? null,
    }));
  });

  app.post("/companies", async (req, reply) => {
    const body = z.object({ name: z.string().trim().min(1).max(120), careersUrl: z.literal("").or(careersUrl).optional() }).parse(req.body);
    const company = await withTaskBudget(req, async (tx) => {
      const saved = await tx.company.upsert({
        where: { userId_name: { userId: req.userId, name: body.name } },
        create: { userId: req.userId, name: body.name, careersUrl: body.careersUrl || null },
        update: { watching: true, careersUrl: body.careersUrl || undefined },
      });
      await tx.task.create({ data: { userId: req.userId, type: "search_company", payload: { companyId: saved.id } } });
      return saved;
    });
    return reply.code(201).send(company);
  });

  app.put<{ Params: { id: string } }>("/companies/:id", async (req) => {
    const body = z
      .object({ watching: z.boolean().optional(), careersUrl: z.literal("").transform(() => null).or(careersUrl).nullable().optional(), hrEmail: z.string().email().nullable().optional() })
      .parse(req.body);
    await prisma.company.updateMany({
      where: { id: req.params.id, userId: req.userId },
      data: { ...body, ...(body.hrEmail !== undefined && { hrEmailApproved: body.hrEmail !== null }) },
    });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/companies/:id", async (req) => {
    await prisma.company.deleteMany({ where: { id: req.params.id, userId: req.userId } });
    return { ok: true };
  });

  // Company-by-company process: jobs, timeline, emails, upcoming steps.
  app.get<{ Params: { id: string } }>("/companies/:id", async (req, reply) => {
    const company = await prisma.company.findFirst({
      where: { id: req.params.id, userId: req.userId },
      include: {
        jobs: { select: jobSelect, orderBy: [{ appliedAt: { sort: "desc", nulls: "last" } }, { score: { sort: "desc", nulls: "last" } }] },
        events: { orderBy: { startsAt: "asc" } },
        emails: { orderBy: { sentAt: "desc" }, take: 50 },
        activities: { orderBy: { createdAt: "desc" }, take: 100 },
      },
    });
    if (!company) return reply.code(404).send({ error: "Not found" });
    return company;
  });

  // ----- jobs -----
  app.get<{ Querystring: { status?: string; q?: string } }>("/jobs", async (req) =>
    prisma.job.findMany({
      where: {
        userId: req.userId,
        ...(req.query.status ? { status: { in: req.query.status.split(",") } } : {}),
        ...(req.query.q ? { title: { contains: req.query.q, mode: "insensitive" as const } } : {}),
      },
      select: jobSelect,
      orderBy: { updatedAt: "desc" },
      take: 200,
    }),
  );

  app.get<{ Params: { id: string } }>("/jobs/:id", async (req, reply) => {
    const job = await prisma.job.findFirst({
      where: { id: req.params.id, userId: req.userId },
      include: {
        company: { select: { id: true, name: true, hrEmail: true } },
        documents: { select: { id: true, kind: true, filename: true, createdAt: true } },
        emails: { orderBy: { sentAt: "desc" } },
        events: true,
      },
    });
    if (!job) return reply.code(404).send({ error: "Not found" });
    return job;
  });

  // You applied yourself (e.g. on LinkedIn from your phone) — record it.
  app.post<{ Params: { id: string } }>("/jobs/:id/mark-applied", async (req, reply) => {
    const { via } = z.object({ via: z.string().min(1).max(100) }).parse(req.body);
    const owned = await prisma.job.findFirst({ where: { id: req.params.id, userId: req.userId }, select: { id: true } });
    if (!owned) return reply.code(404).send({ error: "Not found" });
    const job = await prisma.job.update({
      where: { id: owned.id },
      data: { status: "applied", appliedAt: new Date(), appliedVia: via, appliedBy: "you" },
    });
    await prisma.company.update({ where: { id: job.companyId }, data: { stage: "applied" } });
    await prisma.activity.create({
      data: { userId: req.userId, companyId: job.companyId, jobId: job.id, type: "applied", platform: via, message: `You applied to ${job.title} via ${via}` },
    });
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/jobs/:id/skip", async (req) => {
    await prisma.job.updateMany({ where: { id: req.params.id, userId: req.userId }, data: { status: "other", reviewNote: "Skipped by you" } });
    return { ok: true };
  });

  // ----- schedule & mail -----
  app.get<{ Querystring: { days?: string } }>("/events", async (req) => {
    const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 366);
    return prisma.event.findMany({
      where: { userId: req.userId, startsAt: { gte: DateTime.now().minus({ days: 1 }).toJSDate(), lte: DateTime.now().plus({ days }).toJSDate() } },
      include: { company: { select: { id: true, name: true } } },
      orderBy: { startsAt: "asc" },
    });
  });

  app.post("/events", async (req, reply) => {
    const body = z
      .object({
        title: z.string().min(1),
        kind: z.enum(["interview", "assessment", "quiz", "class", "deadline"]),
        startsAt: z.string().datetime({ offset: true }),
        endsAt: z.string().datetime({ offset: true }).optional(),
        link: z.string().max(2000).optional(),
        companyId: z.string().optional(),
      })
      .parse(req.body);
    // Only attach to one of your own companies.
    if (body.companyId && !(await prisma.company.findFirst({ where: { id: body.companyId, userId: req.userId }, select: { id: true } }))) {
      return reply.code(404).send({ error: "Company not found" });
    }
    return prisma.event.create({
      data: { ...body, startsAt: new Date(body.startsAt), endsAt: body.endsAt ? new Date(body.endsAt) : null, userId: req.userId },
    });
  });

  // Move an event (used to resolve schedule overlaps). Clears the reminder so it fires for the new time.
  app.patch<{ Params: { id: string } }>("/events/:id", async (req, reply) => {
    const body = z
      .object({ startsAt: z.string().datetime({ offset: true }), endsAt: z.string().datetime({ offset: true }).nullable().optional() })
      .parse(req.body);
    const res = await prisma.event.updateMany({
      where: { id: req.params.id, userId: req.userId },
      data: {
        startsAt: new Date(body.startsAt),
        ...(body.endsAt !== undefined ? { endsAt: body.endsAt ? new Date(body.endsAt) : null } : {}),
        remindedAt: null,
      },
    });
    if (!res.count) return reply.code(404).send({ error: "Event not found" });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/events/:id", async (req) => {
    await prisma.event.deleteMany({ where: { id: req.params.id, userId: req.userId } });
    return { ok: true };
  });

  app.get<{ Querystring: { direction?: string; kind?: string } }>("/emails", async (req) =>
    prisma.emailMessage.findMany({
      where: {
        userId: req.userId,
        ...(req.query.direction ? { direction: req.query.direction } : {}),
        ...(req.query.kind ? { kind: req.query.kind } : { kind: { not: "other" } }),
      },
      include: { company: { select: { id: true, name: true } } },
      orderBy: { sentAt: "desc" },
      take: 200,
    }),
  );

  app.get("/activity", async (req) =>
    prisma.activity.findMany({
      where: { userId: req.userId },
      include: { company: { select: { id: true, name: true } } },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
  );
}
