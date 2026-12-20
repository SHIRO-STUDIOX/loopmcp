import {
  calculateEstimated1RM,
  calculatePhysiologicalMetrics,
  calculateWorkoutVolume,
  countCalendarDaysInclusive,
  round1,
  round2,
} from "../domain/formulas";
import type {
  DailyLogResult,
  DailyMetricsRow,
  DailyNutritionTotals,
  DeleteMealResult,
  ExerciseProgressEntry,
  ExerciseProgressResult,
  ListMealsResult,
  LogDailyMetricsInput,
  LogDailyMetricsResult,
  LogMealInput,
  LogMealResult,
  LogWorkoutInput,
  LogWorkoutResult,
  MealRow,
  MealType,
  NoteCategory,
  NoteRow,
  PeriodSummaryResult,
  ReferenceDocDetail,
  ReferenceDocRow,
  ReferenceDocSummary,
  ReferenceDocType,
  UpdateMealInput,
  UpsertReferenceDocInput,
  UpsertUserProfileInput,
  UserProfileRow,
  UserProfileWithMetrics,
  WorkoutRow,
} from "../types";
import {
  DEFAULT_COACH_PERSONA,
  DEFAULT_PROTEIN_G_PER_KG,
  DEFAULT_TIMEZONE,
} from "../types";

export async function getUserProfileRow(
  db: D1Database,
): Promise<UserProfileRow | null> {
  const row = await db
    .prepare("SELECT * FROM user_profile WHERE id = 1")
    .first<UserProfileRow>();
  return row ?? null;
}

export async function getUserProfileWithMetrics(
  db: D1Database,
  referenceDate?: string,
): Promise<UserProfileWithMetrics | null> {
  const profile = await getUserProfileRow(db);
  if (!profile) {
    return null;
  }
  const metrics = calculatePhysiologicalMetrics(profile, referenceDate);
  return {
    profile,
    metrics,
    assistant_behavior_rules:
      profile.coach_persona || DEFAULT_COACH_PERSONA,
  };
}

export async function upsertUserProfile(
  db: D1Database,
  input: UpsertUserProfileInput,
  referenceDate?: string,
): Promise<UserProfileWithMetrics> {
  const existing = await getUserProfileRow(db);

  const name =
    input.name !== undefined ? input.name : (existing?.name ?? null);
  const targetWeightKg =
    input.target_weight_kg !== undefined
      ? input.target_weight_kg
      : (existing?.target_weight_kg ?? null);
  const bodyFatPct =
    input.body_fat_pct !== undefined
      ? input.body_fat_pct
      : (existing?.body_fat_pct ?? null);
  const calorieAdjustment =
    input.calorie_adjustment !== undefined
      ? input.calorie_adjustment
      : (existing?.calorie_adjustment ?? 0);
  const proteinGPerKg =
    input.protein_g_per_kg !== undefined
      ? input.protein_g_per_kg
      : (existing?.protein_g_per_kg ?? DEFAULT_PROTEIN_G_PER_KG);
  const timezone =
    input.timezone !== undefined
      ? input.timezone
      : (existing?.timezone ?? DEFAULT_TIMEZONE);
  const coachPersona =
    input.coach_persona !== undefined
      ? input.coach_persona
      : (existing?.coach_persona ?? DEFAULT_COACH_PERSONA);

  const row = await db
    .prepare(
      `INSERT INTO user_profile (
        id, name, gender, birth_date, height_cm, current_weight_kg,
        target_weight_kg, body_fat_pct, activity_level, goal,
        calorie_adjustment, protein_g_per_kg, timezone, coach_persona, updated_at
      ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        gender = excluded.gender,
        birth_date = excluded.birth_date,
        height_cm = excluded.height_cm,
        current_weight_kg = excluded.current_weight_kg,
        target_weight_kg = excluded.target_weight_kg,
        body_fat_pct = excluded.body_fat_pct,
        activity_level = excluded.activity_level,
        goal = excluded.goal,
        calorie_adjustment = excluded.calorie_adjustment,
        protein_g_per_kg = excluded.protein_g_per_kg,
        timezone = excluded.timezone,
        coach_persona = excluded.coach_persona,
        updated_at = CURRENT_TIMESTAMP
      RETURNING *`,
    )
    .bind(
      name,
      input.gender,
      input.birth_date,
      input.height_cm,
      input.current_weight_kg,
      targetWeightKg,
      bodyFatPct,
      input.activity_level,
      input.goal,
      calorieAdjustment,
      proteinGPerKg,
      timezone,
      coachPersona,
    )
    .first<UserProfileRow>();

  if (!row) {
    throw new Error("Failed to save user profile.");
  }

  const metrics = calculatePhysiologicalMetrics(row, referenceDate);
  return {
    profile: row,
    metrics,
    assistant_behavior_rules: row.coach_persona || DEFAULT_COACH_PERSONA,
  };
}

