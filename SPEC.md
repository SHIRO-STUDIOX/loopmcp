# Health, Nutrition & Fitness Remote MCP Server — Technical Specification

## 1. Project Overview
Build a production-ready **Remote MCP (Model Context Protocol) Server** deployed on **Cloudflare Workers** using TypeScript.
The server acts as a structured long-term memory and analytical engine for AI assistants (ChatGPT, Gemini, Claude) to track daily nutrition, workouts, body metrics, user profile, and qualitative health notes.

### Core Architectural Principle
- **Zero LLM Math:** All physiological formulas (BMI, BMR, TDEE, Macro Targets) and time-series aggregations (weekly averages, workout volume, deficit/surplus) MUST be computed deterministically in TypeScript / SQL.
- **Hybrid Memory:** Structured numerical/time-series data lives in **Cloudflare D1 (SQLite)**. Qualitative notes (injuries, cravings, mood, coach tips) are embedded via **Workers AI** and stored in **Cloudflare Vectorize** for semantic search (RAG).

---

## 2. Tech Stack & Bindings
- **Runtime:** Cloudflare Workers (TypeScript, `nodejs_compat` enabled)
- **MCP SDK:** `@modelcontextprotocol/sdk` (using **Streamable HTTP** transport at `/mcp`)
- **Validation:** `zod`
- **Database:** Cloudflare D1 (`DB` binding)
- **Vector DB (RAG):** Cloudflare Vectorize (`VECTORIZE` binding, `dimensions: 1024`, `metric: "cosine"`)
- **Embeddings:** Cloudflare Workers AI (`AI` binding, model: `@cf/baai/bge-m3` for strong Persian & English support)
- **Testing:** `vitest` + `@cloudflare/vitest-pool-workers`

---

## 3. Directory Structure
```text
health-mcp-server/
├── wrangler.jsonc
├── package.json
├── tsconfig.json
├── schema.sql
├── vitest.config.ts
├── src/
│   ├── index.ts                 # Worker entrypoint, CORS, Bearer Auth, /health, /mcp routing
│   ├── types.ts                 # Env bindings and shared TypeScript interfaces
│   ├── auth.ts                  # Constant-time Bearer token verification
│   ├── domain/
│   │   └── formulas.ts          # Pure functions: Age, BMI, BMR, TDEE, Calorie & Macro targets
│   ├── db/
│   │   └── queries.ts           # Parameterized D1 SQL queries and aggregations
│   ├── rag/
│   │   └── memory.ts            # Workers AI embedding + Vectorize upsert/query
│   └── mcp/
│       ├── server.ts            # McpServer initialization & Prompts
│       └── tools.ts             # All MCP tool registrations with Zod schemas
└── test/
    ├── formulas.test.ts         # Unit tests for all physiological formulas
    ├── auth.test.ts             # Auth middleware tests (401/200)
    └── queries.test.ts          # D1 integration tests (meals, workouts, summaries)
```

---

