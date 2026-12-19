# Health, Nutrition & Fitness Remote MCP Server

A production-ready **Remote MCP (Model Context Protocol) Server** deployed on **Cloudflare Workers** using TypeScript, **D1**, **Vectorize**, and **Workers AI (`@cf/baai/bge-m3`)**.

## Highlights
- **Zero LLM Math:** BMI, age, BMR (Mifflin-St Jeor & Katch-McArdle), TDEE, macro targets, workout volume, estimated 1RM (Epley), and period aggregations are calculated deterministically in TypeScript / SQL.
- **Hybrid Memory:** Structured metrics live in **Cloudflare D1**; qualitative health notes (Persian & English) are embedded with **`@cf/baai/bge-m3`** (1024-dim) and indexed in **Cloudflare Vectorize** for semantic search (with D1 rollback on indexing failure).
- **Dynamic Persona Control:** `user_profile.coach_persona` is returned as `assistant_behavior_rules` from `get_user_profile` alongside two MCP Prompts (`daily_checkin`, `weekly_review`) and server `instructions`.
- **Hardened Security:** Constant-time Bearer token authentication (SHA-256 digest comparison, fail-closed if `MCP_API_KEY` is unset), CORS preflight handling, strict Zod input validation, and sanitized errors (no SQL/stack trace leaks).

## Endpoints
- `GET /health` — Public health check returning `{ "status": "ok", "timestamp": "..." }`.
- `POST /mcp`, `GET /mcp`, `DELETE /mcp` — Protected MCP Streamable HTTP endpoint (`Authorization: Bearer <MCP_API_KEY>`).

## MCP Tools
| Tool | Description |
|---|---|
| `upsert_user_profile` | Create/update singleton user profile (`id = 1`) and return fresh metrics + `assistant_behavior_rules` |
| `get_user_profile` | Fetch profile, BMI, BMR, TDEE, daily macro targets, and `assistant_behavior_rules` |
| `log_meal` | Log meal and return updated daily totals + remaining calories/macros |
| `log_workout` | Log exercise entry and return `session_volume_kg` + `estimated_1rm_kg` (Epley) |
| `log_daily_metrics` | Partial upsert of daily metrics; auto-updates `current_weight_kg` for the latest weight date |
| `save_health_note` | Save qualitative note in D1, embed via `@cf/baai/bge-m3`, and upsert to Vectorize |
| `get_period_summary` | Deterministic nutrition, deficit/surplus vs. TDEE/targets, training, weight delta, and recovery averages |
| `get_exercise_progress` | Chronological progression, max weight, best session volume, total volume, and max estimated 1RM |
| `search_health_memory` | Semantic RAG search over health notes hydrated from D1 |

## Local Verification
```bash
npm install
npm run typecheck
npm test
npm run check:bundle
```

## Production Deployment
```bash
# 1. Create D1 database and copy the returned database_id into wrangler.jsonc
npx wrangler d1 create health_db

# 2. Create Vectorize index (1024 dimensions for @cf/baai/bge-m3) and category metadata index
npx wrangler vectorize create health-memory --dimensions=1024 --metric=cosine
npx wrangler vectorize create-metadata-index health-memory --property-name=category --type=string

# 3. Apply D1 schema remotely
npx wrangler d1 execute health_db --remote --file=./schema.sql

# 4. Set Bearer authentication secret
npx wrangler secret put MCP_API_KEY

# 5. Deploy Worker
npx wrangler deploy
```

## Client Custom Instructions (ChatGPT / Gemini Gem / Claude)
Paste this into your AI assistant's Custom Instructions:

> در شروع هر مکالمه درباره تغذیه، تمرین یا وضعیت بدنی، ابزار `get_user_profile` را صدا بزن و دقیقاً طبق لحن، زبان و قوانین موجود در `assistant_behavior_rules` رفتار کن. هرگز BMI، BMR، TDEE، کالری هدف، ماکروها، حجم تمرین یا 1RM را خودت محاسبه نکن؛ همیشه از اعداد دقیق خروجی ابزارهای MCP استفاده کن. پیش از پیشنهاد تغییر برنامه یا تحلیل هفتگی، با `search_health_memory` نکات کیفی و مصدومیت‌های ثبت‌شده را بررسی کن. هر زمان نکته کیفی مهمی (درد، هوس غذایی، کیفیت خواب، مود یا نکته مربیگری) مطرح شد، آن را با `save_health_note` ذخیره کن.