export async function getDailyNutritionTotals(
  db: D1Database,
  date: string,
): Promise<DailyNutritionTotals> {
  const row = await db
    .prepare(
      `SELECT
        COUNT(*) AS meals_count,
        COALESCE(SUM(calories), 0) AS calories,
        COALESCE(SUM(protein_g), 0) AS protein_g,
        COALESCE(SUM(carbs_g), 0) AS carbs_g,
        COALESCE(SUM(fat_g), 0) AS fat_g,
        COALESCE(SUM(fiber_g), 0) AS fiber_g
      FROM meals
      WHERE date = ?`,
    )
    .bind(date)
    .first<{
      meals_count: number;
      calories: number;
      protein_g: number;
      carbs_g: number;
      fat_g: number;
      fiber_g: number;
    }>();

  return {
    date,
    meals_count: row?.meals_count ?? 0,
    calories: Math.round(row?.calories ?? 0),
    protein_g: round1(row?.protein_g ?? 0),
    carbs_g: round1(row?.carbs_g ?? 0),
    fat_g: round1(row?.fat_g ?? 0),
    fiber_g: round1(row?.fiber_g ?? 0),
  };
}

export async function logMeal(
  db: D1Database,
  input: LogMealInput,
  referenceDate?: string,
): Promise<LogMealResult> {
  const meal = await db
    .prepare(
      `INSERT INTO meals (
        date, meal_type, description, calories, protein_g, carbs_g, fat_g, fiber_g
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      RETURNING *`,
    )
    .bind(
      input.date,
      input.meal_type,
      input.description.trim(),
      Math.round(input.calories),
      input.protein_g ?? 0,
      input.carbs_g ?? 0,
      input.fat_g ?? 0,
      input.fiber_g ?? 0,
    )
    .first<MealRow>();

  if (!meal) {
    throw new Error("Failed to insert meal.");
  }

  const [dailyTotals, profileWithMetrics] = await Promise.all([
    getDailyNutritionTotals(db, input.date),
    getUserProfileWithMetrics(db, referenceDate),
  ]);

  const dailyTargets = profileWithMetrics?.metrics.daily_targets ?? null;

  return {
    meal,
    daily_totals: dailyTotals,
    daily_targets: dailyTargets,
    remaining: computeRemainingMacros(dailyTotals, dailyTargets),
  };
}

function computeRemainingMacros(
  dailyTotals: DailyNutritionTotals,
  dailyTargets: LogMealResult["daily_targets"],
): LogMealResult["remaining"] {
  if (!dailyTargets) {
    return null;
  }
  return {
    calories: Math.round(dailyTargets.target_calories - dailyTotals.calories),
    protein_g: round1(dailyTargets.target_protein_g - dailyTotals.protein_g),
    carbs_g: round1(dailyTargets.target_carbs_g - dailyTotals.carbs_g),
    fat_g: round1(dailyTargets.target_fat_g - dailyTotals.fat_g),
    fiber_g: round1(dailyTargets.target_fiber_g - dailyTotals.fiber_g),
  };
}

