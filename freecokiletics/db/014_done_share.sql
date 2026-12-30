-- 014 · freeco_workouts: how much of a workout stopped early was done.
--
-- A session ended from the pause screen before its last part (or a spin ride
-- ended before its end) used to be saved as finished, with full points, after
-- one round (user test, 30 Dec 2026). It is now saved with no finished_at and
-- its share here, 0–1: the points give that share of a workout's 100 and
-- nothing else (points.js). NULL = not stopped early: a finished workout, or
-- one still running, exactly as before — no existing row changes.
--
-- No new table, so no new grants or policies: a column inherits the table's
-- (own rows to write, members to read; db/006–008).
--
-- Applied 30 Dec 2026 to the Maky project.

alter table public.freeco_workouts add column done_share numeric;

alter table public.freeco_workouts
  add constraint freeco_workouts_done_share_ok check (done_share is null or (done_share >= 0 and done_share <= 1));
