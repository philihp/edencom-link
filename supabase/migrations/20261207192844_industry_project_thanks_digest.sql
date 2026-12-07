-- The thank-you EVE mail of an industry project becomes a DIGEST
-- (docs/industry-project/design.md section 6, "Thank-you mail"; the owner's
-- rule, 2026-12-07): each mail says what the pilot delivered since the last
-- mail and everything the pilot delivered to the project, in items and in the
-- ISK that the freelance jobs paid. So a pilot can get more than one mail for
-- a project, and industry_project_thanks holds one row for each MAIL:
--
--   mail_number  1 for the first mail of the pilot for the project, then 2,
--                and so on. With the project and the pilot it is the key, so
--                two runs at one time cannot write the same mail twice.
--   lines        what the pilot had delivered at that mail, by component:
--                [{ "type_id", "units", "reward" }], counted from the first
--                delivery. The next mail is the difference to it.
--   reward       the sum of the rewards in lines (ISK); units, which was
--                there, is the sum of the units.
alter table public.industry_project_thanks
  add column mail_number integer not null default 1 check (mail_number > 0),
  add column reward      numeric not null default 0 check (reward >= 0),
  add column lines       jsonb   not null default '[]'::jsonb;

alter table public.industry_project_thanks
  drop constraint industry_project_thanks_pkey;
alter table public.industry_project_thanks
  add primary key (project_id, character_id, mail_number);

-- A row that the first form of the mail wrote has the units and no
-- components. Where the pilot's deliveries today add up to those units, the
-- components are the ones of today; the row is left as it is otherwise, and
-- the pilot's next mail then lists everything as "so far".
with delivered as (
  select b.project_id,
         pt.character_id,
         b.type_id,
         sum(case when coalesce(j.submission_multiplier, 0) > 0
                  then floor(pt.contributed / j.submission_multiplier)
                  else pt.contributed end)                               as units,
         sum(pt.contributed * coalesce(j.reward_per_contribution, 0))    as reward
  from public.industry_project_binding b
  join public.corp_freelance_job j on j.job_id = b.job_id
  join public.corp_freelance_job_participant pt on pt.job_id = b.job_id
  where pt.contributed > 0
  group by b.project_id, pt.character_id, b.type_id
),
per_pilot as (
  select project_id,
         character_id,
         sum(units)  as units,
         sum(reward) as reward,
         jsonb_agg(
           jsonb_build_object('type_id', type_id, 'units', units, 'reward', reward)
           order by units desc, type_id
         ) as lines
  from delivered
  where units > 0
  group by project_id, character_id
)
update public.industry_project_thanks t
set lines = p.lines, reward = p.reward
from per_pilot p
where p.project_id = t.project_id
  and p.character_id = t.character_id
  and p.units = t.units
  and t.lines = '[]'::jsonb;