export async function listMeals(
  db: D1Database,
  params: {
    start_date: string;
    end_date: string;
    meal_type?: MealType;
    limit?: number;
  },
): Promise<ListMealsResult> {
  countCalendarDaysInclusive(params.start_date, params.end_date);
  const safeLimit = Math.max(1, Math.min(500, Math.floor(params.limit ?? 100)));

  const query = params.meal_type
    ? db
        .prepare(
          `SELECT * FROM meals
           WHERE date BETWEEN ? AND ? AND meal_type = ?
           ORDER BY date ASC, id ASC
           LIMIT ?`,
        )
        .bind(params.start_date, params.end_date, params.meal_type, safeLimit)
    : db
        .prepare(
          `SELECT * FROM meals
           WHERE date BETWEEN ? AND ?
           ORDER BY date ASC, id ASC
           LIMIT ?`,
        )
        .bind(params.start_date, params.end_date, safeLimit);

  const result = await query.all<MealRow>();
  const meals = result.results ?? [];

  let calories = 0;
  let protein = 0;
  let carbs = 0;
  let fat = 0;
  let fiber = 0;
  for (const meal of meals) {
    calories += meal.calories;
    protein += meal.protein_g;
    carbs += meal.carbs_g;
    fat += meal.fat_g;
    fiber += meal.fiber_g ?? 0;
  }

  return {
    start_date: params.start_date,
    end_date: params.end_date,
    meal_type: params.meal_type ?? null,
    count: meals.length,
    totals: {
      calories: Math.round(calories),
      protein_g: round1(protein),
      carbs_g: round1(carbs),
      fat_g: round1(fat),
      fiber_g: round1(fiber),
    },
    meals,
  };
}

export async function getDailyLog(
  db: D1Database,
  date: string,
  referenceDate?: string,
): Promise<DailyLogResult> {
  const [mealsRes, workoutsRes, metricsRow, notesRes, profileWithMetrics] =
    await Promise.all([
      db
        .prepare("SELECT * FROM meals WHERE date = ? ORDER BY id ASC")
        .bind(date)
        .all<MealRow>(),
      db
        .prepare("SELECT * FROM workouts WHERE date = ? ORDER BY id ASC")
        .bind(date)
        .all<WorkoutRow>(),
      db
        .prepare("SELECT * FROM daily_metrics WHERE date = ?")
        .bind(date)
        .first<DailyMetricsRow>(),
      db
        .prepare(
          "SELECT * FROM notes WHERE date = ? ORDER BY created_at ASC, id ASC",
        )
        .bind(date)
        .all<NoteRow>(),
      getUserProfileWithMetrics(db, referenceDate),
    ]);

  const meals = mealsRes.results ?? [];
  let totalCalories = 0;
  let totalProtein = 0;
  let totalCarbs = 0;
  let totalFat = 0;
  let totalFiber = 0;
  for (const meal of meals) {
    totalCalories += meal.calories;
    totalProtein += meal.protein_g;
    totalCarbs += meal.carbs_g;
    totalFat += meal.fat_g;
    totalFiber += meal.fiber_g ?? 0;
  }

  const dailyTotals: DailyNutritionTotals = {
    date,
    meals_count: meals.length,
    calories: Math.round(totalCalories),
    protein_g: round1(totalProtein),
    carbs_g: round1(totalCarbs),
    fat_g: round1(totalFat),
    fiber_g: round1(totalFiber),
  };

  const dailyTargets = profileWithMetrics?.metrics.daily_targets ?? null;

  const workouts = (workoutsRes.results ?? []).map((w) => ({
    ...w,
    session_volume_kg: calculateWorkoutVolume(w.sets, w.reps, w.weight_kg),
    estimated_1rm_kg: calculateEstimated1RM(w.weight_kg, w.reps),
  }));

  return {
    date,
    meals,
    nutrition: {
      totals: dailyTotals,
      daily_targets: dailyTargets,
      remaining: computeRemainingMacros(dailyTotals, dailyTargets),
    },
    workouts,
    daily_metrics: metricsRow ?? null,
    notes: notesRes.results ?? [],
  };
}

export async function updateMeal(
  db: D1Database,
  input: UpdateMealInput,
  referenceDate?: string,
): Promise<LogMealResult | null> {
  const existing = await db
    .prepare("SELECT * FROM meals WHERE id = ?")
    .bind(input.id)
    .first<MealRow>();

  if (!existing) {
    return null;
  }

  const updated = await db
    .prepare(
      `UPDATE meals
       SET date = ?,
           meal_type = ?,
           description = ?,
           calories = ?,
           protein_g = ?,
           carbs_g = ?,
           fat_g = ?,
           fiber_g = ?
       WHERE id = ?
       RETURNING *`,
    )
    .bind(
      input.date ?? existing.date,
      input.meal_type ?? existing.meal_type,
      input.description !== undefined
        ? input.description.trim()
        : existing.description,
      input.calories !== undefined
        ? Math.round(input.calories)
        : existing.calories,
      input.protein_g !== undefined ? input.protein_g : existing.protein_g,
      input.carbs_g !== undefined ? input.carbs_g : existing.carbs_g,
      input.fat_g !== undefined ? input.fat_g : existing.fat_g,
      input.fiber_g !== undefined ? input.fiber_g : (existing.fiber_g ?? 0),
      input.id,
    )
    .first<MealRow>();

  if (!updated) {
    throw new Error("Failed to update meal.");
  }

  const [dailyTotals, profileWithMetrics] = await Promise.all([
    getDailyNutritionTotals(db, updated.date),
    getUserProfileWithMetrics(db, referenceDate),
  ]);

  const dailyTargets = profileWithMetrics?.metrics.daily_targets ?? null;

  return {
    meal: updated,
    daily_totals: dailyTotals,
    daily_targets: dailyTargets,
    remaining: computeRemainingMacros(dailyTotals, dailyTargets),
  };
}

