grant update (name, slug), delete on public.projects to authenticated;

create policy projects_manager_update on public.projects for update to authenticated
  using (private.can_manage_org(organization_id))
  with check (private.can_manage_org(organization_id));

create policy projects_manager_delete on public.projects for delete to authenticated
  using (private.can_manage_org(organization_id));
