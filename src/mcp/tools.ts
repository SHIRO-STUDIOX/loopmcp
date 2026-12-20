import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  deleteMeal,
  deleteReferenceDocBySlug,
  getDailyLog,
  getExerciseProgress,
  getPeriodSummary,
  getReferenceDocBySlug,
  getUserProfileWithMetrics,
  listMeals,
  listReferenceDocs,
  logDailyMetrics,
  logMeal,
  logWorkout,
  updateMeal,
  upsertReferenceDoc,
  upsertUserProfile,
} from "../db/queries";
import {
  countCalendarDaysInclusive,
  isValidDateString,
} from "../domain/formulas";
import { saveHealthNote, searchHealthMemory } from "../rag/memory";
import type { Env } from "../types";

const dateSchema = z
  .string()
  .refine(isValidDateString, {
    message: "Invalid date. Expected a valid calendar date in YYYY-MM-DD format.",
  })
  .describe("Calendar date in YYYY-MM-DD format.");

const genderSchema = z.enum(["male", "female"]);
const activityLevelSchema = z.enum([
  "sedentary",
  "light",
  "moderate",
  "active",
  "very_active",
]);
const goalSchema = z.enum(["lose_fat", "maintain", "build_muscle"]);
const mealTypeSchema = z.enum(["breakfast", "lunch", "dinner", "snack"]);
const noteCategorySchema = z.enum([
  "injury",
  "mood",
  "craving",
  "sleep",
  "coach_tip",
  "general",
]);
const referenceDocTypeSchema = z.enum([
  "diet_plan",
  "training_plan",
  "rules",
  "medical",
  "general",
]);
const slugSchema = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9-_]{0,79}$/i, {
    message:
      "Invalid slug. Use 1-80 lowercase letters, digits, hyphens, or underscores.",
  })
  .transform((s) => s.toLowerCase());

function jsonToolResult(payload: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function toolError(message: string) {
  return {
    isError: true as const,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({ error: message }),
      },
    ],
  };
}

const SAFE_ERROR_PREFIXES = [
  "Invalid date",
  "birth_date cannot",
  "end_date must",
  "weight_kg and height_cm",
  "body_fat_pct must",
  "Profile not found",
  "Provide at least one metric",
  "Invalid slug",
  "title is required",
  "content_md cannot be empty",
  "Provide at least one field to update",
];

function sanitizeError(error: unknown, fallbackMessage: string): string {
  if (error instanceof Error) {
    if (SAFE_ERROR_PREFIXES.some((prefix) => error.message.startsWith(prefix))) {
      return error.message;
    }
  }
  console.error("[MCP Tool Error]", fallbackMessage, error);
  return fallbackMessage;
}