export async function deleteMeal(
  db: D1Database,
  id: number,
  referenceDate?: string,
): Promise<DeleteMealResult | null> {
  const deleted = await db
    .prepare("DELETE FROM meals WHERE id = ? RETURNING *")
    .bind(id)
    .first<MealRow>();

  if (!deleted) {
    return null;
  }

  const [dailyTotals, profileWithMetrics] = await Promise.all([
    getDailyNutritionTotals(db, deleted.date),
    getUserProfileWithMetrics(db, referenceDate),
  ]);

  const dailyTargets = profileWithMetrics?.metrics.daily_targets ?? null;

  return {
    deleted: true,
    meal: deleted,
    daily_totals: dailyTotals,
    daily_targets: dailyTargets,
    remaining: computeRemainingMacros(dailyTotals, dailyTargets),
  };
}

export async function logWorkout(
  db: D1Database,
  input: LogWorkoutInput,
): Promise<LogWorkoutResult> {
  const weightKg = input.weight_kg ?? 0;
  const normalizedExerciseName = input.exercise_name.trim().replace(/\s+/g, " ");

  const workout = await db
    .prepare(
      `INSERT INTO workouts (
        date, exercise_name, sets, reps, weight_kg, rpe
      ) VALUES (?, ?, ?, ?, ?, ?)
      RETURNING *`,
    )
    .bind(
      input.date,
      normalizedExerciseName,
      input.sets,
      input.reps,
      weightKg,
      input.rpe ?? null,
    )
    .first<WorkoutRow>();

  if (!workout) {
    throw new Error("Failed to insert workout entry.");
  }

  return {
    workout,
    session_volume_kg: calculateWorkoutVolume(
      workout.sets,
      workout.reps,
      workout.weight_kg,
    ),
    estimated_1rm_kg: calculateEstimated1RM(workout.weight_kg, workout.reps),
  };
}

export async function logDailyMetrics(
  db: D1Database,
  input: LogDailyMetricsInput,
): Promise<LogDailyMetricsResult> {
  const row = await db
    .prepare(
      `INSERT INTO daily_metrics (
        date, weight_kg, sleep_hours, water_liters, steps, energy_level, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(date) DO UPDATE SET
        weight_kg = COALESCE(excluded.weight_kg, daily_metrics.weight_kg),
        sleep_hours = COALESCE(excluded.sleep_hours, daily_metrics.sleep_hours),
        water_liters = COALESCE(excluded.water_liters, daily_metrics.water_liters),
        steps = COALESCE(excluded.steps, daily_metrics.steps),
        energy_level = COALESCE(excluded.energy_level, daily_metrics.energy_level),
        updated_at = CURRENT_TIMESTAMP
      RETURNING *`,
    )
    .bind(
      input.date,
      input.weight_kg ?? null,
      input.sleep_hours ?? null,
      input.water_liters ?? null,
      input.steps ?? null,
      input.energy_level ?? null,
    )
    .first<DailyMetricsRow>();

  if (!row) {
    throw new Error("Failed to upsert daily metrics.");
  }

  let profileWeightUpdated = false;
  let updatedCurrentWeightKg: number | null = null;

  if (input.weight_kg !== null && input.weight_kg !== undefined) {
    const latestWeight = await db
      .prepare(
        "SELECT MAX(date) AS latest_date FROM daily_metrics WHERE weight_kg IS NOT NULL",
      )
      .first<{ latest_date: string | null }>();

    if (!latestWeight?.latest_date || input.date >= latestWeight.latest_date) {
      const updateResult = await db
        .prepare(
          `UPDATE user_profile
           SET current_weight_kg = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = 1`,
        )
        .bind(input.weight_kg)
        .run();

      if ((updateResult.meta?.changes ?? 0) > 0) {
        profileWeightUpdated = true;
        updatedCurrentWeightKg = input.weight_kg;
      }
    }
  }

  return {
    metrics: row,
    profile_weight_updated: profileWeightUpdated,
    updated_current_weight_kg: updatedCurrentWeightKg,
  };
}

