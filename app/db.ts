import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as typeof globalThis & { incidentHubDb?: PrismaClient };

export const db = globalForPrisma.incidentHubDb ??= new PrismaClient();
