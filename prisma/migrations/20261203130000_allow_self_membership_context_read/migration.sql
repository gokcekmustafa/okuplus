-- Authentication must resolve the caller's available tenant contexts before
-- one tenant has been selected. The prior permissive tenant filter hid these
-- rows when app.tenant_id was empty; this policy exposes only the active
-- caller's own memberships, while the existing restrictive boundary remains.
CREATE POLICY "runtime_membership_self_context_select"
ON public."Membership"
FOR SELECT
USING (
  "userId" = public.app_rls_actor_id()
  AND public.app_rls_actor_is_active()
);