export async function getPeriodSummary(
  db: D1Database,
  startDate: string,
  endDate: string,
  referenceDate?: string,
): Promise<PeriodSummaryResult> {
  const totalCalendarDays = countCalendarDaysInclusive(startDate, endDate);

  const [
    nutritionAgg,
    workoutAgg,
    metricsAgg,
    startWeightRow,
    endWeightRow,
    profileWithMetrics,
  ] = await Promise.all([
    db
      .prepare(
        `SELECT
          COUNT(*) AS days_logged,
          COALESCE(SUM(meals_count), 0) AS total_meals,
          COALESCE(AVG(daily_calories), 0) AS avg_calories,
          COALESCE(AVG(daily_protein), 0) AS avg_protein,
          COALESCE(AVG(daily_carbs), 0) AS avg_carbs,
          COALESCE(AVG(daily_fat), 0) AS avg_fat,
          COALESCE(AVG(daily_fiber), 0) AS avg_fiber
        FROM (
          SELECT
            date,
            COUNT(*) AS meals_count,
            SUM(calories) AS daily_calories,
            SUM(protein_g) AS daily_protein,
            SUM(carbs_g) AS daily_carbs,
            SUM(fat_g) AS daily_fat,
            SUM(COALESCE(fiber_g, 0)) AS daily_fiber
          FROM meals
          WHERE date BETWEEN ? AND ?
          GROUP BY date
        )`,
      )
      .bind(startDate, endDate)
      .first<{
        days_logged: number;
        total_meals: number;
        avg_calories: number;
        avg_protein: number;
        avg_carbs: number;
        avg_fat: number;
        avg_fiber: number;
      }>(),
    db
      .prepare(
        `SELECT
          COUNT(*) AS total_workout_entries,
          COUNT(DISTINCT date) AS workout_days,
          COALESCE(SUM(sets * reps * weight_kg), 0) AS total_volume_kg
        FROM workouts
        WHERE date BETWEEN ? AND ?`,
      )
      .bind(startDate, endDate)
      .first<{
        total_workout_entries: number;
        workout_days: number;
        total_volume_kg: number;
      }>(),
    db
      .prepare(
        `SELECT
          COUNT(*) AS days_with_metrics,
          AVG(sleep_hours) AS avg_sleep_hours,
          AVG(water_liters) AS avg_water_liters,
          AVG(steps) AS avg_steps,
          AVG(energy_level) AS avg_energy_level
        FROM daily_metrics
        WHERE date BETWEEN ? AND ?`,
      )
      .bind(startDate, endDate)
      .first<{
        days_with_metrics: number;
        avg_sleep_hours: number | null;
        avg_water_liters: number | null;
        avg_steps: number | null;
        avg_energy_level: number | null;
      }>(),
    db
      .prepare(
        `SELECT weight_kg
         FROM daily_metrics
         WHERE date BETWEEN ? AND ? AND weight_kg IS NOT NULL
         ORDER BY date ASC
         LIMIT 1`,
      )
      .bind(startDate, endDate)
      .first<{ weight_kg: number }>(),
    db
      .prepare(
        `SELECT weight_kg
         FROM daily_metrics
         WHERE date BETWEEN ? AND ? AND weight_kg IS NOT NULL
         ORDER BY date DESC
         LIMIT 1`,
      )
      .bind(startDate, endDate)
      .first<{ weight_kg: number }>(),
    getUserProfileWithMetrics(db, referenceDate),
  ]);

  const daysLogged = nutritionAgg?.days_logged ?? 0;
  const avgDailyCalories =
    daysLogged > 0 ? Math.round(nutritionAgg?.avg_calories ?? 0) : 0;
  const avgDailyProtein =
    daysLogged > 0 ? round1(nutritionAgg?.avg_protein ?? 0) : 0;
  const avgDailyCarbs =
    daysLogged > 0 ? round1(nutritionAgg?.avg_carbs ?? 0) : 0;
  const avgDailyFat = daysLogged > 0 ? round1(nutritionAgg?.avg_fat ?? 0) : 0;
  const avgDailyFiber =
    daysLogged > 0 ? round1(nutritionAgg?.avg_fiber ?? 0) : 0;

  const tdee = profileWithMetrics?.metrics.tdee ?? null;
  const targets = profileWithMetrics?.metrics.daily_targets ?? null;

  const startWeight = startWeightRow?.weight_kg ?? null;
  const endWeight = endWeightRow?.weight_kg ?? null;
  const weightDelta =
    startWeight !== null && endWeight !== null
      ? round2(endWeight - startWeight)
      : null;

  return {
    period: {
      start_date: startDate,
      end_date: endDate,
      total_calendar_days: totalCalendarDays,
    },
    nutrition: {
      days_logged: daysLogged,
      total_meals: nutritionAgg?.total_meals ?? 0,
      avg_daily_calories: avgDailyCalories,
      avg_daily_protein_g: avgDailyProtein,
      avg_daily_carbs_g: avgDailyCarbs,
      avg_daily_fat_g: avgDailyFat,
      avg_daily_fiber_g: avgDailyFiber,
      tdee,
      target_calories: targets?.target_calories ?? null,
      target_protein_g: targets?.target_protein_g ?? null,
      target_carbs_g: targets?.target_carbs_g ?? null,
      target_fat_g: targets?.target_fat_g ?? null,
      target_fiber_g: targets?.target_fiber_g ?? null,
      avg_daily_vs_tdee:
        daysLogged > 0 && tdee !== null ? avgDailyCalories - tdee : null,
      avg_daily_vs_target_calories:
        daysLogged > 0 && targets !== null
          ? avgDailyCalories - targets.target_calories
          : null,
      avg_daily_vs_target_protein_g:
        daysLogged > 0 && targets !== null
          ? round1(avgDailyProtein - targets.target_protein_g)
          : null,
      avg_daily_vs_target_fiber_g:
        daysLogged > 0 && targets !== null
          ? round1(avgDailyFiber - targets.target_fiber_g)
          : null,
    },
    training: {
      total_workout_entries: workoutAgg?.total_workout_entries ?? 0,
      workout_days: workoutAgg?.workout_days ?? 0,
      total_volume_kg: round2(workoutAgg?.total_volume_kg ?? 0),
    },
    body_and_recovery: {
      days_with_metrics: metricsAgg?.days_with_metrics ?? 0,
      start_weight_kg: startWeight,
      end_weight_kg: endWeight,
      weight_delta_kg: weightDelta,
      avg_sleep_hours:
        metricsAgg?.avg_sleep_hours !== null &&
        metricsAgg?.avg_sleep_hours !== undefined
          ? round2(metricsAgg.avg_sleep_hours)
          : null,
      avg_water_liters:
        metricsAgg?.avg_water_liters !== null &&
        metricsAgg?.avg_water_liters !== undefined
          ? round2(metricsAgg.avg_water_liters)
          : null,
      avg_steps:
        metricsAgg?.avg_steps !== null && metricsAgg?.avg_steps !== undefined
          ? Math.round(metricsAgg.avg_steps)
          : null,
      avg_energy_level:
        metricsAgg?.avg_energy_level !== null &&
        metricsAgg?.avg_energy_level !== undefined
          ? round1(metricsAgg.avg_energy_level)
          : null,
    },
  };
}

