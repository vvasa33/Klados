create table public.run_web_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  project_id uuid not null,
  actor_user_id uuid not null default auth.uid() references public.users(id),
  run_id uuid null,
  kind text not null check (kind in ('search', 'fetch')),
  query text null check (query is null or length(query) <= 2000),
  url text null check (url is null or length(url) <= 2000),
  created_at timestamptz not null default now(),
  foreign key (organization_id, project_id) references public.projects(organization_id, id)
);
create index run_web_events_run_idx on public.run_web_events (organization_id, project_id, run_id, created_at);
create index run_web_events_actor_idx on public.run_web_events (organization_id, actor_user_id, created_at);

alter table public.run_web_events enable row level security;
revoke all on public.run_web_events from public, anon, authenticated;
grant select on public.run_web_events to authenticated;
grant insert (organization_id, project_id, run_id, kind, query, url) on public.run_web_events to authenticated;

create policy run_web_events_read on public.run_web_events for select to authenticated
using (private.is_org_member(organization_id));
create policy run_web_events_insert on public.run_web_events for insert to authenticated
with check (
  private.is_org_member(organization_id) and
  actor_user_id = (select auth.uid()) and
  exists (
    select 1 from public.projects p
    where p.organization_id = run_web_events.organization_id and p.id = run_web_events.project_id
  )
);