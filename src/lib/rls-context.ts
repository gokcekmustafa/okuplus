import { AsyncLocalStorage } from "node:async_hooks";
import type { PlatformRole, Prisma } from "@prisma/client";

export interface DatabaseRlsContext {
  userId: string;
  tenantId: string | null;
  platformRole: PlatformRole | null;
}

interface RlsStore {
  context: DatabaseRlsContext | null;
  transactionClient?: Prisma.TransactionClient;
}

const storage = new AsyncLocalStorage<RlsStore>();

export function runWithRequestRlsScope<T>(callback: () => T): T {
  return storage.run({ context: null }, callback);
}

export function setRequestRlsContext(context: DatabaseRlsContext): void {
  const store = storage.getStore();
  if (!store) return;
  store.context = context;
}

export function getRequestRlsContext(): DatabaseRlsContext | null {
  return storage.getStore()?.context ?? null;
}

export function getCurrentRlsTransaction(): Prisma.TransactionClient | undefined {
  return storage.getStore()?.transactionClient;
}

export async function setTransactionRlsContext(
  tx: Prisma.TransactionClient,
  context: DatabaseRlsContext,
): Promise<void> {
  await tx.$executeRaw`
    SELECT
      set_config('app.user_id', ${context.userId}, true),
      set_config('app.tenant_id', ${context.tenantId ?? ""}, true),
      set_config('app.platform_role', ${context.platformRole ?? ""}, true)
  `;
}

export function runWithRlsTransaction<T>(tx: Prisma.TransactionClient, callback: () => T): T {
  const parent = storage.getStore();
  return storage.run({ context: parent?.context ?? null, transactionClient: tx }, callback);
}
