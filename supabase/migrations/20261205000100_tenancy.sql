create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 120),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  created_at timestamptz not null default now()
);

create table public.users (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text check (length(display_name) <= 120),
  created_at timestamptz not null default now()
);

create function private.create_profile() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.users (id) values (new.id) on conflict do nothing;
  return new;
end;
$$;
revoke all on function private.create_profile() from public;
create trigger klados_create_profile after insert on auth.users
for each row execute function private.create_profile();
insert into public.users (id) select id from auth.users on conflict do nothing;

create table public.memberships (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'admin', 'member')),
  primary key (organization_id, user_id)
);
create index memberships_user_idx on public.memberships(user_id, organization_id);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (length(name) between 1 and 120),
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  created_at timestamptz not null default now(),
  unique (organization_id, slug),
  unique (organization_id, id)
);

alter table public.organizations enable row level security;
alter table public.users enable row level security;
alter table public.memberships enable row level security;
alter table public.projects enable row level security;

revoke all on public.organizations, public.users, public.memberships, public.projects from public, anon, authenticated;
grant select on public.organizations, public.users, public.memberships, public.projects to authenticated;

create policy memberships_self on public.memberships for select to authenticated
using (user_id = (select auth.uid()));

create function private.is_org_member(target uuid) returns boolean
language sql stable set search_path = ''
as $$
  select exists (
    select 1 from public.memberships
    where organization_id = target and user_id = (select auth.uid())
  );
$$;
revoke all on function private.is_org_member(uuid) from public;
grant execute on function private.is_org_member(uuid) to authenticated;

create policy organizations_member on public.organizations for select to authenticated
using (private.is_org_member(id));

create policy users_self on public.users for select to authenticated
using (id = (select auth.uid()));

create policy projects_member on public.projects for select to authenticated
using (private.is_org_member(organization_id));
