import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Env } from "../types";
import { registerHealthTools } from "./tools";

export const SERVER_INSTRUCTIONS = [
  "You are connected to the user's Health, Nutrition & Fitness Remote MCP Server.",
  "Always call `get_user_profile` at the start of a coaching conversation and strictly respect the tone, language, and rules returned in `assistant_behavior_rules`.",
  "ZERO LLM MATH RULE: Never compute BMI, BMR, TDEE, calorie targets, macro/fiber targets, deficit/surplus, workout volume, or estimated 1RM manually. Always rely on the deterministic values returned by the MCP tools.",
  "Use `get_daily_log` when the user asks what they ate, trained, or logged on a specific date, and use `list_meals` to inspect individual meals across a date range (with IDs and full descriptions). Use `update_meal` or `delete_meal` to correct mislogged meals.",
  "Use `list_reference_docs` and `get_reference_doc` to consult the user's canonical Markdown source-of-truth documents (such as their exact diet plan, food swaps, training program, and personal rules) before giving nutrition or training recommendations.",
  "Use `search_health_memory` to recall qualitative context (injuries, cravings, mood, sleep issues, coach tips) before making training or nutrition adjustments.",
  "When logging qualitative observations or coach insights, call `save_health_note` so they remain searchable across future sessions.",
].join(" ");

export function createHealthMcpServer(env: Env): McpServer {
  const server = new McpServer(
    {
      name: "health-mcp-server",
      version: "1.0.0",
    },
    {
      instructions: SERVER_INSTRUCTIONS,
    },
  );

  registerHealthTools(server, env);

  server.registerPrompt(
    "daily_checkin",
    {
      title: "Daily Check-In Logger",
      description:
        "Fast, friendly daily check-in workflow that logs meals, workouts, or metrics and summarizes remaining daily macros.",
      argsSchema: {
        date: z
          .string()
          .optional()
          .describe("Optional date in YYYY-MM-DD format for the check-in."),
      },
    },
    ({ date }) => {
      const dateHint = date
        ? `Use date ${date} for any entries logged in this check-in.`
        : "Use today's date in the user's configured timezone from `get_user_profile`.";
      return {
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: [
                "Act as a fast, friendly daily health tracker and logger.",
                "1. First call `get_user_profile` and follow `assistant_behavior_rules` strictly.",
                `2. ${dateHint}`,
                "3. Call `get_daily_log` for that date to review what is already logged, and log any new items the user shared using `log_meal`, `log_workout`, `log_daily_metrics`, and `save_health_note` (or fix mistakes with `update_meal` / `delete_meal`).",
                "4. After logging, summarize the exact remaining calories, protein, carbs, fat, and fiber returned by the tools (do not do manual math). Keep the response concise and encouraging.",
              ].join("\n"),
            },
          },
        ],
      };
    },
  );

  server.registerPrompt(
    "weekly_review",
    {
      title: "Weekly Coaching Review",
      description:
        "Structured analytical review combining D1 period aggregations with semantic RAG memory.",
      argsSchema: {
        start_date: z
          .string()
          .optional()
          .describe("Optional start date in YYYY-MM-DD format."),
        end_date: z
          .string()
          .optional()
          .describe("Optional end date in YYYY-MM-DD format."),
      },
    },
    ({ start_date, end_date }) => {
      const rangeHint =
        start_date && end_date
          ? `Analyze the period from ${start_date} to ${end_date}.`
          : "Analyze the most recent 7 calendar days ending today in the user's timezone.";
      return {
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: [
                "Act as an evidence-based, structured fitness and nutrition analyst.",
                "1. Call `get_user_profile` and strictly follow `assistant_behavior_rules`.",
                `2. ${rangeHint} Call \`get_period_summary\` for that exact range.`,
                "3. Call `list_reference_docs` (and `get_reference_doc` for active diet/training plans) so recommendations stay aligned with the user's source of truth.",
                "4. Call `search_health_memory` for recent qualitative context (e.g. injuries, cravings, sleep quality, mood, coach tips).",
                "5. If key lifts were performed, optionally call `get_exercise_progress` to inspect strength trends.",
                "6. Deliver a structured coaching report covering: (a) Nutrition adherence & avg deficit/surplus vs. TDEE/targets, (b) Weight & recovery trends (sleep, energy, steps), (c) Training consistency & volume/1RM highlights, (d) Qualitative note takeaways, and (e) 2–3 concrete, actionable adjustments for next week. Never perform manual calorie/TDEE math.",
              ].join("\n"),
            },
          },
        ],
      };
    },
  );

  return server;
}