export function registerHealthTools(server: McpServer, env: Env): void {
  server.registerTool(
    "upsert_user_profile",
    {
      title: "Create or Update User Profile",
      description:
        "Creates or updates the singleton user profile (id = 1) in D1. Returns the saved profile alongside deterministically calculated BMI, BMR (Mifflin-St Jeor and Katch-McArdle when body_fat_pct is provided), TDEE, daily macro targets, and assistant_behavior_rules.",
      inputSchema: {
        name: z.string().trim().min(1).max(100).nullable().optional(),
        gender: genderSchema,
        birth_date: dateSchema.describe("Birth date in YYYY-MM-DD format."),
        height_cm: z.number().positive().min(50).max(280),
        current_weight_kg: z.number().positive().min(20).max(400),
        target_weight_kg: z.number().positive().min(20).max(400).nullable().optional(),
        body_fat_pct: z.number().gt(0).lt(80).nullable().optional(),
        activity_level: activityLevelSchema,
        goal: goalSchema,
        calorie_adjustment: z.number().int().min(-2000).max(2000).optional(),
        protein_g_per_kg: z.number().min(0.6).max(4.0).optional(),
        timezone: z.string().trim().min(1).max(64).optional(),
        coach_persona: z.string().trim().min(1).max(2000).optional(),
      },
    },
    async (input) => {
      try {
        const result = await upsertUserProfile(env.DB, input);
        return jsonToolResult(result);
      } catch (error) {
        return toolError(
          sanitizeError(error, "Unable to save user profile. Please verify inputs."),
        );
      }
    },
  );

  server.registerTool(
    "get_user_profile",
    {
      title: "Get User Profile & Physiological Targets",
      description:
        "Fetches the current user profile, deterministically calculated physiological metrics (Age, BMI, BMR, TDEE, daily calorie/macro targets), and assistant_behavior_rules (the user's configured coach persona). Always call this at the start of coaching conversations.",
      inputSchema: {},
    },
    async () => {
      try {
        const result = await getUserProfileWithMetrics(env.DB);
        if (!result) {
          return toolError(
            "Profile not found. Please call upsert_user_profile first to initialize user metrics and targets.",
          );
        }
        return jsonToolResult(result);
      } catch (error) {
        return toolError(
          sanitizeError(error, "Unable to retrieve user profile."),
        );
      }
    },
  );

  server.registerTool(
    "log_meal",
    {
      title: "Log Daily Meal",
      description:
        "Logs a meal in D1 and returns the saved record, updated daily nutrition totals, and remaining calories/macros/fiber compared to the user's calculated targets.",
      inputSchema: {
        date: dateSchema,
        meal_type: mealTypeSchema,
        description: z.string().trim().min(1).max(500),
        calories: z.number().int().min(0).max(10000),
        protein_g: z.number().min(0).max(500).optional(),
        carbs_g: z.number().min(0).max(1500).optional(),
        fat_g: z.number().min(0).max(500).optional(),
        fiber_g: z.number().min(0).max(300).optional(),
      },
    },
    async (input) => {
      try {
        const result = await logMeal(env.DB, input);
        return jsonToolResult(result);
      } catch (error) {
        return toolError(sanitizeError(error, "Unable to log meal."));
      }
    },
  );

  server.registerTool(
    "get_daily_log",
    {
      title: "Get Full Daily Log",
      description:
        "Returns the complete record for a single date: all individual meals (including id, meal_type, full description, macros, and fiber), daily nutrition totals and remaining targets, all workouts (with computed volume and estimated 1RM), daily body/recovery metrics, and notes.",
      inputSchema: {
        date: dateSchema,
      },
    },
    async ({ date }) => {
      try {
        const result = await getDailyLog(env.DB, date);
        return jsonToolResult(result);
      } catch (error) {
        return toolError(sanitizeError(error, "Unable to fetch daily log."));
      }
    },
  );

  server.registerTool(
    "list_meals",
    {
      title: "List Individual Meals",
      description:
        "Lists individual meal entries (including id, date, meal_type, full description, calories, protein, carbs, fat, and fiber) across a date range with optional meal_type filter and exact totals.",
      inputSchema: {
        start_date: dateSchema,
        end_date: dateSchema,
        meal_type: mealTypeSchema.optional(),
        limit: z.number().int().min(1).max(500).optional(),
      },
    },
    async (input) => {
      try {
        const result = await listMeals(env.DB, input);
        return jsonToolResult(result);
      } catch (error) {
        return toolError(sanitizeError(error, "Unable to list meals."));
      }
    },
  );

  server.registerTool(
    "update_meal",
    {
      title: "Update Existing Meal",
      description:
        "Updates one or more fields of an existing meal by id without overwriting omitted fields. Returns the updated meal and recalculated daily totals/remaining macros and fiber.",
      inputSchema: {
        id: z.number().int().positive(),
        date: dateSchema.optional(),
        meal_type: mealTypeSchema.optional(),
        description: z.string().trim().min(1).max(500).optional(),
        calories: z.number().int().min(0).max(10000).optional(),
        protein_g: z.number().min(0).max(500).optional(),
        carbs_g: z.number().min(0).max(1500).optional(),
        fat_g: z.number().min(0).max(500).optional(),
        fiber_g: z.number().min(0).max(300).optional(),
      },
    },
    async (input) => {
      try {
        const hasField =
          input.date !== undefined ||
          input.meal_type !== undefined ||
          input.description !== undefined ||
          input.calories !== undefined ||
          input.protein_g !== undefined ||
          input.carbs_g !== undefined ||
          input.fat_g !== undefined ||
          input.fiber_g !== undefined;
        if (!hasField) {
          return toolError(
            "Provide at least one field to update (date, meal_type, description, calories, protein_g, carbs_g, fat_g, or fiber_g).",
          );
        }
        const result = await updateMeal(env.DB, input);
        if (!result) {
          return toolError(`Meal with id ${input.id} was not found.`);
        }
        return jsonToolResult(result);
      } catch (error) {
        return toolError(sanitizeError(error, "Unable to update meal."));
      }
    },
  );

  server.registerTool(
    "delete_meal",
    {
      title: "Delete Meal Entry",
      description:
        "Deletes a meal by id and returns the deleted entry plus recalculated daily totals and remaining macros for that date.",
      inputSchema: {
        id: z.number().int().positive(),
      },
    },
    async ({ id }) => {
      try {
        const result = await deleteMeal(env.DB, id);
        if (!result) {
          return toolError(`Meal with id ${id} was not found.`);
        }
        return jsonToolResult(result);
      } catch (error) {
        return toolError(sanitizeError(error, "Unable to delete meal."));
      }
    },
  );

  server.registerTool(
    "log_workout",
    {
      title: "Log Workout Entry",
      description:
        "Logs an exercise entry in D1 and deterministically computes session volume (sets * reps * weight_kg) and estimated 1RM (Epley formula).",
      inputSchema: {
        date: dateSchema,
        exercise_name: z.string().trim().min(1).max(120),
        sets: z.number().int().min(1).max(100),
        reps: z.number().int().min(1).max(500),
        weight_kg: z.number().min(0).max(1000).optional(),
        rpe: z.number().int().min(1).max(10).nullable().optional(),
      },
    },
    async (input) => {
      try {
        const result = await logWorkout(env.DB, input);
        return jsonToolResult(result);
      } catch (error) {
        return toolError(sanitizeError(error, "Unable to log workout entry."));
      }
    },
  );

  server.registerTool(
    "log_daily_metrics",
    {
      title: "Log Daily Body & Recovery Metrics",
      description:
        "Upserts daily metrics (weight, sleep, water, steps, energy) for a date without overwriting omitted fields. If weight_kg is provided and date is the latest recorded weight date, automatically updates user_profile.current_weight_kg.",
      inputSchema: {
        date: dateSchema,
        weight_kg: z.number().positive().min(20).max(400).nullable().optional(),
        sleep_hours: z.number().min(0).max(24).nullable().optional(),
        water_liters: z.number().min(0).max(20).nullable().optional(),
        steps: z.number().int().min(0).max(200000).nullable().optional(),
        energy_level: z.number().int().min(1).max(10).nullable().optional(),
      },
    },
    async (input) => {
      try {
        const hasAnyMetric =
          input.weight_kg !== undefined ||
          input.sleep_hours !== undefined ||
          input.water_liters !== undefined ||
          input.steps !== undefined ||
          input.energy_level !== undefined;
        if (!hasAnyMetric) {
          return toolError(
            "Provide at least one metric (weight_kg, sleep_hours, water_liters, steps, or energy_level).",
          );
        }
        const result = await logDailyMetrics(env.DB, input);
        return jsonToolResult(result);
      } catch (error) {
        return toolError(
          sanitizeError(error, "Unable to save daily metrics."),
        );
      }
    },
  );

  server.registerTool(
    "save_health_note",
    {
      title: "Save Qualitative Health Note (RAG)",
      description:
        "Saves a qualitative health note (injury, mood, craving, sleep, coach_tip, or general) to D1, embeds it using Workers AI (@cf/baai/bge-m3), and indexes it in Vectorize for semantic memory search.",
      inputSchema: {
        date: dateSchema,
        category: noteCategorySchema,
        content: z.string().trim().min(1).max(4000),
      },
    },
    async (input) => {
      try {
        const note = await saveHealthNote(env, input);
        return jsonToolResult({
          saved: true,
          indexed: true,
          note,
        });
      } catch (error) {
        return toolError(
          sanitizeError(
            error,
            "Unable to save and index health note. Please try again.",
          ),
        );
      }
    },
  );

  server.registerTool(
    "get_period_summary",
    {
      title: "Get Period Analytical Summary",
      description:
        "Computes deterministic nutrition, training, weight delta, and recovery averages over a date range directly from D1 SQL, comparing intake against the user's calculated TDEE and daily targets.",
      inputSchema: {
        start_date: dateSchema,
        end_date: dateSchema,
      },
    },
    async ({ start_date, end_date }) => {
      try {
        countCalendarDaysInclusive(start_date, end_date);
        const summary = await getPeriodSummary(env.DB, start_date, end_date);
        return jsonToolResult(summary);
      } catch (error) {
        return toolError(
          sanitizeError(error, "Unable to compute period summary."),
        );
      }
    },
  );

  server.registerTool(
    "get_exercise_progress",
    {
      title: "Get Exercise Progress History",
      description:
        "Returns chronological progression of max weight, total volume, and estimated 1RM (Epley formula) for a given exercise name (case-insensitive).",
      inputSchema: {
        exercise_name: z.string().trim().min(1).max(120),
        limit_entries: z.number().int().min(1).max(200).optional(),
      },
    },
    async ({ exercise_name, limit_entries }) => {
      try {
        const progress = await getExerciseProgress(
          env.DB,
          exercise_name,
          limit_entries ?? 20,
        );
        return jsonToolResult(progress);
      } catch (error) {
        return toolError(
          sanitizeError(error, "Unable to fetch exercise progress."),
        );
      }
    },
  );

  server.registerTool(
    "search_health_memory",
    {
      title: "Semantic Search Over Health Memory (RAG)",
      description:
        "Embeds a natural-language query (Persian or English) via @cf/baai/bge-m3, searches Vectorize for semantically similar health notes, hydrates full note content from D1, and returns ranked results with similarity scores.",
      inputSchema: {
        query: z.string().trim().min(1).max(1000),
        top_k: z.number().int().min(1).max(20).optional(),
        category: noteCategorySchema.optional(),
      },
    },
    async ({ query, top_k, category }) => {
      try {
        const matches = await searchHealthMemory(env, {
          query,
          top_k: top_k ?? 5,
          category,
        });
        return jsonToolResult({
          query,
          category: category ?? null,
          matches_count: matches.length,
          matches,
        });
      } catch (error) {
        return toolError(
          sanitizeError(
            error,
            "Unable to search health memory. Please try again.",
          ),
        );
      }
    },
  );

  server.registerTool(
    "upsert_reference_doc",
    {
      title: "Create or Update Source-of-Truth Reference Document",
      description:
        "Stores or updates a canonical Markdown source-of-truth document in D1 (e.g., main diet plan, food swap table, training program, personal rules, medical notes). Increments version on update.",
      inputSchema: {
        slug: slugSchema.describe("Unique slug (e.g. 'main-diet-plan')."),
        title: z.string().trim().min(1).max(200),
        doc_type: referenceDocTypeSchema.optional(),
        content_md: z.string().min(1).max(200_000),
        is_active: z.boolean().optional(),
      },
    },
    async (input) => {
      try {
        const doc = await upsertReferenceDoc(env.DB, input);
        return jsonToolResult({
          saved: true,
          doc,
        });
      } catch (error) {
        return toolError(
          sanitizeError(error, "Unable to save reference document."),
        );
      }
    },
  );

  server.registerTool(
    "list_reference_docs",
    {
      title: "List Source-of-Truth Reference Documents",
      description:
        "Lists available Markdown source-of-truth documents stored in D1 with metadata (slug, title, doc_type, version, char_count, is_active, updated_at). Use this to discover the user's diet plan and rules.",
      inputSchema: {
        doc_type: referenceDocTypeSchema.optional(),
        active_only: z.boolean().optional(),
      },
    },
    async ({ doc_type, active_only }) => {
      try {
        const docs = await listReferenceDocs(env.DB, {
          doc_type,
          active_only: active_only ?? true,
        });
        return jsonToolResult({
          count: docs.length,
          docs,
        });
      } catch (error) {
        return toolError(
          sanitizeError(error, "Unable to list reference documents."),
        );
      }
    },
  );

  server.registerTool(
    "get_reference_doc",
    {
      title: "Get Source-of-Truth Reference Document",
      description:
        "Retrieves the full, exact Markdown content of a source-of-truth document by slug (e.g., diet plan, substitution tables, training rules).",
      inputSchema: {
        slug: slugSchema.describe("Slug of the reference document to read."),
      },
    },
    async ({ slug }) => {
      try {
        const doc = await getReferenceDocBySlug(env.DB, slug);
        if (!doc) {
          return toolError(
            `Reference document '${slug}' was not found. Call list_reference_docs to see available slugs.`,
          );
        }
        return jsonToolResult(doc);
      } catch (error) {
        return toolError(
          sanitizeError(error, "Unable to fetch reference document."),
        );
      }
    },
  );

  server.registerTool(
    "delete_reference_doc",
    {
      title: "Delete Source-of-Truth Reference Document",
      description:
        "Deletes a Markdown source-of-truth document from D1 by slug.",
      inputSchema: {
        slug: slugSchema.describe("Slug of the reference document to delete."),
      },
    },
    async ({ slug }) => {
      try {
        const deleted = await deleteReferenceDocBySlug(env.DB, slug);
        if (!deleted) {
          return toolError(`Reference document '${slug}' was not found.`);
        }
        return jsonToolResult({ deleted: true, slug });
      } catch (error) {
        return toolError(
          sanitizeError(error, "Unable to delete reference document."),
        );
      }
    },
  );
}
