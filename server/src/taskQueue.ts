import type { Prisma } from "@prisma/client";
import type { FastifyRequest } from "fastify";
import { prisma } from "./db.js";

export async function withTaskBudget<T>(req: FastifyRequest, enqueue: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    // Serialize admission per account so concurrent requests cannot each see an empty queue.
    const [user] = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM users WHERE id = ${req.userId} AND token_version = ${req.sessionVersion} FOR UPDATE
    `;
    if (!user) throw Object.assign(new Error("Please sign in again."), { statusCode: 401 });
    const pending = await tx.task.count({ where: { userId: user.id, status: { in: ["queued", "running"] } } });
    const recent = await tx.task.count({ where: { userId: user.id, createdAt: { gte: new Date(Date.now() - 3_600_000) } } });
    if (pending >= 10 || recent >= 30) {
      throw Object.assign(new Error("Too many agent tasks. Wait for tasks to finish or try again later."), { statusCode: 429 });
    }
    return enqueue(tx);
  });
}
