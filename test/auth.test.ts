import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  constantTimeEquals,
  extractBearerToken,
  isAuthorized,
} from "../src/auth";

const MCP_HEADERS = {
  "Content-Type": "application/json",
  Accept: "application/json, text/event-stream",
};

describe("auth helpers", () => {
  it("extracts bearer token safely", () => {
    expect(extractBearerToken("Bearer my-secret")).toBe("my-secret");
    expect(extractBearerToken("bearer my-secret")).toBe("my-secret");
    expect(extractBearerToken("Basic abc")).toBeNull();
    expect(extractBearerToken("Bearer")).toBeNull();
    expect(extractBearerToken("Bearer   ")).toBeNull();
    expect(extractBearerToken("Bearer two tokens")).toBeNull();
    expect(extractBearerToken(null)).toBeNull();
  });

  it("compares tokens in constant time", async () => {
    expect(await constantTimeEquals("abc123", "abc123")).toBe(true);
    expect(await constantTimeEquals("abc123", "abc124")).toBe(false);
    expect(await constantTimeEquals("short", "much-longer-token")).toBe(false);
  });

  it("fails closed when expected API key is empty or missing", async () => {
    const req = new Request("https://example.com/mcp", {
      headers: { Authorization: "Bearer test" },
    });
    expect(await isAuthorized(req, undefined)).toBe(false);
    expect(await isAuthorized(req, "")).toBe(false);
    expect(await isAuthorized(req, "   ")).toBe(false);
  });
});

describe("HTTP routing, CORS & auth middleware", () => {
  it("allows unauthenticated GET /health", async () => {
    const response = await SELF.fetch("https://example.com/health");
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      status: string;
      timestamp: string;
    };
    expect(body.status).toBe("ok");
    expect(Number.isNaN(Date.parse(body.timestamp))).toBe(false);
  });

  it("returns 405 for unsupported method on /health", async () => {
    const response = await SELF.fetch("https://example.com/health", {
      method: "POST",
    });
    expect(response.status).toBe(405);
  });

  it("handles OPTIONS CORS preflight on /mcp", async () => {
    const response = await SELF.fetch("https://example.com/mcp", {
      method: "OPTIONS",
    });
    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(response.headers.get("Access-Control-Allow-Headers")).toContain(
      "Authorization",
    );
  });

  it("returns 401 when Authorization header is missing on /mcp", async () => {
    const response = await SELF.fetch("https://example.com/mcp", {
      method: "POST",
      headers: MCP_HEADERS,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "vitest", version: "1.0.0" },
        },
      }),
    });
    expect(response.status).toBe(401);
    const wwwAuth = response.headers.get("WWW-Authenticate") ?? "";
    expect(wwwAuth).toContain("Bearer");
    expect(wwwAuth).toContain("resource_metadata=");
  });

  it("returns 401 when Bearer token is invalid on /mcp", async () => {
    const response = await SELF.fetch("https://example.com/mcp", {
      method: "POST",
      headers: {
        ...MCP_HEADERS,
        Authorization: "Bearer wrong-token",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
      }),
    });
    expect(response.status).toBe(401);
  });

  it("allows valid Bearer token to initialize MCP and list tools & prompts", async () => {
    const authHeader = `Bearer ${env.MCP_API_KEY}`;

    const initRes = await SELF.fetch("https://example.com/mcp", {
      method: "POST",
      headers: { ...MCP_HEADERS, Authorization: authHeader },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "vitest", version: "1.0.0" },
        },
      }),
    });
    expect(initRes.status).toBe(200);
    expect(initRes.headers.get("Access-Control-Allow-Origin")).toBe("*");
    const initJson = (await initRes.json()) as {
      result: {
        serverInfo: { name: string };
        instructions: string;
      };
    };
    expect(initJson.result.serverInfo.name).toBe("health-mcp-server");
    expect(initJson.result.instructions).toContain("assistant_behavior_rules");

    const toolsRes = await SELF.fetch("https://example.com/mcp", {
      method: "POST",
      headers: { ...MCP_HEADERS, Authorization: authHeader },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
      }),
    });
    expect(toolsRes.status).toBe(200);
    const toolsJson = (await toolsRes.json()) as {
      result: { tools: Array<{ name: string }> };
    };
    const toolNames = toolsJson.result.tools.map((t) => t.name).sort();
    expect(toolNames).toEqual([
      "delete_meal",
      "delete_reference_doc",
      "get_daily_log",
      "get_exercise_progress",
      "get_period_summary",
      "get_reference_doc",
      "get_user_profile",
      "list_meals",
      "list_reference_docs",
      "log_daily_metrics",
      "log_meal",
      "log_workout",
      "save_health_note",
      "search_health_memory",
      "update_meal",
      "upsert_reference_doc",
      "upsert_user_profile",
    ]);

    const promptsRes = await SELF.fetch("https://example.com/mcp", {
      method: "POST",
      headers: { ...MCP_HEADERS, Authorization: authHeader },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "prompts/list",
      }),
    });
    expect(promptsRes.status).toBe(200);
    const promptsJson = (await promptsRes.json()) as {
      result: { prompts: Array<{ name: string }> };
    };
    expect(promptsJson.result.prompts.map((p) => p.name).sort()).toEqual([
      "daily_checkin",
      "weekly_review",
    ]);
  });

  it("executes MCP tool call and prompt retrieval end-to-end over Streamable HTTP", async () => {
    const authHeader = `Bearer ${env.MCP_API_KEY}`;

    // Verify Zod validation rejects invalid birth_date cleanly without leaking stack traces
    const invalidRes = await SELF.fetch("https://example.com/mcp", {
      method: "POST",
      headers: { ...MCP_HEADERS, Authorization: authHeader },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: {
          name: "upsert_user_profile",
          arguments: {
            gender: "male",
            birth_date: "2026-02-30",
            height_cm: 180,
            current_weight_kg: 80,
            activity_level: "moderate",
            goal: "lose_fat",
          },
        },
      }),
    });
    expect(invalidRes.status).toBe(200);
    const invalidJson = (await invalidRes.json()) as {
      result?: { isError?: boolean; content: Array<{ text: string }> };
      error?: { message: string };
    };
    const rejected =
      invalidJson.result?.isError === true || invalidJson.error !== undefined;
    expect(rejected).toBe(true);

    // Fetch the weekly_review prompt
    const promptRes = await SELF.fetch("https://example.com/mcp", {
      method: "POST",
      headers: { ...MCP_HEADERS, Authorization: authHeader },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 11,
        method: "prompts/get",
        params: {
          name: "weekly_review",
          arguments: {
            start_date: "2026-12-01",
            end_date: "2026-12-07",
          },
        },
      }),
    });
    expect(promptRes.status).toBe(200);
    const promptJson = (await promptRes.json()) as {
      result: { messages: Array<{ content: { text: string } }> };
    };
    expect(promptJson.result.messages[0]?.content.text).toContain(
      "2026-12-01 to 2026-12-07",
    );
  });

  it("returns 404 for unknown routes", async () => {
    const response = await SELF.fetch("https://example.com/does-not-exist");
    expect(response.status).toBe(404);
  });
});
