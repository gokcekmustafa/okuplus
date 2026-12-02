-- Keep User row access under RLS while separately constraining which columns
-- the runtime role may write. Sensitive changes go through narrowly scoped
-- SECURITY DEFINER routines that re-check the actor from the request context.

CREATE FUNCTION public.app_update_user_email(p_user_id text, p_email text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NOT public.app_rls_actor_is_active()
     OR NOT public.app_rls_can_manage_user(p_user_id) THEN
    RAISE EXCEPTION 'Not authorized to update this user email'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public."User"
  SET "email" = p_email,
      "emailVerifiedAt" = CASE
        WHEN "email" IS DISTINCT FROM p_email THEN NULL
        ELSE "emailVerifiedAt"
      END,
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE "id" = p_user_id;

  RETURN FOUND;
EXCEPTION
  WHEN unique_violation THEN
    RETURN false;
END
$function$;

CREATE FUNCTION public.app_update_user_status(
  p_user_id text,
  p_status public."UserStatus"
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NOT public.app_rls_actor_is_active()
     OR (p_user_id = public.app_rls_actor_id() AND NOT public.app_rls_is_super_admin())
     OR NOT public.app_rls_can_manage_user(p_user_id) THEN
    RAISE EXCEPTION 'Not authorized to update this user status'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public."User"
  SET "status" = p_status,
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE "id" = p_user_id;

  RETURN FOUND;
END
$function$;

CREATE FUNCTION public.app_update_user_deleted_at(
  p_user_id text,
  p_deleted_at timestamp(3)
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF p_deleted_at IS NULL THEN
    IF NOT public.app_rls_is_super_admin()
       OR p_user_id = public.app_rls_actor_id() THEN
      RAISE EXCEPTION 'Not authorized to restore this user'
        USING ERRCODE = '42501';
    END IF;
  ELSIF NOT public.app_rls_actor_is_active()
        OR p_user_id = public.app_rls_actor_id()
        OR NOT public.app_rls_can_manage_user(p_user_id) THEN
    RAISE EXCEPTION 'Not authorized to delete this user'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public."User"
  SET "deletedAt" = p_deleted_at,
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE "id" = p_user_id;

  RETURN FOUND;
END
$function$;

CREATE FUNCTION public.app_update_user_password_hash(p_user_id text, p_password_hash text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NOT public.app_rls_is_super_admin() THEN
    RAISE EXCEPTION 'Not authorized to update a user password'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public."User"
  SET "passwordHash" = p_password_hash,
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE "id" = p_user_id;

  RETURN FOUND;
END
$function$;

REVOKE ALL ON FUNCTION public.app_update_user_email(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_update_user_status(text, public."UserStatus") FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_update_user_deleted_at(text, timestamp(3)) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_update_user_password_hash(text, text) FROM PUBLIC;

-- The table-level UPDATE/INSERT grants were historically used by the CI role.
-- Remove them and grant only the fields used by ordinary profile operations.
DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'oku_app') THEN
    EXECUTE 'REVOKE UPDATE, INSERT ON TABLE public."User" FROM oku_app';
    EXECUTE 'GRANT INSERT ("email", "phone", "passwordHash", "displayName", "avatarUrl", "birthYear", "status", "createdAt", "updatedAt") ON TABLE public."User" TO oku_app';
    EXECUTE 'GRANT UPDATE ("phone", "displayName", "avatarUrl", "birthYear", "lastLoginAt", "updatedAt") ON TABLE public."User" TO oku_app';

    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_update_user_email(text, text) TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_update_user_status(text, public."UserStatus") TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_update_user_deleted_at(text, timestamp(3)) TO oku_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_update_user_password_hash(text, text) TO oku_app';

    -- Reapply the original least-privilege runtime function allowlist. This
    -- also repairs isolated databases where oku_app was provisioned after the
    -- original RLS migration ran.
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
END
$grants$;
