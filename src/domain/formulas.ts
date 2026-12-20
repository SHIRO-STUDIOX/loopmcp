import type {
  ActivityLevel,
  BmiCategory,
  BmiResult,
  BmrResult,
  Gender,
  Goal,
  MacroTargets,
  PhysiologicalMetrics,
  UserProfileRow,
} from "../types";

export const ACTIVITY_MULTIPLIERS: Readonly<Record<ActivityLevel, number>> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  very_active: 1.9,
};

export const DEFAULT_CALORIE_ADJUSTMENTS: Readonly<Record<Goal, number>> = {
  lose_fat: -500,
  maintain: 0,
  build_muscle: 300,
};

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Checks whether a string is a valid calendar date formatted as YYYY-MM-DD.
 */
export function isValidDateString(dateStr: string): boolean {
  if (!DATE_REGEX.test(dateStr)) {
    return false;
  }
  const parts = dateStr.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }

  const utcDate = new Date(Date.UTC(year, month - 1, day));
  return (
    utcDate.getUTCFullYear() === year &&
    utcDate.getUTCMonth() === month - 1 &&
    utcDate.getUTCDate() === day
  );
}

/**
 * Returns today's date (YYYY-MM-DD) in the given IANA timezone.
 * Falls back to UTC if the timezone identifier is invalid.
 */
export function getTodayInTimezone(
  timezone = "Asia/Tehran",
  now: Date = new Date(),
): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/**
 * Computes inclusive calendar day count between two YYYY-MM-DD dates.
 */
export function countCalendarDaysInclusive(
  startDate: string,
  endDate: string,
): number {
  if (!isValidDateString(startDate) || !isValidDateString(endDate)) {
    throw new Error("Invalid date format; expected YYYY-MM-DD.");
  }
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const end = Date.parse(`${endDate}T00:00:00Z`);
  if (end < start) {
    throw new Error("end_date must be greater than or equal to start_date.");
  }
  return Math.floor((end - start) / 86_400_000) + 1;
}

/**
 * Computes exact age in completed years from birth_date relative to referenceDate.
 */
export function calculateAge(
  birthDate: string,
  referenceDate: string = new Date().toISOString().slice(0, 10),
): number {
  if (!isValidDateString(birthDate) || !isValidDateString(referenceDate)) {
    throw new Error("Invalid date format; expected YYYY-MM-DD.");
  }

  const [bYear, bMonth, bDay] = birthDate.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  const [rYear, rMonth, rDay] = referenceDate.split("-").map(Number) as [
    number,
    number,
    number,
  ];

  let age = rYear - bYear;
  if (rMonth < bMonth || (rMonth === bMonth && rDay < bDay)) {
    age -= 1;
  }

  if (age < 0) {
    throw new Error("birth_date cannot be in the future.");
  }

  return age;
}

/**
 * Computes Body Mass Index (BMI) and WHO classification category.
 */
export function calculateBmi(weightKg: number, heightCm: number): BmiResult {
  if (weightKg <= 0 || heightCm <= 0) {
    throw new Error("weight_kg and height_cm must be positive numbers.");
  }
  const heightM = heightCm / 100;
  const rawBmi = weightKg / (heightM * heightM);

  let category: BmiCategory;
  if (rawBmi < 18.5) {
    category = "underweight";
  } else if (rawBmi < 25) {
    category = "normal";
  } else if (rawBmi < 30) {
    category = "overweight";
  } else {
    category = "obese";
  }

  return {
    value: round1(rawBmi),
    category,
  };
}

/**
 * Computes Basal Metabolic Rate (BMR) using the Mifflin-St Jeor equation.
 */
export function calculateBmrMifflinStJeor(
  weightKg: number,
  heightCm: number,
  ageYears: number,
  gender: Gender,
): number {
  const base = 10 * weightKg + 6.25 * heightCm - 5 * ageYears;
  const adjustment = gender === "male" ? 5 : -161;
  return Math.round(base + adjustment);
}

/**
 * Computes Lean Body Mass and BMR using the Katch-McArdle equation.
 */
export function calculateBmrKatchMcArdle(
  weightKg: number,
  bodyFatPct: number,
): { lean_body_mass_kg: number; bmr: number } {
  if (bodyFatPct <= 0 || bodyFatPct >= 80) {
    throw new Error("body_fat_pct must be between 0 and 80 (exclusive).");
  }
  const leanBodyMass = weightKg * (1 - bodyFatPct / 100);
  const bmr = 370 + 21.6 * leanBodyMass;
  return {
    lean_body_mass_kg: round1(leanBodyMass),
    bmr: Math.round(bmr),
  };
}

/**
 * Computes BMR using both formulas when body_fat_pct is provided.
 * Uses Katch-McArdle as primary when available, otherwise Mifflin-St Jeor.
 */
