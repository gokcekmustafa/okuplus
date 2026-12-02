import type { Prisma, PrismaClient, UserStatus } from "@prisma/client";
import { conflictError, notFoundError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";

type UserDatabaseClient = PrismaClient | Prisma.TransactionClient;

export interface UserFieldsUpdate {
  displayName?: string;
  email?: string | null;
  phone?: string | null;
  avatarUrl?: string | null;
  birthYear?: number | null;
  status?: UserStatus;
}

/** Update ordinary profile fields directly and sensitive fields through checked routines. */
export async function updateUserFields(
  client: UserDatabaseClient,
  userId: string,
  input: UserFieldsUpdate,
): Promise<void> {
  const safeData: Prisma.UserUpdateInput = {
    ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
    ...(input.phone !== undefined ? { phone: input.phone } : {}),
    ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
    ...(input.birthYear !== undefined ? { birthYear: input.birthYear } : {}),
  };

  if (Object.keys(safeData).length > 0) {
    await client.user.update({ where: { id: userId }, data: safeData, select: { id: true } });
  }

  if (input.email !== undefined) {
    const rows = await client.$queryRaw<Array<{ updated: boolean }>>`
      SELECT public.app_update_user_email(${userId}, ${input.email}) AS updated
    `;
    if (!rows[0]?.updated) throw conflictError("Bu e-posta adresi zaten kullanımda");
  }

  if (input.status !== undefined) {
    const rows = await client.$queryRaw<Array<{ updated: boolean }>>`
      SELECT public.app_update_user_status(
        ${userId}, ${input.status}::public."UserStatus"
      ) AS updated
    `;
    if (!rows[0]?.updated) throw notFoundError("Kullanıcı bulunamadı");
  }
}

export async function setUserDeletedAt(
  client: UserDatabaseClient,
  userId: string,
  deletedAt: Date | null,
): Promise<void> {
  const rows = await client.$queryRaw<Array<{ updated: boolean }>>`
    SELECT public.app_update_user_deleted_at(
      ${userId}, ${deletedAt}::timestamp(3)
    ) AS updated
  `;
  if (!rows[0]?.updated) throw notFoundError("Kullanıcı bulunamadı");
}

export async function setUserPasswordHash(
  client: UserDatabaseClient,
  userId: string,
  passwordHash: string,
): Promise<void> {
  const rows = await client.$queryRaw<Array<{ updated: boolean }>>`
    SELECT public.app_update_user_password_hash(${userId}, ${passwordHash}) AS updated
  `;
  if (!rows[0]?.updated) throw notFoundError("Kullanıcı bulunamadı");
}

export async function updateUserFieldsInTransaction(
  userId: string,
  input: UserFieldsUpdate,
): Promise<void> {
  await prisma.$transaction((tx) => updateUserFields(tx, userId, input));
}
