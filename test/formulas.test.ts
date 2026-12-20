import { describe, expect, it } from "vitest";
import {
  ACTIVITY_MULTIPLIERS,
  calculateAge,
  calculateBmi,
  calculateBmr,
  calculateBmrKatchMcArdle,
  calculateBmrMifflinStJeor,
  calculateEstimated1RM,
  calculateMacroTargets,
  calculatePhysiologicalMetrics,
  calculateTdee,
  calculateWorkoutVolume,
  countCalendarDaysInclusive,
  isValidDateString,
} from "../src/domain/formulas";

describe("date helpers", () => {
  it("validates calendar dates strictly", () => {
    expect(isValidDateString("2024-02-29")).toBe(true);
    expect(isValidDateString("2026-12-20")).toBe(true);
    expect(isValidDateString("2025-02-29")).toBe(false);
    expect(isValidDateString("2026-02-30")).toBe(false);
    expect(isValidDateString("2026-13-01")).toBe(false);
    expect(isValidDateString("20-12-2026")).toBe(false);
    expect(isValidDateString("")).toBe(false);
  });

  it("calculates exact age relative to reference date", () => {
    expect(calculateAge("1995-06-15", "2026-06-14")).toBe(30);
    expect(calculateAge("1995-06-15", "2026-06-15")).toBe(31);
    expect(calculateAge("1995-06-15", "2026-06-16")).toBe(31);
    expect(() => calculateAge("2030-01-01", "2026-01-01")).toThrow(
      /future/,
    );
  });

  it("counts calendar days inclusively", () => {
    expect(countCalendarDaysInclusive("2026-12-01", "2026-12-01")).toBe(1);
    expect(countCalendarDaysInclusive("2026-12-01", "2026-12-07")).toBe(7);
    expect(() =>
      countCalendarDaysInclusive("2026-12-10", "2026-12-05"),
    ).toThrow(/end_date/);
  });
});

describe("BMI formula", () => {
  it("classifies all BMI categories accurately", () => {
    expect(calculateBmi(50, 175)).toEqual({
      value: 16.3,
      category: "underweight",
    });
    expect(calculateBmi(70, 175)).toEqual({
      value: 22.9,
      category: "normal",
    });
    expect(calculateBmi(85, 175)).toEqual({
      value: 27.8,
      category: "overweight",
    });
    expect(calculateBmi(100, 175)).toEqual({
      value: 32.7,
      category: "obese",
    });
  });

  it("rejects non-positive height or weight", () => {
    expect(() => calculateBmi(0, 175)).toThrow();
    expect(() => calculateBmi(70, -10)).toThrow();
  });
});

describe("BMR & TDEE formulas", () => {
  it("calculates Mifflin-St Jeor for male and female", () => {
    // Male: 10*80 + 6.25*180 - 5*30 + 5 = 800 + 1125 - 150 + 5 = 1780
    expect(calculateBmrMifflinStJeor(80, 180, 30, "male")).toBe(1780);
    // Female: 10*60 + 6.25*165 - 5*28 - 161 = 600 + 1031.25 - 140 - 161 = 1330.25 -> 1330
    expect(calculateBmrMifflinStJeor(60, 165, 28, "female")).toBe(1330);
  });

  it("calculates Katch-McArdle lean body mass and BMR", () => {
    // 80 kg at 15% body fat => LBM = 68 kg, BMR = 370 + 21.6 * 68 = 1838.8 -> 1839
    expect(calculateBmrKatchMcArdle(80, 15)).toEqual({
      lean_body_mass_kg: 68,
      bmr: 1839,
    });
    expect(() => calculateBmrKatchMcArdle(80, 0)).toThrow();
    expect(() => calculateBmrKatchMcArdle(80, 85)).toThrow();
  });

  it("uses Mifflin-St Jeor as primary without body_fat_pct and Katch-McArdle when provided", () => {
    const withoutBf = calculateBmr(80, 180, 30, "male", null);
    expect(withoutBf).toEqual({
      mifflin_st_jeor: 1780,
      katch_mcardle: null,
      lean_body_mass_kg: null,
      primary_formula: "mifflin_st_jeor",
      primary_value: 1780,
    });

    const withBf = calculateBmr(80, 180, 30, "male", 15);
    expect(withBf).toEqual({
      mifflin_st_jeor: 1780,
      katch_mcardle: 1839,
      lean_body_mass_kg: 68,
      primary_formula: "katch_mcardle",
      primary_value: 1839,
    });
  });

  it("applies all TDEE activity multipliers", () => {
    expect(ACTIVITY_MULTIPLIERS).toEqual({
      sedentary: 1.2,
      light: 1.375,
      moderate: 1.55,
      active: 1.725,
      very_active: 1.9,
    });
    expect(calculateTdee(1780, "sedentary")).toBe(2136);
    expect(calculateTdee(1780, "light")).toBe(2448);
    expect(calculateTdee(1780, "moderate")).toBe(2759);
    expect(calculateTdee(1780, "active")).toBe(3071);
    expect(calculateTdee(1780, "very_active")).toBe(3382);
  });
});