export function calculateBmr(
  weightKg: number,
  heightCm: number,
  ageYears: number,
  gender: Gender,
  bodyFatPct?: number | null,
): BmrResult {
  const mifflin = calculateBmrMifflinStJeor(weightKg, heightCm, ageYears, gender);

  if (bodyFatPct !== null && bodyFatPct !== undefined) {
    const katch = calculateBmrKatchMcArdle(weightKg, bodyFatPct);
    return {
      mifflin_st_jeor: mifflin,
      katch_mcardle: katch.bmr,
      lean_body_mass_kg: katch.lean_body_mass_kg,
      primary_formula: "katch_mcardle",
      primary_value: katch.bmr,
    };
  }

  return {
    mifflin_st_jeor: mifflin,
    katch_mcardle: null,
    lean_body_mass_kg: null,
    primary_formula: "mifflin_st_jeor",
    primary_value: mifflin,
  };
}

/**
 * Computes Total Daily Energy Expenditure (TDEE).
 */
export function calculateTdee(
  bmr: number,
  activityLevel: ActivityLevel,
): number {
  const multiplier = ACTIVITY_MULTIPLIERS[activityLevel];
  return Math.round(bmr * multiplier);
}

/**
 * Computes daily calorie and macronutrient targets.
 * - Uses default goal adjustment if calorieAdjustment === 0.
 * - Protein: weight_kg * protein_g_per_kg (4 kcal/g).
 * - Fat: 25% of target calories (9 kcal/g).
 * - Carbs: remaining calories, floored at 0 (4 kcal/g).
 * - Fiber: 14g per 1000 target calories (standard Adequate Intake guideline).
 */
export function calculateMacroTargets(params: {
  tdee: number;
  weightKg: number;
  goal: Goal;
  calorieAdjustment?: number | null;
  proteinGPerKg?: number | null;
}): MacroTargets {
  const rawAdjustment = params.calorieAdjustment ?? 0;
  const effectiveAdjustment =
    rawAdjustment !== 0
      ? rawAdjustment
      : DEFAULT_CALORIE_ADJUSTMENTS[params.goal];

  const targetCalories = Math.max(0, Math.round(params.tdee + effectiveAdjustment));
  const proteinRatio = params.proteinGPerKg ?? 1.8;

  const targetProteinG = Math.round(params.weightKg * proteinRatio);
  const targetFatG = Math.round((targetCalories * 0.25) / 9);
  const remainingCalories =
    targetCalories - targetProteinG * 4 - targetFatG * 9;
  const targetCarbsG = Math.max(0, Math.round(remainingCalories / 4));
  const targetFiberG = Math.round((targetCalories / 1000) * 14);

  return {
    calorie_adjustment_applied: effectiveAdjustment,
    target_calories: targetCalories,
    target_protein_g: targetProteinG,
    target_fat_g: targetFatG,
    target_carbs_g: targetCarbsG,
    target_fiber_g: targetFiberG,
  };
}

/**
 * Computes all physiological metrics for a user profile row.
 */
export function calculatePhysiologicalMetrics(
  profile: Pick<
    UserProfileRow,
    | "gender"
    | "birth_date"
    | "height_cm"
    | "current_weight_kg"
    | "body_fat_pct"
    | "activity_level"
    | "goal"
    | "calorie_adjustment"
    | "protein_g_per_kg"
    | "timezone"
  >,
  referenceDate?: string,
): PhysiologicalMetrics {
  const refDate = referenceDate ?? getTodayInTimezone(profile.timezone);
  const ageYears = calculateAge(profile.birth_date, refDate);
  const bmi = calculateBmi(profile.current_weight_kg, profile.height_cm);
  const bmr = calculateBmr(
    profile.current_weight_kg,
    profile.height_cm,
    ageYears,
    profile.gender,
    profile.body_fat_pct,
  );
  const activityMultiplier = ACTIVITY_MULTIPLIERS[profile.activity_level];
  const tdee = calculateTdee(bmr.primary_value, profile.activity_level);
  const dailyTargets = calculateMacroTargets({
    tdee,
    weightKg: profile.current_weight_kg,
    goal: profile.goal,
    calorieAdjustment: profile.calorie_adjustment,
    proteinGPerKg: profile.protein_g_per_kg,
  });

  return {
    reference_date: refDate,
    age_years: ageYears,
    bmi,
    bmr,
    activity_multiplier: activityMultiplier,
    tdee,
    daily_targets: dailyTargets,
  };
}

/**
 * Computes total workout volume for an exercise entry (sets * reps * weight_kg).
 */
export function calculateWorkoutVolume(
  sets: number,
  reps: number,
  weightKg: number,
): number {
  return round2(sets * reps * weightKg);
}

/**
 * Computes estimated one-rep max (1RM) using the Epley formula:
 * weight * (1 + reps / 30). Returns weight directly for a single rep and 0 for bodyweight/zero.
 */
export function calculateEstimated1RM(weightKg: number, reps: number): number {
  if (weightKg <= 0 || reps <= 0) {
    return 0;
  }
  if (reps === 1) {
    return round2(weightKg);
  }
  return round2(weightKg * (1 + reps / 30));
}
