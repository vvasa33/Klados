create table public.organization_invitations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  email text not null check (length(email) <= 254),
  created_by uuid not null references public.users(id),
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz
);
alter table public.organization_invitations enable row level security;
revoke all on public.organization_invitations from public, anon, authenticated;

create function public.create_workspace(workspace_name text, workspace_slug text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare workspace_id uuid;
begin
  if auth.uid() is null then raise insufficient_privilege; end if;
  insert into public.organizations (name,slug) values (workspace_name,workspace_slug) returning id into workspace_id;
  insert into public.memberships values (workspace_id,auth.uid(),'owner');
  return workspace_id;
end $$;

create function public.create_workspace_project(org uuid, project_name text, project_slug text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare project_id uuid;
begin
  if not private.can_manage_org(org) then raise insufficient_privilege; end if;
  insert into public.projects (organization_id,name,slug) values (org,project_name,project_slug) returning id into project_id;
  return project_id;
end $$;

create function public.invite_workspace_member(org uuid, invite_email text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare invite_id uuid;
begin
  if not private.can_manage_org(org) then raise insufficient_privilege; end if;
  insert into public.organization_invitations (organization_id,email,created_by)
    values (org,lower(btrim(invite_email)),auth.uid()) returning id into invite_id;
  return invite_id;
end $$;

create function public.join_workspace(invite uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare org uuid;
begin
  update public.organization_invitations i set accepted_at = now()
    where i.id = invite and i.accepted_at is null and i.expires_at > now()
      and exists (select 1 from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null
        and lower(u.email) = i.email)
    returning organization_id into org;
  if org is null then raise insufficient_privilege using message = 'Invitation is expired, used or belongs to another email'; end if;
  insert into public.memberships values (org,auth.uid(),'member') on conflict do nothing;
  return org;
end $$;

create function public.workspace_members(org uuid)
returns table (user_id uuid, display_name text, role text)
language sql security definer set search_path = '' as $$
  select m.user_id,u.display_name,m.role from public.memberships m
    join public.users u on u.id = m.user_id where m.organization_id = org and private.is_org_member(org)
    order by u.display_name nulls last,m.user_id limit 200;
$$;

create function public.change_workspace_member(org uuid, member_id uuid, next_role text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if next_role not in ('member','admin','remove')
    or not exists (select 1 from public.memberships where organization_id = org and user_id = auth.uid() and role = 'owner') then
    raise insufficient_privilege;
  end if;
  if next_role = 'remove' then
    delete from public.memberships where organization_id = org and user_id = member_id and role <> 'owner';
  else
    update public.memberships set role = next_role where organization_id = org and user_id = member_id and role <> 'owner';
  end if;
  return found;
end $$;

revoke all on function public.create_workspace(text,text), public.create_workspace_project(uuid,text,text),
  public.invite_workspace_member(uuid,text), public.join_workspace(uuid), public.workspace_members(uuid),
  public.change_workspace_member(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.create_workspace(text,text), public.create_workspace_project(uuid,text,text),
  public.invite_workspace_member(uuid,text), public.join_workspace(uuid), public.workspace_members(uuid),
  public.change_workspace_member(uuid,uuid,text) to authenticated;
