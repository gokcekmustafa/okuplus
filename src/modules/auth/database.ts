import type {
  AuthIdentityProvider,
  PlatformRole,
  Prisma,
  PrismaClient,
  UserStatus,
} from "@prisma/client";
import { conflictError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";

type AuthDatabaseClient = PrismaClient | Prisma.TransactionClient;

export interface AuthUserLookup {
  id: string;
  email: string | null;
  displayName: string;
  passwordHash: string | null;
  platformRole: PlatformRole | null;
  status: UserStatus;
  deletedAt: Date | null;
}

export interface AuthIdentityLookup {
  id: string;
  userId: string;
  provider: AuthIdentityProvider;
  subject: string;
  providerEmail: string | null;
  emailVerified: boolean;
  isPrivateEmail: boolean;
  createdAt: Date;
  updatedAt: Date;
  lastUsedAt: Date;
}

/** Exact-key auth lookup exposed by a narrowly scoped SECURITY DEFINER routine. */
export async function findAuthUserByEmail(
  email: string,
  client: AuthDatabaseClient = prisma,
): Promise<AuthUserLookup | null> {
  const rows = await client.$queryRaw<AuthUserLookup[]>`
    SELECT * FROM public.auth_lookup_user_by_email(${email})
  `;
  return rows[0] ?? null;
}

/** Exact provider/subject lookup; this does not grant table-wide identity reads. */
export async function findAuthIdentity(
  provider: AuthIdentityProvider,
  subject: string,
  client: AuthDatabaseClient = prisma,
): Promise<AuthIdentityLookup | null> {
  const rows = await client.$queryRaw<AuthIdentityLookup[]>`
    SELECT * FROM public.auth_lookup_identity(${provider}::public."AuthIdentityProvider", ${subject})
  `;
  return rows[0] ?? null;
}

/** Creates one account through the controlled signup function and returns its ID. */
export async function createAuthUser(
  client: AuthDatabaseClient,
  input: {
    email: string | null;
    displayName: string;
    passwordHash?: string | null;
    phone?: string | null;
    emailVerifiedAt?: Date | null;
  },
): Promise<string> {
  const rows = await client.$queryRaw<Array<{ userId: string | null }>>`
    SELECT "userId"
    FROM public.auth_create_user(
      ${input.email},
      ${input.displayName},
      ${input.passwordHash ?? null},
      ${input.phone ?? null},
      ${input.emailVerifiedAt ?? null}::timestamp(3)
    )
  `;
  const userId = rows[0]?.userId;
  if (!userId) throw conflictError("Bu e-posta adresi zaten kullanımda");
  return userId;
}
