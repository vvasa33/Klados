create table public.meet_connections (
  organization_id uuid not null,
  user_id uuid not null,
  google_user text not null,
  refresh_token text not null,
  primary key (organization_id, user_id),
  unique (organization_id, google_user),
  foreign key (organization_id, user_id) references public.memberships(organization_id, user_id) on delete cascade
);

create table public.meet_oauth_states (
  digest text primary key,
  organization_id uuid not null,
  user_id uuid not null,
  verifier text not null,
  expires_at timestamptz not null,
  foreign key (organization_id, user_id) references public.memberships(organization_id, user_id) on delete cascade
);

create table public.meet_calls (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  project_id uuid not null,
  initiated_by uuid not null references public.users(id),
  conference text not null,
  space text not null,
  meet_url text not null,
  consent_version integer not null default 1,
  status text not null default 'waiting' check (status in ('waiting','partial','unavailable','ready','extracting','review','failed','reconnect','deleted')),
  created_at timestamptz not null default now(),
  import_until timestamptz not null default now() + interval '24 hours',
  expires_at timestamptz,
  subscription_operation text,
  next_poll timestamptz not null default now(),
  run_id uuid unique,
  run_until timestamptz,
  execution_id text,
  claimed_at timestamptz,
  unique (organization_id, conference),
  unique (organization_id, project_id, id),
  foreign key (organization_id, project_id) references public.projects(organization_id, id)
);
create index meet_calls_project on public.meet_calls (organization_id, project_id, created_at desc);
create index meet_calls_poll on public.meet_calls (next_poll) where status in ('waiting','ready','extracting');

create table public.meet_transcript_entries (
  call_id uuid not null,
  organization_id uuid not null,
  project_id uuid not null,
  segment text not null,
  speaker text,
  speaker_user_id uuid,
  start_at timestamptz not null,
  end_at timestamptz not null,
  body text not null,
  primary key (call_id, segment),
  foreign key (organization_id, speaker_user_id) references public.memberships(organization_id, user_id) on delete set null (speaker_user_id),
  foreign key (organization_id, project_id, call_id) references public.meet_calls(organization_id, project_id, id)
);
create index meet_entries_order on public.meet_transcript_entries (call_id, start_at, segment);

create table public.meet_call_items (
  id uuid primary key default gen_random_uuid(),
  call_id uuid not null,
  organization_id uuid not null,
  project_id uuid not null,
  fingerprint text not null,
  task_id uuid,
  title text not null,
  question text,
  suggested_user_id uuid,
  evidence jsonb not null,
  unique (call_id, fingerprint),
  foreign key (organization_id, suggested_user_id) references public.memberships(organization_id, user_id) on delete set null (suggested_user_id),
  foreign key (organization_id, project_id, call_id) references public.meet_calls(organization_id, project_id, id),
  foreign key (organization_id, project_id, task_id) references public.tasks(organization_id, project_id, id)
);
create index meet_items_by_task on public.meet_call_items (task_id) where task_id is not null;

create table public.meet_event_receipts (
  event_id text primary key,
  received_at timestamptz not null default now()
);

alter table public.meet_connections enable row level security;
alter table public.meet_oauth_states enable row level security;
alter table public.meet_calls enable row level security;
alter table public.meet_transcript_entries enable row level security;
alter table public.meet_call_items enable row level security;
alter table public.meet_event_receipts enable row level security;
revoke all on public.meet_connections, public.meet_oauth_states, public.meet_calls,
  public.meet_transcript_entries, public.meet_call_items, public.meet_event_receipts from anon, authenticated;
grant select (id, organization_id, project_id, initiated_by, status, meet_url, created_at, expires_at)
  on public.meet_calls to authenticated;
grant select (call_id, segment, speaker, start_at, end_at, body) on public.meet_transcript_entries to authenticated;
grant select on public.meet_call_items to authenticated;
grant select, insert, update, delete on public.meet_connections, public.meet_oauth_states, public.meet_calls,
  public.meet_transcript_entries, public.meet_call_items, public.meet_event_receipts to service_role;

create policy meet_calls_read on public.meet_calls for select to authenticated
using (exists (select 1 from public.memberships where organization_id = meet_calls.organization_id and user_id = (select auth.uid())));
create policy meet_entries_read on public.meet_transcript_entries for select to authenticated
using (exists (select 1 from public.meet_calls where id = meet_transcript_entries.call_id
  and expires_at > now() and status <> 'deleted'));
create policy meet_items_read on public.meet_call_items for select to authenticated
using (exists (select 1 from public.meet_calls where id = meet_call_items.call_id
  and (meet_call_items.task_id is not null or (expires_at > now() and status <> 'deleted'))));

