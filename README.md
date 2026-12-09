# Forge

Forge is a personal strength-training tracker. It runs as a mobile-first PWA that you install on your phone and open with a passcode. It logs your lifts and tells you when to add weight. It also keeps your bodyweight, nutrition, and progress photos in one place. One person, one passcode, no accounts.

The whole app follows a single rule: reps first, then weight. Hit the top of the prescribed rep range on every working set, then add load the next session. The session screen, the charts, and the AI coach all speak that same language.

## Screenshots

<table>
  <tr>
    <td width="33%"><img src="docs/screenshots/home.png" alt="Home with today's session, the coach note, and the week rail" /></td>
    <td width="33%"><img src="docs/screenshots/program.png" alt="Program view with the split and expandable day prescriptions" /></td>
    <td width="33%"><img src="docs/screenshots/nutrition.png" alt="Fuel screen with nutrition targets, goal switcher, and protein-dense groceries" /></td>
  </tr>
</table>

## Features

- **Workout tracker.** An editable multi-day program with per-set logging, a rest timer, and inline "ready to add weight" hints from a pure progression engine.
- **Rounds, not weekdays.** Your plan's days run in a fixed order you can rearrange. Home shows what is next; a round is one pass through the plan, so a missed day just waits instead of being skipped.
- **Rest days.** Pick the weekdays you rest; no new workout can be started on them, and a session already underway can still be finished.
- **Musts and extras.** Each exercise on a day is a must or an extra, one tap in the program editor. Sessions mark the extras, and finishing only asks "are you sure?" when a must is unfinished.
- **Muscle tags.** Each exercise has a primary muscle and any number of secondary ones, editable in the program editor. Picking from the built-in catalog copies its tags.
- **Catch-up day.** A round can end with a catch-up session built from what you skipped: skipped musts first, then extras, favouring the muscles furthest behind their planned sets, each with its reason. Drop or add exercises as you go, skip it for a round, or switch it off and size it per plan.
- **Smart progression.** Automatic deload rounds (every fourth round), plateau detection with break strategies, and reps-first to weight increment suggestions (compound +2.5 to 5 kg, isolation +1 to 2.5 kg).
- **AI coach.** A streaming chat coach grounded in your actual logged training. It works with Anthropic, OpenRouter, Google Gemini, OpenAI, or any OpenAI-compatible gateway, set up in-app or through env. If no provider is configured, the coach just stays off.
- **Proactive coach note.** A glanceable home-screen note that flags plateaus and lifts ready for more load. It costs no model call, since it reads the progression flags directly, until you tap through to chat.
- **Bodyweight tracker.** A weigh-in log with weekly averages and a trend chart.
- **Nutrition.** Daily calorie and protein targets computed from your bodyweight, activity, and goal, plus on-demand AI grocery lists and meal ideas that hit those targets.
- **Progress photos.** A private photo gallery kept on your own device or server.
- **English and German.** Full i18n with a cookie-based locale that auto-detects from your browser. AI replies follow the UI language too.
- **PWA.** Installable, dark by default, with an offline-aware shell, built for one-handed use at the gym.

## Tech stack

- **Next.js 16** (App Router, Turbopack) and **React 19**
- **Drizzle ORM** on **libsql / Turso** (SQLite)
- **Tailwind CSS v4** with shadcn-style components and `lucide-react` icons
- **TypeScript**, with **Vitest** covering the pure logic modules
- Provider SDKs: `@anthropic-ai/sdk` plus OpenAI-compatible streaming over `fetch`

## Getting started

You need Node 20 or newer for local development.

