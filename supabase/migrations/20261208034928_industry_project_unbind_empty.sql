-- Industry projects: a freelance job that ended with nothing delivered is
-- taken off its project (the owner's rule 2026-12-08).
--
-- A director who makes a freelance job by mistake closes it in game and makes
-- a new one. The closed job stayed linked to its need, with 0 delivered, until
-- the owner took it off by hand, one job at a time. Now
-- industry_project_autobind(), which runs after each corp-freelance-jobs pull,
-- removes the link of each job of the corporation that is not active any more
-- and has no progress. The rest of the function does not change.
--
-- The one statement after the function does the same for the links that are
-- there today, for every corporation.

-- ── industry_project_autobind ─────────────────────────────────────────────
-- Keep the links of the corporation's freelance jobs right.
--
-- First, a job that ended with nothing taken in is taken off its project: a
-- job that is not active any more and has no progress (the owner's rule
-- 2026-12-08: most often the director made it by mistake and closed it). It
-- counts nothing, so the link only filled the page. This is for a link made
-- by the function and for one made by hand. No hold is written: the function
-- links only active jobs, so the job is not linked again by itself.
--
-- Then, link the corporation's new freelance jobs to its open projects. For each
-- ACTIVE job that takes deliveries of exactly one item type, and that has no
-- link and no hold, oldest job first:
--
--   1. take the corporation's open projects that need the type, oldest first;
--   2. link the job to the first one whose need is not yet covered;
--   3. if every such need is covered, link nothing: the job stays in the
--      project page's "not linked" list for the owner to place.
--
-- A need is covered when the jobs linked to it promise its whole quantity: an
-- active job counts for its target, a job that is not active any more (it
-- finished or expired) counts only for what it took in. So a second job for
-- a type goes to the second project while the first job runs, and comes back
-- to the first project when the first job expired short.
--
-- Counts are in units of the item: a job counts submission_multiplier of
-- progress for each unit.
--
-- Service role only. It runs after each corp-freelance-jobs pull of the
-- corporation and when a project is made or opened again. The advisory lock
-- makes two runs for one corporation go one after the other, and the insert
-- skips a job that a person linked in between. Returns the links it made
-- (the links it took off are not in the count).
create or replace function public.industry_project_autobind(p_corporation_id bigint)
returns integer
language plpgsql
set search_path to 'public'
as $$
declare
  v_job     record;
  v_project uuid;
  v_rows    integer;
  v_bound   integer := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended('industry_project_autobind:' || p_corporation_id::text, 0));

  delete from industry_project_binding b
  using corp_freelance_job j
  where j.job_id = b.job_id
    and j.corporation_id = p_corporation_id
    and j.state <> 'Active'
    and j.progress_current = 0;

  for v_job in
    select j.job_id, j.item_type_ids[1] as type_id
    from corp_freelance_job j
    where j.corporation_id = p_corporation_id
      and j.state = 'Active'
      and j.method = 'DeliverItem'
      and cardinality(j.item_type_ids) = 1
      and cardinality(j.item_group_ids) = 0
      and not exists (select 1 from industry_project_binding b where b.job_id = j.job_id)
      and not exists (select 1 from industry_project_binding_hold h where h.job_id = j.job_id)
    order by j.created_at nulls last, j.job_id
  loop
    select p.id
    into v_project
    from industry_project p
    join industry_project_need n on n.project_id = p.id and n.type_id = v_job.type_id
    where p.corporation_id = p_corporation_id
      and p.status = 'open'
      and n.quantity > coalesce((
        select sum(
          case
            when bj.submission_multiplier > 0
              then floor((case when bj.state = 'Active' then bj.progress_desired else bj.progress_current end)
                         / bj.submission_multiplier)
            else (case when bj.state = 'Active' then bj.progress_desired else bj.progress_current end)
          end
        )
        from industry_project_binding b
        join corp_freelance_job bj on bj.job_id = b.job_id
        where b.project_id = p.id
          and b.type_id = n.type_id
      ), 0)
    order by p.created_at, p.id
    limit 1;

    if v_project is not null then
      insert into industry_project_binding (job_id, project_id, type_id, source)
      values (v_job.job_id, v_project, v_job.type_id, 'auto')
      on conflict (job_id) do nothing;
      get diagnostics v_rows = row_count;
      v_bound := v_bound + v_rows;
    end if;
  end loop;

  return v_bound;
end;
$$;

revoke execute on function public.industry_project_autobind(bigint) from public, anon, authenticated;
grant execute on function public.industry_project_autobind(bigint) to service_role;

delete from public.industry_project_binding b
using public.corp_freelance_job j
where j.job_id = b.job_id
  and j.state <> 'Active'
  and j.progress_current = 0;
