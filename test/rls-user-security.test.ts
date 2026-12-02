import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { prisma } from "../src/lib/prisma.js";
import { withTenantContext } from "../src/modules/tenant/context.js";
import { ScryptPasswordHasher } from "../src/modules/auth/index.js";
import { buildApp } from "../src/app.js";
import { loadEnv } from "../src/config/env.js";

const APP_DATABASE_URL = process.env.DATABASE_URL;
const ADMIN_DATABASE_URL = process.env.RLS_FIXTURE_ADMIN_DATABASE_URL;
const PASSWORD = "Rls-safe-test-123!";
const RESET_PASSWORD = "Rls-safe-reset-123!";
const TENANT_A = "99999996-0000-7000-8000-00000000000a";
const TENANT_B = "99999996-0000-7000-8000-00000000000b";
const STUDENT_A = "99999996-0000-7000-8000-000000000001";
const STUDENT_B = "99999996-0000-7000-8000-000000000002";
const SUPER_ADMIN = "99999996-0000-7000-8000-000000000003";
const STUDENT_A_EMAIL = "rls-user-security-a@example.test";
const STUDENT_B_EMAIL = "rls-user-security-b@example.test";
const SUPER_ADMIN_EMAIL = "rls-user-security-admin@example.test";
const RUNTIME_CREATED_EMAIL = "rls-user-security-created@example.test";

const admin = ADMIN_DATABASE_URL
  ? new PrismaClient({ datasources: { db: { url: ADMIN_DATABASE_URL } } })
  : null;
const hasher = new ScryptPasswordHasher();

async function cleanupRuntimeCreatedUser(): Promise<void> {
  if (!admin) return;
  const existing = await admin.user.findUnique({
    where: { email: RUNTIME_CREATED_EMAIL },
    select: { id: true },
  });
  if (!existing) return;
  await admin.authSession.deleteMany({ where: { userId: existing.id } });
  await admin.membership.deleteMany({ where: { userId: existing.id } });
  await admin.user.delete({ where: { id: existing.id } });
}

