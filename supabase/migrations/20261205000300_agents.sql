create table public.agents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  project_id uuid not null,
  owner_user_id uuid not null default auth.uid() references public.users(id),
  name text not null check (length(name) <= 120 and name ~ '[^[:space:]]'),
  description text not null check (length(description) <= 2000 and description ~ '[^[:space:]]'),
  model_provider text not null check (model_provider ~ '^[a-z][a-z0-9_-]{0,49}$'),
  model text not null check (length(model) <= 200 and model ~ '[^[:space:]]'),
  instructions text not null check (length(instructions) <= 20000 and instructions ~ '[^[:space:]]'),
  allowed_capabilities text[] not null default '{}' check (
    coalesce(array_ndims(allowed_capabilities), 1) = 1
    and array_position(allowed_capabilities, null) is null
    and allowed_capabilities <@ array['context:read', 'context:write', 'tasks:read', 'tasks:write']
    and cardinality(allowed_capabilities) =
      ('context:read' = any(allowed_capabilities))::int +
      ('context:write' = any(allowed_capabilities))::int +
      ('tasks:read' = any(allowed_capabilities))::int +
      ('tasks:write' = any(allowed_capabilities))::int
  ),
  status text not null default 'active' check (status in ('active', 'disabled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (organization_id, project_id) references public.projects(organization_id, id),
  unique (organization_id, project_id, id)
);

create index agents_org_list_idx on public.agents (organization_id, created_at desc, id desc);
create index agents_project_idx on public.agents (organization_id, project_id, created_at desc, id desc);
create index agents_owner_idx on public.agents (owner_user_id);

create function private.touch_agent() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at := statement_timestamp();
  return new;
end;
$$;
revoke all on function private.touch_agent() from public;
create trigger touch_agent before update on public.agents
for each row execute function private.touch_agent();

alter table public.agents enable row level security;
revoke all on public.agents from public, anon, authenticated;
grant select on public.agents to authenticated;
grant insert (organization_id, project_id, name, description, model_provider, model, instructions, allowed_capabilities, status)
on public.agents to authenticated;
grant update (name, description, model_provider, model, instructions, allowed_capabilities, status)
on public.agents to authenticated;

create policy agents_read on public.agents for select to authenticated
using (private.is_org_member(organization_id));

create policy agents_create on public.agents for insert to authenticated
with check (private.is_org_member(organization_id) and owner_user_id = (select auth.uid()));

create policy agents_update on public.agents for update to authenticated
using (private.is_org_member(organization_id) and
  (owner_user_id = (select auth.uid()) or private.can_manage_org(organization_id)));