## 4. Database Schema (`schema.sql`)
```sql
-- 1. User Profile (Singleton row: id = 1)
CREATE TABLE IF NOT EXISTS user_profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    name TEXT,
    gender TEXT NOT NULL CHECK (gender IN ('male', 'female')),
    birth_date TEXT NOT NULL,              -- YYYY-MM-DD (used to calculate exact age)
    height_cm REAL NOT NULL,
    current_weight_kg REAL NOT NULL,
    target_weight_kg REAL,
    body_fat_pct REAL,                     -- Optional: enables Katch-McArdle BMR formula
    activity_level TEXT NOT NULL CHECK (
        activity_level IN ('sedentary', 'light', 'moderate', 'active', 'very_active')
    ),
    goal TEXT NOT NULL CHECK (
        goal IN ('lose_fat', 'maintain', 'build_muscle')
    ),
    calorie_adjustment INTEGER DEFAULT 0,  -- Optional override (e.g., -500 or +300)
    protein_g_per_kg REAL DEFAULT 1.8,     -- Target protein per kg of bodyweight
    timezone TEXT DEFAULT 'Asia/Tehran',
    coach_persona TEXT DEFAULT 'Friendly, concise, evidence-based fitness and nutrition coach speaking in Persian.',
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 2. Daily Meals
CREATE TABLE IF NOT EXISTS meals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,                    -- YYYY-MM-DD
    meal_type TEXT CHECK (meal_type IN ('breakfast', 'lunch', 'dinner', 'snack')),
    description TEXT NOT NULL,
    calories INTEGER NOT NULL,
    protein_g REAL DEFAULT 0,
    carbs_g REAL DEFAULT 0,
    fat_g REAL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 3. Workouts
CREATE TABLE IF NOT EXISTS workouts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,                    -- YYYY-MM-DD
    exercise_name TEXT NOT NULL,           -- Normalized name (e.g., "Barbell Squat")
    sets INTEGER NOT NULL,
    reps INTEGER NOT NULL,
    weight_kg REAL DEFAULT 0,              -- 0 for bodyweight exercises
    rpe INTEGER CHECK (rpe BETWEEN 1 AND 10),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 4. Daily Metrics (One row per date)
CREATE TABLE IF NOT EXISTS daily_metrics (
    date TEXT PRIMARY KEY,                 -- YYYY-MM-DD
    weight_kg REAL,
    sleep_hours REAL,
    water_liters REAL,
    steps INTEGER,
    energy_level INTEGER CHECK (energy_level BETWEEN 1 AND 10),
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 5. Qualitative Health Notes (Synced with Vectorize for RAG)
CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY,                   -- UUID (same ID used in Vectorize)
    date TEXT NOT NULL,                    -- YYYY-MM-DD
    category TEXT CHECK (category IN ('injury', 'mood', 'craving', 'sleep', 'coach_tip', 'general')),
    content TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_meals_date ON meals(date);
CREATE INDEX IF NOT EXISTS idx_workouts_date ON workouts(date);
CREATE INDEX IF NOT EXISTS idx_workouts_exercise ON workouts(exercise_name, date);
CREATE INDEX IF NOT EXISTS idx_notes_date ON notes(date);
```

---

## 5. Physiological & Analytical Formulas (`src/domain/formulas.ts`)
Implement these as pure, fully unit-tested TypeScript functions:

- **Age:** Computed from `birth_date` relative to current date.
- **BMI:** `weight_kg / ((height_cm / 100) ** 2)` + category (`underweight`, `normal`, `overweight`, `obese`).
- **BMR (Basal Metabolic Rate):**
  - **Mifflin-St Jeor (Default):**
    - Male: `(10 * weight_kg) + (6.25 * height_cm) - (5 * age) + 5`
    - Female: `(10 * weight_kg) + (6.25 * height_cm) - (5 * age) - 161`
  - **Katch-McArdle (If `body_fat_pct` is provided):**
    - `lean_body_mass = weight_kg * (1 - body_fat_pct / 100)`
    - `BMR = 370 + (21.6 * lean_body_mass)`
  - Return both if `body_fat_pct` exists, and use Katch-McArdle as primary when available.
- **TDEE (Total Daily Energy Expenditure):**
  - Multipliers: `sedentary: 1.2`, `light: 1.375`, `moderate: 1.55`, `active: 1.725`, `very_active: 1.9`
  - `TDEE = Math.round(BMR * multiplier)`
- **Daily Calorie & Macro Targets:**
  - Default `calorie_adjustment` if `0`: `lose_fat: -500`, `maintain: 0`, `build_muscle: +300`.
  - `target_calories = TDEE + adjustment`
  - `target_protein_g = Math.round(weight_kg * protein_g_per_kg)` (4 kcal/g)
  - `target_fat_g = Math.round((target_calories * 0.25) / 9)` (25% of calories, 9 kcal/g)
  - `target_carbs_g = Math.max(0, Math.round((target_calories - (target_protein_g * 4) - (target_fat_g * 9)) / 4))` (remaining calories, 4 kcal/g)

---

## 6. MCP Tools Specification (`src/mcp/tools.ts`)
Every tool must validate inputs with `zod` and return structured JSON text.

