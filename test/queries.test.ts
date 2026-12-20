import { env } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import schemaSql from "../schema.sql?raw";
import {
  deleteMeal,
  getDailyLog,
  getExerciseProgress,
  getPeriodSummary,
  getUserProfileWithMetrics,
  listMeals,
  logDailyMetrics,
  logMeal,
  logWorkout,
  updateMeal,
  upsertUserProfile,
} from "../src/db/queries";
import {
  EXPECTED_EMBEDDING_DIMENSIONS,
  saveHealthNote,
  searchHealthMemory,
} from "../src/rag/memory";
import { DEFAULT_COACH_PERSONA } from "../src/types";

function parseSqlStatements(sql: string): string[] {
  const withoutComments = sql
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  return withoutComments
    .split(";")
    .map((stmt) => stmt.trim())
    .filter((stmt) => stmt.length > 0);
}

beforeAll(async () => {
  const statements = parseSqlStatements(schemaSql);
  await env.DB.batch(statements.map((stmt) => env.DB.prepare(stmt)));
});

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM meals"),
    env.DB.prepare("DELETE FROM workouts"),
    env.DB.prepare("DELETE FROM daily_metrics"),
    env.DB.prepare("DELETE FROM notes"),
    env.DB.prepare("DELETE FROM user_profile"),
  ]);
});