```bash
# 1. Install dependencies
npm install

# 2. Configure environment
cp .env.example .env.local
#    set APP_PASSCODE (the code you type to open the app)
#    optionally add ONE AI provider key (e.g. ANTHROPIC_API_KEY) to turn on the coach

# 3. Create the database schema (defaults to a local SQLite file)
npm run db:push

# 4. Seed a starter 5-day program
npm run db:seed

# 5. Run it
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) and unlock with your `APP_PASSCODE`.

### Upgrading to rounds

Forge now counts your plan in rounds instead of calendar weeks. A fresh install needs nothing extra. If you already have training history, move it over once.

Both commands below work on the database named by `TURSO_DATABASE_URL` (with `TURSO_AUTH_TOKEN` for Turso). With neither set they silently work on a local `local.db` file in the current folder, so make sure they point at your real database. In the Docker Compose setup below, the `db-tools` service sets both the database (`data/local.db`) and the app's timezone for you. Rebuild it first, since `docker compose up --build` skips it:

```bash
docker compose build db-tools
```

1. Back up the database. Stop the app first, so nothing writes while you copy:

   ```bash
   docker compose stop app
   ```

   Then copy `data/local.db` together with any `data/local.db-wal` or `data/local.db-shm` file beside it, and keep the copies together.
2. Apply the schema change, and check it before you confirm:

   ```bash
   docker compose run --rm db-tools npx drizzle-kit push --verbose --strict
   ```

   It prints the statements it is about to run and waits for your answer (it needs a terminal, which `docker compose run` provides). With a version of Forge from before the catch-up day, the only statement must be ``ALTER TABLE `workout_sessions` ADD `round_number` integer;``. With this version it offers that statement and seven more for the catch-up day: answer "No, abort" and follow "Both upgrades at once" under "Upgrading to the catch-up day" instead. If it offers anything else, answer "No, abort" and stop.
3. Deploy the new version (`docker compose up -d --build`).
4. Run the cutover once, in the app's timezone (the week boundary is local time; `db-tools` has the app's `TZ`), before you use the new version at all: no workout, no plan edit, no "Restart at round 1". It re-orders each plan's days from their old weekdays and sets the round from your calendar training week, so anything done in the new version before it would be undone or mixed up.

   ```bash
   docker compose run --rm db-tools npm run db:cutover
   ```

   Its first line names the database it works on (`Database: /app/data/local.db` in Docker Compose); check that it is the one you mean. It then lists each plan and whether its day order changed, and ends with the round it set, for example `Rotation cutover complete: round 27, …`.
5. Open the app and check that home shows that round number, not "Round 1".

Running the cutover again does nothing. If the database has already been used in rounds in a way the cutover would undo (after "Restart at round 1", or with a round counter past your training week), it refuses and changes nothing.

If you skip step 4 the app still works: it starts at round 1 with nothing done, and the deload rhythm restarts from there.

### Upgrading to the catch-up day

This version adds musts and extras, muscle tags and the catch-up day. A fresh install needs nothing extra. On a database you already train with, the new version reads new columns, so they must exist before it serves a request.

There are two paths, depending on whether your database has had the rounds upgrade. Step 2 tells you which one applies: the push offers seven statements if it has, and eight (the same seven plus ``ALTER TABLE `workout_sessions` ADD `round_number` integer;``) if it has not. Start with the steps below. If step 2 offers eight, answer "No, abort" and switch to "Both upgrades at once" below; the backup you made in step 1 serves for it.

The commands work on the database the `db-tools` service points at (`data/local.db`), as in the rounds upgrade. Rebuild it first:

```bash
docker compose build db-tools
```

1. Back up the database. Stop the app first, so nothing writes while you copy:

   ```bash
   docker compose stop app
   ```

   Then copy `data/local.db` together with any `data/local.db-wal` or `data/local.db-shm` file beside it, and keep the copies together.
2. Apply the schema change, and check it before you confirm:

   ```bash
   docker compose run --rm db-tools npx drizzle-kit push --verbose --strict
   ```

   It must offer exactly these seven statements, in any order, and nothing else:

   ```
   CREATE TABLE `catch_up_entries` (...)
   CREATE UNIQUE INDEX `catch_up_entries_session_id_exercise_id_unique` ON `catch_up_entries` (`session_id`,`exercise_id`)
   ALTER TABLE `exercises` ADD `primary_muscle` text
   ALTER TABLE `exercises` ADD `secondary_muscles` text
   ALTER TABLE `program_day_exercises` ADD `is_extra` integer
   ALTER TABLE `programs` ADD `catch_up_enabled` integer
   ALTER TABLE `programs` ADD `catch_up_size` integer
   ```

   If it offers these seven and ``ALTER TABLE `workout_sessions` ADD `round_number` integer;``, answer "No, abort" and follow "Both upgrades at once" below. If it offers anything else, in particular any `delete from`, answer "No, abort" and stop.
3. Deploy the new version (`docker compose up -d --build`). From this moment catch-up is on for the round you are in: every exercise reads as a must and none has muscle tags yet, so anything you skipped on a day already done this round counts as a skipped must. The round rail gains a catch-up card, and a round whose days are all done but which had not moved on yet now shows catch-up as next. "Skip catch-up" on home moves on without it; switching catch-up off in the program editor removes it until you have done steps 4 to 7.
4. Look at the drafted muscle tags for your own exercises. This writes nothing:

   ```bash
   docker compose run --rm db-tools npm run db:tags
   ```

   Its first line names the database it reads (`Database: /app/data/local.db` in Docker Compose); check that it is the one you mean. Then read the table. Exercises you renamed or created yourself show `no match`.
5. If a drafted tag is wrong, set the right one yourself before step 6: open the exercise in the program editor (the exercise panel) and set its muscles. The fill keeps a tag that is already set, so step 6 leaves your choice alone; an exercise with only secondary muscles set is kept too.
6. Write the tags:

   ```bash
   docker compose run --rm db-tools npm run db:tags -- --apply
   ```

7. In the program editor, tag the `no match` exercises and mark your extras. Until you mark extras, every exercise you skip shows up as a skipped must; an exercise without tags counts for no muscle.

Catch-up is on for every plan, with room for 6 exercises, until you change that in the program editor.

#### Both upgrades at once

Use this path when step 2 above offered eight statements: your database has not had the rounds upgrade, and this version does both upgrades in one push. Rebuild `db-tools` first, as above.

1. Back up the database, as in step 1 above: stop the app (`docker compose stop app`), then copy `data/local.db` together with any `-wal` or `-shm` file beside it. If you came here from step 2 above, the backup you made there is this backup.
2. Apply the schema change, and check it before you confirm:

   ```bash
   docker compose run --rm db-tools npx drizzle-kit push --verbose --strict
   ```

   It must offer exactly these eight statements, in any order, and nothing else:

   ```
   CREATE TABLE `catch_up_entries` (...)
   CREATE UNIQUE INDEX `catch_up_entries_session_id_exercise_id_unique` ON `catch_up_entries` (`session_id`,`exercise_id`)
   ALTER TABLE `exercises` ADD `primary_muscle` text
   ALTER TABLE `exercises` ADD `secondary_muscles` text
   ALTER TABLE `program_day_exercises` ADD `is_extra` integer
   ALTER TABLE `programs` ADD `catch_up_enabled` integer
   ALTER TABLE `programs` ADD `catch_up_size` integer
   ALTER TABLE `workout_sessions` ADD `round_number` integer
   ```

   If it offers anything else, in particular any `delete from`, answer "No, abort" and stop.
3. Deploy the new version (`docker compose up -d --build`).
4. Run the cutover at once, before you use the app at all: no workout, no plan edit, no "Restart at round 1". Everything said about it in step 4 of "Upgrading to rounds" holds here.

   ```bash
   docker compose run --rm db-tools npm run db:cutover
   ```

   Check that its first line names the database you mean, and that it ends with the round it set. Then open the app and check that home shows that round number, not "Round 1". What step 3 of the catch-up upgrade says about catch-up being on for the round you are in holds from here.
5. Go on with steps 4 to 7 of the catch-up upgrade above: look at the drafted tags, fix any that are wrong in the program editor, write the tags, then tag the `no match` exercises and mark your extras.

## Configuration

All configuration lives in `.env.local`. See `.env.example` for the full annotated list.

| Variable | Purpose |
| --- | --- |
| `APP_PASSCODE` | The passcode that opens the app. Changing it logs every device out. |
| `TURSO_DATABASE_URL` | Database URL. Defaults to `file:local.db` for local dev. Use a `libsql://…` URL for Turso in production. |
| `TURSO_AUTH_TOKEN` | Turso auth token, production only. |
| `ANTHROPIC_API_KEY` (or another provider key) | Turns on the AI coach. The coach auto-detects a provider in the order anthropic, openrouter, gemini, openai, custom. Pin one with `COACH_PROVIDER` or `COACH_MODEL`. |