export async function getExerciseProgress(
  db: D1Database,
  exerciseName: string,
  limitEntries = 20,
): Promise<ExerciseProgressResult> {
  const normalizedName = exerciseName.trim().replace(/\s+/g, " ");
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limitEntries)));

  // Fetch the most recent N entries, then return them chronologically (oldest -> newest).
  const queryResult = await db
    .prepare(
      `SELECT id, date, exercise_name, sets, reps, weight_kg, rpe, created_at
       FROM workouts
       WHERE LOWER(exercise_name) = LOWER(?)
       ORDER BY date DESC, id DESC
       LIMIT ?`,
    )
    .bind(normalizedName, safeLimit)
    .all<WorkoutRow>();

  const rows = [...(queryResult.results ?? [])].reverse();

  let maxWeight: number | null = null;
  let maxEstimated1RM: number | null = null;
  let bestVolumeSession: number | null = null;
  let totalVolume = 0;

  const entries: ExerciseProgressEntry[] = rows.map((row) => {
    const volume = calculateWorkoutVolume(row.sets, row.reps, row.weight_kg);
    const e1rm = calculateEstimated1RM(row.weight_kg, row.reps);

    totalVolume += volume;
    if (maxWeight === null || row.weight_kg > maxWeight) {
      maxWeight = row.weight_kg;
    }
    if (maxEstimated1RM === null || e1rm > maxEstimated1RM) {
      maxEstimated1RM = e1rm;
    }
    if (bestVolumeSession === null || volume > bestVolumeSession) {
      bestVolumeSession = volume;
    }

    return {
      id: row.id,
      date: row.date,
      sets: row.sets,
      reps: row.reps,
      weight_kg: row.weight_kg,
      rpe: row.rpe,
      total_volume_kg: volume,
      estimated_1rm_kg: e1rm,
    };
  });

  return {
    exercise_name: rows[0]?.exercise_name ?? normalizedName,
    entries_count: entries.length,
    summary: {
      max_weight_kg: maxWeight,
      max_estimated_1rm_kg: maxEstimated1RM,
      best_volume_session_kg: bestVolumeSession,
      total_volume_kg: round2(totalVolume),
    },
    entries,
  };
}

