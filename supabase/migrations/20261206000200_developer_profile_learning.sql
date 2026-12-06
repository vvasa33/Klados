create table public.developer_profile_links (
  organization_id uuid not null,
  user_id uuid not null,
  source text not null check (source in ('github', 'slack')),
  external_user text not null,
  external_team text not null,
  primary key (organization_id, user_id, source),
  unique (organization_id, source, external_team, external_user),
  foreign key (organization_id, user_id) references public.developer_profiles on delete cascade
);

create table public.developer_profile_link_requests (
  digest text primary key,
  organization_id uuid not null,
  user_id uuid not null,
  source text not null check (source in ('github', 'slack')),
  expires_at timestamptz not null default now() + interval '10 minutes',
  foreign key (organization_id, user_id) references public.developer_profiles on delete cascade,
  unique (organization_id, user_id, source)
);

create table public.developer_profile_sources (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  user_id uuid not null,
  source text not null check (source in ('klados', 'github', 'slack')),
  channels text[] not null default '{}',
  enabled_at timestamptz not null default statement_timestamp(),
  foreign key (organization_id, user_id) references public.developer_profiles on delete cascade,
  unique (organization_id, user_id, source),
  unique (organization_id, id)
);

create table public.developer_profile_jobs (
  id uuid primary key,
  source_id uuid not null references public.developer_profile_sources on delete cascade,
  expires_at timestamptz not null default now() + interval '7 minutes',
  claimed boolean not null default false,
  finished boolean not null default false,
  provider_reference text,
  acknowledged_at timestamptz,
  outcome text check (outcome in ('succeeded', 'failed', 'expired')),
  unique (id, source_id)
);

create unique index developer_profile_one_job on public.developer_profile_jobs(source_id) where not finished;

create table public.developer_profile_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  source_id uuid not null,
  project_id uuid not null,
  external_id text not null,
  occurred_at timestamptz not null,
  body text,
  link text not null,
  revision bigint not null,
  job_id uuid,
  processed boolean not null default false,
  attempts integer not null default 0,
  unique (source_id, external_id),
  unique (id, source_id),
  foreign key (job_id, source_id) references public.developer_profile_jobs(id, source_id) on delete set null (job_id),
  foreign key (organization_id, source_id) references public.developer_profile_sources (organization_id, id) on delete cascade,
  foreign key (organization_id, project_id) references public.projects (organization_id, id) on delete cascade
);

create index developer_profile_pending_events on public.developer_profile_events(source_id, occurred_at, id) where not processed;
create index developer_profile_batch_events on public.developer_profile_events(job_id) where job_id is not null;

create table public.developer_profile_suggestions (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null,
  source_id uuid not null,
  kind text not null check (kind in ('detail', 'format', 'work_area')),
  value text not null,
  quote text not null,
  unique (event_id, kind, value),
  foreign key (event_id, source_id) references public.developer_profile_events (id, source_id) on delete cascade
);

do $$
declare name text;
begin
  foreach name in array array['developer_profile_links','developer_profile_link_requests','developer_profile_sources',
    'developer_profile_jobs','developer_profile_events','developer_profile_suggestions'] loop
    execute format('alter table public.%I enable row level security', name);
    execute format('revoke all on public.%I from public, anon, authenticated', name);
  end loop;
end
$$;

grant select on public.developer_profile_link_requests to service_role;
grant select, update(provider_reference, acknowledged_at) on public.developer_profile_jobs to service_role;

alter table public.developer_profile_facts add column learned_from_at timestamptz;

