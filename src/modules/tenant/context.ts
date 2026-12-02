import type {
  Prisma,
  PrismaClient,
  PlatformRole,
  TenantType,
  MembershipRole,
} from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { setTransactionRlsContext } from "../../lib/rls-context.js";

/**
 * Authenticated istek bağlamı. Şimdilik authentication yazılmadığı için bu
 * tip ileride auth modülü tarafından doldurulacaktır.
 */
export interface RequestContext {
  userId: string;
  tenantId: string | null;
  platformRole: PlatformRole | null;
  tenantType?: TenantType | null;
  tenantName?: string | null;
  role?: MembershipRole | null;
}

export type DbClient = PrismaClient;

/**
 * PostgreSQL GUC değerlerini transaction scope içinde ayarlar.
 * `SET LOCAL` yerine `set_config(..., true)` kullanılır: üçüncü parametre
 * `true` olduğu için değer transaction sonunda sıfırlanır.
 *
 * Prisma template literal (`$executeRaw`) değerleri bind parametresi olarak
 * gönderir; asla string interpolasyonla SQL'e gömülmez.
 *
 * NULL bağlam değerleri transaction içinde boş string olarak açıkça sıfırlanır.
 * Böylece pooler'dan yeniden kullanılan bağlantıda önceki tenant veya platform
 * rolü kalıntısı sonraki isteğe taşınamaz.
 */
export async function applyTenantContext(
  tx: Prisma.TransactionClient,
  context: RequestContext,
): Promise<void> {
  await setTransactionRlsContext(tx, context);
}

/**
 * Verilen bağlam ile bir transaction açar, GUC'leri ayarlar ve callback'i
 * çalıştırır. Transaction kapanınca GUC'ler otomatik temizlenir.
 *
 * Kullanım:
 *   await withTenantContext(ctx, async (tx) => {
 *     await tx.user.findMany(...);
 *   });
 */
export async function withTenantContext<T>(
  context: RequestContext,
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
  client: PrismaClient = prisma,
): Promise<T> {
  return client.$transaction(async (tx) => {
    await applyTenantContext(tx, context);
    return callback(tx);
  });
}