describe("macro target formulas", () => {
  it("applies default goal calorie adjustments when calorie_adjustment is 0", () => {
    // TDEE 2759, lose_fat => 2259 kcal
    // Protein: 80 * 1.8 = 144g (576 kcal)
    // Fat: 2259 * 0.25 / 9 = 62.75 -> 63g (567 kcal)
    // Carbs: (2259 - 576 - 567) / 4 = 1116 / 4 = 279g
    // Fiber: 2259 / 1000 * 14 = 31.626 -> 32g
    expect(
      calculateMacroTargets({
        tdee: 2759,
        weightKg: 80,
        goal: "lose_fat",
        calorieAdjustment: 0,
        proteinGPerKg: 1.8,
      }),
    ).toEqual({
      calorie_adjustment_applied: -500,
      target_calories: 2259,
      target_protein_g: 144,
      target_fat_g: 63,
      target_carbs_g: 279,
      target_fiber_g: 32,
    });

    expect(
      calculateMacroTargets({
        tdee: 2500,
        weightKg: 70,
        goal: "maintain",
      }).calorie_adjustment_applied,
    ).toBe(0);

    expect(
      calculateMacroTargets({
        tdee: 2500,
        weightKg: 70,
        goal: "build_muscle",
      }).target_calories,
    ).toBe(2800);
  });

  it("uses explicit calorie_adjustment override and floors carbs at 0", () => {
    const overridden = calculateMacroTargets({
      tdee: 2500,
      weightKg: 80,
      goal: "lose_fat",
      calorieAdjustment: -300,
      proteinGPerKg: 2.0,
    });
    expect(overridden.calorie_adjustment_applied).toBe(-300);
    expect(overridden.target_calories).toBe(2200);
    expect(overridden.target_protein_g).toBe(160);

    const lowCal = calculateMacroTargets({
      tdee: 1000,
      weightKg: 100,
      goal: "lose_fat",
      calorieAdjustment: -500,
      proteinGPerKg: 2.0,
    });
    expect(lowCal.target_carbs_g).toBe(0);
  });

  it("computes full physiological metrics bundle", () => {
    const metrics = calculatePhysiologicalMetrics(
      {
        gender: "male",
        birth_date: "1996-12-20",
        height_cm: 180,
        current_weight_kg: 80,
        body_fat_pct: 15,
        activity_level: "moderate",
        goal: "lose_fat",
        calorie_adjustment: 0,
        protein_g_per_kg: 2.0,
        timezone: "Asia/Tehran",
      },
      "2026-12-20",
    );

    expect(metrics.age_years).toBe(30);
    expect(metrics.bmi).toEqual({ value: 24.7, category: "normal" });
    expect(metrics.bmr.primary_formula).toBe("katch_mcardle");
    expect(metrics.bmr.primary_value).toBe(1839);
    expect(metrics.tdee).toBe(Math.round(1839 * 1.55));
    expect(metrics.daily_targets.target_calories).toBe(metrics.tdee - 500);
    expect(metrics.daily_targets.target_fiber_g).toBe(
      Math.round(((metrics.tdee - 500) / 1000) * 14),
    );
  });
});

describe("workout formulas", () => {
  it("computes workout volume", () => {
    expect(calculateWorkoutVolume(4, 8, 100)).toBe(3200);
    expect(calculateWorkoutVolume(3, 12, 0)).toBe(0);
    expect(calculateWorkoutVolume(3, 10, 62.5)).toBe(1875);
  });

  it("computes estimated 1RM using Epley formula", () => {
    expect(calculateEstimated1RM(100, 1)).toBe(100);
    expect(calculateEstimated1RM(100, 10)).toBe(133.33);
    expect(calculateEstimated1RM(80, 6)).toBe(96);
    expect(calculateEstimated1RM(0, 15)).toBe(0);
    expect(calculateEstimated1RM(100, 0)).toBe(0);
  });
});
