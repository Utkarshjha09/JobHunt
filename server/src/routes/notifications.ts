import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth } from "../auth.js";
import { prisma } from "../db.js";

const idParams = z.object({ id: z.string().uuid() });

export default async function notificationRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);

  app.get("/notifications", async (req) =>
    prisma.notification.findMany({
      where: { userId: req.userId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true, title: true, body: true, source: true, target: true, readAt: true, createdAt: true,
      },
    }),
  );

  app.patch("/notifications/:id", async (req, reply) => {
    const { id } = idParams.parse(req.params);
    await prisma.notification.updateMany({
      where: { id, userId: req.userId, readAt: null },
      data: { readAt: new Date() },
    });
    return reply.code(204).send();
  });

  app.delete("/notifications/:id", async (req, reply) => {
    const { id } = idParams.parse(req.params);
    await prisma.notification.deleteMany({ where: { id, userId: req.userId } });
    return reply.code(204).send();
  });
}
