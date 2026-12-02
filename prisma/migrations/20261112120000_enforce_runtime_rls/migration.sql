-- Replace tenant-only row filters with actor/relationship-aware boundaries.
-- The runtime role must remain NOBYPASSRLS; this migration never creates a role.
-- SECURITY DEFINER helpers are owned by the migration executor so they can
-- inspect authorization relationships without recursive RLS evaluation.

DO $guard$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname = current_user AND (rolsuper OR rolbypassrls)
  ) THEN
    RAISE EXCEPTION 'RLS helper migration must run as the approved migration owner';
  END IF;
END
$guard$;

CREATE FUNCTION public.app_rls_actor_id()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT NULLIF(current_setting('app.user_id', true), '')
$function$;

CREATE FUNCTION public.app_rls_tenant_id()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')
$function$;

CREATE FUNCTION public.app_rls_actor_is_active()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public."User" AS u
    WHERE u."id" = public.app_rls_actor_id()
      AND u."status"::text = 'ACTIVE'
      AND u."deletedAt" IS NULL
  )
$function$;

CREATE FUNCTION public.app_rls_is_super_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public."User" AS u
    WHERE u."id" = public.app_rls_actor_id()
      AND u."platformRole"::text = 'SUPER_ADMIN'
      AND u."status"::text = 'ACTIVE'
      AND u."deletedAt" IS NULL
  )
$function$;

CREATE FUNCTION public.app_rls_is_content_reviewer()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public."User" AS u
    WHERE u."id" = public.app_rls_actor_id()
      AND u."platformRole"::text IN ('SUPER_ADMIN', 'CONTENT_EDITOR', 'CONTENT_REVIEWER')
      AND u."status"::text = 'ACTIVE'
      AND u."deletedAt" IS NULL
  )
$function$;

CREATE FUNCTION public.app_rls_is_content_editor()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public."User" AS u
    WHERE u."id" = public.app_rls_actor_id()
      AND u."platformRole"::text IN ('SUPER_ADMIN', 'CONTENT_EDITOR')
      AND u."status"::text = 'ACTIVE'
      AND u."deletedAt" IS NULL
  )
$function$;