The AI coach is optional. With no provider key it stays disabled, and you can also connect a provider from the in-app **Settings** screen. Settings values are stored in the database and take precedence over env.

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the dev server (Turbopack). |
| `npm run build` | Production build. |
| `npm run start` | Serve the production build. |
| `npm run lint` | Run ESLint. |
| `npm run test` | Run the Vitest suite (pure logic: progression, coach, nutrition, i18n). |
| `npm run db:push` | Apply the Drizzle schema to the database. |
| `npm run db:generate` | Generate a SQL migration from the schema. |
| `npm run db:seed` | Seed a starter program. |
| `npm run db:cutover` | One-time upgrade of existing training history from weeks to rounds. |
| `npm run db:tags` | Show the drafted muscle tags for your exercises; with `-- --apply`, fill in the ones not set yet. |

## Project layout

```
src/
  app/            Routes (App Router) plus route handlers for streaming AI + photos
  components/     UI: session, program, coach, nutrition, bodyweight, photos, charts
  db/             Drizzle schema + seed
  lib/            Pure logic (progression, coach, nutrition, bodyweight, i18n) + DB queries/mutations
  proxy.ts        Passcode gate + locale resolution (this Next.js renames middleware to proxy)
```

The `lib/` modules that hold the real logic (progression, coaching briefs, nutrition targets, the locale picker) are pure. No DB, no network. They carry their own Vitest coverage.

