create or replace function public.reserve_ingestion(project_key uuid, job_key uuid) returns boolean
language plpgsql set search_path = '' as $$
declare org uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(project_key::text, 73));
  select organization_id into org from public.projects where id = project_key;
  if org is null then return false; end if;
  with expired as (
    update public.ingestion_batches set finished = true
      where project_id = project_key and not finished and expires_at <= now() returning id
  )
  update public.ingestion_events e set batch_id = null,
    status = case when attempts >= 3 then 'failed' else 'pending' end
    from expired where e.batch_id = expired.id and e.status = 'processing';
  if exists (select 1 from public.ingestion_batches where project_id = project_key and not finished) or
    not exists (select 1 from public.ingestion_events where project_id = project_key and status = 'pending' and available_at <= now()) then
    return false;
  end if;
  insert into public.ingestion_batches(id,organization_id,project_id) values(job_key,org,project_key);
  return true;
end $$;

create function public.ready_ingestion_projects() returns table(project_id uuid)
language sql stable set search_path = '' as $$
  select e.project_id
  from public.ingestion_events e
  left join public.ingestion_batches lease on lease.id = e.batch_id
  where (e.status = 'pending' and e.available_at <= now()
    or e.status = 'processing' and e.attempts < 3 and lease.expires_at <= now())
    and not exists (
      select 1 from public.ingestion_batches b
      where b.project_id = e.project_id and not b.finished and b.expires_at > now()
    )
  group by e.project_id
  order by min(e.received_at), e.project_id
  limit 8;
$$;

revoke all on function public.ready_ingestion_projects() from public, anon, authenticated;
grant execute on function public.ready_ingestion_projects() to service_role;