CREATE FUNCTION public.app_rls_is_active_tenant_member(p_tenant_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT public.app_rls_actor_is_active() AND EXISTS (
    SELECT 1
    FROM public."Membership" AS m
    JOIN public."Tenant" AS t ON t."id" = m."tenantId"
    WHERE m."tenantId" = p_tenant_id
      AND m."userId" = public.app_rls_actor_id()
      AND m."status"::text = 'ACTIVE'
      AND m."deletedAt" IS NULL
      AND t."status"::text = 'ACTIVE'
      AND t."deletedAt" IS NULL
  )
$function$;

-- Own membership is deliberately visible for a deleted personal tenant so
-- the existing, evidence-based personal-context recovery flow can inspect it.
CREATE FUNCTION public.app_rls_owns_membership(p_tenant_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT public.app_rls_actor_is_active() AND EXISTS (
    SELECT 1 FROM public."Membership" AS m
    WHERE m."tenantId" = p_tenant_id
      AND m."userId" = public.app_rls_actor_id()
      AND m."status"::text = 'ACTIVE'
      AND m."deletedAt" IS NULL
  )
$function$;

CREATE FUNCTION public.app_rls_is_tenant_admin(p_tenant_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT public.app_rls_actor_is_active()
    AND public.app_rls_tenant_id() = p_tenant_id
    AND EXISTS (
      SELECT 1
      FROM public."Membership" AS m
      JOIN public."Tenant" AS t ON t."id" = m."tenantId"
      WHERE m."tenantId" = p_tenant_id
        AND m."userId" = public.app_rls_actor_id()
        AND m."role"::text IN ('OWNER', 'ORG_ADMIN')
        AND m."status"::text = 'ACTIVE'
        AND m."deletedAt" IS NULL
        AND t."type"::text = 'ORGANIZATION'
        AND t."status"::text = 'ACTIVE'
        AND t."deletedAt" IS NULL
    )
$function$;

CREATE FUNCTION public.app_rls_can_access_billing(
  p_tenant_id text, p_user_id text, p_scope text
)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT public.app_rls_is_super_admin()
    OR (
      p_scope = 'ORGANIZATION'
      AND public.app_rls_is_tenant_admin(p_tenant_id)
    )
    OR (
      p_scope = 'PERSONAL'
      AND p_user_id = public.app_rls_actor_id()
      AND public.app_rls_is_active_tenant_member(p_tenant_id)
      AND EXISTS (
        SELECT 1
        FROM public."Tenant" AS t
        JOIN public."Membership" AS m ON m."tenantId" = t."id"
        WHERE t."id" = p_tenant_id
          AND t."type"::text = 'INDIVIDUAL'
          AND m."userId" = p_user_id
          AND m."role"::text IN ('STUDENT', 'PARENT')
          AND m."status"::text = 'ACTIVE'
          AND m."deletedAt" IS NULL
      )
    )
$function$;

CREATE FUNCTION public.app_rls_is_branch_manager(p_branch_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT public.app_rls_actor_is_active() AND EXISTS (
    SELECT 1
    FROM public."Branch" AS b
    JOIN public."Tenant" AS t ON t."id" = b."tenantId"
    JOIN public."Membership" AS m ON m."tenantId" = b."tenantId"
    WHERE b."id" = p_branch_id
      AND b."managerUserId" = public.app_rls_actor_id()
      AND b."status"::text = 'ACTIVE'
      AND b."deletedAt" IS NULL
      AND t."status"::text = 'ACTIVE'
      AND t."deletedAt" IS NULL
      AND m."userId" = public.app_rls_actor_id()
      AND m."role"::text = 'BRANCH_MANAGER'
      AND m."status"::text = 'ACTIVE'
      AND m."deletedAt" IS NULL
  )
$function$;

CREATE FUNCTION public.app_rls_can_manage_branch(p_branch_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT public.app_rls_is_super_admin() OR EXISTS (
    SELECT 1 FROM public."Branch" AS b
    WHERE b."id" = p_branch_id
      AND (public.app_rls_is_tenant_admin(b."tenantId")
        OR public.app_rls_is_branch_manager(b."id"))
  )
$function$;

CREATE FUNCTION public.app_rls_can_view_class(p_class_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT public.app_rls_is_super_admin() OR EXISTS (
    SELECT 1
    FROM public."Class" AS c
    WHERE c."id" = p_class_id
      AND c."status"::text = 'ACTIVE'
      AND c."deletedAt" IS NULL
      AND (
        public.app_rls_is_tenant_admin(c."tenantId")
        OR public.app_rls_is_branch_manager(c."branchId")
        OR (
          public.app_rls_actor_is_active()
          AND EXISTS (
            SELECT 1 FROM public."Membership" AS m
            JOIN public."TeacherClassAssignment" AS a
              ON a."tenantId" = c."tenantId" AND a."classId" = c."id"
            WHERE m."tenantId" = c."tenantId"
              AND m."userId" = public.app_rls_actor_id()
              AND m."role"::text = 'TEACHER'
              AND m."status"::text = 'ACTIVE'
              AND m."deletedAt" IS NULL
              AND a."teacherId" = public.app_rls_actor_id()
              AND a."status"::text = 'ACTIVE'
              AND a."deletedAt" IS NULL
          )
        )
        OR EXISTS (
          SELECT 1 FROM public."Enrollment" AS e
          WHERE e."tenantId" = c."tenantId"
            AND e."classId" = c."id"
            AND e."studentId" = public.app_rls_actor_id()
            AND e."status"::text = 'ACTIVE'
            AND e."deletedAt" IS NULL
            AND public.app_rls_owns_membership(e."tenantId")
        )
        OR EXISTS (
          SELECT 1 FROM public."Enrollment" AS e
          JOIN public."Guardianship" AS g
            ON g."tenantId" = e."tenantId" AND g."studentId" = e."studentId"
          WHERE e."tenantId" = c."tenantId"
            AND e."classId" = c."id"
            AND e."status"::text = 'ACTIVE'
            AND e."deletedAt" IS NULL
            AND g."guardianId" = public.app_rls_actor_id()
            AND g."status"::text = 'ACTIVE'
            AND g."verifiedAt" IS NOT NULL
            AND g."canViewProgress"
            AND g."deletedAt" IS NULL
        )
      )
  )
$function$;

CREATE FUNCTION public.app_rls_can_manage_class(p_class_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT public.app_rls_is_super_admin() OR EXISTS (
    SELECT 1 FROM public."Class" AS c
    WHERE c."id" = p_class_id
      AND (public.app_rls_is_tenant_admin(c."tenantId")
        OR public.app_rls_is_branch_manager(c."branchId"))
  )
$function$;

CREATE FUNCTION public.app_rls_can_view_student(p_tenant_id text, p_student_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT public.app_rls_is_super_admin() OR (
    public.app_rls_actor_is_active()
    AND public.app_rls_tenant_id() = p_tenant_id
    AND EXISTS (
      SELECT 1 FROM public."Tenant" AS t
      WHERE t."id" = p_tenant_id
        AND t."status"::text = 'ACTIVE'
        AND t."deletedAt" IS NULL
    )
    AND (
      (
        p_student_id = public.app_rls_actor_id()
        AND public.app_rls_is_active_tenant_member(p_tenant_id)
        AND EXISTS (
          SELECT 1 FROM public."Membership" AS m
          WHERE m."tenantId" = p_tenant_id
            AND m."userId" = p_student_id
            AND m."role"::text = 'STUDENT'
            AND m."status"::text = 'ACTIVE'
            AND m."deletedAt" IS NULL
        )
      )
      OR public.app_rls_is_tenant_admin(p_tenant_id)
      OR EXISTS (
        SELECT 1
        FROM public."Enrollment" AS e
        JOIN public."Class" AS c ON c."id" = e."classId"
        JOIN public."Membership" AS m
          ON m."tenantId" = p_tenant_id AND m."userId" = public.app_rls_actor_id()
        WHERE e."tenantId" = p_tenant_id
          AND e."studentId" = p_student_id
          AND e."status"::text = 'ACTIVE'
          AND e."deletedAt" IS NULL
          AND c."tenantId" = p_tenant_id
          AND c."status"::text = 'ACTIVE'
          AND c."deletedAt" IS NULL
          AND m."role"::text = 'TEACHER'
          AND m."status"::text = 'ACTIVE'
          AND m."deletedAt" IS NULL
          AND EXISTS (
            SELECT 1 FROM public."TeacherClassAssignment" AS a
            WHERE a."tenantId" = p_tenant_id
              AND a."classId" = c."id"
              AND a."teacherId" = public.app_rls_actor_id()
              AND a."status"::text = 'ACTIVE'
              AND a."deletedAt" IS NULL
          )
      )
      OR EXISTS (
        SELECT 1
        FROM public."Enrollment" AS e
        JOIN public."Class" AS c ON c."id" = e."classId"
        JOIN public."Branch" AS b ON b."id" = c."branchId"
        JOIN public."Membership" AS m
          ON m."tenantId" = p_tenant_id AND m."userId" = public.app_rls_actor_id()
        WHERE e."tenantId" = p_tenant_id
          AND e."studentId" = p_student_id
          AND e."status"::text = 'ACTIVE'
          AND e."deletedAt" IS NULL
          AND c."tenantId" = p_tenant_id
          AND c."status"::text = 'ACTIVE'
          AND c."deletedAt" IS NULL
          AND b."tenantId" = p_tenant_id
          AND b."managerUserId" = public.app_rls_actor_id()
          AND b."status"::text = 'ACTIVE'
          AND b."deletedAt" IS NULL
          AND m."role"::text = 'BRANCH_MANAGER'
          AND m."status"::text = 'ACTIVE'
          AND m."deletedAt" IS NULL
      )
      OR EXISTS (
        SELECT 1 FROM public."Guardianship" AS g
        WHERE g."tenantId" = p_tenant_id
          AND g."studentId" = p_student_id
          AND g."guardianId" = public.app_rls_actor_id()
          AND g."status"::text = 'ACTIVE'
          AND g."verifiedAt" IS NOT NULL
          AND g."canViewProgress"
          AND g."deletedAt" IS NULL
      )
    )
  )
$function$;

CREATE FUNCTION public.app_rls_can_manage_student(p_tenant_id text, p_student_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT public.app_rls_is_super_admin()
    OR public.app_rls_is_tenant_admin(p_tenant_id)
    OR EXISTS (
      SELECT 1
      FROM public."Enrollment" AS e
      JOIN public."Class" AS c ON c."id" = e."classId"
      JOIN public."Branch" AS b ON b."id" = c."branchId"
      JOIN public."Membership" AS m
        ON m."tenantId" = p_tenant_id AND m."userId" = public.app_rls_actor_id()
      WHERE e."tenantId" = p_tenant_id
        AND e."studentId" = p_student_id
        AND e."status"::text = 'ACTIVE'
        AND e."deletedAt" IS NULL
        AND b."managerUserId" = public.app_rls_actor_id()
        AND b."status"::text = 'ACTIVE'
        AND b."deletedAt" IS NULL
        AND m."role"::text = 'BRANCH_MANAGER'
        AND m."status"::text = 'ACTIVE'
        AND m."deletedAt" IS NULL
    )
$function$;

CREATE FUNCTION public.app_rls_can_view_user(p_user_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT public.app_rls_is_super_admin()
    OR (public.app_rls_actor_is_active() AND p_user_id = public.app_rls_actor_id())
    OR EXISTS (
      SELECT 1 FROM public."Membership" AS target
      WHERE target."userId" = p_user_id
        AND target."tenantId" = public.app_rls_tenant_id()
        AND target."status"::text IN ('ACTIVE', 'PENDING')
        AND target."deletedAt" IS NULL
        AND (
          public.app_rls_is_tenant_admin(target."tenantId")
          OR public.app_rls_can_view_student(target."tenantId", p_user_id)
        )
    )
$function$;

CREATE FUNCTION public.app_rls_can_manage_user(p_user_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT public.app_rls_is_super_admin()
    OR (public.app_rls_actor_is_active() AND p_user_id = public.app_rls_actor_id())
    OR EXISTS (
      SELECT 1 FROM public."Membership" AS target
      WHERE target."userId" = p_user_id
        AND target."tenantId" = public.app_rls_tenant_id()
        AND target."status"::text IN ('ACTIVE', 'PENDING')
        AND target."deletedAt" IS NULL
        AND (
          public.app_rls_is_tenant_admin(target."tenantId")
          OR public.app_rls_can_manage_student(target."tenantId", p_user_id)
        )
    )
$function$;

CREATE FUNCTION public.app_rls_can_view_exercise_session(p_session_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public."ExerciseSession" AS s
    WHERE s."id" = p_session_id
      AND public.app_rls_can_view_student(s."tenantId", s."studentId")
  )
$function$;

CREATE FUNCTION public.app_rls_actor_has_active_teacher_membership(p_tenant_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT public.app_rls_actor_is_active() AND EXISTS (
    SELECT 1 FROM public."Membership" AS m
    WHERE m."tenantId" = p_tenant_id
      AND m."userId" = public.app_rls_actor_id()
      AND m."role"::text = 'TEACHER'
      AND m."status"::text = 'ACTIVE'
      AND m."deletedAt" IS NULL
  )
$function$;

CREATE FUNCTION public.app_rls_can_manage_assignment(p_assignment_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT public.app_rls_is_super_admin() OR EXISTS (
    SELECT 1 FROM public."Assignment" AS a
    WHERE a."id" = p_assignment_id
      AND (
        public.app_rls_is_tenant_admin(a."tenantId")
        OR (a."classId" IS NOT NULL AND public.app_rls_can_manage_class(a."classId"))
        OR (
          a."teacherId" = public.app_rls_actor_id()
          AND a."classId" IS NOT NULL
          AND public.app_rls_can_view_class(a."classId")
          AND public.app_rls_actor_has_active_teacher_membership(a."tenantId")
        )
      )
  )
$function$;

CREATE FUNCTION public.app_rls_can_create_assignment(
  p_tenant_id text, p_class_id text, p_teacher_id text
)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT public.app_rls_is_super_admin()
    OR public.app_rls_is_tenant_admin(p_tenant_id)
    OR (
      p_teacher_id = public.app_rls_actor_id()
      AND public.app_rls_actor_has_active_teacher_membership(p_tenant_id)
      AND EXISTS (
        SELECT 1 FROM public."TeacherClassAssignment" AS a
        WHERE a."tenantId" = p_tenant_id
          AND a."classId" = p_class_id
          AND a."teacherId" = public.app_rls_actor_id()
          AND a."status"::text = 'ACTIVE'
          AND a."deletedAt" IS NULL
      )
    )
$function$;

CREATE FUNCTION public.app_rls_can_read_content(p_tenant_id text, p_status text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT public.app_rls_is_content_reviewer()
    OR (
      p_status = 'PUBLISHED'
      AND (
        (p_tenant_id IS NULL AND public.app_rls_actor_is_active())
        OR (p_tenant_id IS NOT NULL AND public.app_rls_is_active_tenant_member(p_tenant_id))
        OR (
          current_setting('app.guest_operation', true) IN ('CREATE', 'READ', 'ANSWER')
          AND p_tenant_id IS NULL
        )
      )
    )
$function$;

CREATE FUNCTION public.auth_lookup_user_by_email(p_email text)
RETURNS TABLE (
  id text,
  email text,
  "displayName" text,
  "passwordHash" text,
  "platformRole" public."PlatformRole",
  status public."UserStatus",
  "deletedAt" timestamp(3)
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT u."id", u."email", u."displayName", u."passwordHash",
         u."platformRole", u."status", u."deletedAt"
  FROM public."User" AS u
  WHERE u."email" = p_email
  LIMIT 1
$function$;

CREATE FUNCTION public.auth_lookup_identity(
  p_provider public."AuthIdentityProvider", p_subject text
)
RETURNS TABLE (
  id text,
  "userId" text,
  provider public."AuthIdentityProvider",
  subject text,
  "providerEmail" text,
  "emailVerified" boolean,
  "isPrivateEmail" boolean,
  "createdAt" timestamp(3),
  "updatedAt" timestamp(3),
  "lastUsedAt" timestamp(3)
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT i."id", i."userId", i."provider", i."subject", i."providerEmail",
         i."emailVerified", i."isPrivateEmail", i."createdAt", i."updatedAt", i."lastUsedAt"
  FROM public."AuthIdentity" AS i
  WHERE i."provider" = p_provider AND i."subject" = p_subject
  LIMIT 1
$function$;

CREATE FUNCTION public.auth_create_user(
  p_email text,
  p_display_name text,
  p_password_hash text,
  p_phone text,
  p_email_verified_at timestamp(3)
)
RETURNS TABLE ("userId" text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_user_id text;
BEGIN
  IF p_display_name IS NULL OR char_length(btrim(p_display_name)) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'Invalid account profile input' USING ERRCODE = '22023';
  END IF;
  IF p_email IS NULL AND p_password_hash IS NOT NULL THEN
    RAISE EXCEPTION 'Password account requires an email' USING ERRCODE = '22023';
  END IF;

  BEGIN
    INSERT INTO public."User" (
      "email", "displayName", "passwordHash", "phone", "emailVerifiedAt", "status", "updatedAt"
    ) VALUES (
      p_email, p_display_name, p_password_hash, p_phone, p_email_verified_at, 'ACTIVE', CURRENT_TIMESTAMP
    ) RETURNING "id" INTO v_user_id;
    "userId" := v_user_id;
  EXCEPTION WHEN unique_violation THEN
    "userId" := NULL;
  END;
  RETURN NEXT;
END
$function$;

-- The signed payment webhook resolves a customer by an exact provider key.
-- It receives only the owner/scope fields needed to switch to the verified
-- tenant context; the runtime role never receives a table-wide webhook bypass.
CREATE FUNCTION public.app_lookup_verified_billing_customer(
  p_provider_code text,
  p_provider_customer_id text
)
RETURNS TABLE (
  id text,
  "userId" text,
  "tenantId" text,
  scope public."EntitlementScope"
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT c."id", c."userId", c."tenantId", c."scope"
  FROM public."BillingCustomer" AS c
  WHERE current_setting('app.webhook_ingest', true) = 'iyzico'
    AND p_provider_code = 'iyzico'
    AND c."providerCode" = p_provider_code
    AND c."providerCustomerId" = p_provider_customer_id
  LIMIT 1
$function$;

REVOKE ALL ON FUNCTION public.app_rls_actor_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_rls_tenant_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_rls_actor_is_active() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_rls_is_super_admin() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_rls_is_content_reviewer() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_rls_is_content_editor() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_rls_is_active_tenant_member(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_rls_owns_membership(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_rls_is_tenant_admin(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_rls_can_access_billing(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_rls_is_branch_manager(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_rls_can_manage_branch(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_rls_can_view_class(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_rls_can_manage_class(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_rls_can_view_student(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_rls_can_manage_student(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_rls_can_view_user(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_rls_can_manage_user(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_rls_can_view_exercise_session(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_rls_can_manage_assignment(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_rls_actor_has_active_teacher_membership(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_rls_can_create_assignment(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_rls_can_read_content(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.auth_lookup_user_by_email(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.auth_lookup_identity(public."AuthIdentityProvider", text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.auth_create_user(text, text, text, text, timestamp(3)) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_lookup_verified_billing_customer(text, text) FROM PUBLIC;

DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'oku_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_rls_actor_id() TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_rls_tenant_id() TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_rls_actor_is_active() TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_rls_is_super_admin() TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_rls_is_content_reviewer() TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_rls_is_content_editor() TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_rls_is_active_tenant_member(text) TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_rls_owns_membership(text) TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_rls_is_tenant_admin(text) TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_rls_can_access_billing(text, text, text) TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_rls_is_branch_manager(text) TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_rls_can_manage_branch(text) TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_rls_can_view_class(text) TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_rls_can_manage_class(text) TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_rls_can_view_student(text, text) TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_rls_can_manage_student(text, text) TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_rls_can_view_user(text) TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_rls_can_manage_user(text) TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_rls_can_view_exercise_session(text) TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_rls_can_manage_assignment(text) TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_rls_actor_has_active_teacher_membership(text) TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_rls_can_create_assignment(text, text, text) TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_rls_can_read_content(text, text) TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.auth_lookup_user_by_email(text) TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.auth_lookup_identity(public."AuthIdentityProvider", text) TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.auth_create_user(text, text, text, text, timestamp(3)) TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_lookup_verified_billing_customer(text, text) TO oku_app';
    IF to_regprocedure('public.readiness_has_incomplete_migrations()') IS NOT NULL THEN
      EXECUTE 'GRANT EXECUTE ON FUNCTION public.readiness_has_incomplete_migrations() TO oku_app';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'oku_guest_app') THEN
    GRANT EXECUTE ON FUNCTION public.app_rls_actor_id() TO oku_guest_app;
    GRANT EXECUTE ON FUNCTION public.app_rls_tenant_id() TO oku_guest_app;
    GRANT EXECUTE ON FUNCTION public.app_rls_can_read_content(text, text) TO oku_guest_app;
  END IF;
END
$grants$;

-- Tenant had no RLS policy. Give members visibility of their own workspaces,
-- and scope mutations to tenant administrators or an individual's own space.
ALTER TABLE public."Tenant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Tenant" FORCE ROW LEVEL SECURITY;
CREATE POLICY "runtime_tenant_select" ON public."Tenant" FOR SELECT
  USING (
    public.app_rls_is_super_admin()
    OR public.app_rls_owns_membership("id")
    OR (
      "id" = public.app_rls_tenant_id()
      AND "type"::text = 'INDIVIDUAL'
      AND public.app_rls_actor_is_active()
    )
  );
CREATE POLICY "runtime_tenant_insert" ON public."Tenant" FOR INSERT
  WITH CHECK (
    public.app_rls_is_super_admin()
    OR (
      "id" = public.app_rls_tenant_id()
      AND "type"::text = 'INDIVIDUAL'
      AND public.app_rls_actor_is_active()
    )
    OR ("type"::text = 'ORGANIZATION' AND public.app_rls_is_tenant_admin("id"))
  );
CREATE POLICY "runtime_tenant_update" ON public."Tenant" FOR UPDATE
  USING (
    public.app_rls_is_super_admin()
    OR public.app_rls_is_tenant_admin("id")
    OR ("type"::text = 'INDIVIDUAL' AND public.app_rls_owns_membership("id"))
  )
  WITH CHECK (
    public.app_rls_is_super_admin()
    OR ("type"::text = 'ORGANIZATION' AND public.app_rls_is_tenant_admin("id"))
    OR ("type"::text = 'INDIVIDUAL' AND public.app_rls_owns_membership("id"))
  );

-- The policies below are RESTRICTIVE so legacy permissive tenant policies can
-- no longer authorize a row by tenant equality or any non-empty platform GUC.
CREATE POLICY "rls_boundary_select" ON public."Branch" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_is_super_admin() OR public.app_rls_owns_membership("tenantId"));
CREATE POLICY "rls_boundary_insert" ON public."Branch" AS RESTRICTIVE FOR INSERT
  WITH CHECK (public.app_rls_is_super_admin() OR public.app_rls_is_tenant_admin("tenantId"));
CREATE POLICY "rls_boundary_update" ON public."Branch" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_can_manage_branch("id"))
  WITH CHECK (public.app_rls_is_super_admin() OR public.app_rls_is_tenant_admin("tenantId")
    OR ("managerUserId" = public.app_rls_actor_id() AND public.app_rls_is_branch_manager("id")));
CREATE POLICY "rls_boundary_delete" ON public."Branch" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin() OR public.app_rls_is_tenant_admin("tenantId"));

CREATE POLICY "rls_boundary_select" ON public."AcademicYear" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_is_super_admin() OR public.app_rls_owns_membership("tenantId"));
CREATE POLICY "rls_boundary_insert" ON public."AcademicYear" AS RESTRICTIVE FOR INSERT
  WITH CHECK (public.app_rls_is_super_admin() OR public.app_rls_is_tenant_admin("tenantId"));
CREATE POLICY "rls_boundary_update" ON public."AcademicYear" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin() OR public.app_rls_is_tenant_admin("tenantId"))
  WITH CHECK (public.app_rls_is_super_admin() OR public.app_rls_is_tenant_admin("tenantId"));
CREATE POLICY "rls_boundary_delete" ON public."AcademicYear" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin() OR public.app_rls_is_tenant_admin("tenantId"));

CREATE POLICY "rls_boundary_select" ON public."Class" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_view_class("id"));
CREATE POLICY "rls_boundary_insert" ON public."Class" AS RESTRICTIVE FOR INSERT
  WITH CHECK (public.app_rls_is_super_admin() OR public.app_rls_is_tenant_admin("tenantId")
    OR public.app_rls_is_branch_manager("branchId"));
CREATE POLICY "rls_boundary_update" ON public."Class" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_can_manage_class("id"))
  WITH CHECK (public.app_rls_is_super_admin() OR public.app_rls_is_tenant_admin("tenantId")
    OR public.app_rls_is_branch_manager("branchId"));
CREATE POLICY "rls_boundary_delete" ON public."Class" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin() OR public.app_rls_is_tenant_admin("tenantId"));

CREATE POLICY "rls_boundary_select" ON public."Membership" AS RESTRICTIVE FOR SELECT
  USING (
    public.app_rls_is_super_admin()
    OR ("userId" = public.app_rls_actor_id() AND public.app_rls_actor_is_active())
    OR public.app_rls_can_view_user("userId")
  );
CREATE POLICY "rls_boundary_insert" ON public."Membership" AS RESTRICTIVE FOR INSERT
  WITH CHECK (
    public.app_rls_is_super_admin()
    OR public.app_rls_is_tenant_admin("tenantId")
    OR (
      "userId" = public.app_rls_actor_id()
      AND "role"::text = 'STUDENT'
      AND "tenantId" = public.app_rls_tenant_id()
      AND EXISTS (
        SELECT 1 FROM public."Tenant" AS t
        WHERE t."id" = "Membership"."tenantId" AND t."type"::text = 'INDIVIDUAL'
      )
    )
  );
CREATE POLICY "rls_boundary_update" ON public."Membership" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin() OR public.app_rls_is_tenant_admin("tenantId"))
  WITH CHECK (public.app_rls_is_super_admin() OR public.app_rls_is_tenant_admin("tenantId"));
CREATE POLICY "rls_boundary_delete" ON public."Membership" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin() OR public.app_rls_is_tenant_admin("tenantId"));

CREATE POLICY "rls_boundary_select" ON public."TeacherBranchMembership" AS RESTRICTIVE FOR SELECT
  USING (
    public.app_rls_is_super_admin()
    OR ("teacherId" = public.app_rls_actor_id() AND public.app_rls_actor_is_active())
    OR public.app_rls_is_tenant_admin("tenantId")
    OR public.app_rls_is_branch_manager("branchId")
  );
CREATE POLICY "rls_boundary_insert" ON public."TeacherBranchMembership" AS RESTRICTIVE FOR INSERT
  WITH CHECK (public.app_rls_is_super_admin() OR public.app_rls_is_tenant_admin("tenantId")
    OR public.app_rls_is_branch_manager("branchId"));
CREATE POLICY "rls_boundary_update" ON public."TeacherBranchMembership" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin() OR public.app_rls_is_tenant_admin("tenantId")
    OR public.app_rls_is_branch_manager("branchId"))
  WITH CHECK (public.app_rls_is_super_admin() OR public.app_rls_is_tenant_admin("tenantId")
    OR public.app_rls_is_branch_manager("branchId"));
CREATE POLICY "rls_boundary_delete" ON public."TeacherBranchMembership" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin() OR public.app_rls_is_tenant_admin("tenantId")
    OR public.app_rls_is_branch_manager("branchId"));

CREATE POLICY "rls_boundary_select" ON public."TeacherClassAssignment" AS RESTRICTIVE FOR SELECT
  USING (
    public.app_rls_is_super_admin()
    OR ("teacherId" = public.app_rls_actor_id() AND public.app_rls_actor_is_active())
    OR public.app_rls_is_tenant_admin("tenantId")
    OR EXISTS (
      SELECT 1 FROM public."Class" AS c
      WHERE c."id" = "TeacherClassAssignment"."classId"
        AND public.app_rls_is_branch_manager(c."branchId")
    )
  );
CREATE POLICY "rls_boundary_insert" ON public."TeacherClassAssignment" AS RESTRICTIVE FOR INSERT
  WITH CHECK (
    public.app_rls_is_super_admin() OR public.app_rls_is_tenant_admin("tenantId")
    OR EXISTS (
      SELECT 1 FROM public."Class" AS c
      WHERE c."id" = "TeacherClassAssignment"."classId"
        AND public.app_rls_is_branch_manager(c."branchId")
    )
  );
CREATE POLICY "rls_boundary_update" ON public."TeacherClassAssignment" AS RESTRICTIVE FOR UPDATE
  USING (
    public.app_rls_is_super_admin()
    OR public.app_rls_is_tenant_admin("tenantId")
    OR EXISTS (
      SELECT 1 FROM public."Class" AS c
      WHERE c."id" = "TeacherClassAssignment"."classId"
        AND public.app_rls_is_branch_manager(c."branchId")
    )
  )
  WITH CHECK (
    public.app_rls_is_super_admin()
    OR public.app_rls_is_tenant_admin("tenantId")
    OR EXISTS (
      SELECT 1 FROM public."Class" AS c
      WHERE c."id" = "TeacherClassAssignment"."classId"
        AND public.app_rls_is_branch_manager(c."branchId")
    )
  );
CREATE POLICY "rls_boundary_delete" ON public."TeacherClassAssignment" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin() OR public.app_rls_is_tenant_admin("tenantId")
    OR EXISTS (SELECT 1 FROM public."Class" AS c WHERE c."id" = "TeacherClassAssignment"."classId"
      AND public.app_rls_is_branch_manager(c."branchId")));

CREATE POLICY "rls_boundary_select" ON public."Enrollment" AS RESTRICTIVE FOR SELECT
  USING (
    public.app_rls_is_super_admin()
    OR public.app_rls_can_view_student("tenantId", "studentId")
  );
CREATE POLICY "rls_boundary_insert" ON public."Enrollment" AS RESTRICTIVE FOR INSERT
  WITH CHECK (
    public.app_rls_is_super_admin()
    OR public.app_rls_can_manage_student("tenantId", "studentId")
    OR EXISTS (
      SELECT 1 FROM public."Class" AS c
      WHERE c."id" = "Enrollment"."classId"
        AND public.app_rls_actor_has_active_teacher_membership("tenantId")
        AND public.app_rls_can_view_class(c."id")
    )
  );
CREATE POLICY "rls_boundary_update" ON public."Enrollment" AS RESTRICTIVE FOR UPDATE
  USING (
    public.app_rls_is_super_admin()
    OR public.app_rls_can_manage_student("tenantId", "studentId")
    OR EXISTS (
      SELECT 1 FROM public."Class" AS c
      WHERE c."id" = "Enrollment"."classId"
        AND public.app_rls_actor_has_active_teacher_membership("tenantId")
        AND public.app_rls_can_view_class(c."id")
    )
  )
  WITH CHECK (
    public.app_rls_is_super_admin()
    OR public.app_rls_can_manage_student("tenantId", "studentId")
    OR EXISTS (
      SELECT 1 FROM public."Class" AS c
      WHERE c."id" = "Enrollment"."classId"
        AND public.app_rls_actor_has_active_teacher_membership("tenantId")
        AND public.app_rls_can_view_class(c."id")
    )
  );
CREATE POLICY "rls_boundary_delete" ON public."Enrollment" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin()
    OR public.app_rls_can_manage_student("tenantId", "studentId")
    OR EXISTS (SELECT 1 FROM public."Class" AS c WHERE c."id" = "Enrollment"."classId"
      AND public.app_rls_actor_has_active_teacher_membership("tenantId")
      AND public.app_rls_can_view_class(c."id")));

CREATE POLICY "rls_boundary_select" ON public."Guardianship" AS RESTRICTIVE FOR SELECT
  USING (
    public.app_rls_is_super_admin()
    OR "guardianId" = public.app_rls_actor_id()
    OR "studentId" = public.app_rls_actor_id()
    OR public.app_rls_is_tenant_admin("tenantId")
    OR public.app_rls_can_manage_student("tenantId", "studentId")
  );
CREATE POLICY "rls_boundary_insert" ON public."Guardianship" AS RESTRICTIVE FOR INSERT
  WITH CHECK (public.app_rls_is_super_admin() OR public.app_rls_is_tenant_admin("tenantId")
    OR public.app_rls_can_manage_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_update" ON public."Guardianship" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin() OR public.app_rls_is_tenant_admin("tenantId")
    OR public.app_rls_can_manage_student("tenantId", "studentId"))
  WITH CHECK (public.app_rls_is_super_admin() OR public.app_rls_is_tenant_admin("tenantId")
    OR public.app_rls_can_manage_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_delete" ON public."Guardianship" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin() OR public.app_rls_is_tenant_admin("tenantId")
    OR public.app_rls_can_manage_student("tenantId", "studentId"));

CREATE POLICY "rls_boundary_select" ON public."User" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_view_user("id"));
CREATE POLICY "rls_boundary_insert" ON public."User" AS RESTRICTIVE FOR INSERT
  WITH CHECK (
    public.app_rls_is_super_admin()
    OR public.app_rls_is_tenant_admin(public.app_rls_tenant_id())
  );
CREATE POLICY "rls_boundary_update" ON public."User" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_can_manage_user("id"))
  WITH CHECK (public.app_rls_can_manage_user("id"));
CREATE POLICY "rls_boundary_delete" ON public."User" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."StudentProfile" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_insert" ON public."StudentProfile" AS RESTRICTIVE FOR INSERT
  WITH CHECK (
    public.app_rls_can_view_student("tenantId", "studentId")
    OR public.app_rls_can_manage_student("tenantId", "studentId")
  );
CREATE POLICY "rls_boundary_update" ON public."StudentProfile" AS RESTRICTIVE FOR UPDATE
  USING (
    public.app_rls_can_view_student("tenantId", "studentId")
    OR public.app_rls_can_manage_student("tenantId", "studentId")
  )
  WITH CHECK (
    public.app_rls_can_view_student("tenantId", "studentId")
    OR public.app_rls_can_manage_student("tenantId", "studentId")
  );
CREATE POLICY "rls_boundary_delete" ON public."StudentProfile" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."StudentProgress" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_insert" ON public."StudentProgress" AS RESTRICTIVE FOR INSERT
  WITH CHECK ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_update" ON public."StudentProgress" AS RESTRICTIVE FOR UPDATE
  USING ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"))
  WITH CHECK ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_delete" ON public."StudentProgress" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."AssessmentResult" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_insert" ON public."AssessmentResult" AS RESTRICTIVE FOR INSERT
  WITH CHECK (
    ("studentId" = public.app_rls_actor_id()
      AND public.app_rls_can_view_student("tenantId", "studentId"))
    OR public.app_rls_can_manage_student("tenantId", "studentId")
  );
CREATE POLICY "rls_boundary_update" ON public."AssessmentResult" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin()) WITH CHECK (public.app_rls_is_super_admin());
CREATE POLICY "rls_boundary_delete" ON public."AssessmentResult" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."StudentLearningStepProgress" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_insert" ON public."StudentLearningStepProgress" AS RESTRICTIVE FOR INSERT
  WITH CHECK ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_update" ON public."StudentLearningStepProgress" AS RESTRICTIVE FOR UPDATE
  USING ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"))
  WITH CHECK ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_delete" ON public."StudentLearningStepProgress" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."StudentLearningPath" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_insert" ON public."StudentLearningPath" AS RESTRICTIVE FOR INSERT
  WITH CHECK (("studentId" = public.app_rls_actor_id()
      AND public.app_rls_can_view_student("tenantId", "studentId"))
    OR public.app_rls_can_manage_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_update" ON public."StudentLearningPath" AS RESTRICTIVE FOR UPDATE
  USING (("studentId" = public.app_rls_actor_id()
      AND public.app_rls_can_view_student("tenantId", "studentId"))
    OR public.app_rls_can_manage_student("tenantId", "studentId"))
  WITH CHECK (("studentId" = public.app_rls_actor_id()
      AND public.app_rls_can_view_student("tenantId", "studentId"))
    OR public.app_rls_can_manage_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_delete" ON public."StudentLearningPath" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."StudentBaseline" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_insert" ON public."StudentBaseline" AS RESTRICTIVE FOR INSERT
  WITH CHECK ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_update" ON public."StudentBaseline" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin()) WITH CHECK (public.app_rls_is_super_admin());
CREATE POLICY "rls_boundary_delete" ON public."StudentBaseline" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."StudentLessonProgress" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_insert" ON public."StudentLessonProgress" AS RESTRICTIVE FOR INSERT
  WITH CHECK ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_update" ON public."StudentLessonProgress" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin()) WITH CHECK (public.app_rls_is_super_admin());
CREATE POLICY "rls_boundary_delete" ON public."StudentLessonProgress" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."StudentAssignment" AS RESTRICTIVE FOR SELECT
  USING (
    public.app_rls_is_super_admin()
    OR ("studentId" = public.app_rls_actor_id()
      AND public.app_rls_can_view_student("tenantId", "studentId"))
    OR public.app_rls_can_manage_assignment("assignmentId")
  );
CREATE POLICY "rls_boundary_insert" ON public."StudentAssignment" AS RESTRICTIVE FOR INSERT
  WITH CHECK (public.app_rls_can_manage_assignment("assignmentId"));
CREATE POLICY "rls_boundary_update" ON public."StudentAssignment" AS RESTRICTIVE FOR UPDATE
  USING (
    ("studentId" = public.app_rls_actor_id()
      AND public.app_rls_can_view_student("tenantId", "studentId"))
    OR public.app_rls_can_manage_assignment("assignmentId")
  )
  WITH CHECK (
    ("studentId" = public.app_rls_actor_id()
      AND public.app_rls_can_view_student("tenantId", "studentId"))
    OR public.app_rls_can_manage_assignment("assignmentId")
  );
CREATE POLICY "rls_boundary_delete" ON public."StudentAssignment" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_can_manage_assignment("assignmentId"));

CREATE POLICY "rls_boundary_select" ON public."ExerciseSession" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_insert" ON public."ExerciseSession" AS RESTRICTIVE FOR INSERT
  WITH CHECK ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_update" ON public."ExerciseSession" AS RESTRICTIVE FOR UPDATE
  USING ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"))
  WITH CHECK ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_delete" ON public."ExerciseSession" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."Attempt" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_view_exercise_session("sessionId"));
CREATE POLICY "rls_boundary_insert" ON public."Attempt" AS RESTRICTIVE FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public."ExerciseSession" AS s
      WHERE s."id" = "Attempt"."sessionId"
        AND s."studentId" = public.app_rls_actor_id()
        AND s."tenantId" = "Attempt"."tenantId"
        AND public.app_rls_can_view_student(s."tenantId", s."studentId")
    )
  );
CREATE POLICY "rls_boundary_update" ON public."Attempt" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_can_view_exercise_session("sessionId"))
  WITH CHECK (public.app_rls_can_view_exercise_session("sessionId"));
CREATE POLICY "rls_boundary_delete" ON public."Attempt" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."TrainingSession" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_insert" ON public."TrainingSession" AS RESTRICTIVE FOR INSERT
  WITH CHECK ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_update" ON public."TrainingSession" AS RESTRICTIVE FOR UPDATE
  USING ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"))
  WITH CHECK ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_delete" ON public."TrainingSession" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."TrainingSessionItem" AS RESTRICTIVE FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public."TrainingSession" AS s
    WHERE s."id" = "TrainingSessionItem"."trainingSessionId"
      AND public.app_rls_can_view_student(s."tenantId", s."studentId")
  ));
CREATE POLICY "rls_boundary_insert" ON public."TrainingSessionItem" AS RESTRICTIVE FOR INSERT
  WITH CHECK (EXISTS (
    SELECT 1 FROM public."TrainingSession" AS s
    WHERE s."id" = "TrainingSessionItem"."trainingSessionId"
      AND s."studentId" = public.app_rls_actor_id()
        AND public.app_rls_can_view_student(s."tenantId", s."studentId")
  ));
CREATE POLICY "rls_boundary_update" ON public."TrainingSessionItem" AS RESTRICTIVE FOR UPDATE
  USING (EXISTS (
    SELECT 1 FROM public."TrainingSession" AS s
    WHERE s."id" = "TrainingSessionItem"."trainingSessionId"
      AND s."studentId" = public.app_rls_actor_id()
        AND public.app_rls_can_view_student(s."tenantId", s."studentId")
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public."TrainingSession" AS s
    WHERE s."id" = "TrainingSessionItem"."trainingSessionId"
      AND s."studentId" = public.app_rls_actor_id()
  ));
CREATE POLICY "rls_boundary_delete" ON public."TrainingSessionItem" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."SessionContentVersion" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_view_exercise_session("sessionId"));
CREATE POLICY "rls_boundary_insert" ON public."SessionContentVersion" AS RESTRICTIVE FOR INSERT
  WITH CHECK (EXISTS (
    SELECT 1 FROM public."ExerciseSession" AS s
    WHERE s."id" = "SessionContentVersion"."sessionId"
      AND s."studentId" = public.app_rls_actor_id()
  ));
CREATE POLICY "rls_boundary_update" ON public."SessionContentVersion" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin()) WITH CHECK (public.app_rls_is_super_admin());
CREATE POLICY "rls_boundary_delete" ON public."SessionContentVersion" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."GamificationEvent" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_insert" ON public."GamificationEvent" AS RESTRICTIVE FOR INSERT
  WITH CHECK ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_update" ON public."GamificationEvent" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin()) WITH CHECK (public.app_rls_is_super_admin());
CREATE POLICY "rls_boundary_delete" ON public."GamificationEvent" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."StudentAchievement" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_insert" ON public."StudentAchievement" AS RESTRICTIVE FOR INSERT
  WITH CHECK ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_update" ON public."StudentAchievement" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin()) WITH CHECK (public.app_rls_is_super_admin());
CREATE POLICY "rls_boundary_delete" ON public."StudentAchievement" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."GamificationStreakDay" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_insert" ON public."GamificationStreakDay" AS RESTRICTIVE FOR INSERT
  WITH CHECK ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_update" ON public."GamificationStreakDay" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin()) WITH CHECK (public.app_rls_is_super_admin());
CREATE POLICY "rls_boundary_delete" ON public."GamificationStreakDay" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."GamificationStreakState" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_insert" ON public."GamificationStreakState" AS RESTRICTIVE FOR INSERT
  WITH CHECK ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_update" ON public."GamificationStreakState" AS RESTRICTIVE FOR UPDATE
  USING ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"))
  WITH CHECK ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_delete" ON public."GamificationStreakState" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."StudentBadge" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_insert" ON public."StudentBadge" AS RESTRICTIVE FOR INSERT
  WITH CHECK ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_update" ON public."StudentBadge" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin()) WITH CHECK (public.app_rls_is_super_admin());
CREATE POLICY "rls_boundary_delete" ON public."StudentBadge" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."PointEvent" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_insert" ON public."PointEvent" AS RESTRICTIVE FOR INSERT
  WITH CHECK ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_update" ON public."PointEvent" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin()) WITH CHECK (public.app_rls_is_super_admin());
CREATE POLICY "rls_boundary_delete" ON public."PointEvent" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."StudentStreak" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_insert" ON public."StudentStreak" AS RESTRICTIVE FOR INSERT
  WITH CHECK ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_update" ON public."StudentStreak" AS RESTRICTIVE FOR UPDATE
  USING ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"))
  WITH CHECK ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_delete" ON public."StudentStreak" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."PilotEvent" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_insert" ON public."PilotEvent" AS RESTRICTIVE FOR INSERT
  WITH CHECK ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_update" ON public."PilotEvent" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin()) WITH CHECK (public.app_rls_is_super_admin());
CREATE POLICY "rls_boundary_delete" ON public."PilotEvent" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."PilotFeedback" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_insert" ON public."PilotFeedback" AS RESTRICTIVE FOR INSERT
  WITH CHECK ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_update" ON public."PilotFeedback" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin()) WITH CHECK (public.app_rls_is_super_admin());
CREATE POLICY "rls_boundary_delete" ON public."PilotFeedback" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."PilotBugReport" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_insert" ON public."PilotBugReport" AS RESTRICTIVE FOR INSERT
  WITH CHECK ("studentId" = public.app_rls_actor_id()
    AND public.app_rls_can_view_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_update" ON public."PilotBugReport" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin()) WITH CHECK (public.app_rls_is_super_admin());
CREATE POLICY "rls_boundary_delete" ON public."PilotBugReport" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."Assignment" AS RESTRICTIVE FOR SELECT
  USING (
    public.app_rls_is_super_admin()
    OR public.app_rls_can_manage_assignment("id")
    OR EXISTS (
      SELECT 1 FROM public."StudentAssignment" AS sa
      WHERE sa."assignmentId" = "Assignment"."id"
        AND sa."studentId" = public.app_rls_actor_id()
        AND public.app_rls_can_view_student(sa."tenantId", sa."studentId")
    )
  );
CREATE POLICY "rls_boundary_insert" ON public."Assignment" AS RESTRICTIVE FOR INSERT
  WITH CHECK (public.app_rls_can_create_assignment("tenantId", "classId", "teacherId"));
CREATE POLICY "rls_boundary_update" ON public."Assignment" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_can_manage_assignment("id"))
  WITH CHECK (public.app_rls_can_manage_assignment("id"));
CREATE POLICY "rls_boundary_delete" ON public."Assignment" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_can_manage_assignment("id"));

CREATE POLICY "rls_boundary_select" ON public."AssignmentRecommendation" AS RESTRICTIVE FOR SELECT
  USING (
    public.app_rls_is_super_admin()
    OR public.app_rls_can_view_student("tenantId", "studentId")
    OR ("acceptedById" = public.app_rls_actor_id()
      AND public.app_rls_can_view_student("tenantId", "studentId"))
  );
CREATE POLICY "rls_boundary_insert" ON public."AssignmentRecommendation" AS RESTRICTIVE FOR INSERT
  WITH CHECK ("studentId" = public.app_rls_actor_id()
    OR public.app_rls_can_manage_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_update" ON public."AssignmentRecommendation" AS RESTRICTIVE FOR UPDATE
  USING ("studentId" = public.app_rls_actor_id()
    OR public.app_rls_can_manage_student("tenantId", "studentId"))
  WITH CHECK ("studentId" = public.app_rls_actor_id()
    OR public.app_rls_can_manage_student("tenantId", "studentId"));
CREATE POLICY "rls_boundary_delete" ON public."AssignmentRecommendation" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin() OR public.app_rls_can_manage_student("tenantId", "studentId"));

CREATE POLICY "rls_boundary_select" ON public."AssignmentAutomationSetting" AS RESTRICTIVE FOR SELECT
  USING (
    public.app_rls_is_super_admin()
    OR ("studentId" IS NOT NULL AND public.app_rls_can_view_student("tenantId", "studentId"))
    OR ("classId" IS NOT NULL AND public.app_rls_can_view_class("classId"))
  );
CREATE POLICY "rls_boundary_insert" ON public."AssignmentAutomationSetting" AS RESTRICTIVE FOR INSERT
  WITH CHECK (
    public.app_rls_is_super_admin()
    OR ("studentId" IS NOT NULL AND public.app_rls_can_manage_student("tenantId", "studentId"))
    OR ("classId" IS NOT NULL AND public.app_rls_can_manage_class("classId"))
    OR ("classId" IS NOT NULL AND public.app_rls_actor_has_active_teacher_membership("tenantId")
      AND public.app_rls_can_view_class("classId"))
  );
CREATE POLICY "rls_boundary_update" ON public."AssignmentAutomationSetting" AS RESTRICTIVE FOR UPDATE
  USING (
    public.app_rls_is_super_admin()
    OR ("studentId" IS NOT NULL AND public.app_rls_can_manage_student("tenantId", "studentId"))
    OR ("classId" IS NOT NULL AND public.app_rls_can_manage_class("classId"))
    OR ("classId" IS NOT NULL AND public.app_rls_actor_has_active_teacher_membership("tenantId")
      AND public.app_rls_can_view_class("classId"))
  )
  WITH CHECK (
    public.app_rls_is_super_admin()
    OR ("studentId" IS NOT NULL AND public.app_rls_can_manage_student("tenantId", "studentId"))
    OR ("classId" IS NOT NULL AND public.app_rls_can_manage_class("classId"))
    OR ("classId" IS NOT NULL AND public.app_rls_actor_has_active_teacher_membership("tenantId")
      AND public.app_rls_can_view_class("classId"))
  );
CREATE POLICY "rls_boundary_delete" ON public."AssignmentAutomationSetting" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin()
    OR ("studentId" IS NOT NULL AND public.app_rls_can_manage_student("tenantId", "studentId"))
    OR ("classId" IS NOT NULL AND public.app_rls_can_manage_class("classId"))
    OR ("classId" IS NOT NULL AND public.app_rls_actor_has_active_teacher_membership("tenantId")
      AND public.app_rls_can_view_class("classId")));

CREATE POLICY "rls_boundary_select" ON public."AuthIdentity" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_is_super_admin() OR "userId" = public.app_rls_actor_id());
CREATE POLICY "rls_boundary_insert" ON public."AuthIdentity" AS RESTRICTIVE FOR INSERT
  WITH CHECK ("userId" = public.app_rls_actor_id() OR public.app_rls_is_super_admin());
CREATE POLICY "rls_boundary_update" ON public."AuthIdentity" AS RESTRICTIVE FOR UPDATE
  USING ("userId" = public.app_rls_actor_id() OR public.app_rls_is_super_admin())
  WITH CHECK ("userId" = public.app_rls_actor_id() OR public.app_rls_is_super_admin());
CREATE POLICY "rls_boundary_delete" ON public."AuthIdentity" AS RESTRICTIVE FOR DELETE
  USING ("userId" = public.app_rls_actor_id() OR public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."AuthSession" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_is_super_admin() OR "userId" = public.app_rls_actor_id());
CREATE POLICY "rls_boundary_insert" ON public."AuthSession" AS RESTRICTIVE FOR INSERT
  WITH CHECK ("userId" = public.app_rls_actor_id());
CREATE POLICY "rls_boundary_update" ON public."AuthSession" AS RESTRICTIVE FOR UPDATE
  USING ("userId" = public.app_rls_actor_id())
  WITH CHECK ("userId" = public.app_rls_actor_id());
CREATE POLICY "rls_boundary_delete" ON public."AuthSession" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."Consent" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_is_super_admin() OR "userId" = public.app_rls_actor_id()
    OR public.app_rls_can_view_user("userId"));
CREATE POLICY "rls_boundary_insert" ON public."Consent" AS RESTRICTIVE FOR INSERT
  WITH CHECK ("userId" = public.app_rls_actor_id() OR public.app_rls_is_super_admin());
CREATE POLICY "rls_boundary_update" ON public."Consent" AS RESTRICTIVE FOR UPDATE
  USING ("userId" = public.app_rls_actor_id() OR public.app_rls_is_super_admin())
  WITH CHECK ("userId" = public.app_rls_actor_id() OR public.app_rls_is_super_admin());
CREATE POLICY "rls_boundary_delete" ON public."Consent" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."AuditLog" AS RESTRICTIVE FOR SELECT
  USING (
    public.app_rls_is_super_admin()
    OR ("tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin("tenantId"))
    OR "actorUserId" = public.app_rls_actor_id()
  );
CREATE POLICY "rls_boundary_insert" ON public."AuditLog" AS RESTRICTIVE FOR INSERT
  WITH CHECK (
    public.app_rls_is_super_admin()
    OR "actorUserId" = public.app_rls_actor_id()
  );
CREATE POLICY "rls_boundary_update" ON public."AuditLog" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin()) WITH CHECK (public.app_rls_is_super_admin());
CREATE POLICY "rls_boundary_delete" ON public."AuditLog" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

-- Existing account-deletion, support, and notification permissive policies
-- remain in place; these restrictive guards preserve their owner/admin limits
-- while verifying Super Admin against the active User row.
CREATE POLICY "rls_boundary_select" ON public."AccountDeletionRequest" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_is_super_admin() OR "userId" = public.app_rls_actor_id());
CREATE POLICY "rls_boundary_update" ON public."AccountDeletionRequest" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin() OR "userId" = public.app_rls_actor_id())
  WITH CHECK (public.app_rls_is_super_admin() OR "userId" = public.app_rls_actor_id());
CREATE POLICY "rls_boundary_insert" ON public."AccountDeletionRequest" AS RESTRICTIVE FOR INSERT
  WITH CHECK ("userId" = public.app_rls_actor_id());
CREATE POLICY "rls_boundary_delete" ON public."AccountDeletionRequest" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."AccountDeletionRequestMessage" AS RESTRICTIVE FOR SELECT
  USING (
    public.app_rls_is_super_admin()
    OR ("visibleToUser" AND EXISTS (
      SELECT 1 FROM public."AccountDeletionRequest" AS r
      WHERE r."id" = "AccountDeletionRequestMessage"."requestId"
        AND r."userId" = public.app_rls_actor_id()
    ))
  );
CREATE POLICY "rls_boundary_insert" ON public."AccountDeletionRequestMessage" AS RESTRICTIVE FOR INSERT
  WITH CHECK (
    "authorUserId" = public.app_rls_actor_id()
    AND (public.app_rls_is_super_admin() OR ("visibleToUser" AND EXISTS (
      SELECT 1 FROM public."AccountDeletionRequest" AS r
      WHERE r."id" = "AccountDeletionRequestMessage"."requestId"
        AND r."userId" = public.app_rls_actor_id()
    )))
  );
CREATE POLICY "rls_boundary_update" ON public."AccountDeletionRequestMessage" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin()) WITH CHECK (public.app_rls_is_super_admin());
CREATE POLICY "rls_boundary_delete" ON public."AccountDeletionRequestMessage" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."AccountDeletionRequestActivity" AS RESTRICTIVE FOR SELECT
  USING (
    public.app_rls_is_super_admin()
    OR ("visibleToUser" AND EXISTS (
      SELECT 1 FROM public."AccountDeletionRequest" AS r
      WHERE r."id" = "AccountDeletionRequestActivity"."requestId"
        AND r."userId" = public.app_rls_actor_id()
    ))
  );
CREATE POLICY "rls_boundary_insert" ON public."AccountDeletionRequestActivity" AS RESTRICTIVE FOR INSERT
  WITH CHECK (
    "actorUserId" = public.app_rls_actor_id()
    AND (public.app_rls_is_super_admin() OR ("visibleToUser" AND EXISTS (
      SELECT 1 FROM public."AccountDeletionRequest" AS r
      WHERE r."id" = "AccountDeletionRequestActivity"."requestId"
        AND r."userId" = public.app_rls_actor_id()
    )))
  );
CREATE POLICY "rls_boundary_update" ON public."AccountDeletionRequestActivity" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin()) WITH CHECK (public.app_rls_is_super_admin());
CREATE POLICY "rls_boundary_delete" ON public."AccountDeletionRequestActivity" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."SupportTicket" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_is_super_admin() OR "ownerUserId" = public.app_rls_actor_id());
CREATE POLICY "rls_boundary_insert" ON public."SupportTicket" AS RESTRICTIVE FOR INSERT
  WITH CHECK ("ownerUserId" = public.app_rls_actor_id());
CREATE POLICY "rls_boundary_update" ON public."SupportTicket" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin() OR "ownerUserId" = public.app_rls_actor_id())
  WITH CHECK (public.app_rls_is_super_admin() OR (
    "ownerUserId" = public.app_rls_actor_id()
    AND "status" IN ('NEW', 'IN_PROGRESS') AND "closedAt" IS NULL
  ));
CREATE POLICY "rls_boundary_delete" ON public."SupportTicket" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."SupportTicketMessage" AS RESTRICTIVE FOR SELECT
  USING (
    public.app_rls_is_super_admin()
    OR EXISTS (
      SELECT 1 FROM public."SupportTicket" AS t
      WHERE t."id" = "SupportTicketMessage"."ticketId"
        AND t."ownerUserId" = public.app_rls_actor_id()
    )
  );
CREATE POLICY "rls_boundary_insert" ON public."SupportTicketMessage" AS RESTRICTIVE FOR INSERT
  WITH CHECK (
    "authorUserId" = public.app_rls_actor_id()
    AND EXISTS (
      SELECT 1 FROM public."SupportTicket" AS t
      WHERE t."id" = "SupportTicketMessage"."ticketId"
        AND (t."ownerUserId" = public.app_rls_actor_id() OR public.app_rls_is_super_admin())
    )
  );
CREATE POLICY "rls_boundary_update" ON public."SupportTicketMessage" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin()) WITH CHECK (public.app_rls_is_super_admin());
CREATE POLICY "rls_boundary_delete" ON public."SupportTicketMessage" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."SupportTicketActivity" AS RESTRICTIVE FOR SELECT
  USING (
    public.app_rls_is_super_admin()
    OR ("visibleToUser" AND EXISTS (
      SELECT 1 FROM public."SupportTicket" AS t
      WHERE t."id" = "SupportTicketActivity"."ticketId"
        AND t."ownerUserId" = public.app_rls_actor_id()
    ))
  );
CREATE POLICY "rls_boundary_insert" ON public."SupportTicketActivity" AS RESTRICTIVE FOR INSERT
  WITH CHECK (
    "actorUserId" = public.app_rls_actor_id()
    AND (public.app_rls_is_super_admin() OR ("visibleToUser" AND EXISTS (
      SELECT 1 FROM public."SupportTicket" AS t
      WHERE t."id" = "SupportTicketActivity"."ticketId"
        AND t."ownerUserId" = public.app_rls_actor_id()
    )))
  );
CREATE POLICY "rls_boundary_update" ON public."SupportTicketActivity" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin()) WITH CHECK (public.app_rls_is_super_admin());
CREATE POLICY "rls_boundary_delete" ON public."SupportTicketActivity" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_boundary_select" ON public."Notification" AS RESTRICTIVE FOR SELECT
  USING ("recipientUserId" = public.app_rls_actor_id());
