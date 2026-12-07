# Rotation, rest days and the catch-up day

Design, 2026-12-06. Status: approved by the athlete on 2026-12-06, with the
rep-range work (section 5) deferred.

Lines marked **(call)** are decisions made while writing this design, not
things the athlete asked for. They are sensible defaults and can be changed.

## Why

Forge plans training by weekday: Monday is Push, Tuesday is Lower A, and so
on. The athlete no longer trains that way. They rest until they have
recovered, which can be one day or three, and then do whatever comes next.
A plan tied to weekdays keeps telling them they are behind.

Each training day also holds more good exercises than fit in one session
(roughly two hours' worth). Some are always done; others get skipped,
unplanned, when time or energy runs out. The athlete keeps one extra day to
make up that skipped work, but today they track what was skipped in their
head.

This project makes the app carry both: it shows what is next regardless of
the calendar, and it turns the round's skipped work into a concrete
catch-up session.

## Goals

1. The app shows the next training day in a fixed order, independent of the
   weekday and of how many rest days were taken.
2. Chosen weekdays (Sunday for this athlete) are rest days on which no
   workout can be started.
3. Each exercise on a day is a "must" or an "extra". The app knows which
   prescribed exercises were not done in the current round.
4. A catch-up day ends each round. Its exercise list is worked out by the
   app from the round's leftovers, favouring skipped musts and then the
   muscles that got the least work.

## Non-goals

- The app choosing exercises from a large researched library (the
  "Dobble" idea). Parked for a later round.
- A visual redesign. New and changed screens follow the current look.
- The AI coach composing the catch-up list. Selection is rule-based and
  works with the coach switched off.
- Outside volume targets ("12 sets per muscle per week"). The yardstick is
  the athlete's own plan.
- The rep-range reset (section 5). Deferred: the athlete will reproduce it
  and report where it happens before anything is changed.
- Changes to the progression rules (reps first, then weight; consolidation;
  plateau detection).
- Reminders, notifications or calendar scheduling.

## Anti-goals

- Debt that accumulates. Leftovers never carry into the next round.
- A catch-up session that is longer than a normal session.
- The app overriding the athlete. Every suggestion can be swapped or
  dropped.
- Any risk to logged history. The live database must only gain columns and
  tables.

## Constraints

- **Live data.** There is a production database with months of history.
  Schema changes are additive only: new nullable columns, new columns with
  a default, new tables. No column drops, no NOT NULL changes, nothing that
  makes SQLite rebuild a table. `program_days.day_of_week` stays in the
  schema and is simply no longer read. Before `db:push`, back up the
  database and confirm the proposed statements are only `ADD COLUMN` and
  `CREATE TABLE`.
- **Next.js version.** `AGENTS.md` requires reading the guides in
  `node_modules/next/dist/docs/` before writing code.
- **House pattern.** Rules live in pure, unit-tested modules
  (`src/lib/progression.ts` is the model); queries and UI call them.
- **Two languages.** Every new string goes into both `en.ts` and `de.ts`.
- **One identity per exercise.** Set logs are keyed by session and
  exercise, never by prescription. This is what lets a leftover be trained
  on another day with its history intact, and it must stay true.

## Approaches considered

**Where the catch-up session lives**

1. *A real day at the end of the round, with a computed list.* Visible in
   the round, matches "the extra day I planned for that". **Chosen.**
2. *An on-demand button beside Freestyle.* Flexible, but nothing in the
   round shows that leftovers exist.
3. *Leftovers appended to an existing day.* No new concept, but it
   lengthens a session, which is the original problem.

**How the list is chosen**

1. *Rules with a per-muscle tally.* Needs muscle tags on exercises;
   produces a balanced list and can explain each pick. **Chosen.**
2. *Rules by plan order only.* No tags needed, but ignores which muscles
   are behind, which the athlete asked for from the start.
3. *The AI coach writes the list.* Rejected: the coach is optional, costs a
   model call, and cannot be unit-tested.

**The rotation** has one sensible build: days already carry `orderIndex`,
so the order exists and the weekday just stops being used. Keeping weekdays
as an optional hint was rejected because it preserves the thing the athlete
wants gone.

## Design

### 1. Rounds replace weeks

A **round** is one pass through the active plan's days in their stored
order, followed by the catch-up day.

- There is one global round counter, not one per plan, because the deload
  rhythm follows the body and not the plan (the existing code makes the same
  argument for the week counter). **(call)** Store it as a setting.
- Every session records the round it was started in. Freestyle sessions are
  stamped with the current round too, so their work counts in the round's
  tallies.
- A day is **done** for the round when a session for that day exists in
  the round and is either completed, or was started on an earlier date and
  has at least one logged set. **(call)** The second case covers a
  forgotten "finish": under weekdays that cost nothing, but in a rotation
  it would leave the day stuck as next. A session with no logged sets never
  counts.
- **Next up** is the first day in order that is not done.
- The athlete may start any other day instead; the app asks for
  confirmation as it does today. The skipped day stays next.
- The catch-up day is the last day of the round and otherwise behaves like
  any other day (section 4). It becomes next once every regular day is
  done. Like any day it can be started earlier, with confirmation; it then
  uses the leftovers of the days trained so far, and the untrained regular
  days stay next afterwards. **(call)**
- Catch-up happens at most once per round. Work skipped on days trained
  after an early catch-up is not carried anywhere.
- The round ends, and the counter goes up by one, as soon as every regular
  day is done and catch-up is settled. Catch-up is settled when its session
  is completed, when the athlete skips it, when there are no leftovers, or
  when the round is a deload round. "Skip catch-up" is offered once
  catch-up is next.
- "Start a new round" ends the round at any point and abandons whatever is
  not done. It is the only way to leave a regular day untrained.
- After a long break the round resumes where it stopped. "Start a new
  round" is always available in the round view for a clean restart.
- An unfinished session still resumes only on the date it was started, as
  today.
- Switching plans mid-round keeps the round number; the new plan's days
  simply start undone.

**Deload.** Every fourth round is a deload round, replacing every fourth
calendar week. Postponing works as today but is recorded against the round,
and is offered only until the first deload session of that round exists.
A deload round has no catch-up day.

**Cutover.** On first run after the upgrade:

- Set the round counter to the current training-week number, so the deload
  rhythm continues where it was instead of restarting. **(call)**
- Stamp this calendar week's sessions with that round, so work already done
  this week shows as done.
- If the deload was postponed for the current week, carry that over to the
  round, so a postponed deload does not come back.
- Re-sequence each plan's days by their old weekday once, so the rotation
  order matches the weekly order the athlete has now. **(call)**

Older sessions keep an empty round. Nothing reads it for them.

**Existing features that must follow.** "Reset training progress" in
settings restarts the round counter at 1 and clears the postponement, as it
restarts the week count today. Duplicating a plan copies the new fields
(must/extra flags, catch-up switch and size) along with the rest.

**What stays on the calendar.** Statistics (weekly volume, consistency
heatmap, week streak, four-week deltas; none of them is scored against
planned days, so longer rests do not read as falling behind), bodyweight weekly averages and the "last
session" card describe time and keep real dates. The "last session" card
shows the weekday the session actually happened on, not the planned one.

### 2. Home and program screens

The "today" block becomes a "next up" block and the week rail becomes a
round rail:

```
ROUND 27
PUSH                         last trained 3 days ago
7 musts · 4 extras · 2 lifts ready
[ START WORKOUT ]
[ Freestyle ]

THIS ROUND                                   1 / 5 done
 Push ✓   Legs A ·next   Pull   Legs B   Catch-up
```

- After a session is finished today, the block shows the done state and
  names what is next, without a primary start button. Starting again the
  same day stays possible from the rail, with confirmation. **(call)**
- The coach note is scoped to the next-up day instead of today's weekday.
- The session receipt's "next day" line names the next day in the round,
  with no weekday.
- Session headers and the coach brief say "Round N" where they said
  "Week N".
- In the program editor the weekday picker is removed and days can be moved
  up and down (there is no day reordering today). Plans gain a "catch-up
  day" switch and a catch-up size (section 4).

### 3. Rest days

A setting lists the weekdays on which the athlete never trains. Default:
Sunday. **(call)** It is a small chooser on the settings page rather than a
hard-coded Sunday.

On a rest day:

- Home shows a rest state that names what is next but offers no start
  button, for the plan, for catch-up and for Freestyle.
- Round-rail cards are not startable.
- The server refuses to create a new session, so a stale page cannot start
  one. Logging into a session that already exists (started before
  midnight) still works.

### 4. Musts, extras and the catch-up day

**Must or extra.** Each exercise on a day carries a flag. Existing entries
become musts; new entries default to must and are switched to extra with
one tap in the program editor. **(call)** During a session all of a day's
exercises are shown in the athlete's order with extras marked. The "you
still have sets to log" confirmation on finishing appears only when a must
is unfinished, since extras will routinely be left.

**Muscle tags.** Each exercise gets one primary muscle and any number of
secondary muscles from a fixed list **(call)**: chest, lats, upper back,
front delts, side delts, rear delts, biceps, triceps, forearms, quads,
hamstrings, glutes, calves, abs, lower back.

- The built-in catalog carries tags for every entry; picking from it copies
  them onto the exercise.
- No tag data exists yet. Writing it is part of the build: primary and
  secondary muscles for every catalog entry, plus a name map for the seed
  exercises that have no catalog twin (for example "Pull-Ups or Lat
  Pulldown", "Horizontal Cable Row").
- Existing exercises are filled in once by exact name match against that
  data, never overwriting a value. Exercises the athlete renamed or created
  will not match and show up as untagged.
- **Review gate.** Before the fill runs against the live database, the
  athlete is shown the drafted tags for the exercises in their own library
  as a readable table and approves or corrects them. **(call)** Catalog
  entries they do not use need no review; those can be corrected in the app
  when picked.
- Tags are editable in the exercise panel of the program editor. An
  exercise without tags is flagged there, and counts for no muscle until
  tagged.

**Counting work.** A logged set counts 1 for the primary muscle and 0.5 for
each secondary muscle. **(call)** This is the app's own bookkeeping rule,
not a research claim. "Planned" work for a muscle is the same sum over
every prescription in the plan, musts and extras alike, at their target
sets.

**Leftovers.** For the current round:

- Only days that are done in the round (section 1) produce leftovers. A
  day not trained at all is not turned into catch-up work; it is simply
  still next.
- An exercise is owed once for each such day that lists it, and paid once
  for each session in the round in which at least one set of it was logged.
  This handles exercises that sit on two days. What remains unpaid is a
  leftover.
  *Amended 2026-12-07:* sets logged in a catch-up session do not pay
  leftovers and do not feed the muscle tally. Catch-up settles when its
  session is completed, and the list frozen into the session must not shift
  while sets are logged in it; counting its own sets would empty the
  suggestion and complete the round underneath the open session.
- A leftover keeps the sets and rep range of the day it was skipped on.

**The suggestion.** Chosen by a pure function, in this order:

1. Skipped musts, then skipped extras. An extra is left out when its
   primary muscle has already reached its planned work for the round,
   which can only happen through off-plan work such as a Freestyle session.
2. Within each group, repeatedly take the leftover whose primary muscle has
   the lowest done-to-planned ratio this round, then count that pick as
   done before choosing the next, so the list spreads across muscles.
3. Stop at the catch-up size: a number of exercises set per plan, default
   6. **(call)**
4. Order the result compounds first, then isolations.

Each pick shows its reason ("chest: 6 of 13 planned sets").
*Amended 2026-12-07:* the reason shows the sets actually done this round.
Counting a pick as done (step 2) is for choosing the next pick only; it does
not change the numbers a later pick of the same muscle reports.

**The session.** Starting catch-up freezes the suggestion into the session,
so the list does not shift while sets are logged. In the session the
athlete can drop any exercise and add another; the picker lists the
remaining leftovers first. Sets logged here are ordinary history for their
exercise: progression, PRs and charts see them like any other session.
Coach tips are pre-generated as for a planned session.

Catch-up is enabled per plan, on by default. **(call)** Whether the current
"Arms & Shoulders" day stays alongside it is the athlete's choice in the
program editor; this project does not remove it.

### 5. Rep ranges that stay set (deferred, not part of this build)

The athlete asked to leave this out until they have reproduced the problem
and can say where it happens. The analysis below is kept for that later
work. One part is not deferred because catch-up needs it: a leftover keeps
the sets and rep range of the day it was skipped on (section 4).

Three causes of an unexpected 8–12 were found by reading the code. Which one
the athlete hits was not confirmed, so all three are fixed.

1. **Lost edits.** The sets and rep fields save only when the field loses
   focus, which some phone browsers do not trigger when a button or tab is
   tapped. Save shortly after each change as well, and on leaving the
   screen.
2. **Off-plan exercises.** An exercise trained in a session whose day does
   not list it is hard-coded to 3×8–12, in three places
   (`queries.ts` extras, `session-view.tsx` picker add,
   `exerciseSessionContextAction`).
3. **Fallbacks pick arbitrarily.** Adding an exercise to a day always
   starts at 3×8–12 even when it has a range elsewhere, and the exercise
   page reads "any" prescription with no ordering, across all plans
   including archived ones.

Fix for 2 and 3: one resolver decides the range for an exercise in a given
context, used everywhere a range is needed without a direct prescription.
Order: the session's frozen catch-up entry; the session's own day; the
exercise's first listing in the active plan, in plan order; its most
recently created listing in any other plan; finally 3×8–12. Ranges remain
per day, because one lift legitimately has different ranges on different
days (shoulder press is 4×8–10 on Push and 3×10–12 on Arms & Shoulders).

### 6. Data changes

All additive:

- sessions: the round they belong to (empty for old sessions);
- day prescriptions: must/extra flag, default must;
- exercises: primary muscle, secondary muscles (empty until tagged);
- plan days or plans: what marks the catch-up day and its size;
- a new table holding a catch-up session's frozen exercise list (exercise,
  order, sets, rep range);
- settings: current round, postponed deload round, rest weekdays, cutover
  marker.

### 7. Build order

1. Rotation: rounds, next up, round rail, deload by round, rest days,
   cutover.
2. Catch-up: must/extra, muscle tags, leftovers, suggestion, catch-up
   session.

Each stage is usable on its own and can ship separately.

### 8. Testing

Pure modules with unit tests, in the style of `progression.test.ts`:

- rotation: next up, out-of-order days, round completion, deload by round,
  postponement;
- catch-up: owed-versus-paid including exercises on two days, untrained
  days excluded, ranking, size cap, ordering, untagged exercises.

The cutover and the additive schema change are verified against a copy of
a real database backup (`local.db.bak-*`) before touching live data.

## Left to the builder

- Exact column and table names, and whether the catch-up day is a row among
  the plan's days or a property of the plan.
- Where round advancement is triggered in code, as long as the rules in
  section 1 hold.
- Layout details of the next-up block, round rail, must/extra toggle and
  muscle editor, within the current visual style.
- Wording of new strings in English and German.
