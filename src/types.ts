export interface Env {
  DB: D1Database;
  VECTORIZE: VectorizeIndex;
  AI: Ai;
  MCP_API_KEY: string;
}

export type Gender = "male" | "female";

export type ActivityLevel =
  | "sedentary"
  | "light"
  | "moderate"
  | "active"
  | "very_active";

export type Goal = "lose_fat" | "maintain" | "build_muscle";

export type MealType = "breakfast" | "lunch" | "dinner" | "snack";

export type NoteCategory =
  | "injury"
  | "mood"
  | "craving"
  | "sleep"
  | "coach_tip"
  | "general";

export type BmiCategory = "underweight" | "normal" | "overweight" | "obese";

export type BmrFormula = "mifflin_st_jeor" | "katch_mcardle";

export const DEFAULT_COACH_PERSONA =
  "Friendly, concise, evidence-based fitness and nutrition coach speaking in Persian.";

export const DEFAULT_TIMEZONE = "Asia/Tehran";
export const DEFAULT_PROTEIN_G_PER_KG = 1.8;

export interface UserProfileRow {
  id: 1;
  name: string | null;
  gender: Gender;
  birth_date: string;
  height_cm: number;
  current_weight_kg: number;
  target_weight_kg: number | null;
  body_fat_pct: number | null;
  activity_level: ActivityLevel;
  goal: Goal;
  calorie_adjustment: number;
  protein_g_per_kg: number;
  timezone: string;
  coach_persona: string;
  updated_at: string;
}

export interface UpsertUserProfileInput {
  name?: string | null;
  gender: Gender;
  birth_date: string;
  height_cm: number;
  current_weight_kg: number;
  target_weight_kg?: number | null;
  body_fat_pct?: number | null;
  activity_level: ActivityLevel;
  goal: Goal;
  calorie_adjustment?: number;
  protein_g_per_kg?: number;
  timezone?: string;
  coach_persona?: string;
}

export interface BmiResult {
  value: number;
  category: BmiCategory;
}

export interface BmrResult {
  mifflin_st_jeor: number;
  katch_mcardle: number | null;
  lean_body_mass_kg: number | null;
  primary_formula: BmrFormula;
  primary_value: number;
}

export interface MacroTargets {
  calorie_adjustment_applied: number;
  target_calories: number;
  target_protein_g: number;
  target_fat_g: number;
  target_carbs_g: number;
  target_fiber_g: number;
}

export interface PhysiologicalMetrics {
  reference_date: string;
  age_years: number;
  bmi: BmiResult;
  bmr: BmrResult;
  activity_multiplier: number;
  tdee: number;
  daily_targets: MacroTargets;
}

export interface UserProfileWithMetrics {
  profile: UserProfileRow;
  metrics: PhysiologicalMetrics;
  assistant_behavior_rules: string;
}

export interface MealRow {
  id: number;
  date: string;
  meal_type: MealType;
  description: string;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
  created_at: string;
}

export interface LogMealInput {
  date: string;
  meal_type: MealType;
  description: string;
  calories: number;
  protein_g?: number;
  carbs_g?: number;
  fat_g?: number;
  fiber_g?: number;
}

export interface DailyNutritionTotals {
  date: string;
  meals_count: number;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
}

export interface LogMealResult {
  meal: MealRow;
  daily_totals: DailyNutritionTotals;
  daily_targets: MacroTargets | null;
  remaining: {
    calories: number;
    protein_g: number;
    carbs_g: number;
    fat_g: number;
    fiber_g: number;
  } | null;
}

export interface UpdateMealInput {
  id: number;
  date?: string;
  meal_type?: MealType;
  description?: string;
  calories?: number;
  protein_g?: number;
  carbs_g?: number;
  fat_g?: number;
  fiber_g?: number;
}

export interface DeleteMealResult {
  deleted: true;
  meal: MealRow;
  daily_totals: DailyNutritionTotals;
  daily_targets: MacroTargets | null;
  remaining: {
    calories: number;
    protein_g: number;
    carbs_g: number;
    fat_g: number;
    fiber_g: number;
  } | null;
}

export interface ListMealsResult {
  start_date: string;
  end_date: string;
  meal_type: MealType | null;
  count: number;
  totals: {
    calories: number;
    protein_g: number;
    carbs_g: number;
    fat_g: number;
    fiber_g: number;
  };
  meals: MealRow[];
}

export interface DailyLogWorkoutEntry extends WorkoutRow {
  session_volume_kg: number;
  estimated_1rm_kg: number;
}

export interface DailyLogResult {
  date: string;
  meals: MealRow[];
  nutrition: {
    totals: DailyNutritionTotals;
    daily_targets: MacroTargets | null;
    remaining: {
      calories: number;
      protein_g: number;
      carbs_g: number;
      fat_g: number;
      fiber_g: number;
    } | null;
  };
  workouts: DailyLogWorkoutEntry[];
  daily_metrics: DailyMetricsRow | null;
  notes: NoteRow[];
}

