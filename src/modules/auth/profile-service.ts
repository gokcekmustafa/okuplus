import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { notFoundError } from "../../lib/errors.js";
import type { AccountProfileInput } from "./schemas.js";
import { updateUserFields } from "../users/database.js";

const ACCOUNT_PROFILE_SELECT = {
  id: true,
  displayName: true,
  email: true,
  phone: true,
  birthYear: true,
} satisfies Prisma.UserSelect;

export type AccountProfile = Prisma.UserGetPayload<{ select: typeof ACCOUNT_PROFILE_SELECT }>;

export async function getAccountProfile(userId: string): Promise<AccountProfile> {
  const user = await prisma.user.findFirst({
    where: { id: userId, deletedAt: null },
    select: ACCOUNT_PROFILE_SELECT,
  });
  if (!user) throw notFoundError("Kullanıcı bulunamadı");
  return user;
}

export async function updateAccountProfile(
  userId: string,
  input: AccountProfileInput,
): Promise<AccountProfile> {
  return prisma.$transaction(async (tx) => {
    await updateUserFields(tx, userId, {
      displayName: input.displayName,
      email: input.email,
      phone: input.phone ?? null,
      birthYear: input.birthYear ?? null,
    });
    const user = await tx.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: ACCOUNT_PROFILE_SELECT,
    });
    if (!user) throw notFoundError("Kullanıcı bulunamadı");
    return user;
  });
}