| Tool Name | Purpose & Behavior |
|---|---|
| `upsert_user_profile` | Create or update the user profile (`id = 1`). Returns the saved profile + freshly calculated BMI, BMR, TDEE, and daily macro targets. |
| `get_user_profile` | Fetch current profile + calculated physiological metrics (BMI, BMR, TDEE, daily targets) + `assistant_behavior_rules`. |
| `log_meal` | Insert a meal into `meals`. Returns the saved record + remaining calories/protein for that date compared to user targets. |
| `log_workout` | Insert an exercise entry into `workouts`. Computes and returns session volume (`sets * reps * weight_kg`). |
| `log_daily_metrics` | Upsert `daily_metrics` for a given date. Side-effect: If `weight_kg` is provided and `date` is the latest date, automatically update `user_profile.current_weight_kg`. |
| `save_health_note` | Generate a UUID, insert into `notes` (D1), generate 1024-dim embedding via `@cf/baai/bge-m3`, and upsert vector into `VECTORIZE` with metadata `{ date, category }`. |
| `get_period_summary` | Inputs: `start_date`, `end_date`. Computes from D1: days logged, avg daily calories/protein/carbs/fat, comparison vs. TDEE/targets (avg daily deficit/surplus), total workout sessions, weight delta, avg sleep & energy. |
| `get_exercise_progress` | Inputs: `exercise_name`, `limit_entries` (default 20). Returns chronological progression of max weight, total volume, and estimated 1RM (Epley formula: `weight * (1 + reps / 30)`). |
| `search_health_memory` | Inputs: `query`, `top_k` (default 5), optional `category`. Embeds query with `@cf/baai/bge-m3`, queries `VECTORIZE`, fetches full note text from D1, and returns ranked results with similarity scores. |

---

## 7. Security, Routing & Production Requirements
- **Endpoints:**
  - `GET /health` → Public health check returning `{ "status": "ok", "timestamp": "..." }` (no auth required).
  - `POST /mcp`, `GET /mcp`, `DELETE /mcp` → Protected MCP Streamable HTTP endpoint.
- **Authentication (`src/auth.ts`):**
  - Require `Authorization: Bearer <MCP_API_KEY>` header on all `/mcp` requests.
  - Compare against `env.MCP_API_KEY` using constant-time comparison to prevent timing attacks. Return `401 Unauthorized` on mismatch.
- **CORS:** Support `OPTIONS` preflight requests with appropriate `Access-Control-Allow-*` headers for remote web clients.
- **Error Handling:** Never leak stack traces or raw SQL errors to clients. Return clean, descriptive MCP tool errors when inputs are invalid or profile is missing.

---

## 8. Configuration (`wrangler.jsonc`)
```jsonc
{
  "name": "health-mcp-server",
  "main": "src/index.ts",
  "compatibility_date": "2025-05-01",
  "compatibility_flags": ["nodejs_compat"],
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": "health_db",
      "database_id": "<REPLACE_WITH_D1_ID>"
    }
  ],
  "vectorize": [
    {
      "binding": "VECTORIZE",
      "index_name": "health-memory"
    }
  ],
  "ai": {
    "binding": "AI"
  }
}
```

---

## 9. Agent Execution & Verification Checklist
1. Initialize project, install dependencies (`@modelcontextprotocol/sdk`, `zod`, `vitest`, `@cloudflare/vitest-pool-workers`, `wrangler`, `typescript`).
2. Create `schema.sql` and all source files under `src/`.
3. Write unit tests in `test/formulas.test.ts` (verify Mifflin-St Jeor, Katch-McArdle, TDEE, Macro splits, Epley 1RM).
4. Write integration tests in `test/auth.test.ts` and `test/queries.test.ts` (verify 401 without token, profile upsert, meal logging, period summary accuracy).
5. Run `npm test` and `npx tsc --noEmit` — ensure 100% pass rate with zero TypeScript errors.
6. Provide final deployment commands for the user:
   - `npx wrangler d1 create health_db`
   - `npx wrangler vectorize create health-memory --dimensions=1024 --metric=cosine`
   - `npx wrangler d1 execute health_db --remote --file=./schema.sql`
   - `npx wrangler secret put MCP_API_KEY`
   - `npx wrangler deploy`

---

## 10. Persona & Behavioral Control (Extension)
- Add `coach_persona TEXT DEFAULT 'Friendly, concise, evidence-based fitness and nutrition coach speaking in Persian.'` to `user_profile` in `schema.sql`.
- Return `coach_persona` inside `get_user_profile` under `assistant_behavior_rules`.
- Register 2 MCP `Prompts` in `src/mcp/server.ts`:
  1. `daily_checkin`: Instructs the AI to act as a fast, friendly logger and summarize remaining daily macros.
  2. `weekly_review`: Instructs the AI to call `get_period_summary` and `search_health_memory`, then deliver a structured, analytical coaching report.
- Set the MCP server `instructions` string to remind the model to always respect `assistant_behavior_rules` and never perform manual calorie/TDEE math.
