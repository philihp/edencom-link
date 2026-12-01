-- Industry projects, stage 3 (docs/industry-project/design.md section 4): the
-- freelance jobs of a corporation and who delivered what to each, as the
-- corp-freelance-jobs extract reads them from ESI. Mirrors schema.sql.

-- ── corp_freelance_job ────────────────────────────────────────────────────
-- One row per freelance job, written in place by the service role. The
-- listing columns (name, state, progress, reward, last_modified) come from
-- the corporation listing, or from the public listing when no character holds
-- the manager grant. The other columns come from the job's detail, which is
-- read again only when last_modified moved: detail_modified is the
-- last_modified the stored detail belongs to. participants_modified is the
-- same for the participant rows, and stays null while no manager token read
-- them. A row is never deleted: a job that ESI stops listing keeps its last
-- state.
create table public.corp_freelance_job (
  job_id                  uuid        primary key,
  corporation_id          bigint      not null,
  name                    text        not null,
  state                   text        not null,
  progress_current        bigint      not null default 0,
  progress_desired        bigint      not null default 0,
  reward_initial          numeric(20, 2),
  reward_remaining        numeric(20, 2),
  last_modified           timestamptz not null,
  -- From the detail. The three id lists are the DeliverItem parameters: the
  -- item types and item groups the job takes, and the offices it takes them at.
  method                  text,
  item_type_ids           bigint[]    not null default '{}',
  item_group_ids          bigint[]    not null default '{}',
  office_location_ids     bigint[]    not null default '{}',
  submission_multiplier   numeric,
  reward_per_contribution numeric(20, 2),
  participant_limit       bigint,
  acl_protected           boolean,
  creator_character_id    bigint,
  creator_name            text,
  created_at              timestamptz,
  expires_at              timestamptz,
  finished_at             timestamptz,
  detail_modified         timestamptz,
  participants_modified   timestamptz,
  observed_at             timestamptz not null default now()
);
create index corp_freelance_job_corporation_id_idx
  on public.corp_freelance_job (corporation_id, state);

alter table public.corp_freelance_job enable row level security;
-- An account reads the jobs of a corporation that one of its characters, in
-- the corporation today, can manage: the corp-freelance-jobs pull worked for
-- it (Project Manager or Director), or the corp-assets pull did (Director, the
-- altcorp proof that industry_project's write check uses). The second line is
-- what lets a project owner read the rows of the public listing before any
-- character of theirs holds the freelance grant. Everyone else reads through
-- the project page, on the service role, after the share check.
create policy "Managers read freelance jobs of own corps"
  on public.corp_freelance_job
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.corp_job_access a
      join public.registration r on r.id = a.registration_id
      where a.corporation_id = corp_freelance_job.corporation_id
        and a.job in ('corp-freelance-jobs', 'corp-assets')
        and r.user_id = (select auth.uid())
        and r.corporation_id = a.corporation_id
    )
  );

grant select on public.corp_freelance_job to authenticated;
grant all    on public.corp_freelance_job to service_role;

-- ── corp_freelance_job_participant ────────────────────────────────────────
-- Who signed up for a freelance job and how much each delivered, from the
-- corporation's participant list (manager token only: the public route gives
-- no names). contributed is in the job's progress units. A row is written
-- only when contributed or state changed, so observed_at is the pull that saw
-- the change and first_observed_at the pull that first saw the pilot. Never
-- deleted. corporation_id is the job's, copied so the policy needs no join.
create table public.corp_freelance_job_participant (
  job_id            uuid        not null references public.corp_freelance_job(job_id) on delete cascade,
  character_id      bigint      not null,
  corporation_id    bigint      not null,
  name              text        not null,
  state             text        not null,
  contributed       bigint      not null default 0,
  first_observed_at timestamptz not null default now(),
  observed_at       timestamptz not null default now(),
  primary key (job_id, character_id)
);
create index corp_freelance_job_participant_corporation_id_idx
  on public.corp_freelance_job_participant (corporation_id);

alter table public.corp_freelance_job_participant enable row level security;
create policy "Managers read freelance job participants of own corps"
  on public.corp_freelance_job_participant
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.corp_job_access a
      join public.registration r on r.id = a.registration_id
      where a.corporation_id = corp_freelance_job_participant.corporation_id
        and a.job in ('corp-freelance-jobs', 'corp-assets')
        and r.user_id = (select auth.uid())
        and r.corporation_id = a.corporation_id
    )
  );

grant select on public.corp_freelance_job_participant to authenticated;
grant all    on public.corp_freelance_job_participant to service_role;
