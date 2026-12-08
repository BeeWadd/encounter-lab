# Encounter Lab

Encounter Lab is a web application for Dungeon Masters to compare how changes to a Dungeons & Dragons encounter affect its simulated difficulty and duration. Configure two sides, run repeated combat trials, then compare a revised encounter against a saved baseline.

I built this project for CS 650 Software Engineering Capstone at Bellarmine University. My goal was to make encounter preparation easier to test: change a stat, add an opponent, or adjust targeting, then see how the results change within a defined combat model.

**[Live application](https://encounter-lab-fawn.vercel.app/)** · **[GitHub repository](https://github.com/BeeWadd/encounter-lab)**

Benjamin Waddell · Fall 2026

## Features

- Edit independent combatants on two sides, with up to 12 combatants total and at least one per side.
- Set names, starting HP, Armor Class, initiative modifier, attack bonus, damage dice and modifier, and attacks per turn.
- Add editable copies of the supplied Guard, Goblin, Skeleton, and Practice Opponent presets.
- Choose random living opponents or lowest-current-HP targets for each side.
- Run 100 trials with a 20-round limit per battle on the backend.
- Automatically save each successful run's inputs, results, seed, settings, and engine/rules versions in Supabase.
- Restore saved inputs and original results, or compare two runs without replacing the editor's inputs.
- Compare outcome metrics and changed inputs while keeping a selected baseline pinned.

### Screenshots

The deployed application, captured December 6, 2026. These are existing saved results, not expected values for every encounter.

![Saved-run outcome comparison](docs/images/run-comparison.jpg)

<details>
<summary>Encounter editor and saved-run controls</summary>

![Encounter editor with custom stats, presets, targeting, and saved-run controls](docs/images/encounter-editor.jpg)

</details>

## Try the workflow

1. Open the application. It starts with one Adventurer and one Practice Opponent. Keep these inputs or add custom/preset combatants.
2. Choose targeting for each side and select **Run Simulation**. A successful request displays results and a saved run ID.
3. Change one input, such as the Adventurer's starting HP from 12 to 15, and run again. The first run stays selected as the baseline; the new run becomes the comparison.
4. Inspect outcome differences and the changed-input table. Changes are comparison minus baseline; `pp` means percentage points.
5. Refresh the page, select a recent run or enter its full ID, and select **Load Saved Run** to restore its inputs and stored results. Rerunning creates a separate saved run.

History lists the latest 50 runs. The baseline and comparison selectors load runs for comparison only; **Load Saved Run** also restores the editor. Selections reset on page reload. To preserve combatant identities across revisions, edit the current encounter or restore its saved run before making changes.

## Combat model and results

The engine implements an attacks-only subset of the 2014 fifth-edition rules using SRD 5.1:

- Roll initiative once per combatant per battle and retain that order. Initiative ties use seeded random tie-breakers.
- Select a living opponent for each attack. Lowest-HP targeting breaks equal-HP ties randomly.
- A natural 1 misses. A natural 20 hits and doubles the damage dice, applying the flat modifier once. Other attacks hit when the total meets or exceeds AC.
- Repeat one attack definition for the configured attacks per turn. Damage cannot fall below zero.
- At zero HP, a combatant stops acting and cannot be targeted for the rest of the battle. A side wins when all opponents are knocked out.
- If both sides still have a living combatant after 20 rounds, the trial is unresolved. A winning attack during round 20 still counts as a win.

All living combatants can attack their selected targets. The model excludes positioning, movement, range, terrain, cover, opportunity attacks, spellcasting, healing, death saves, advantage/disadvantage, special abilities, and damage-type resistances, vulnerabilities, or immunities. A knockout means removal from the simulated battle, not permanent character death.

| Measure | Meaning |
| --- | --- |
| Win chance by side | Wins divided by all 100 trials. The percentages can total less than 100% when trials are unresolved. |
| Average completed rounds | Average rounds among battles with a winner, including the round containing the winning attack. |
| Chance of at least one knockout by side | Percentage of completed battles in which that side loses at least one combatant. |
| Average remaining total HP by side | Average of that side's total ending HP across completed battles, including zero HP for a defeated side. |

Unresolved trials are excluded from rounds, knockout, and remaining-HP metrics. Those metrics are unavailable when no battles finish; older saved runs may also lack metrics added later.

Each new run gets a fresh seed, so unchanged inputs can produce different estimates. The same inputs, order, seed, settings, and engine version reproduce the batch internally. Loading a run returns stored results without rerunning combat; the interface has no seed-entry or replay control. With 100 trials, small differences can reflect random variation. Results describe this model rather than predict a particular table's play.

## Architecture

The application uses Next.js 16.4.6, React 19.3, TypeScript, and Tailwind CSS. Server components and route handlers run alongside the client interface in one Next.js application. Supabase provides PostgreSQL storage, Vercel hosts the application, `seedrandom` supplies deterministic random sequences, and Vitest tests the combat engine.

```mermaid
flowchart LR
    Profiles[(Supabase profiles)] --> Page[Server component: load presets]
    Page --> UI[React encounter editor]
    UI -->|POST encounter| API[Next.js /api/simulate]
    API --> Validate[Validate and normalize inputs]
    Validate --> Engine[Seeded TypeScript combat engine]
    Engine --> Save[Save snapshot and summary]
    Save --> Runs[(Supabase simulation_runs)]
    Save -->|Saved ID, inputs, results| UI
    UI -->|GET history or run ID| API
    Runs -->|Stored inputs and results| API
    API -->|History, restoration, comparison| UI
```

The engine is separate from React and database access. Each trial starts with fresh combatant copies. The API validates inputs before simulation and returns success only after saving. Invalid requests return HTTP 400, missing runs return 404, and database or unexpected server failures return controlled 500 responses.

### Data model

| Table | Role |
| --- | --- |
| `profiles` | Preset stats copied into independent editor combatants. |
| `encounters` | Parent encounter records. Current runs share the seeded Practice Encounter. |
| `combatants` | Relational combatant table defined in the schema. The current editor/save workflow uses run snapshots instead of writing these rows. |
| `simulation_runs` | Timestamped runs with encounter ID, seed, rules/engine versions, limits, JSON input snapshot, and JSON result summary. |

```mermaid
erDiagram
    encounters ||--o{ simulation_runs : has
    encounters ||--o{ combatants : has
    profiles o|--o{ combatants : source_profile
```

The application inserts new runs and reads existing ones; editing or rerunning does not update earlier runs. All runs belong to one shared workspace, with no accounts, private histories, or user ownership controls.

### Repository layout

```text
app/
  page.tsx                       Server-loaded presets and page entry
  simulation-demo.tsx            Editor state, requests, history, outcome comparison
  combatant-editor.tsx           Reusable combatant fields
  encounter-input-comparison.tsx Saved input differences, matched by combatant ID
  api/simulate/route.ts          Validation, simulation, saving, and retrieval
lib/
  combat/                       Engine modules and colocated unit tests
  supabase.ts                   Server-only database client
database/                       Schema and sample-data SQL
docs/images/                    Application screenshots
public/preset-sources.md         Preset scope, source pages, and attribution
```

## Local setup

### Requirements

- Node.js 22.12 or newer in the 22.x release line, or Node.js 24.x. The current Vitest version requires these newer runtimes; local checks used Node.js 22.14.0.
- npm and Git.
- A Supabase project with access to its SQL editor, project URL, and server secret key.

### 1. Install dependencies

```bash
git clone https://github.com/BeeWadd/encounter-lab.git
cd encounter-lab
npm ci
```

### 2. Create the database and sample data

In a new Supabase project's SQL editor, run these files individually in this order. The four-digit `0007` filename sorts ahead of `001` but belongs last.

1. [001_create_profiles.sql](database/001_create_profiles.sql)
2. [002_seed_profiles.sql](database/002_seed_profiles.sql)
3. [003_create_encounters.sql](database/003_create_encounters.sql)
4. [004_create_combatants.sql](database/004_create_combatants.sql)
5. [005_create_simulation_runs.sql](database/005_create_simulation_runs.sql)
6. [006_seed_practice_encounter.sql](database/006_seed_practice_encounter.sql)
7. [0007_seed_srd_presets.sql](database/0007_seed_srd_presets.sql)

The Practice Encounter seed is required for saving: the API uses its fixed ID as the parent of each run. These are initial setup scripts, not an automated migration runner. Run the schema scripts and `002` once on a fresh database; rerunning `002` adds another Practice Opponent. The `006` and `0007` seed inserts skip existing IDs.

The presets provide sample data:

| Preset | HP | AC | Initiative | Attack bonus | Damage | Attacks/turn |
| --- | ---: | ---: | ---: | ---: | --- | ---: |
| Practice Opponent | 10 | 12 | +1 | +3 | 1d6 + 1 | 1 |
| Guard (SRD 5.1) | 11 | 16 | +1 | +3 | 1d6 + 1 | 1 |
| Goblin (SRD 5.1) | 7 | 15 | +2 | +4 | 1d6 + 2 | 1 |
| Skeleton (SRD 5.1) | 13 | 13 | +2 | +4 | 1d6 + 2 | 1 |

### 3. Configure the server

Create `.env.local` in the repository root:

```dotenv
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SECRET_KEY=your-server-secret-key
```

Use a server secret with `service_role` access, not a browser publishable/anonymous key. The SQL enables row-level security without browser access policies; the server performs database operations. Both variables are read by the server-only client. Keep the secret out of client code and `NEXT_PUBLIC_` variables. `.gitignore` excludes `.env*`, dependencies, and build output.

### 4. Run the application

```bash
npm run dev
```

Open [localhost:3000](http://localhost:3000). Confirm presets load, run the starting encounter, and check that a saved run ID appears. Refresh and load that ID to verify persistence.

For a production build:

```bash
npm run build
npm start
```

On Windows, if PowerShell blocks `npm.ps1` or `npx.ps1`, use `npm.cmd` and `npx.cmd` for the same commands.

### Deployment

Import the repository into Vercel as a Next.js application. Set `SUPABASE_URL` and `SUPABASE_SECRET_KEY` in the deployment environment and deploy after initializing the database. A server runtime is required; a static export does not provide the simulation or save/load endpoints.

If presets fail to load, check environment configuration and schema. If simulations cannot save, also check that `006_seed_practice_encounter.sql` ran and the server key has the required database access. Inspect server logs for details; the interface receives a general error message.

## Testing and evaluation

```bash
npm test
npm run lint
npx tsc --noEmit --incremental false
```

All 24 tests across seven files, ESLint, and TypeScript checks passed locally on December 6, 2026. Tests cover seeded dice, damage and critical hits, hit/miss boundaries, initiative and ties, targeting, repeated attacks after a knockout, last-round victory, round caps, reproducible batches, and completed-trial metric calculations. Engine tests do not require Supabase credentials. The repository has no automated browser or API integration tests.

For a manual integration check, create a baseline, change one HP value, and run again. Verify the single input difference, refresh and restore the saved inputs/results, then select both runs again. Clear an HP field and confirm rejection without a new saved run; correct it and retry. This workflow was checked locally and on the deployment during development.

### Deployed request measurements

November 28 checks used 100 trials, a 20-round cap, and three sequential requests per case. Times include simulation, database saving, and network overhead.

| Case | Median request time | Unresolved trials per request |
| --- | ---: | --- |
| 1v1 Guard/Goblin | 429 ms | 0 / 0 / 0 |
| 3v3 Guard/Goblin | 176 ms | 0 / 0 / 0 |
| 6v6 Guard/Goblin | 193 ms | 0 / 0 / 0 |
| Capped 1v1 | 235 ms | 100 / 100 / 100 |
| Sustained 6v6 | 1,160 ms | 100 / 100 / 100 |
| Maximum-dice 6v6 | 357 ms | 0 / 0 / 0 |

The capped case used `1d2`, a -20 damage modifier, and 10 attacks per turn. Sustained 6v6 used HP 999, AC 1, `15d2`, a -20 modifier, and 10 attacks per turn; the maximum-dice case changed the damage expression to `100d100`. Both sides used random targeting. Across these 18 requests, the longest observed time was 2.17 seconds. These are small-sample end-to-end measurements, not an engine-only benchmark, concurrency test, or latency guarantee.

## Limits and future work

The API enforces 2-12 combatants, HP 1-999, positive whole-number AC, initiative/attack/damage modifiers from -20 to 20, and 1-10 attacks per turn. Damage uses a separate dice expression such as `2d6`, with 1-100 dice and 2-100 sides. Trial and round limits are fixed server-side.

The shared public workspace has no authentication, per-user storage, request rate limiting, or saved-run deletion interface. Avoid entering private information. Custom combatants can be reused through saved-run restoration; saving them as separate reusable profiles is not implemented. Detailed battle logs and a runtime AI assistant are outside the current implementation.

Future work could add private workspaces, request throttling, automated API/browser tests, reusable custom profiles, and larger configurable trial batches after further performance evaluation. Additional combat rules would need their own tests and documented assumptions.

## Sources and AI assistance

The Guard, Goblin, and Skeleton presets are basic-attack adaptations of SRD 5.1. [Preset sources and attribution](public/preset-sources.md) records source pages, selected attacks, scope, and required attribution. Practice Opponent is a project test fixture. The SRD material uses Creative Commons Attribution 4.0; this repository currently has no separate application-code license.

ChatGPT and Codex assisted with planning, code explanations, debugging, review, testing guidance, and documentation. Combat results are calculated by the TypeScript engine; there is no language-model call in the application workflow.