describe("D1 profile, meal, workout, and summary queries", () => {
  it("returns null before profile exists and supports upsert + preserving optional fields", async () => {
    expect(await getUserProfileWithMetrics(env.DB, "2026-12-20")).toBeNull();

    const created = await upsertUserProfile(
      env.DB,
      {
        name: "Ali",
        gender: "male",
        birth_date: "1996-12-20",
        height_cm: 180,
        current_weight_kg: 80,
        target_weight_kg: 74,
        body_fat_pct: 15,
        activity_level: "moderate",
        goal: "lose_fat",
      },
      "2026-12-20",
    );

    expect(created.profile.id).toBe(1);
    expect(created.assistant_behavior_rules).toBe(DEFAULT_COACH_PERSONA);
    expect(created.metrics.bmr.primary_formula).toBe("katch_mcardle");
    expect(created.metrics.daily_targets.target_calories).toBe(
      created.metrics.tdee - 500,
    );

    const updated = await upsertUserProfile(
      env.DB,
      {
        gender: "male",
        birth_date: "1996-12-20",
        height_cm: 180,
        current_weight_kg: 79,
        activity_level: "moderate",
        goal: "lose_fat",
        coach_persona: "Strict bodybuilding coach, concise Persian replies.",
      },
      "2026-12-20",
    );

    expect(updated.profile.name).toBe("Ali");
    expect(updated.profile.body_fat_pct).toBe(15);
    expect(updated.profile.current_weight_kg).toBe(79);
    expect(updated.assistant_behavior_rules).toBe(
      "Strict bodybuilding coach, concise Persian replies.",
    );
  });

  it("logs meals and computes remaining daily calories and macros accurately", async () => {
    const profile = await upsertUserProfile(
      env.DB,
      {
        gender: "male",
        birth_date: "1996-12-20",
        height_cm: 180,
        current_weight_kg: 80,
        activity_level: "moderate",
        goal: "lose_fat",
        protein_g_per_kg: 1.8,
      },
      "2026-12-20",
    );

    const first = await logMeal(
      env.DB,
      {
        date: "2026-12-20",
        meal_type: "breakfast",
        description: "Oats and eggs",
        calories: 500,
        protein_g: 35,
        carbs_g: 50,
        fat_g: 15,
        fiber_g: 6.5,
      },
      "2026-12-20",
    );

    expect(first.daily_totals.calories).toBe(500);
    expect(first.daily_totals.protein_g).toBe(35);
    expect(first.daily_totals.fiber_g).toBe(6.5);
    expect(first.remaining?.calories).toBe(
      profile.metrics.daily_targets.target_calories - 500,
    );
    expect(first.remaining?.fiber_g).toBe(
      profile.metrics.daily_targets.target_fiber_g - 6.5,
    );

    const second = await logMeal(
      env.DB,
      {
        date: "2026-12-20",
        meal_type: "lunch",
        description: "Chicken and rice",
        calories: 700,
        protein_g: 55,
        carbs_g: 80,
        fat_g: 16,
        fiber_g: 8.2,
      },
      "2026-12-20",
    );

    expect(second.daily_totals.meals_count).toBe(2);
    expect(second.daily_totals.calories).toBe(1200);
    expect(second.daily_totals.protein_g).toBe(90);
    expect(second.daily_totals.fiber_g).toBe(14.7);
    expect(second.remaining?.protein_g).toBe(
      profile.metrics.daily_targets.target_protein_g - 90,
    );
    expect(second.remaining?.fiber_g).toBe(
      Math.round((profile.metrics.daily_targets.target_fiber_g - 14.7) * 10) /
        10,
    );
  });

  it("merges partial daily metrics and updates profile weight only for the latest weight date", async () => {
    await upsertUserProfile(
      env.DB,
      {
        gender: "male",
        birth_date: "1996-12-20",
        height_cm: 180,
        current_weight_kg: 82,
        activity_level: "moderate",
        goal: "lose_fat",
      },
      "2026-12-20",
    );

    const day1 = await logDailyMetrics(env.DB, {
      date: "2026-12-10",
      weight_kg: 81.5,
      sleep_hours: 7.5,
    });
    expect(day1.profile_weight_updated).toBe(true);
    expect(day1.updated_current_weight_kg).toBe(81.5);

    // Partial update on same date should keep weight_kg = 81.5
    const day1Partial = await logDailyMetrics(env.DB, {
      date: "2026-12-10",
      steps: 9000,
    });
    expect(day1Partial.metrics.weight_kg).toBe(81.5);
    expect(day1Partial.metrics.sleep_hours).toBe(7.5);
    expect(day1Partial.metrics.steps).toBe(9000);
    expect(day1Partial.profile_weight_updated).toBe(false);

    // Newer date updates profile weight
    const day2 = await logDailyMetrics(env.DB, {
      date: "2026-12-15",
      weight_kg: 80.2,
    });
    expect(day2.profile_weight_updated).toBe(true);
    expect(day2.updated_current_weight_kg).toBe(80.2);

    // Backfilling an older date must NOT overwrite newer profile weight
    const backfill = await logDailyMetrics(env.DB, {
      date: "2026-12-12",
      weight_kg: 81.0,
    });
    expect(backfill.profile_weight_updated).toBe(false);

    const current = await getUserProfileWithMetrics(env.DB, "2026-12-20");
    expect(current?.profile.current_weight_kg).toBe(80.2);
  });

  it("computes accurate period summary and exercise progress", async () => {
    const profile = await upsertUserProfile(
      env.DB,
      {
        gender: "male",
        birth_date: "1996-12-20",
        height_cm: 180,
        current_weight_kg: 80,
        activity_level: "moderate",
        goal: "lose_fat",
      },
      "2026-12-20",
    );

    // Day 1: 2000 kcal / 26g fiber, Day 2: 2400 kcal / 14g fiber -> avg 2200 kcal / 20g fiber
    await logMeal(env.DB, {
      date: "2026-12-01",
      meal_type: "lunch",
      description: "Meal A",
      calories: 1000,
      protein_g: 70,
      carbs_g: 100,
      fat_g: 30,
      fiber_g: 12,
    });
    await logMeal(env.DB, {
      date: "2026-12-01",
      meal_type: "dinner",
      description: "Meal B",
      calories: 1000,
      protein_g: 80,
      carbs_g: 90,
      fat_g: 30,
      fiber_g: 14,
    });
    await logMeal(env.DB, {
      date: "2026-12-02",
      meal_type: "lunch",
      description: "Meal C",
      calories: 2400,
      protein_g: 150,
      carbs_g: 250,
      fat_g: 70,
      fiber_g: 14,
    });

    await logDailyMetrics(env.DB, {
      date: "2026-12-01",
      weight_kg: 81.0,
      sleep_hours: 7.0,
      energy_level: 6,
      steps: 8000,
    });
    await logDailyMetrics(env.DB, {
      date: "2026-12-03",
      weight_kg: 80.0,
      sleep_hours: 8.0,
      energy_level: 8,
      steps: 10000,
    });

    await logWorkout(env.DB, {
      date: "2026-12-01",
      exercise_name: "Barbell Squat",
      sets: 3,
      reps: 5,
      weight_kg: 90,
      rpe: 7,
    });
    await logWorkout(env.DB, {
      date: "2026-12-03",
      exercise_name: "barbell squat",
      sets: 4,
      reps: 5,
      weight_kg: 100,
      rpe: 8,
    });
    await logWorkout(env.DB, {
      date: "2026-12-05",
      exercise_name: "Barbell Squat",
      sets: 3,
      reps: 3,
      weight_kg: 110,
      rpe: 9,
    });

    const summary = await getPeriodSummary(
      env.DB,
      "2026-12-01",
      "2026-12-07",
      "2026-12-20",
    );

    expect(summary.period.total_calendar_days).toBe(7);
    expect(summary.nutrition.days_logged).toBe(2);
    expect(summary.nutrition.total_meals).toBe(3);
    expect(summary.nutrition.avg_daily_calories).toBe(2200);
    expect(summary.nutrition.avg_daily_protein_g).toBe(150);
    expect(summary.nutrition.avg_daily_fiber_g).toBe(20);
    expect(summary.nutrition.target_fiber_g).toBe(
      profile.metrics.daily_targets.target_fiber_g,
    );
    expect(summary.nutrition.avg_daily_vs_target_fiber_g).toBe(
      20 - profile.metrics.daily_targets.target_fiber_g,
    );
    expect(summary.nutrition.avg_daily_vs_tdee).toBe(
      2200 - profile.metrics.tdee,
    );
    expect(summary.training.total_workout_entries).toBe(3);
    expect(summary.training.workout_days).toBe(3);
    // Volumes: 1350 + 2000 + 990 = 4340
    expect(summary.training.total_volume_kg).toBe(4340);
    expect(summary.body_and_recovery.weight_delta_kg).toBe(-1);
    expect(summary.body_and_recovery.avg_sleep_hours).toBe(7.5);
    expect(summary.body_and_recovery.avg_energy_level).toBe(7);
    expect(summary.body_and_recovery.avg_steps).toBe(9000);

    const progress = await getExerciseProgress(env.DB, "Barbell Squat", 2);
    expect(progress.entries_count).toBe(2);
    // Most recent 2 entries returned chronologically: 100kg (Dec 3), 110kg (Dec 5)
    expect(progress.entries.map((e) => e.weight_kg)).toEqual([100, 110]);
    expect(progress.summary.max_weight_kg).toBe(110);
    expect(progress.summary.best_volume_session_kg).toBe(2000);
    expect(progress.summary.total_volume_kg).toBe(2990);
    // 110 * (1 + 3/30) = 121
    expect(progress.summary.max_estimated_1rm_kg).toBe(121);
  });

  it("reads full daily log, lists meals, updates a meal, and deletes a meal", async () => {
    const profile = await upsertUserProfile(
      env.DB,
      {
        gender: "male",
        birth_date: "1996-12-20",
        height_cm: 180,
        current_weight_kg: 80,
        activity_level: "moderate",
        goal: "lose_fat",
      },
      "2026-12-20",
    );

    const breakfast = await logMeal(
      env.DB,
      {
        date: "2026-12-20",
        meal_type: "breakfast",
        description: "۲ عدد تخم‌مرغ و ۱۰۰ گرم سنگدان مرغ",
        calories: 401,
        protein_g: 35.1,
        carbs_g: 36.9,
        fat_g: 11.9,
        fiber_g: 3.2,
      },
      "2026-12-20",
    );

    await logMeal(env.DB, {
      date: "2026-12-20",
      meal_type: "lunch",
      description: "سینه مرغ و برنج",
      calories: 650,
      protein_g: 50,
      carbs_g: 70,
      fat_g: 15,
      fiber_g: 5.5,
    });

    await logWorkout(env.DB, {
      date: "2026-12-20",
      exercise_name: "Bench Press",
      sets: 4,
      reps: 8,
      weight_kg: 80,
      rpe: 8,
    });

    await logDailyMetrics(env.DB, {
      date: "2026-12-20",
      sleep_hours: 7.5,
      steps: 8500,
    });

    const daily = await getDailyLog(env.DB, "2026-12-20", "2026-12-20");
    expect(daily.meals.length).toBe(2);
    expect(daily.meals[0]?.description).toContain("سنگدان مرغ");
    expect(daily.nutrition.totals.calories).toBe(1051);
    expect(daily.nutrition.totals.fiber_g).toBe(8.7);
    expect(daily.nutrition.remaining?.calories).toBe(
      profile.metrics.daily_targets.target_calories - 1051,
    );
    expect(daily.nutrition.remaining?.fiber_g).toBe(
      Math.round((profile.metrics.daily_targets.target_fiber_g - 8.7) * 10) /
        10,
    );
    expect(daily.workouts.length).toBe(1);
    expect(daily.workouts[0]?.session_volume_kg).toBe(2560);
    expect(daily.daily_metrics?.sleep_hours).toBe(7.5);

    const onlyBreakfast = await listMeals(env.DB, {
      start_date: "2026-12-20",
      end_date: "2026-12-20",
      meal_type: "breakfast",
    });
    expect(onlyBreakfast.count).toBe(1);
    expect(onlyBreakfast.totals.calories).toBe(401);
    expect(onlyBreakfast.totals.fiber_g).toBe(3.2);

    const updated = await updateMeal(
      env.DB,
      {
        id: breakfast.meal.id,
        calories: 450,
        description: "۲ عدد تخم‌مرغ، سنگدان و کمی کره",
      },
      "2026-12-20",
    );
    expect(updated?.meal.calories).toBe(450);
    expect(updated?.meal.protein_g).toBe(35.1); // preserved!
    expect(updated?.meal.fiber_g).toBe(3.2); // preserved!
    expect(updated?.daily_totals.calories).toBe(1100);
    expect(updated?.daily_totals.fiber_g).toBe(8.7);

    const updatedFiber = await updateMeal(
      env.DB,
      { id: breakfast.meal.id, fiber_g: 4.5 },
      "2026-12-20",
    );
    expect(updatedFiber?.meal.fiber_g).toBe(4.5);
    expect(updatedFiber?.daily_totals.fiber_g).toBe(10);

    expect(await updateMeal(env.DB, { id: 999999, calories: 100 })).toBeNull();

    const deleted = await deleteMeal(env.DB, breakfast.meal.id, "2026-12-20");
    expect(deleted?.deleted).toBe(true);
    expect(deleted?.daily_totals.calories).toBe(650);
    expect(deleted?.daily_totals.fiber_g).toBe(5.5);
    expect(await deleteMeal(env.DB, breakfast.meal.id)).toBeNull();
  });
});