create function public.register_meet_call(org uuid, project uuid, actor uuid, conference_key text, space_key text, link text)
returns uuid language plpgsql set search_path = '' as $$
declare call_key uuid;
begin
  if not exists (select 1 from public.meet_connections where organization_id = org and user_id = actor) then
    raise insufficient_privilege;
  end if;
  insert into public.meet_calls (organization_id, project_id, initiated_by, conference, space, meet_url)
    values (org, project, actor, conference_key, space_key, link)
    on conflict (organization_id, conference) do nothing
    returning id into call_key;
  if call_key is null then
    select id into call_key from public.meet_calls
      where organization_id = org and project_id = project and conference = conference_key;
    if call_key is null then raise sqlstate 'PT409' using message = 'Conference already registered'; end if;
  end if;
  return call_key;
end;
$$;

create function public.record_meet_event(delivery text, conference_key text) returns boolean
language plpgsql set search_path = '' as $$
begin
  insert into public.meet_event_receipts (event_id) values (delivery) on conflict do nothing;
  if not found then return false; end if;
  update public.meet_calls set next_poll = now()
    where conference = conference_key and status = 'waiting' and next_poll < now() + interval '2 minutes';
  return true;
end;
$$;

create function public.reserve_meet_poll() returns setof public.meet_calls
language sql set search_path = '' as $$
  update public.meet_calls set next_poll = now() + interval '2 minutes'
  where id in (select id from public.meet_calls where next_poll <= now()
    and status in ('waiting','ready','extracting') order by next_poll for update skip locked limit 6)
  returning *;
$$;

create function public.store_meet_transcript(call_key uuid, entries jsonb, incomplete boolean) returns boolean
language plpgsql set search_path = '' as $$
declare target public.meet_calls;
begin
  select * into target from public.meet_calls where id = call_key and status = 'waiting' for update;
  if not found then return false; end if;
  insert into public.meet_transcript_entries
    (call_id, organization_id, project_id, segment, speaker, speaker_user_id, start_at, end_at, body)
    select target.id, target.organization_id, target.project_id, e.segment, e.speaker, e.speaker_user_id, e.start_at, e.end_at, e.body
    from jsonb_to_recordset(entries) as e(segment text, speaker text, speaker_user_id uuid, start_at timestamptz, end_at timestamptz, body text)
    on conflict do nothing;
  update public.meet_calls set status = case when incomplete then 'partial' else 'ready' end,
    expires_at = now() + interval '30 days', next_poll = now() where id = target.id;
  return true;
end;
$$;

create function private.insert_meet_proposal(target public.meet_calls, task_title text, task_description text,
  criteria text, assignee uuid, quotes jsonb) returns uuid
language plpgsql set search_path = '' as $$
declare task_key uuid; context_key uuid;
begin
  if assignee is not null and not exists (select 1 from public.memberships
    where organization_id = target.organization_id and user_id = assignee for key share) then
    assignee := null;
  end if;
  insert into public.tasks (organization_id, project_id, creator_user_id, assigned_user_id, title, description, acceptance_criteria)
    values (target.organization_id, target.project_id, target.initiated_by, assignee, task_title, task_description, criteria)
    returning id into task_key;
  insert into public.context (organization_id, project_id, author_user_id, type, title, content, source)
    values (target.organization_id, target.project_id, target.initiated_by, 'documentation', task_title,
      'Supporting transcript excerpts for this meeting action.',
      jsonb_build_object('meetCallId', target.id, 'intelligence', jsonb_build_object('evidence', quotes)))
    returning id into context_key;
  insert into public.task_context values (target.organization_id, target.project_id, task_key, context_key);
  return task_key;
end;
$$;
revoke all on function private.insert_meet_proposal(public.meet_calls,text,text,text,uuid,jsonb) from public, anon, authenticated;