describe.skipIf(!APP_DATABASE_URL || !ADMIN_DATABASE_URL)(
  "RLS User sütun güvenliği — gerçek oku_app rolü",
  () => {
    let app: FastifyInstance;
    let studentToken: string;
    let superAdminToken: string;

    beforeAll(async () => {
      if (!admin) throw new Error("RLS_FIXTURE_ADMIN_DATABASE_URL gerekli");
      await Promise.all([prisma.$connect(), admin.$connect()]);

      await cleanupRuntimeCreatedUser();
      await admin.authSession.deleteMany({
        where: { userId: { in: [STUDENT_A, STUDENT_B, SUPER_ADMIN] } },
      });
      await admin.studentProfile.deleteMany({ where: { tenantId: { in: [TENANT_A, TENANT_B] } } });
      await admin.membership.deleteMany({ where: { tenantId: { in: [TENANT_A, TENANT_B] } } });
      await admin.user.deleteMany({ where: { id: { in: [STUDENT_A, STUDENT_B, SUPER_ADMIN] } } });
      await admin.tenant.deleteMany({ where: { id: { in: [TENANT_A, TENANT_B] } } });

      const passwordHash = await hasher.hash(PASSWORD);
      const verifiedAt = new Date("2025-01-01T00:00:00.000Z");
      await admin.user.createMany({
        data: [
          {
            id: STUDENT_A,
            email: STUDENT_A_EMAIL,
            displayName: "Güvenlik Öğrencisi A",
            passwordHash,
            emailVerifiedAt: verifiedAt,
          },
          {
            id: STUDENT_B,
            email: STUDENT_B_EMAIL,
            displayName: "Güvenlik Öğrencisi B",
            passwordHash,
          },
          {
            id: SUPER_ADMIN,
            email: SUPER_ADMIN_EMAIL,
            displayName: "Güvenlik Platform Yöneticisi",
            passwordHash,
            platformRole: "SUPER_ADMIN",
          },
        ],
      });
      await admin.tenant.createMany({
        data: [
          { id: TENANT_A, type: "ORGANIZATION", name: "RLS Güvenlik Kurumu A" },
          { id: TENANT_B, type: "ORGANIZATION", name: "RLS Güvenlik Kurumu B" },
        ],
      });
      await admin.membership.createMany({
        data: [
          { tenantId: TENANT_A, userId: STUDENT_A, role: "STUDENT", status: "ACTIVE" },
          { tenantId: TENANT_B, userId: STUDENT_B, role: "STUDENT", status: "ACTIVE" },
        ],
      });
      await admin.studentProfile.createMany({
        data: [
          { tenantId: TENANT_A, studentId: STUDENT_A },
          { tenantId: TENANT_B, studentId: STUDENT_B },
        ],
      });

      const initialVisibility = await withTenantContext(
        { userId: STUDENT_A, tenantId: null, platformRole: null },
        async (tx) => ({
          user: await tx.user.findUnique({ where: { id: STUDENT_A }, select: { status: true } }),
          memberships: await tx.membership.findMany({
            where: { userId: STUDENT_A },
            select: { tenantId: true, status: true, tenant: { select: { status: true } } },
          }),
          checks: await tx.$queryRaw<Array<{ actorActive: boolean; activeTenantMember: boolean }>>`
            SELECT public.app_rls_actor_is_active() AS "actorActive",
                   public.app_rls_is_active_tenant_member(${TENANT_A}) AS "activeTenantMember"
          `,
        }),
      );
      expect(initialVisibility).toMatchObject({
        user: { status: "ACTIVE" },
        memberships: [{ tenantId: TENANT_A, status: "ACTIVE", tenant: { status: "ACTIVE" } }],
        checks: [{ actorActive: true, activeTenantMember: true }],
      });

      app = await buildApp(loadEnv({ ...process.env, LOG_LEVEL: "silent" }));
      const studentLogin = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { email: STUDENT_A_EMAIL, password: PASSWORD, tenantId: TENANT_A },
      });
      expect(studentLogin.statusCode, JSON.stringify(studentLogin.json())).toBe(200);
      studentToken = studentLogin.json().data.tokens.accessToken;

      const adminLogin = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { email: SUPER_ADMIN_EMAIL, password: PASSWORD },
      });
      expect(adminLogin.statusCode, JSON.stringify(adminLogin.json())).toBe(200);
      superAdminToken = adminLogin.json().data.tokens.accessToken;
    });

    afterAll(async () => {
      await app?.close();
      if (admin) {
        await cleanupRuntimeCreatedUser();
        await admin.authSession.deleteMany({
          where: { userId: { in: [STUDENT_A, STUDENT_B, SUPER_ADMIN] } },
        });
        await admin.studentProfile.deleteMany({
          where: { tenantId: { in: [TENANT_A, TENANT_B] } },
        });
        await admin.membership.deleteMany({ where: { tenantId: { in: [TENANT_A, TENANT_B] } } });
        await admin.user.deleteMany({ where: { id: { in: [STUDENT_A, STUDENT_B, SUPER_ADMIN] } } });
        await admin.tenant.deleteMany({ where: { id: { in: [TENANT_A, TENANT_B] } } });
        await admin.$disconnect();
      }
      await prisma.$disconnect();
    });

    it("oku_app gerçek NOBYPASSRLS rolü ve User için sütun izinleri kullanır", async () => {
      const rows = await prisma.$queryRaw<
        Array<{
          roleName: string;
          isSuperuser: boolean;
          bypassesRls: boolean;
          ownsUserTable: boolean;
          canUpdateDisplayName: boolean;
          canUpdatePlatformRole: boolean;
          canUpdateStatus: boolean;
          canUpdateDeletedAt: boolean;
          canUpdatePasswordHash: boolean;
          canUpdateEmailVerifiedAt: boolean;
          canUpdateEmail: boolean;
          canInsertPlatformRole: boolean;
        }>
      >`
        SELECT r.rolname AS "roleName",
               r.rolsuper AS "isSuperuser",
               r.rolbypassrls AS "bypassesRls",
               c.relowner = r.oid AS "ownsUserTable",
               has_column_privilege(r.rolname, 'public."User"', 'displayName', 'UPDATE') AS "canUpdateDisplayName",
               has_column_privilege(r.rolname, 'public."User"', 'platformRole', 'UPDATE') AS "canUpdatePlatformRole",
               has_column_privilege(r.rolname, 'public."User"', 'status', 'UPDATE') AS "canUpdateStatus",
               has_column_privilege(r.rolname, 'public."User"', 'deletedAt', 'UPDATE') AS "canUpdateDeletedAt",
               has_column_privilege(r.rolname, 'public."User"', 'passwordHash', 'UPDATE') AS "canUpdatePasswordHash",
               has_column_privilege(r.rolname, 'public."User"', 'emailVerifiedAt', 'UPDATE') AS "canUpdateEmailVerifiedAt",
               has_column_privilege(r.rolname, 'public."User"', 'email', 'UPDATE') AS "canUpdateEmail",
               has_column_privilege(r.rolname, 'public."User"', 'platformRole', 'INSERT') AS "canInsertPlatformRole"
        FROM pg_catalog.pg_roles AS r
        JOIN pg_catalog.pg_class AS c ON c.oid = 'public."User"'::regclass
        WHERE r.rolname = current_user
      `;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        roleName: "oku_app",
        isSuperuser: false,
        bypassesRls: false,
        ownsUserTable: false,
        canUpdateDisplayName: true,
        canUpdatePlatformRole: false,
        canUpdateStatus: false,
        canUpdateDeletedAt: false,
        canUpdatePasswordHash: false,
        canUpdateEmailVerifiedAt: false,
        canUpdateEmail: false,
        canInsertPlatformRole: false,
      });
    });

    it("doğrudan SQL ile kendine Super Admin veya hassas alan yazamaz", async () => {
      const context = { userId: STUDENT_A, tenantId: TENANT_A, platformRole: null } as const;
      const deniedUpdates = [
        () =>
          withTenantContext(
            context,
            (tx) =>
              tx.$executeRaw`UPDATE public."User" SET "platformRole" = 'SUPER_ADMIN'::public."PlatformRole" WHERE "id" = ${STUDENT_A}`,
          ),
        () =>
          withTenantContext(
            context,
            (tx) =>
              tx.$executeRaw`UPDATE public."User" SET "status" = 'SUSPENDED'::public."UserStatus" WHERE "id" = ${STUDENT_A}`,
          ),
        () =>
          withTenantContext(
            context,
            (tx) =>
              tx.$executeRaw`UPDATE public."User" SET "deletedAt" = CURRENT_TIMESTAMP WHERE "id" = ${STUDENT_A}`,
          ),
        () =>
          withTenantContext(
            context,
            (tx) =>
              tx.$executeRaw`UPDATE public."User" SET "passwordHash" = 'attacker-hash' WHERE "id" = ${STUDENT_A}`,
          ),
        () =>
          withTenantContext(
            context,
            (tx) =>
              tx.$executeRaw`UPDATE public."User" SET "emailVerifiedAt" = CURRENT_TIMESTAMP WHERE "id" = ${STUDENT_A}`,
          ),
        () =>
          withTenantContext(
            context,
            (tx) =>
              tx.$executeRaw`UPDATE public."User" SET "email" = 'attacker@example.test' WHERE "id" = ${STUDENT_A}`,
          ),
      ];
      for (const attempt of deniedUpdates) await expect(attempt()).rejects.toThrow();

      await expect(
        withTenantContext(
          context,
          (tx) => tx.$executeRaw`
            INSERT INTO public."User" ("email", "displayName", "platformRole", "updatedAt")
            VALUES ('forged-admin@example.test', 'Forged', 'SUPER_ADMIN'::public."PlatformRole", CURRENT_TIMESTAMP)
          `,
        ),
      ).rejects.toThrow();

      const remainsStudent = await admin!.user.findUniqueOrThrow({
        where: { id: STUDENT_A },
        select: { platformRole: true, status: true, deletedAt: true },
      });
      expect(remainsStudent).toEqual({ platformRole: null, status: "ACTIVE", deletedAt: null });
    });

    it("API öğrenci profilini günceller, fakat rol yükseltme ve admin işlemlerini reddeder", async () => {
      const headers = { authorization: `Bearer ${studentToken}` };
      const maliciousProfile = await app.inject({
        method: "PATCH",
        url: "/auth/profile",
        headers,
        payload: {
          displayName: "Güvenli Profil",
          email: STUDENT_A_EMAIL,
          platformRole: "SUPER_ADMIN",
        },
      });
      expect(maliciousProfile.statusCode).toBe(400);

      const forbiddenAdminUpdate = await app.inject({
        method: "PATCH",
        url: `/admin/users/${STUDENT_A}`,
        headers,
        payload: { status: "SUSPENDED" },
      });
      expect(forbiddenAdminUpdate.statusCode).toBe(403);

      const updatedEmail = "rls-user-security-a-updated@example.test";
      const profile = await app.inject({
        method: "PATCH",
        url: "/auth/profile",
        headers,
        payload: {
          displayName: "Güvenli Profil Güncellendi",
          email: updatedEmail,
          phone: null,
          birthYear: 2015,
        },
      });
      expect(profile.statusCode).toBe(200);
      expect(profile.json().data).toMatchObject({
        id: STUDENT_A,
        displayName: "Güvenli Profil Güncellendi",
        email: updatedEmail,
        birthYear: 2015,
      });

      const stored = await admin!.user.findUniqueOrThrow({
        where: { id: STUDENT_A },
        select: { emailVerifiedAt: true, platformRole: true },
      });
      expect(stored).toEqual({ emailVerifiedAt: null, platformRole: null });

      const relogin = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { email: updatedEmail, password: PASSWORD, tenantId: TENANT_A },
      });
      expect(relogin.statusCode).toBe(200);
      studentToken = relogin.json().data.tokens.accessToken;

      const progress = await app.inject({
        method: "GET",
        url: "/student/progress",
        headers: { authorization: `Bearer ${studentToken}` },
      });
      expect(progress.statusCode).toBe(200);

      const analytics = await app.inject({
        method: "GET",
        url: "/admin/analytics/overview",
        headers: { authorization: `Bearer ${studentToken}` },
      });
      expect(analytics.statusCode).toBe(403);
    });

    it("RLS başka tenant öğrencisinin kaydını göstermez veya değiştirmez", async () => {
      const result = await withTenantContext(
        { userId: STUDENT_A, tenantId: TENANT_A, platformRole: null },
        async (tx) => {
          const users = await tx.user.findMany({ where: { id: STUDENT_B }, select: { id: true } });
          const profiles = await tx.studentProfile.findMany({
            where: { studentId: STUDENT_B },
            select: { id: true },
          });
          const updated = await tx.$executeRaw`
            UPDATE public."User" SET "displayName" = 'Cross-tenant write'
            WHERE "id" = ${STUDENT_B}
          `;
          return { users, profiles, updated };
        },
      );
      expect(result).toEqual({ users: [], profiles: [], updated: 0 });
      await expect(
        admin!.user.findUniqueOrThrow({ where: { id: STUDENT_B }, select: { displayName: true } }),
      ).resolves.toEqual({ displayName: "Güvenlik Öğrencisi B" });
    });

    it("Super Admin hassas hesap işlemlerini kontrollü API üzerinden yapabilir", async () => {
      const headers = { authorization: `Bearer ${superAdminToken}` };
      const analytics = await app.inject({
        method: "GET",
        url: "/admin/analytics/overview",
        headers,
      });
      expect(analytics.statusCode).toBe(200);

      const created = await app.inject({
        method: "POST",
        url: "/admin/users",
        headers,
        payload: {
          displayName: "Uygulama rolüyle oluşturulan hesap",
          email: RUNTIME_CREATED_EMAIL,
          status: "INVITED",
          accountType: "ORGANIZATION",
          tenantId: TENANT_A,
          membershipRole: "STUDENT",
          password: "created-by-runtime-123!",
        },
      });
      expect(created.statusCode).toBe(200);
      expect(created.json().data).toMatchObject({
        email: RUNTIME_CREATED_EMAIL,
        status: "INVITED",
        memberships: [expect.objectContaining({ tenantId: TENANT_A, status: "PENDING" })],
      });

      const status = await app.inject({
        method: "PATCH",
        url: `/admin/users/${STUDENT_A}`,
        headers,
        payload: { status: "SUSPENDED" },
      });
      expect(status.statusCode).toBe(200);
      await expect(
        admin!.user.findUniqueOrThrow({ where: { id: STUDENT_A }, select: { status: true } }),
      ).resolves.toEqual({ status: "SUSPENDED" });

      const activate = await app.inject({
        method: "PATCH",
        url: `/admin/users/${STUDENT_A}`,
        headers,
        payload: { status: "ACTIVE" },
      });
      expect(activate.statusCode).toBe(200);

      const reset = await app.inject({
        method: "POST",
        url: `/admin/users/${STUDENT_A}/password`,
        headers,
        payload: { password: RESET_PASSWORD },
      });
      expect(reset.statusCode).toBe(200);
      const relogin = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { email: "rls-user-security-a-updated@example.test", password: RESET_PASSWORD },
      });
      expect(relogin.statusCode).toBe(200);

      const remove = await app.inject({
        method: "DELETE",
        url: `/admin/users/${STUDENT_B}`,
        headers,
      });
      expect(remove.statusCode).toBe(200);
      const restore = await app.inject({
        method: "POST",
        url: `/admin/users/${STUDENT_B}/restore`,
        headers,
        payload: {},
      });
      expect(restore.statusCode).toBe(200);
      await expect(
        admin!.user.findUniqueOrThrow({ where: { id: STUDENT_B }, select: { deletedAt: true } }),
      ).resolves.toEqual({ deletedAt: null });
    });
  },
);
