begin;

-- Additive migration: existing coaching records and foreign keys stay intact.
-- NULL metadata is valid for legacy records and quick starts.
alter table public.coaching_sessions
  add column project_name text check (char_length(project_name) between 1 and 80),
  add column gym_name text check (char_length(gym_name) between 1 and 80),
  add column project_outcome text check (project_outcome in ('sent', 'archived')),
  add constraint project_outcome_requires_end
    check (project_outcome is null or ended_at is not null);

-- Closing a project is a normal owner-authorized update with no charge.
-- The optional coaching summary is saved and charged together, at most once.
create function public.save_project_summary_with_credit(
  p_user_id uuid,
  p_session_id uuid,
  p_summary text,
  p_next_focus text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  project public.coaching_sessions%rowtype;
begin
  select * into project
    from public.coaching_sessions
    where id = p_session_id and user_id = p_user_id
    for update;

  if not found then
    return 'not_found';
  end if;
  if project.session_summary is not null and btrim(project.session_summary) <> ''
     and project.next_session_focus is not null and btrim(project.next_session_focus) <> '' then
    return 'already_saved';
  end if;
  if p_summary is null or btrim(p_summary) = ''
     or p_next_focus is null or btrim(p_next_focus) = '' then
    raise exception 'Incomplete project summary';
  end if;
  if not public.spend_credits(p_user_id, 1, 'finish_session') then
    return 'insufficient';
  end if;

  update public.coaching_sessions
    set session_summary = p_summary,
        next_session_focus = p_next_focus,
        ended_at = coalesce(ended_at, now())
    where id = project.id;

  return 'saved';
end;
$$;

revoke all on function public.save_project_summary_with_credit(uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.save_project_summary_with_credit(uuid, uuid, text, text)
  to service_role;

commit;