export async function insertNote(
  db: D1Database,
  id: string,
  date: string,
  category: NoteCategory,
  content: string,
): Promise<NoteRow> {
  const row = await db
    .prepare(
      `INSERT INTO notes (id, date, category, content)
       VALUES (?, ?, ?, ?)
       RETURNING *`,
    )
    .bind(id, date, category, content.trim())
    .first<NoteRow>();

  if (!row) {
    throw new Error("Failed to insert note.");
  }

  return row;
}

export async function deleteNoteById(
  db: D1Database,
  id: string,
): Promise<void> {
  await db.prepare("DELETE FROM notes WHERE id = ?").bind(id).run();
}

export async function getNotesByIds(
  db: D1Database,
  ids: string[],
): Promise<NoteRow[]> {
  if (ids.length === 0) {
    return [];
  }
  const placeholders = ids.map(() => "?").join(", ");
  const result = await db
    .prepare(`SELECT * FROM notes WHERE id IN (${placeholders})`)
    .bind(...ids)
    .all<NoteRow>();
  return result.results ?? [];
}

const SLUG_REGEX = /^[a-z0-9][a-z0-9-_]{0,79}$/;

export function normalizeReferenceSlug(slug: string): string {
  const normalized = slug.trim().toLowerCase();
  if (!SLUG_REGEX.test(normalized)) {
    throw new Error(
      "Invalid slug. Use 1-80 lowercase letters, digits, hyphens, or underscores.",
    );
  }
  return normalized;
}