## Self-hosting with Docker

The repo ships a `Dockerfile`, a `docker-compose.yml`, and a `.dockerignore`, so you can run Forge on your own server without installing Node there. Docker builds the app and installs the dependencies inside the image. The host only needs Docker with the Compose plugin.

The database and the progress photos both live under `./data`, which is mounted into the container as a volume. Back up that one folder and you have backed up everything.

```bash
# 1. Set the passcode first. Compose reads .env before it does anything,
#    so this file has to exist before any compose command.
echo 'APP_PASSCODE=your-strong-passcode' > .env

# 2. Create the data folder for the database and photos
mkdir -p data

# 3. Initialize the database. The first run also builds the image,
#    which is where dependencies get installed inside Docker.
docker compose run --rm db-tools npm run db:push    # create the tables
docker compose run --rm db-tools npm run db:seed    # load the starter program (one time only, this wipes)

# 4. Build and start the app
docker compose up -d --build
```

The container listens on `127.0.0.1:3000`, so it is not exposed on your LAN or the internet by default. Check it with `docker compose ps` and `curl -I localhost:3000`, which should return a redirect to `/login`.

To change the passcode later, edit `.env` and run `docker compose up -d` again. To update after a code change, pull and rebuild with `docker compose up -d --build`.

### Remote access with Tailscale

[Tailscale](https://tailscale.com) gives you a private, encrypted path to the app from your own devices, with no open ports. Install it on the server, then publish the running container to your tailnet.

```bash
# Allow the serve command to run without sudo each time
sudo tailscale set --operator=$USER

# Publish localhost:3000 over HTTPS on your tailnet
tailscale serve --bg 3000
tailscale serve status        # prints the https URL to open
```

On your phone, install the Tailscale app, sign in with the same account, turn it on, then open the `https://<your-server>.ts.net/` URL it printed. The certificate is real and trusted, so the `Secure` login cookie works. Add the page to your home screen for a full-screen, app-like install.

## Deployment notes

- **Database.** For anything beyond local use, either keep the libsql file on a persistent volume (the Docker setup above does this) or point `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` at a [Turso](https://turso.tech) database.
- **Progress photos** are stored on the filesystem under `data/photos/` (gitignored). That works on a long-running server like the Docker setup here. It does not work on serverless platforms, where you should swap `src/lib/photo-storage.ts` for object storage such as S3, R2, or Blob.
- **Set a real `APP_PASSCODE`** before exposing the app. The login is not rate-limited, so a weak passcode is easy to guess.

## License

Released under the [MIT License](LICENSE).
