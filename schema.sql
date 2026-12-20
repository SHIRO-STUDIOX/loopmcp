-- Health, Nutrition & Fitness Remote MCP Server Schema (Cloudflare D1 / SQLite)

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
    fiber_g REAL DEFAULT 0,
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

-- 6. Source-of-Truth Markdown Reference Documents (Diet plans, training splits, rules, medical notes)
CREATE TABLE IF NOT EXISTS reference_docs (
    slug TEXT PRIMARY KEY,                 -- Unique slug (e.g., "main-diet-plan")
    title TEXT NOT NULL,
    doc_type TEXT NOT NULL DEFAULT 'general' CHECK (
        doc_type IN ('diet_plan', 'training_plan', 'rules', 'medical', 'general')
    ),
    content_md TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    version INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_reference_docs_active ON reference_docs(is_active, doc_type);

-- 7. OAuth 2.1 Dynamic Clients (for ChatGPT / Claude Remote MCP OAuth)
CREATE TABLE IF NOT EXISTS oauth_clients (
    client_id TEXT PRIMARY KEY,
    client_name TEXT,
    redirect_uris_json TEXT NOT NULL,
    token_endpoint_auth_method TEXT NOT NULL DEFAULT 'none',
    created_at INTEGER NOT NULL
);

-- 8. OAuth 2.1 Single-Use Authorization Codes (SHA-256 hashed)
CREATE TABLE IF NOT EXISTS oauth_codes (
    code_hash TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    code_challenge TEXT NOT NULL,
    code_challenge_method TEXT NOT NULL CHECK (code_challenge_method = 'S256'),
    scope TEXT NOT NULL,
    expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_oauth_codes_expires ON oauth_codes(expires_at);

-- 9. OAuth 2.1 Access & Refresh Tokens (SHA-256 hashed)
CREATE TABLE IF NOT EXISTS oauth_tokens (
    access_token_hash TEXT PRIMARY KEY,
    refresh_token_hash TEXT UNIQUE,
    client_id TEXT NOT NULL,
    scope TEXT NOT NULL,
    access_expires_at INTEGER NOT NULL,
    refresh_expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_oauth_tokens_access_exp ON oauth_tokens(access_expires_at);
CREATE INDEX IF NOT EXISTS idx_oauth_tokens_refresh_exp ON oauth_tokens(refresh_expires_at);