export interface WorkoutRow {
  id: number;
  date: string;
  exercise_name: string;
  sets: number;
  reps: number;
  weight_kg: number;
  rpe: number | null;
  created_at: string;
}

export interface LogWorkoutInput {
  date: string;
  exercise_name: string;
  sets: number;
  reps: number;
  weight_kg?: number;
  rpe?: number | null;
}

export interface LogWorkoutResult {
  workout: WorkoutRow;
  session_volume_kg: number;
  estimated_1rm_kg: number;
}

export interface DailyMetricsRow {
  date: string;
  weight_kg: number | null;
  sleep_hours: number | null;
  water_liters: number | null;
  steps: number | null;
  energy_level: number | null;
  updated_at: string;
}

export interface LogDailyMetricsInput {
  date: string;
  weight_kg?: number | null;
  sleep_hours?: number | null;
  water_liters?: number | null;
  steps?: number | null;
  energy_level?: number | null;
}

export interface LogDailyMetricsResult {
  metrics: DailyMetricsRow;
  profile_weight_updated: boolean;
  updated_current_weight_kg: number | null;
}

export interface NoteRow {
  id: string;
  date: string;
  category: NoteCategory;
  content: string;
  created_at: string;
}

export interface SaveNoteInput {
  date: string;
  category: NoteCategory;
  content: string;
}

export interface HealthMemoryMatch {
  id: string;
  score: number;
  date: string;
  category: NoteCategory;
  content: string;
  created_at: string;
}

export interface PeriodSummaryResult {
  period: {
    start_date: string;
    end_date: string;
    total_calendar_days: number;
  };
  nutrition: {
    days_logged: number;
    total_meals: number;
    avg_daily_calories: number;
    avg_daily_protein_g: number;
    avg_daily_carbs_g: number;
    avg_daily_fat_g: number;
    avg_daily_fiber_g: number;
    tdee: number | null;
    target_calories: number | null;
    target_protein_g: number | null;
    target_carbs_g: number | null;
    target_fat_g: number | null;
    target_fiber_g: number | null;
    avg_daily_vs_tdee: number | null;
    avg_daily_vs_target_calories: number | null;
    avg_daily_vs_target_protein_g: number | null;
    avg_daily_vs_target_fiber_g: number | null;
  };
  training: {
    total_workout_entries: number;
    workout_days: number;
    total_volume_kg: number;
  };
  body_and_recovery: {
    days_with_metrics: number;
    start_weight_kg: number | null;
    end_weight_kg: number | null;
    weight_delta_kg: number | null;
    avg_sleep_hours: number | null;
    avg_water_liters: number | null;
    avg_steps: number | null;
    avg_energy_level: number | null;
  };
}

export interface ExerciseProgressEntry {
  id: number;
  date: string;
  sets: number;
  reps: number;
  weight_kg: number;
  rpe: number | null;
  total_volume_kg: number;
  estimated_1rm_kg: number;
}

export interface ExerciseProgressResult {
  exercise_name: string;
  entries_count: number;
  summary: {
    max_weight_kg: number | null;
    max_estimated_1rm_kg: number | null;
    best_volume_session_kg: number | null;
    total_volume_kg: number;
  };
  entries: ExerciseProgressEntry[];
}

export type ReferenceDocType =
  | "diet_plan"
  | "training_plan"
  | "rules"
  | "medical"
  | "general";

export interface ReferenceDocRow {
  slug: string;
  title: string;
  doc_type: ReferenceDocType;
  content_md: string;
  is_active: number;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface ReferenceDocSummary {
  slug: string;
  title: string;
  doc_type: ReferenceDocType;
  is_active: boolean;
  version: number;
  char_count: number;
  created_at: string;
  updated_at: string;
}

export interface ReferenceDocDetail extends ReferenceDocSummary {
  content_md: string;
}

export interface UpsertReferenceDocInput {
  slug: string;
  title: string;
  doc_type?: ReferenceDocType;
  content_md: string;
  is_active?: boolean;
}

export interface OAuthClientRow {
  client_id: string;
  client_name: string | null;
  redirect_uris_json: string;
  token_endpoint_auth_method: string;
  created_at: number;
}

export interface OAuthCodeRow {
  code_hash: string;
  client_id: string;
  redirect_uri: string;
  code_challenge: string;
  code_challenge_method: "S256";
  scope: string;
  expires_at: number;
}

export interface OAuthTokenRow {
  access_token_hash: string;
  refresh_token_hash: string | null;
  client_id: string;
  scope: string;
  access_expires_at: number;
  refresh_expires_at: number;
  created_at: number;
}