create function public.developer_profile_learning(org uuid, operation text, args jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  source_arg text := args->>'source';
  channels_arg text[];
  linked_team text;
  selected record;
  result_id uuid;
  current_revision bigint;
  area_key text;
begin
  if not private.is_org_member(org) then raise insufficient_privilege; end if;

  if operation = 'status' then
    return jsonb_build_object(
      'enabled', coalesce((select jsonb_object_agg(s.source, jsonb_build_object('channels', s.channels))
        from public.developer_profile_sources s where s.organization_id = org and s.user_id = actor), '{}'::jsonb),
      'linked', coalesce((select jsonb_agg(l.source order by l.source)
        from public.developer_profile_links l where l.organization_id = org and l.user_id = actor), '[]'::jsonb),
      'slackChannels', coalesce((select jsonb_agg(jsonb_build_object('channelId', c.channel, 'projectId', c.project_id) order by c.channel)
        from public.slack_channels c where c.organization_id = org and c.active), '[]'::jsonb));
  end if;

  if operation = 'list' then
    return coalesce((select jsonb_agg(to_jsonb(item)) from (
      select n.id, n.kind, n.value, n.quote, s.source, e.link,
        e.project_id as "projectId", e.occurred_at as "occurredAt"
      from public.developer_profile_suggestions n join public.developer_profile_events e on e.id = n.event_id
      join public.developer_profile_sources s on s.id = n.source_id
      join public.developer_profiles p on p.organization_id = s.organization_id and p.user_id = s.user_id
      where s.organization_id = org and s.user_id = actor and e.revision = p.revision
      order by e.occurred_at desc, n.id limit 25
    ) item), '[]'::jsonb);
  end if;

  if operation in ('link', 'set_source') then
    insert into public.developer_profiles (organization_id, user_id) values (org, actor) on conflict do nothing;
  end if;
  select revision into current_revision from public.developer_profiles
    where organization_id = org and user_id = actor for update;

  case operation
    when 'link' then
      if source_arg not in ('slack', 'github') or args->>'digest' !~ '^[a-f0-9]{64}$' then raise check_violation; end if;
      insert into public.developer_profile_link_requests(digest, organization_id, user_id, source)
      values (args->>'digest', org, actor, source_arg)
      on conflict (organization_id, user_id, source) do update
        set digest = excluded.digest, expires_at = excluded.expires_at;
      return jsonb_build_object('started', true);
    when 'set_source' then
      if source_arg not in ('klados', 'github', 'slack') then raise check_violation; end if;
      if not (args->>'enabled')::boolean then
        delete from public.developer_profile_sources where organization_id = org and user_id = actor and source = source_arg;
        return jsonb_build_object('enabled', false);
      end if;
      select coalesce(array_agg(distinct value order by value), '{}') into channels_arg
        from jsonb_array_elements_text(coalesce(args->'channels', '[]'));
      if source_arg <> 'klados' then
        select external_team into linked_team from public.developer_profile_links
        where organization_id = org and user_id = actor and source = source_arg;
        if not found then raise insufficient_privilege using message = 'Verify the source identity first'; end if;
      end if;
      if source_arg = 'slack' then
        if cardinality(channels_arg) not between 1 and 20 or exists (
          select 1 from unnest(channels_arg) chosen
          where not exists (select 1 from public.slack_channels c where c.organization_id = org
            and c.workspace = linked_team and c.active and c.channel = chosen)
        ) then raise check_violation using message = 'Choose connected Slack channels'; end if;
      elsif cardinality(channels_arg) <> 0 then raise check_violation;
      end if;
      -- A repeated consent command is idempotent. A changed channel selection starts a new capture window.
      delete from public.developer_profile_sources where organization_id = org and user_id = actor
        and source = source_arg and channels <> channels_arg;
      insert into public.developer_profile_sources(organization_id, user_id, source, channels) values (org, actor, source_arg, channels_arg)
      on conflict (organization_id, user_id, source) do nothing;
      return jsonb_build_object('enabled', true);
    when 'review' then
      select n.*, e.project_id, e.revision, e.occurred_at into selected
      from public.developer_profile_suggestions n join public.developer_profile_events e on e.id = n.event_id
      join public.developer_profile_sources s on s.id = n.source_id
      where n.id = (args->>'suggestionId')::uuid and s.organization_id = org and s.user_id = actor;
      if not found or selected.revision <> current_revision then
        raise sqlstate 'PT409' using message = 'Profile suggestion is unavailable or stale';
      end if;
      if args->>'decision' = 'dismiss' then
        delete from public.developer_profile_suggestions where id = selected.id;
        return jsonb_build_object('dismissed', true);
      elsif args->>'decision' is distinct from 'approve' then raise check_violation;
      end if;
      area_key := case when selected.kind = 'work_area' then private.profile_phrase(selected.value) else '' end;
      insert into public.developer_profile_facts as current_fact
        (organization_id, user_id, project_id, kind, value, fact_key, learned_from_at)
      values (org, actor, case when selected.kind = 'work_area' then selected.project_id end, selected.kind, selected.value, area_key, selected.occurred_at)
      on conflict (organization_id, user_id, project_id, kind, fact_key) do update
      set value = excluded.value, learned_from_at = excluded.learned_from_at
      where current_fact.learned_from_at is null or current_fact.learned_from_at < excluded.learned_from_at
      returning id into result_id;
      if result_id is null then raise sqlstate 'PT409' using message = 'Profile suggestion is stale'; end if;
      delete from public.developer_profile_suggestions n using public.developer_profile_sources s, public.developer_profile_events e
      where n.source_id = s.id and n.event_id = e.id and s.organization_id = org and s.user_id = actor
        and n.kind = selected.kind and (n.kind <> 'work_area' or
          (e.project_id = selected.project_id and private.profile_phrase(n.value) = area_key));
      return jsonb_build_object('factId', result_id);
    else raise check_violation;
  end case;
end
$$;
revoke all on function public.developer_profile_learning(uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.developer_profile_learning(uuid,text,jsonb) to authenticated;

create function public.finish_developer_profile_link(state_digest text, provider text, external_account text, team text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare claim public.developer_profile_link_requests;
begin
  select * into claim from public.developer_profile_link_requests where digest = state_digest and source = provider and expires_at > now();
  if not found then return false; end if;
  perform 1 from public.developer_profiles where organization_id = claim.organization_id and user_id = claim.user_id for update;
  if not found then return false; end if;
  delete from public.developer_profile_link_requests where digest = state_digest and expires_at > now();
  if not found then return false; end if;
  if provider = 'slack' and not exists (select 1 from public.slack_installations where workspace = team
    and organization_id = claim.organization_id and bot_token is not null) then raise insufficient_privilege; end if;
  if exists (select 1 from public.developer_profile_links where organization_id = claim.organization_id and user_id = claim.user_id
    and source = provider and (external_user, external_team) is distinct from (external_account, team)) then
    delete from public.developer_profile_sources where organization_id = claim.organization_id and user_id = claim.user_id and source = provider;
  end if;
  insert into public.developer_profile_links(organization_id,user_id,source,external_user,external_team)
  values (claim.organization_id, claim.user_id, provider, external_account, team)
  on conflict (organization_id,user_id,source) do update
    set external_user = excluded.external_user, external_team = excluded.external_team;
  return true;
end
$$;
revoke all on function public.finish_developer_profile_link(text,text,text,text) from public, anon, authenticated;
grant execute on function public.finish_developer_profile_link(text,text,text,text) to service_role;

create function private.capture_profile_activity(org uuid, project uuid, provider text, external_key text,
  occurred timestamptz, evidence text, url text, employee uuid, external_account text, team text, channel text)
returns void language sql security definer set search_path = '' as $$
  insert into public.developer_profile_events(organization_id, source_id, project_id, external_id, occurred_at, body, link, revision)
  select org, s.id, project, external_key, occurred, left(evidence, 1500), url, p.revision
  from public.developer_profile_sources s
  join public.developer_profiles p using (organization_id, user_id)
  where s.organization_id = org and s.source = provider and occurred > s.enabled_at
    and (case when provider = 'klados' then s.user_id = employee
      else exists (select 1 from public.developer_profile_links l where l.organization_id = org
        and l.user_id = s.user_id and l.source = provider and l.external_user = external_account and l.external_team = team)
      and (provider <> 'slack' or channel = any(s.channels)) end)
  for key share of s
  on conflict (source_id, external_id) do nothing;
$$;
revoke all on function private.capture_profile_activity(uuid,uuid,text,text,timestamptz,text,text,uuid,text,text,text) from public;

create table private.developer_profile_task_submissions (
  task_id uuid primary key,
  organization_id uuid not null,
  project_id uuid not null,
  source_id uuid not null,
  occurred_at timestamptz not null,
  foreign key (organization_id, project_id, task_id) references public.tasks(organization_id, project_id, id) on delete cascade,
  foreign key (organization_id, source_id) references public.developer_profile_sources(organization_id, id) on delete cascade
);
revoke all on private.developer_profile_task_submissions from public, anon, authenticated;

create function private.capture_profile_task() returns trigger
language plpgsql security definer set search_path = '' as $$
declare submitted timestamptz;
begin
  if new.status = 'in_review' and new.assigned_user_id = auth.uid() and not exists (
    select 1 from public.task_coordination c where c.task_id = new.id and c.execution_run_id is not null
  ) then
    insert into private.developer_profile_task_submissions
    select new.id, new.organization_id, new.project_id, s.id, statement_timestamp() from public.developer_profile_sources s
    where s.organization_id = new.organization_id and s.user_id = new.assigned_user_id and s.source = 'klados'
    for key share of s
    on conflict do nothing;
  elsif new.status = 'completed' and auth.uid() is not null and new.assigned_user_id <> auth.uid() then
    select occurred_at into submitted from private.developer_profile_task_submissions where task_id = new.id;
    if found then
      perform private.capture_profile_activity(new.organization_id, new.project_id, 'klados', new.id::text,
        submitted, left(new.title, 200) || E'\n' || left(new.result, 1299), '/tasks/' || new.id::text, new.assigned_user_id, null, null, null);
      delete from private.developer_profile_task_submissions where task_id = new.id;
    end if;
  end if;
  return new;
end
$$;
revoke all on function private.capture_profile_task() from public;
create trigger developer_profile_task_activity after update of status on public.tasks
for each row when (old.status is distinct from new.status and new.status in ('in_review', 'completed'))
execute function private.capture_profile_task();

create function private.capture_profile_slack() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.capture_profile_activity(new.organization_id, new.project_id, 'slack', new.external_id,
    new.occurred_at, new.body, new.source_url, null, new.author, split_part(new.stream, '/', 1), split_part(new.stream, '/', 2));
  return new;
end
$$;
revoke all on function private.capture_profile_slack() from public;
create trigger developer_profile_slack_activity after insert on public.ingestion_events
for each row when (new.source = 'slack') execute function private.capture_profile_slack();

-- Add profile activity inside the existing service-only, signed-delivery transaction.
create or replace function public.ingest_github_delivery(
  delivery uuid, installation bigint, repository_id_arg bigint, revoked bigint[],
  record_title text, record_content text, record_source jsonb, branch text, revision text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  repo public.github_repositories;
  gh jsonb := record_source->'github';
begin
  insert into public.github_deliveries(id) values (delivery) on conflict do nothing;
  if not found then return null; end if;
  if revoked is not null then
    update public.github_repositories set active = false, run_id = null,
      run_revision = null, run_deadline = null
      where installation_id = installation and (-1 = any(revoked) or repository_id = any(revoked));
    return null;
  end if;
  select * into repo from public.github_repositories
    where installation_id = installation and repository_id = repository_id_arg and active for update;
  if not found then return null; end if;
  insert into public.context (organization_id, project_id, author_user_id, type, title, content, source)
    values (repo.organization_id, repo.project_id, repo.connected_by, 'documentation', record_title, record_content, record_source);
  if gh->>'event' = 'pull_request' and gh->>'action' = 'closed' and gh ? 'mergedAt' and gh#>>'{author,id}' is not null then
    perform private.capture_profile_activity(repo.organization_id, repo.project_id, 'github', gh->>'url',
      (gh->>'mergedAt')::timestamptz, left(record_title, 200) || E'\n' || left(record_content, 1299),
      gh->>'url', null, gh#>>'{author,id}', '', null);
  end if;
  if revision is not null then
    update public.github_repositories set desired_revision = revision, default_branch = branch where id = repo.id;
    return repo.id;
  end if;
  return null;
end
$$;

create function public.reserve_developer_profile_job(job_key uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare selected uuid;
begin
  -- An expired launch with no confirmed outcome is terminal. Never relaunch those inputs blindly.
  with expired as (
    update public.developer_profile_jobs set finished = true, outcome = 'expired' where not finished and expires_at <= now()
    returning id
  )
  update public.developer_profile_events set processed = true, body = null, job_id = null
  where job_id in (select id from expired);

  select s.id into selected from public.developer_profile_sources s
  where exists (select 1 from public.developer_profile_events e where e.source_id = s.id and not e.processed and e.job_id is null)
    and not exists (select 1 from public.developer_profile_jobs j where j.source_id = s.id and not j.finished)
  order by (select min(e.occurred_at) from public.developer_profile_events e where e.source_id = s.id and not e.processed)
  limit 1 for update of s skip locked;
  if not found then return null; end if;
  insert into public.developer_profile_jobs (id,source_id) values (job_key,selected);
  update public.developer_profile_events e set job_id = job_key, attempts = attempts + 1
  where e.id in (select id from public.developer_profile_events
    where source_id = selected and not processed and job_id is null order by occurred_at,id limit 12);
  return selected;
end
$$;

create function public.claim_developer_profile_job(job_key uuid, source_key uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  update public.developer_profile_jobs set claimed = true
    where id = job_key and source_id = source_key and not finished and not claimed and expires_at > now();
  if not found then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(jsonb_build_object('eventId',e.id, 'source',s.source,'body',e.body)
    order by e.occurred_at,e.id), '[]'::jsonb) into result
  from public.developer_profile_events e join public.developer_profile_sources s on s.id = e.source_id
  where e.job_id = job_key and s.id = source_key;
  return result;
end
$$;

create function public.finish_developer_profile_job(job_key uuid, source_key uuid, proposals jsonb, failure boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.developer_profile_sources where id = source_key for update;
  if not found then return false; end if;
  update public.developer_profile_jobs set finished = true, outcome = case when failure then 'failed' else 'succeeded' end
    where id = job_key and source_id = source_key and not finished and (claimed or failure) and expires_at > now();
  if not found then return false; end if;
  if not failure then
    insert into public.developer_profile_suggestions(event_id, source_id, kind, value, quote)
    select e.id, s.id, proposal.kind, proposal.value, proposal.quote
    from jsonb_to_recordset(proposals) as proposal("eventId" uuid, kind text, value text, quote text)
    join public.developer_profile_events e on e.id = proposal."eventId" and e.job_id = job_key
    join public.developer_profile_sources s on s.id = e.source_id and s.id = source_key
    join public.developer_profiles p on p.organization_id = s.organization_id and p.user_id = s.user_id
    where e.revision = p.revision and strpos(e.body, proposal.quote) > 0
      and (s.source = 'slack' or proposal.kind = 'work_area')
      and not exists (
        select 1 from public.developer_profile_facts f where f.organization_id = s.organization_id and f.user_id = s.user_id
        and f.kind = proposal.kind and (
          (f.kind = 'work_area' and f.project_id is not distinct from e.project_id and f.fact_key = private.profile_phrase(proposal.value))
          or (f.kind <> 'work_area' and (f.value = proposal.value or f.learned_from_at >= e.occurred_at))
        )
      )
    on conflict do nothing;
  end if;
  update public.developer_profile_events set processed = not failure or attempts >= 3,
    body = case when not failure or attempts >= 3 then null else body end, job_id = null
  where job_id = job_key;
  return true;
end
$$;

revoke all on function public.reserve_developer_profile_job(uuid), public.claim_developer_profile_job(uuid,uuid),
  public.finish_developer_profile_job(uuid,uuid,jsonb,boolean) from public, anon, authenticated;
grant execute on function public.reserve_developer_profile_job(uuid), public.claim_developer_profile_job(uuid,uuid),
  public.finish_developer_profile_job(uuid,uuid,jsonb,boolean) to service_role;
