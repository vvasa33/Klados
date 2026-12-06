create table public.run_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  project_id uuid not null,
  run_id uuid not null,
  body text not null check (length(body) between 1 and 20000),
  created_at timestamptz not null default now(),
  foreign key (organization_id, project_id, run_id)
    references public.runs (organization_id, project_id, id) on delete cascade
);
create index run_logs_run_idx on public.run_logs (organization_id, project_id, run_id, created_at);

create function private.append_run_log(run uuid, body text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  org_id uuid;
  proj_id uuid;
begin
  if body is null or length(trim(body)) = 0 then
    raise sqlstate 'PT409' using message = 'Log body is required';
  end if;
  select organization_id, project_id into org_id, proj_id from public.runs where id = run;
  if not found then
    raise sqlstate 'P0002' using message = 'Run not found';
  end if;
  insert into public.run_logs (organization_id, project_id, run_id, body)
    values (org_id, proj_id, run, body);
end;
$$;
revoke all on function private.append_run_log(uuid, text) from public;

create function public.append_run_log(run uuid, body text) returns void
language sql security definer set search_path = ''
as $$ select private.append_run_log(run, body); $$;
revoke all on function public.append_run_log(uuid, text) from public;

alter table public.run_logs enable row level security;
revoke all on public.run_logs from public, anon, authenticated;
grant select on public.run_logs to authenticated;

create policy run_logs_read on public.run_logs for select to authenticated
using (private.is_org_member(organization_id));