CREATE POLICY "rls_boundary_insert" ON public."Notification" AS RESTRICTIVE FOR INSERT
  WITH CHECK (
    "actorUserId" = public.app_rls_actor_id()
    AND (
      ("recipientAudience" = 'USER' AND public.app_rls_is_super_admin())
      OR ("recipientAudience" = 'SUPER_ADMIN'
        AND current_setting('app.notification_writer', true) = 'true'
        AND current_user <> session_user)
    )
  );
CREATE POLICY "rls_boundary_update" ON public."Notification" AS RESTRICTIVE FOR UPDATE
  USING ("recipientUserId" = public.app_rls_actor_id())
  WITH CHECK ("recipientUserId" = public.app_rls_actor_id());
CREATE POLICY "rls_boundary_delete" ON public."Notification" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

-- Restrict content readers to published global content or their active tenant;
-- editorial roles are verified against User, never trusted from a GUC string.
CREATE POLICY "rls_boundary_select" ON public."Content" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_read_content("tenantId", "status"::text));
CREATE POLICY "rls_boundary_insert" ON public."Content" AS RESTRICTIVE FOR INSERT
  WITH CHECK (
    public.app_rls_is_content_editor()
    OR ("tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin("tenantId"))
  );
CREATE POLICY "rls_boundary_update" ON public."Content" AS RESTRICTIVE FOR UPDATE
  USING (
    public.app_rls_is_content_reviewer()
    OR ("tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin("tenantId"))
  )
  WITH CHECK (
    public.app_rls_is_content_editor()
    OR ("tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin("tenantId"))
  );
CREATE POLICY "rls_boundary_delete" ON public."Content" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_content_editor()
    OR ("tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin("tenantId")));

CREATE POLICY "rls_boundary_select" ON public."ExerciseTemplate" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_read_content("tenantId", "status"::text));
CREATE POLICY "rls_boundary_insert" ON public."ExerciseTemplate" AS RESTRICTIVE FOR INSERT
  WITH CHECK (public.app_rls_is_content_editor()
    OR ("tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin("tenantId")));
CREATE POLICY "rls_boundary_update" ON public."ExerciseTemplate" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_content_reviewer()
    OR ("tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin("tenantId")))
  WITH CHECK (public.app_rls_is_content_editor()
    OR ("tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin("tenantId")));
CREATE POLICY "rls_boundary_delete" ON public."ExerciseTemplate" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_content_editor()
    OR ("tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin("tenantId")));

CREATE POLICY "rls_boundary_select" ON public."Assessment" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_read_content("tenantId", "status"::text));
CREATE POLICY "rls_boundary_insert" ON public."Assessment" AS RESTRICTIVE FOR INSERT
  WITH CHECK (public.app_rls_is_content_editor()
    OR ("tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin("tenantId")));
CREATE POLICY "rls_boundary_update" ON public."Assessment" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_content_reviewer()
    OR ("tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin("tenantId")))
  WITH CHECK (public.app_rls_is_content_editor()
    OR ("tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin("tenantId")));
CREATE POLICY "rls_boundary_delete" ON public."Assessment" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_content_editor()
    OR ("tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin("tenantId")));

CREATE POLICY "rls_boundary_select" ON public."ContentVersion" AS RESTRICTIVE FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public."Content" AS c
    WHERE c."id" = "ContentVersion"."contentId"
      AND public.app_rls_can_read_content(c."tenantId", c."status"::text)
  ));
CREATE POLICY "rls_boundary_insert" ON public."ContentVersion" AS RESTRICTIVE FOR INSERT
  WITH CHECK (EXISTS (
    SELECT 1 FROM public."Content" AS c
    WHERE c."id" = "ContentVersion"."contentId"
      AND (public.app_rls_is_content_editor()
        OR (c."tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin(c."tenantId")))
  ));
CREATE POLICY "rls_boundary_update" ON public."ContentVersion" AS RESTRICTIVE FOR UPDATE
  USING (EXISTS (
    SELECT 1 FROM public."Content" AS c
    WHERE c."id" = "ContentVersion"."contentId"
      AND (public.app_rls_is_content_reviewer()
        OR (c."tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin(c."tenantId")))
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public."Content" AS c
    WHERE c."id" = "ContentVersion"."contentId"
      AND (public.app_rls_is_content_editor()
        OR (c."tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin(c."tenantId")))
  ));
CREATE POLICY "rls_boundary_delete" ON public."ContentVersion" AS RESTRICTIVE FOR DELETE
  USING (EXISTS (SELECT 1 FROM public."Content" AS c
    WHERE c."id" = "ContentVersion"."contentId"
      AND (public.app_rls_is_content_editor()
        OR (c."tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin(c."tenantId")))));

CREATE POLICY "rls_boundary_select" ON public."Question" AS RESTRICTIVE FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public."Content" AS c
    WHERE c."id" = "Question"."contentId"
      AND public.app_rls_can_read_content(c."tenantId", c."status"::text)
  ));
CREATE POLICY "rls_boundary_insert" ON public."Question" AS RESTRICTIVE FOR INSERT
  WITH CHECK (EXISTS (
    SELECT 1 FROM public."Content" AS c
    WHERE c."id" = "Question"."contentId"
      AND (public.app_rls_is_content_editor()
        OR (c."tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin(c."tenantId")))
  ));
CREATE POLICY "rls_boundary_update" ON public."Question" AS RESTRICTIVE FOR UPDATE
  USING (EXISTS (
    SELECT 1 FROM public."Content" AS c
    WHERE c."id" = "Question"."contentId"
      AND (public.app_rls_is_content_reviewer()
        OR (c."tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin(c."tenantId")))
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public."Content" AS c
    WHERE c."id" = "Question"."contentId"
      AND (public.app_rls_is_content_editor()
        OR (c."tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin(c."tenantId")))
  ));
CREATE POLICY "rls_boundary_delete" ON public."Question" AS RESTRICTIVE FOR DELETE
  USING (EXISTS (SELECT 1 FROM public."Content" AS c WHERE c."id" = "Question"."contentId"
    AND (public.app_rls_is_content_editor()
      OR (c."tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin(c."tenantId")))));

CREATE POLICY "rls_boundary_select" ON public."QuestionVersion" AS RESTRICTIVE FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public."Question" AS q
    JOIN public."Content" AS c ON c."id" = q."contentId"
    WHERE q."id" = "QuestionVersion"."questionId"
      AND public.app_rls_can_read_content(c."tenantId", c."status"::text)
  ));
CREATE POLICY "rls_boundary_insert" ON public."QuestionVersion" AS RESTRICTIVE FOR INSERT
  WITH CHECK (EXISTS (
    SELECT 1 FROM public."Question" AS q JOIN public."Content" AS c ON c."id" = q."contentId"
    WHERE q."id" = "QuestionVersion"."questionId"
      AND (public.app_rls_is_content_editor()
        OR (c."tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin(c."tenantId")))
  ));
CREATE POLICY "rls_boundary_update" ON public."QuestionVersion" AS RESTRICTIVE FOR UPDATE
  USING (EXISTS (
    SELECT 1 FROM public."Question" AS q
    JOIN public."Content" AS c ON c."id" = q."contentId"
    WHERE q."id" = "QuestionVersion"."questionId"
      AND (public.app_rls_is_content_reviewer()
        OR (c."tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin(c."tenantId")))
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public."Question" AS q
    JOIN public."Content" AS c ON c."id" = q."contentId"
    WHERE q."id" = "QuestionVersion"."questionId"
      AND (public.app_rls_is_content_editor()
        OR (c."tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin(c."tenantId")))
  ));
CREATE POLICY "rls_boundary_delete" ON public."QuestionVersion" AS RESTRICTIVE FOR DELETE
  USING (EXISTS (SELECT 1 FROM public."Question" AS q
    JOIN public."Content" AS c ON c."id" = q."contentId"
    WHERE q."id" = "QuestionVersion"."questionId"
      AND (public.app_rls_is_content_editor()
        OR (c."tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin(c."tenantId")))));

CREATE POLICY "rls_boundary_select" ON public."ContentSkill" AS RESTRICTIVE FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public."Content" AS c
    WHERE c."id" = "ContentSkill"."contentId"
      AND public.app_rls_can_read_content(c."tenantId", c."status"::text)
  ));
CREATE POLICY "rls_boundary_insert" ON public."ContentSkill" AS RESTRICTIVE FOR INSERT
  WITH CHECK (public.app_rls_is_content_editor());
CREATE POLICY "rls_boundary_update" ON public."ContentSkill" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_content_reviewer())
  WITH CHECK (public.app_rls_is_content_editor());
CREATE POLICY "rls_boundary_delete" ON public."ContentSkill" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_content_editor());

CREATE POLICY "rls_boundary_select" ON public."ExerciseTemplateVersion" AS RESTRICTIVE FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public."ExerciseTemplate" AS t
    WHERE t."id" = "ExerciseTemplateVersion"."templateId"
      AND public.app_rls_can_read_content(t."tenantId", t."status"::text)
  ));
CREATE POLICY "rls_boundary_insert" ON public."ExerciseTemplateVersion" AS RESTRICTIVE FOR INSERT
  WITH CHECK (EXISTS (
    SELECT 1 FROM public."ExerciseTemplate" AS t
    WHERE t."id" = "ExerciseTemplateVersion"."templateId"
      AND (public.app_rls_is_content_editor()
        OR (t."tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin(t."tenantId")))
  ));
CREATE POLICY "rls_boundary_update" ON public."ExerciseTemplateVersion" AS RESTRICTIVE FOR UPDATE
  USING (EXISTS (
    SELECT 1 FROM public."ExerciseTemplate" AS t
    WHERE t."id" = "ExerciseTemplateVersion"."templateId"
      AND (public.app_rls_is_content_reviewer()
        OR (t."tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin(t."tenantId")))
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public."ExerciseTemplate" AS t
    WHERE t."id" = "ExerciseTemplateVersion"."templateId"
      AND (public.app_rls_is_content_editor()
        OR (t."tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin(t."tenantId")))
  ));
CREATE POLICY "rls_boundary_delete" ON public."ExerciseTemplateVersion" AS RESTRICTIVE FOR DELETE
  USING (EXISTS (SELECT 1 FROM public."ExerciseTemplate" AS t
    WHERE t."id" = "ExerciseTemplateVersion"."templateId"
      AND (public.app_rls_is_content_editor()
        OR (t."tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin(t."tenantId")))));

CREATE POLICY "rls_boundary_select" ON public."ExerciseTemplateVersionContent" AS RESTRICTIVE FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public."ExerciseTemplateVersion" AS v
      JOIN public."ExerciseTemplate" AS t ON t."id" = v."templateId"
      WHERE v."id" = "ExerciseTemplateVersionContent"."templateVersionId"
        AND public.app_rls_can_read_content(t."tenantId", t."status"::text)
    )
    AND EXISTS (
      SELECT 1 FROM public."ContentVersion" AS v
      JOIN public."Content" AS c ON c."id" = v."contentId"
      WHERE v."id" = "ExerciseTemplateVersionContent"."contentVersionId"
        AND public.app_rls_can_read_content(c."tenantId", c."status"::text)
    )
  );
CREATE POLICY "rls_boundary_insert" ON public."ExerciseTemplateVersionContent" AS RESTRICTIVE FOR INSERT
  WITH CHECK (public.app_rls_is_content_editor());
CREATE POLICY "rls_boundary_update" ON public."ExerciseTemplateVersionContent" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_content_reviewer())
  WITH CHECK (public.app_rls_is_content_editor());
CREATE POLICY "rls_boundary_delete" ON public."ExerciseTemplateVersionContent" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_content_editor());

CREATE POLICY "rls_boundary_select" ON public."ExerciseTemplateVersionQuestion" AS RESTRICTIVE FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public."ExerciseTemplateVersion" AS v
      JOIN public."ExerciseTemplate" AS t ON t."id" = v."templateId"
      WHERE v."id" = "ExerciseTemplateVersionQuestion"."templateVersionId"
        AND public.app_rls_can_read_content(t."tenantId", t."status"::text)
    )
    AND EXISTS (
      SELECT 1 FROM public."QuestionVersion" AS v
      JOIN public."Question" AS q ON q."id" = v."questionId"
      JOIN public."Content" AS c ON c."id" = q."contentId"
      WHERE v."id" = "ExerciseTemplateVersionQuestion"."questionVersionId"
        AND public.app_rls_can_read_content(c."tenantId", c."status"::text)
    )
  );
CREATE POLICY "rls_boundary_insert" ON public."ExerciseTemplateVersionQuestion" AS RESTRICTIVE FOR INSERT
  WITH CHECK (public.app_rls_is_content_editor());
CREATE POLICY "rls_boundary_update" ON public."ExerciseTemplateVersionQuestion" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_content_reviewer())
  WITH CHECK (public.app_rls_is_content_editor());
CREATE POLICY "rls_boundary_delete" ON public."ExerciseTemplateVersionQuestion" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_content_editor());

CREATE POLICY "rls_boundary_select" ON public."LearningPath" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_is_content_reviewer()
    OR "tenantId" IS NOT NULL AND public.app_rls_is_active_tenant_member("tenantId")
    OR ("tenantId" IS NULL AND "status"::text = 'PUBLISHED' AND public.app_rls_actor_is_active()));
CREATE POLICY "rls_boundary_insert" ON public."LearningPath" AS RESTRICTIVE FOR INSERT
  WITH CHECK (public.app_rls_is_content_editor()
    OR ("tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin("tenantId")));
CREATE POLICY "rls_boundary_update" ON public."LearningPath" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_content_reviewer()
    OR ("tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin("tenantId")))
  WITH CHECK (public.app_rls_is_content_editor()
    OR ("tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin("tenantId")));
CREATE POLICY "rls_boundary_delete" ON public."LearningPath" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_content_editor()
    OR ("tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin("tenantId")));

CREATE POLICY "rls_boundary_select" ON public."LearningUnit" AS RESTRICTIVE FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public."LearningPath" AS p
    WHERE p."id" = "LearningUnit"."pathId"
      AND (public.app_rls_is_content_reviewer()
        OR (p."tenantId" IS NOT NULL AND public.app_rls_is_active_tenant_member(p."tenantId"))
        OR (p."tenantId" IS NULL AND p."status"::text = 'PUBLISHED'
          AND public.app_rls_actor_is_active()))
  ));
CREATE POLICY "rls_boundary_insert" ON public."LearningUnit" AS RESTRICTIVE FOR INSERT
  WITH CHECK (public.app_rls_is_content_editor());
CREATE POLICY "rls_boundary_update" ON public."LearningUnit" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_content_reviewer())
  WITH CHECK (public.app_rls_is_content_editor());
CREATE POLICY "rls_boundary_delete" ON public."LearningUnit" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_content_editor());

CREATE POLICY "rls_boundary_select" ON public."LearningStep" AS RESTRICTIVE FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public."LearningUnit" AS u
    JOIN public."LearningPath" AS p ON p."id" = u."pathId"
    WHERE u."id" = "LearningStep"."unitId"
      AND (public.app_rls_is_content_reviewer()
        OR (p."tenantId" IS NOT NULL AND public.app_rls_is_active_tenant_member(p."tenantId"))
        OR (p."tenantId" IS NULL AND p."status"::text = 'PUBLISHED'
          AND public.app_rls_actor_is_active()))
  ));
CREATE POLICY "rls_boundary_insert" ON public."LearningStep" AS RESTRICTIVE FOR INSERT
  WITH CHECK (public.app_rls_is_content_editor());
CREATE POLICY "rls_boundary_update" ON public."LearningStep" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_content_reviewer())
  WITH CHECK (public.app_rls_is_content_editor());
CREATE POLICY "rls_boundary_delete" ON public."LearningStep" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_content_editor());

-- Media and AI-generation rows were not previously protected by RLS. Media is
-- visible only through a published, readable question version; unattached media
-- remains available to its verified editor. Generation jobs stay owner/editor
-- scoped and never inherit access from a tenant GUC alone.
ALTER TABLE public."QuestionMedia" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."QuestionMedia" FORCE ROW LEVEL SECURITY;
CREATE POLICY "runtime_media_select" ON public."QuestionMedia" FOR SELECT
  USING (
    public.app_rls_is_content_reviewer()
    OR EXISTS (
      SELECT 1
      FROM public."QuestionVersionMedia" AS link
      JOIN public."QuestionVersion" AS qv ON qv."id" = link."questionVersionId"
      JOIN public."Question" AS q ON q."id" = qv."questionId"
      JOIN public."Content" AS c ON c."id" = q."contentId"
      WHERE link."mediaId" = "QuestionMedia"."id"
        AND qv."status"::text = 'PUBLISHED'
        AND q."status"::text = 'PUBLISHED'
        AND public.app_rls_can_read_content(c."tenantId", c."status"::text)
    )
  );
CREATE POLICY "runtime_media_insert" ON public."QuestionMedia" FOR INSERT
  WITH CHECK (public.app_rls_is_content_editor()
    OR ("createdById" = public.app_rls_actor_id()
      AND "tenantId" IS NOT NULL
      AND public.app_rls_is_tenant_admin("tenantId")));
CREATE POLICY "runtime_media_update" ON public."QuestionMedia" FOR UPDATE
  USING (public.app_rls_is_content_reviewer()
    OR ("createdById" = public.app_rls_actor_id()
      AND "tenantId" IS NOT NULL
      AND public.app_rls_is_tenant_admin("tenantId")))
  WITH CHECK (public.app_rls_is_content_editor()
    OR ("createdById" = public.app_rls_actor_id()
      AND "tenantId" IS NOT NULL
      AND public.app_rls_is_tenant_admin("tenantId")));
CREATE POLICY "runtime_media_delete" ON public."QuestionMedia" FOR DELETE
  USING (public.app_rls_is_content_editor()
    OR ("createdById" = public.app_rls_actor_id()
      AND "tenantId" IS NOT NULL
      AND public.app_rls_is_tenant_admin("tenantId")));

ALTER TABLE public."QuestionVersionMedia" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."QuestionVersionMedia" FORCE ROW LEVEL SECURITY;
CREATE POLICY "runtime_question_media_link_select" ON public."QuestionVersionMedia" FOR SELECT
  USING (
    public.app_rls_is_content_reviewer()
    OR EXISTS (
      SELECT 1
      FROM public."QuestionVersion" AS qv
      JOIN public."Question" AS q ON q."id" = qv."questionId"
      JOIN public."Content" AS c ON c."id" = q."contentId"
      WHERE qv."id" = "QuestionVersionMedia"."questionVersionId"
        AND qv."status"::text = 'PUBLISHED'
        AND q."status"::text = 'PUBLISHED'
        AND public.app_rls_can_read_content(c."tenantId", c."status"::text)
    )
  );
CREATE POLICY "runtime_question_media_link_insert" ON public."QuestionVersionMedia" FOR INSERT
  WITH CHECK (public.app_rls_is_content_editor());
CREATE POLICY "runtime_question_media_link_update" ON public."QuestionVersionMedia" FOR UPDATE
  USING (public.app_rls_is_content_reviewer())
  WITH CHECK (public.app_rls_is_content_editor());
CREATE POLICY "runtime_question_media_link_delete" ON public."QuestionVersionMedia" FOR DELETE
  USING (public.app_rls_is_content_editor());

ALTER TABLE public."QuestionGenerationJob" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."QuestionGenerationJob" FORCE ROW LEVEL SECURITY;
CREATE POLICY "runtime_question_job_select" ON public."QuestionGenerationJob" FOR SELECT
  USING (public.app_rls_is_content_reviewer()
    OR ("createdById" = public.app_rls_actor_id()
      AND ("tenantId" IS NULL OR "tenantId" = public.app_rls_tenant_id())));
CREATE POLICY "runtime_question_job_insert" ON public."QuestionGenerationJob" FOR INSERT
  WITH CHECK (public.app_rls_is_content_editor()
    OR ("createdById" = public.app_rls_actor_id()
      AND "tenantId" IS NOT NULL
      AND public.app_rls_is_tenant_admin("tenantId")));
CREATE POLICY "runtime_question_job_update" ON public."QuestionGenerationJob" FOR UPDATE
  USING (public.app_rls_is_content_reviewer()
    OR ("createdById" = public.app_rls_actor_id()
      AND "tenantId" IS NOT NULL
      AND public.app_rls_is_tenant_admin("tenantId")))
  WITH CHECK (public.app_rls_is_content_editor()
    OR ("createdById" = public.app_rls_actor_id()
      AND "tenantId" IS NOT NULL
      AND public.app_rls_is_tenant_admin("tenantId")));
CREATE POLICY "runtime_question_job_delete" ON public."QuestionGenerationJob" FOR DELETE
  USING (public.app_rls_is_content_editor());

-- Billing and entitlements are separate from student progress but contain
-- account/financial data. Organization access requires an active org admin;
-- personal access requires the actual owner and active personal membership.
CREATE POLICY "rls_entitlement_select" ON public."Entitlement" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_is_super_admin()
    OR public.app_rls_can_access_billing("tenantId", "userId", "scope"::text));
CREATE POLICY "rls_entitlement_insert" ON public."Entitlement" AS RESTRICTIVE FOR INSERT
  WITH CHECK (public.app_rls_is_super_admin()
    OR (current_setting('app.webhook_ingest', true) = 'iyzico'
      AND public.app_rls_can_access_billing("tenantId", "userId", "scope"::text)));
CREATE POLICY "rls_entitlement_update" ON public."Entitlement" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin()
    OR (current_setting('app.webhook_ingest', true) = 'iyzico'
      AND public.app_rls_can_access_billing("tenantId", "userId", "scope"::text)))
  WITH CHECK (public.app_rls_is_super_admin()
    OR (current_setting('app.webhook_ingest', true) = 'iyzico'
      AND public.app_rls_can_access_billing("tenantId", "userId", "scope"::text)));
CREATE POLICY "rls_entitlement_delete" ON public."Entitlement" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_entitlement_usage_select" ON public."EntitlementUsage" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_is_super_admin()
    OR public.app_rls_is_tenant_admin("tenantId")
    OR public.app_rls_can_view_student("tenantId", "userId"));
CREATE POLICY "rls_entitlement_usage_insert" ON public."EntitlementUsage" AS RESTRICTIVE FOR INSERT
  WITH CHECK ("userId" = public.app_rls_actor_id()
    AND public.app_rls_is_active_tenant_member("tenantId"));
CREATE POLICY "rls_entitlement_usage_update" ON public."EntitlementUsage" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin()) WITH CHECK (public.app_rls_is_super_admin());
CREATE POLICY "rls_entitlement_usage_delete" ON public."EntitlementUsage" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_billing_customer_select" ON public."BillingCustomer" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_can_access_billing("tenantId", "userId", "scope"::text));
CREATE POLICY "rls_billing_customer_insert" ON public."BillingCustomer" AS RESTRICTIVE FOR INSERT
  WITH CHECK (public.app_rls_can_access_billing("tenantId", "userId", "scope"::text));
CREATE POLICY "rls_billing_customer_update" ON public."BillingCustomer" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_can_access_billing("tenantId", "userId", "scope"::text))
  WITH CHECK (public.app_rls_can_access_billing("tenantId", "userId", "scope"::text));
CREATE POLICY "rls_billing_customer_delete" ON public."BillingCustomer" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_billing_checkout_select" ON public."BillingCheckout" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_is_super_admin() OR EXISTS (
    SELECT 1 FROM public."BillingCustomer" AS c WHERE c."id" = "BillingCheckout"."customerId"
      AND public.app_rls_can_access_billing("BillingCheckout"."tenantId", "BillingCheckout"."userId", c."scope"::text)
  ));
CREATE POLICY "rls_billing_checkout_insert" ON public."BillingCheckout" AS RESTRICTIVE FOR INSERT
  WITH CHECK (public.app_rls_is_super_admin() OR EXISTS (
    SELECT 1 FROM public."BillingCustomer" AS c WHERE c."id" = "BillingCheckout"."customerId"
      AND public.app_rls_can_access_billing("BillingCheckout"."tenantId", "BillingCheckout"."userId", c."scope"::text)
  ));
CREATE POLICY "rls_billing_checkout_update" ON public."BillingCheckout" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin() OR EXISTS (
    SELECT 1 FROM public."BillingCustomer" AS c WHERE c."id" = "BillingCheckout"."customerId"
      AND public.app_rls_can_access_billing("BillingCheckout"."tenantId", "BillingCheckout"."userId", c."scope"::text)
  ))
  WITH CHECK (public.app_rls_is_super_admin() OR EXISTS (
    SELECT 1 FROM public."BillingCustomer" AS c WHERE c."id" = "BillingCheckout"."customerId"
      AND public.app_rls_can_access_billing("BillingCheckout"."tenantId", "BillingCheckout"."userId", c."scope"::text)
  ));
CREATE POLICY "rls_billing_checkout_delete" ON public."BillingCheckout" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_billing_subscription_select" ON public."BillingSubscription" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_is_super_admin() OR EXISTS (
    SELECT 1 FROM public."BillingCustomer" AS c WHERE c."id" = "BillingSubscription"."customerId"
      AND public.app_rls_can_access_billing("BillingSubscription"."tenantId", "BillingSubscription"."userId", c."scope"::text)
  ));
CREATE POLICY "rls_billing_subscription_insert" ON public."BillingSubscription" AS RESTRICTIVE FOR INSERT
  WITH CHECK (public.app_rls_is_super_admin() OR EXISTS (
    SELECT 1 FROM public."BillingCustomer" AS c WHERE c."id" = "BillingSubscription"."customerId"
      AND public.app_rls_can_access_billing("BillingSubscription"."tenantId", "BillingSubscription"."userId", c."scope"::text)
  ));
CREATE POLICY "rls_billing_subscription_update" ON public."BillingSubscription" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin() OR EXISTS (
    SELECT 1 FROM public."BillingCustomer" AS c WHERE c."id" = "BillingSubscription"."customerId"
      AND public.app_rls_can_access_billing("BillingSubscription"."tenantId", "BillingSubscription"."userId", c."scope"::text)
  ))
  WITH CHECK (public.app_rls_is_super_admin() OR EXISTS (
    SELECT 1 FROM public."BillingCustomer" AS c WHERE c."id" = "BillingSubscription"."customerId"
      AND public.app_rls_can_access_billing("BillingSubscription"."tenantId", "BillingSubscription"."userId", c."scope"::text)
  ));
CREATE POLICY "rls_billing_subscription_delete" ON public."BillingSubscription" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_billing_payment_select" ON public."BillingPayment" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_is_super_admin() OR EXISTS (
    SELECT 1 FROM public."BillingCustomer" AS c WHERE c."id" = "BillingPayment"."customerId"
      AND public.app_rls_can_access_billing("BillingPayment"."tenantId", "BillingPayment"."userId", c."scope"::text)
  ));
CREATE POLICY "rls_billing_payment_insert" ON public."BillingPayment" AS RESTRICTIVE FOR INSERT
  WITH CHECK (public.app_rls_is_super_admin() OR EXISTS (
    SELECT 1 FROM public."BillingCustomer" AS c WHERE c."id" = "BillingPayment"."customerId"
      AND public.app_rls_can_access_billing("BillingPayment"."tenantId", "BillingPayment"."userId", c."scope"::text)
  ));
CREATE POLICY "rls_billing_payment_update" ON public."BillingPayment" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin() OR EXISTS (
    SELECT 1 FROM public."BillingCustomer" AS c WHERE c."id" = "BillingPayment"."customerId"
      AND public.app_rls_can_access_billing("BillingPayment"."tenantId", "BillingPayment"."userId", c."scope"::text)
  ))
  WITH CHECK (public.app_rls_is_super_admin() OR EXISTS (
    SELECT 1 FROM public."BillingCustomer" AS c WHERE c."id" = "BillingPayment"."customerId"
      AND public.app_rls_can_access_billing("BillingPayment"."tenantId", "BillingPayment"."userId", c."scope"::text)
  ));
CREATE POLICY "rls_billing_payment_delete" ON public."BillingPayment" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

CREATE POLICY "rls_billing_webhook_select" ON public."BillingWebhookEvent" AS RESTRICTIVE FOR SELECT
  USING (public.app_rls_is_super_admin()
    OR current_setting('app.webhook_ingest', true) = 'iyzico'
    OR ("userId" IS NOT NULL AND public.app_rls_can_view_user("userId"))
    OR ("tenantId" IS NOT NULL AND public.app_rls_is_tenant_admin("tenantId")));
CREATE POLICY "rls_billing_webhook_insert" ON public."BillingWebhookEvent" AS RESTRICTIVE FOR INSERT
  WITH CHECK (public.app_rls_is_super_admin()
    OR current_setting('app.webhook_ingest', true) = 'iyzico');
CREATE POLICY "rls_billing_webhook_update" ON public."BillingWebhookEvent" AS RESTRICTIVE FOR UPDATE
  USING (public.app_rls_is_super_admin()
    OR current_setting('app.webhook_ingest', true) = 'iyzico')
  WITH CHECK (public.app_rls_is_super_admin()
    OR current_setting('app.webhook_ingest', true) = 'iyzico');
CREATE POLICY "rls_billing_webhook_delete" ON public."BillingWebhookEvent" AS RESTRICTIVE FOR DELETE
  USING (public.app_rls_is_super_admin());

-- Global catalogs that are not student-owned remain readable, but writes are
-- limited to verified content editors/Super Admins.
ALTER TABLE public."AchievementDefinition" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AchievementDefinition" FORCE ROW LEVEL SECURITY;
CREATE POLICY "runtime_catalog_select" ON public."AchievementDefinition" FOR SELECT
  USING (active OR public.app_rls_is_content_reviewer());
CREATE POLICY "runtime_catalog_insert" ON public."AchievementDefinition" FOR INSERT
  WITH CHECK (public.app_rls_is_content_editor());
CREATE POLICY "runtime_catalog_update" ON public."AchievementDefinition" FOR UPDATE
  USING (public.app_rls_is_content_editor()) WITH CHECK (public.app_rls_is_content_editor());
CREATE POLICY "runtime_catalog_delete" ON public."AchievementDefinition" FOR DELETE
  USING (public.app_rls_is_super_admin());

-- No production rows are modified by this migration. The grants are conditional
-- because local/CI roles are created after migrations; the provisioning script
-- grants the same function set when the runtime role is created.
