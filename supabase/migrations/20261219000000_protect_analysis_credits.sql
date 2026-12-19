-- Server-owned queue bookkeeping. Clients cannot read or modify it.
create table public.video_analysis_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id text unique,
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  charged_at timestamptz,
  check (charged_at is null or closed_at is not null)
);

alter table public.video_analysis_requests enable row level security;
revoke all on table public.video_analysis_requests from public, anon, authenticated;
grant select, insert, update on table public.video_analysis_requests to service_role;

create unique index video_analysis_one_pending_per_user
  on public.video_analysis_requests (user_id)
  where closed_at is null;

-- A repeated or concurrent status check must never charge twice.
create function public.charge_video_analysis_once(
  p_request_id text,
  p_user_id uuid
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  job public.video_analysis_requests%rowtype;
begin
  select * into job
  from public.video_analysis_requests
  where request_id = p_request_id and user_id = p_user_id
  for update;

  if not found then
    return 'closed';
  end if;
  if job.charged_at is not null then
    return 'charged';
  end if;
  if job.closed_at is not null then
    return 'closed';
  end if;

  if not public.spend_credits(p_user_id, 1, 'video_analysis') then
    update public.video_analysis_requests set closed_at = now() where id = job.id;
    return 'insufficient';
  end if;

  update public.video_analysis_requests
  set charged_at = now(), closed_at = now()
  where id = job.id;

  return 'charged';
end;
$$;

revoke all on function public.charge_video_analysis_once(text, uuid)
  from public, anon, authenticated;
grant execute on function public.charge_video_analysis_once(text, uuid)
  to service_role;

-- If the upsert fails, PostgreSQL rolls back the debit as well.
create function public.save_climber_progress_with_credit(
  p_user_id uuid,
  p_active_limiter text,
  p_progress_note text,
  p_current_experiment text,
  p_next_attempt_test text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.spend_credits(p_user_id, 1, 'progress_update') then
    return false;
  end if;

  insert into public.climber_progress_state (
    user_id, active_limiter, progress_note, current_experiment,
    next_attempt_test, updated_at
  )
  values (
    p_user_id, p_active_limiter, p_progress_note, p_current_experiment,
    p_next_attempt_test, now()
  )
  on conflict (user_id) do update set
    active_limiter = excluded.active_limiter,
    progress_note = excluded.progress_note,
    current_experiment = excluded.current_experiment,
    next_attempt_test = excluded.next_attempt_test,
    updated_at = excluded.updated_at;

  return true;
end;
$$;

revoke all on function public.save_climber_progress_with_credit(uuid, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.save_climber_progress_with_credit(uuid, text, text, text, text)
  to service_role;