create function public.finish_meet_extraction(call_key uuid, job_key uuid, items jsonb, failed boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
declare target public.meet_calls; item jsonb; task_key uuid;
begin
  select * into target from public.meet_calls where id = call_key and run_id = job_key and status = 'extracting'
    and claimed_at is not null and expires_at > now() for update;
  if not found then return false; end if;
  if failed or not exists (select 1 from public.memberships where organization_id = target.organization_id
    and user_id = target.initiated_by for key share) then
    update public.meet_calls set status = 'failed' where id = call_key;
    return true;
  end if;
  for item in select value from jsonb_array_elements(items) loop
    continue when exists (select 1 from public.meet_call_items where call_id = call_key and fingerprint = item->>'fingerprint');
    task_key := null;
    if item->>'description' is not null then
      task_key := private.insert_meet_proposal(target, item->>'title', item->>'description', item->>'acceptanceCriteria',
        (item->>'assignedUserId')::uuid, item->'evidence');
    end if;
    insert into public.meet_call_items (call_id, organization_id, project_id, fingerprint, task_id, title, question, suggested_user_id, evidence)
      values (call_key, target.organization_id, target.project_id, item->>'fingerprint', task_key,
        item->>'title', item->>'question', (item->>'suggestedUserId')::uuid, item->'evidence');
  end loop;
  update public.meet_calls set status = 'review' where id = call_key;
  return true;
end;
$$;

create function private.meet_reviewer(call_key uuid) returns public.meet_calls
language plpgsql security definer set search_path = '' as $$
declare target public.meet_calls;
begin
  select * into target from public.meet_calls c where c.id = call_key and exists
    (select 1 from public.memberships m where m.organization_id = c.organization_id and m.user_id = auth.uid()) for update;
  if not found then raise insufficient_privilege; end if;
  if target.initiated_by <> auth.uid() and not private.can_manage_org(target.organization_id) then raise insufficient_privilege; end if;
  return target;
end;
$$;
revoke all on function private.meet_reviewer(uuid) from public, anon, authenticated;

create function public.review_meet_call(call_key uuid, action text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare target public.meet_calls;
begin
  target := private.meet_reviewer(call_key);
  if action = 'delete' then
    update public.meet_calls set status = 'deleted', expires_at = null where id = call_key;
    delete from public.meet_transcript_entries where call_id = call_key;
    delete from public.meet_call_items where call_id = call_key and task_id is null;
  elsif action = 'process' and target.status = 'partial' and target.expires_at > now() then
    update public.meet_calls set status = 'ready', next_poll = now() where id = call_key;
  elsif action = 'retry' and target.status = 'failed' and target.expires_at > now() then
    update public.meet_calls set status = 'ready', next_poll = now() where id = call_key;
  elsif action = 'reconnect' and target.status = 'reconnect' and target.import_until > now() then
    update public.meet_calls set status = 'waiting', next_poll = now() where id = call_key;
  else
    raise sqlstate 'PT409' using message = 'Action is unavailable';
  end if;
  return true;
end;
$$;

create function public.clarify_meet_item(call_key uuid, item_key uuid, task_title text, task_description text,
  criteria text, assignee uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare target public.meet_calls; item public.meet_call_items; task_key uuid;
begin
  target := private.meet_reviewer(call_key);
  select * into item from public.meet_call_items where id = item_key and call_id = call_key for update;
  if not found or item.question is null then raise sqlstate 'PT409' using message = 'Clarification is unavailable'; end if;
  if assignee is not null and not exists (select 1 from public.memberships where organization_id = target.organization_id
    and user_id = assignee for key share) then raise insufficient_privilege; end if;
  task_key := item.task_id;
  if task_key is null then
    if target.status <> 'review' or target.expires_at <= now() or task_title is null or task_description is null or criteria is null then
      raise sqlstate 'PT409' using message = 'Task details or transcript are unavailable';
    end if;
    task_key := private.insert_meet_proposal(target, task_title, task_description, criteria, assignee, item.evidence);
  else
    update public.tasks set assigned_user_id = assignee where id = task_key and status = 'proposed';
    if not found then raise sqlstate 'PT409' using message = 'Only proposed tasks can be routed through call review'; end if;
  end if;
  update public.meet_call_items set task_id = task_key, question = null, suggested_user_id = null where id = item_key;
  return task_key;
end;
$$;

create function public.meet_eligible_members(org uuid)
returns table (user_id uuid, display_name text)
language sql security definer stable set search_path = '' as $$
  select m.user_id, u.display_name from public.memberships m join public.users u on u.id = m.user_id
    where m.organization_id = org order by m.user_id;
$$;

create function public.expire_meet_data() returns void language plpgsql set search_path = '' as $$
begin
  with expired as (
    update public.meet_calls set status = 'deleted', expires_at = null where expires_at <= now() returning id
  ), removed as (delete from public.meet_transcript_entries where call_id in (select id from expired))
  delete from public.meet_call_items where task_id is null and call_id in (select id from expired);
  update public.meet_calls set status = 'unavailable' where status = 'reconnect' and import_until <= now();
  delete from public.meet_oauth_states where expires_at <= now();
  delete from public.meet_event_receipts where received_at < now() - interval '30 days';
end;
$$;

revoke all on function public.register_meet_call(uuid,uuid,uuid,text,text,text), public.record_meet_event(text,text),
  public.reserve_meet_poll(), public.store_meet_transcript(uuid,jsonb,boolean), public.finish_meet_extraction(uuid,uuid,jsonb,boolean),
  public.meet_eligible_members(uuid), public.expire_meet_data() from public, anon, authenticated;
grant execute on function public.register_meet_call(uuid,uuid,uuid,text,text,text), public.record_meet_event(text,text),
  public.reserve_meet_poll(), public.store_meet_transcript(uuid,jsonb,boolean), public.finish_meet_extraction(uuid,uuid,jsonb,boolean),
  public.meet_eligible_members(uuid), public.expire_meet_data() to service_role;
revoke all on function public.review_meet_call(uuid,text), public.clarify_meet_item(uuid,uuid,text,text,text,uuid) from public, anon;
grant execute on function public.review_meet_call(uuid,text), public.clarify_meet_item(uuid,uuid,text,text,text,uuid) to authenticated;
