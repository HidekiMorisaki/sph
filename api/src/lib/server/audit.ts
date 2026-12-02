import type { Prisma } from '#lib/server/generated/prisma/client.js';

type AuditWriter = {
	auditLog: { create(args: Prisma.AuditLogCreateArgs): Promise<unknown> };
};

export async function writeAuditLog(client: AuditWriter, actorId: number, action: string, resource: string, resourceId: number, detail?: Prisma.InputJsonValue): Promise<void> {
	await client.auditLog.create({ data: { actorId, action, resource, resourceId, ...(detail === undefined ? {} : { detail }) } });
}