describe("RAG memory (D1 + Workers AI + Vectorize)", () => {
  function createFakeEmbedding(seed: number): number[] {
    return Array.from({ length: EXPECTED_EMBEDDING_DIMENSIONS }, (_, i) =>
      i === 0 ? seed : 0,
    );
  }

  function createFakeRagEnv(options?: { failUpsert?: boolean }) {
    const vectors = new Map<
      string,
      { values: number[]; metadata: Record<string, string> }
    >();

    const fakeAi = {
      async run(_model: string, input: { text: string[] }) {
        const text = input.text[0] ?? "";
        const seed = text.includes("knee") || text.includes("زانو") ? 1 : 0.2;
        return { data: [createFakeEmbedding(seed)] };
      },
    } as unknown as Ai;

    const fakeVectorize = {
      async upsert(
        items: Array<{
          id: string;
          values: number[];
          metadata?: Record<string, string>;
        }>,
      ) {
        if (options?.failUpsert) {
          throw new Error("Vectorize unavailable");
        }
        for (const item of items) {
          vectors.set(item.id, {
            values: item.values,
            metadata: item.metadata ?? {},
          });
        }
        return { mutationId: "test" };
      },
      async query(
        _values: number[],
        queryOpts?: { topK?: number; filter?: { category?: string } },
      ) {
        const matches = [...vectors.entries()]
          .filter(([, v]) =>
            queryOpts?.filter?.category
              ? v.metadata.category === queryOpts.filter.category
              : true,
          )
          .map(([id, v]) => ({
            id,
            score: v.values[0] === 1 ? 0.95 : 0.41,
            metadata: v.metadata,
          }))
          .sort((a, b) => b.score - a.score)
          .slice(0, queryOpts?.topK ?? 5);
        return { count: matches.length, matches };
      },
    } as unknown as VectorizeIndex;

    return {
      env: { DB: env.DB, AI: fakeAi, VECTORIZE: fakeVectorize },
      vectors,
    };
  }

  it("saves notes to D1 + Vectorize and hydrates semantic search results", async () => {
    const { env: ragEnv } = createFakeRagEnv();

    const injury = await saveHealthNote(ragEnv, {
      date: "2026-12-18",
      category: "injury",
      content: "درد خفیف زانو موقع اسکوات سنگین",
    });
    await saveHealthNote(ragEnv, {
      date: "2026-12-19",
      category: "mood",
      content: "حوصله و انرژی بالا بعد از خواب خوب",
    });

    const allMatches = await searchHealthMemory(ragEnv, {
      query: "knee pain during squats",
      top_k: 5,
    });
    expect(allMatches.length).toBe(2);
    expect(allMatches[0]?.id).toBe(injury.id);
    expect(allMatches[0]?.score).toBe(0.95);

    const filtered = await searchHealthMemory(ragEnv, {
      query: "anything",
      top_k: 5,
      category: "mood",
    });
    expect(filtered.length).toBe(1);
    expect(filtered[0]?.category).toBe("mood");
  });

  it("rolls back D1 note if Vectorize upsert fails", async () => {
    const { env: ragEnv } = createFakeRagEnv({ failUpsert: true });

    await expect(
      saveHealthNote(ragEnv, {
        date: "2026-12-20",
        category: "general",
        content: "This should roll back",
      }),
    ).rejects.toThrow("Vectorize unavailable");

    const countRow = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM notes",
    ).first<{ count: number }>();
    expect(countRow?.count).toBe(0);
  });
});