function mapReferenceDocSummary(row: {
  slug: string;
  title: string;
  doc_type: ReferenceDocType;
  is_active: number;
  version: number;
  char_count: number;
  created_at: string;
  updated_at: string;
}): ReferenceDocSummary {
  return {
    slug: row.slug,
    title: row.title,
    doc_type: row.doc_type,
    is_active: row.is_active === 1,
    version: row.version,
    char_count: row.char_count,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function upsertReferenceDoc(
  db: D1Database,
  input: UpsertReferenceDocInput,
): Promise<ReferenceDocDetail> {
  const slug = normalizeReferenceSlug(input.slug);
  const title = input.title.trim();
  const contentMd = input.content_md;
  const docType = input.doc_type ?? "general";
  const isActive = input.is_active === false ? 0 : 1;

  if (!title) {
    throw new Error("title is required.");
  }
  if (!contentMd.trim()) {
    throw new Error("content_md cannot be empty.");
  }

  const row = await db
    .prepare(
      `INSERT INTO reference_docs (
        slug, title, doc_type, content_md, is_active, version, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      ON CONFLICT(slug) DO UPDATE SET
        title = excluded.title,
        doc_type = excluded.doc_type,
        content_md = excluded.content_md,
        is_active = excluded.is_active,
        version = reference_docs.version + 1,
        updated_at = CURRENT_TIMESTAMP
      RETURNING *`,
    )
    .bind(slug, title, docType, contentMd, isActive)
    .first<ReferenceDocRow>();

  if (!row) {
    throw new Error("Failed to save reference document.");
  }

  return {
    ...mapReferenceDocSummary({ ...row, char_count: row.content_md.length }),
    content_md: row.content_md,
  };
}

export async function listReferenceDocs(
  db: D1Database,
  options?: { doc_type?: ReferenceDocType; active_only?: boolean },
): Promise<ReferenceDocSummary[]> {
  const conditions: string[] = [];
  const binds: unknown[] = [];

  if (options?.doc_type) {
    conditions.push("doc_type = ?");
    binds.push(options.doc_type);
  }
  if (options?.active_only) {
    conditions.push("is_active = 1");
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const stmt = db.prepare(
    `SELECT slug, title, doc_type, is_active, version, LENGTH(content_md) AS char_count, created_at, updated_at
     FROM reference_docs
     ${whereClause}
     ORDER BY is_active DESC, updated_at DESC, slug ASC`,
  );

  const result = await (binds.length > 0 ? stmt.bind(...binds) : stmt).all<{
    slug: string;
    title: string;
    doc_type: ReferenceDocType;
    is_active: number;
    version: number;
    char_count: number;
    created_at: string;
    updated_at: string;
  }>();

  return (result.results ?? []).map(mapReferenceDocSummary);
}

export async function getReferenceDocBySlug(
  db: D1Database,
  slug: string,
): Promise<ReferenceDocDetail | null> {
  const normalized = normalizeReferenceSlug(slug);
  const row = await db
    .prepare("SELECT * FROM reference_docs WHERE slug = ?")
    .bind(normalized)
    .first<ReferenceDocRow>();
  if (!row) {
    return null;
  }
  return {
    ...mapReferenceDocSummary({ ...row, char_count: row.content_md.length }),
    content_md: row.content_md,
  };
}

export async function deleteReferenceDocBySlug(
  db: D1Database,
  slug: string,
): Promise<boolean> {
  const normalized = normalizeReferenceSlug(slug);
  const result = await db
    .prepare("DELETE FROM reference_docs WHERE slug = ?")
    .bind(normalized)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

export interface FullBackupPayload {
  schema_version: 1;
  exported_at: string;
  counts: {
    user_profile: number;
    meals: number;
    workouts: number;
    daily_metrics: number;
    notes: number;
    reference_docs: number;
  };
  data: {
    user_profile: UserProfileRow[];
    meals: MealRow[];
    workouts: WorkoutRow[];
    daily_metrics: DailyMetricsRow[];
    notes: NoteRow[];
    reference_docs: ReferenceDocRow[];
  };
}

/**
 * Exports all domain tables (excluding transient OAuth session/token tables)
 * in a single D1 batch snapshot for consistent JSON backups.
 */
export async function exportDomainBackup(
  db: D1Database,
): Promise<FullBackupPayload> {
  const [
    profileRes,
    mealsRes,
    workoutsRes,
    metricsRes,
    notesRes,
    docsRes,
  ] = await db.batch([
    db.prepare("SELECT * FROM user_profile ORDER BY id ASC"),
    db.prepare("SELECT * FROM meals ORDER BY date ASC, id ASC"),
    db.prepare("SELECT * FROM workouts ORDER BY date ASC, id ASC"),
    db.prepare("SELECT * FROM daily_metrics ORDER BY date ASC"),
    db.prepare("SELECT * FROM notes ORDER BY date ASC, created_at ASC"),
    db.prepare("SELECT * FROM reference_docs ORDER BY slug ASC"),
  ]);

  const userProfile = (profileRes?.results ?? []) as UserProfileRow[];
  const meals = (mealsRes?.results ?? []) as MealRow[];
  const workouts = (workoutsRes?.results ?? []) as WorkoutRow[];
  const dailyMetrics = (metricsRes?.results ?? []) as DailyMetricsRow[];
  const notes = (notesRes?.results ?? []) as NoteRow[];
  const referenceDocs = (docsRes?.results ?? []) as ReferenceDocRow[];

  return {
    schema_version: 1,
    exported_at: new Date().toISOString(),
    counts: {
      user_profile: userProfile.length,
      meals: meals.length,
      workouts: workouts.length,
      daily_metrics: dailyMetrics.length,
      notes: notes.length,
      reference_docs: referenceDocs.length,
    },
    data: {
      user_profile: userProfile,
      meals,
      workouts,
      daily_metrics: dailyMetrics,
      notes,
      reference_docs: referenceDocs,
    },
  };
}
