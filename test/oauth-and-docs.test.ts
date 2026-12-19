import { env, SELF } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import schemaSql from "../schema.sql?raw";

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

async function computeS256Challenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  const bytes = new Uint8Array(digest);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

beforeAll(async () => {
  const statements = parseSqlStatements(schemaSql);
  await env.DB.batch(statements.map((stmt) => env.DB.prepare(stmt)));
});

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM reference_docs"),
    env.DB.prepare("DELETE FROM oauth_codes"),
    env.DB.prepare("DELETE FROM oauth_tokens"),
    env.DB.prepare("DELETE FROM oauth_clients"),
  ]);
});

describe("OAuth 2.1 + PKCE (S256) + DCR flow", () => {
  it("exposes protected resource and authorization server metadata", async () => {
    const prRes = await SELF.fetch(
      "https://example.com/.well-known/oauth-protected-resource",
    );
    expect(prRes.status).toBe(200);
    const pr = (await prRes.json()) as {
      resource: string;
      authorization_servers: string[];
    };
    expect(pr.resource).toBe("https://example.com/mcp");
    expect(pr.authorization_servers).toEqual(["https://example.com"]);

    const prMcpRes = await SELF.fetch(
      "https://example.com/.well-known/oauth-protected-resource/mcp",
    );
    expect(prMcpRes.status).toBe(200);

    const asRes = await SELF.fetch(
      "https://example.com/.well-known/oauth-authorization-server",
    );
    expect(asRes.status).toBe(200);
    const asMeta = (await asRes.json()) as {
      issuer: string;
      authorization_endpoint: string;
      token_endpoint: string;
      registration_endpoint: string;
      code_challenge_methods_supported: string[];
      grant_types_supported: string[];
    };
    expect(asMeta.issuer).toBe("https://example.com");
    expect(asMeta.code_challenge_methods_supported).toEqual(["S256"]);
    expect(asMeta.grant_types_supported).toContain("refresh_token");
  });

  it("completes full DCR -> authorize -> token -> /mcp -> refresh -> revoke flow", async () => {
    const redirectUri = "https://chatgpt.com/connector_platform_oauth_redirect";

    // 1. Dynamic Client Registration
    const regRes = await SELF.fetch("https://example.com/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "ChatGPT",
        redirect_uris: [redirectUri],
      }),
    });
    expect(regRes.status).toBe(201);
    const reg = (await regRes.json()) as { client_id: string };
    expect(reg.client_id.startsWith("mcp_")).toBe(true);

    // 2. GET /authorize shows login page
    const verifier = "super-secret-pkce-code-verifier-1234567890-abcdef";
    const challenge = await computeS256Challenge(verifier);
    const authUrl = new URL("https://example.com/authorize");
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("client_id", reg.client_id);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("state", "xyz-state");
    authUrl.searchParams.set("code_challenge", challenge);
    authUrl.searchParams.set("code_challenge_method", "S256");

    const authGet = await SELF.fetch(authUrl.toString());
    expect(authGet.status).toBe(200);
    expect(await authGet.text()).toContain("MCP_API_KEY");

    // 3. POST /authorize rejects wrong key
    const badForm = new URLSearchParams({
      client_id: reg.client_id,
      redirect_uri: redirectUri,
      state: "xyz-state",
      code_challenge: challenge,
      code_challenge_method: "S256",
      scope: "mcp",
      api_key: "wrong-key",
    });
    const badAuth = await SELF.fetch("https://example.com/authorize", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: badForm.toString(),
    });
    expect(badAuth.status).toBe(401);

    // 4. POST /authorize accepts valid MCP_API_KEY and redirects with code
    const goodForm = new URLSearchParams({
      client_id: reg.client_id,
      redirect_uri: redirectUri,
      state: "xyz-state",
      code_challenge: challenge,
      code_challenge_method: "S256",
      scope: "mcp",
      api_key: env.MCP_API_KEY,
    });
    const goodAuth = await SELF.fetch("https://example.com/authorize", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: goodForm.toString(),
      redirect: "manual",
    });
    expect(goodAuth.status).toBe(302);
    const location = goodAuth.headers.get("Location");
    expect(location).toBeTruthy();
    const callback = new URL(location as string);
    expect(callback.origin + callback.pathname).toBe(redirectUri);
    expect(callback.searchParams.get("state")).toBe("xyz-state");
    const code = callback.searchParams.get("code") as string;
    expect(code).toBeTruthy();

    // 5. Reject wrong PKCE verifier (consumes single-use code!)
    const wrongPkce = await SELF.fetch("https://example.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        code_verifier: "wrong-verifier",
        client_id: reg.client_id,
        redirect_uri: redirectUri,
      }).toString(),
    });
    expect(wrongPkce.status).toBe(400);

    // Re-issue a fresh code and exchange with valid PKCE verifier
    const secondAuth = await SELF.fetch("https://example.com/authorize", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: goodForm.toString(),
      redirect: "manual",
    });
    const freshCode = new URL(secondAuth.headers.get("Location") as string)
      .searchParams.get("code") as string;

    const tokenRes = await SELF.fetch("https://example.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: freshCode,
        code_verifier: verifier,
        client_id: reg.client_id,
        redirect_uri: redirectUri,
      }).toString(),
    });
    expect(tokenRes.status).toBe(200);
    const tokens = (await tokenRes.json()) as {
      access_token: string;
      refresh_token: string;
      token_type: string;
    };
    expect(tokens.token_type).toBe("Bearer");

    // 6. Access /mcp using the OAuth access_token
    const mcpRes = await SELF.fetch("https://example.com/mcp", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokens.access_token}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
      }),
    });
    expect(mcpRes.status).toBe(200);

    // 7. Refresh token rotates token pair
    const refreshRes = await SELF.fetch("https://example.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
        client_id: reg.client_id,
      }).toString(),
    });
    expect(refreshRes.status).toBe(200);
    const rotated = (await refreshRes.json()) as {
      access_token: string;
      refresh_token: string;
    };
    expect(rotated.access_token).not.toBe(tokens.access_token);

    // 8. Old access token no longer works
    const oldMcpRes = await SELF.fetch("https://example.com/mcp", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokens.access_token}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
      }),
    });
    expect(oldMcpRes.status).toBe(401);

    // 9. Revoke new access token
    const revokeRes = await SELF.fetch("https://example.com/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: rotated.access_token }).toString(),
    });
    expect(revokeRes.status).toBe(200);

    const afterRevoke = await SELF.fetch("https://example.com/mcp", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${rotated.access_token}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/list",
      }),
    });
    expect(afterRevoke.status).toBe(401);
  });

  it("rejects non-HTTPS non-localhost redirect URIs during DCR", async () => {
    const res = await SELF.fetch("https://example.com/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        redirect_uris: ["http://evil.example.com/callback"],
      }),
    });
    expect(res.status).toBe(400);
  });
});

describe("Source-of-Truth reference docs UI, REST API & MCP tools", () => {
  it("serves /admin HTML page and manages Markdown docs via REST + MCP", async () => {
    const adminRes = await SELF.fetch("https://example.com/admin");
    expect(adminRes.status).toBe(200);
    expect(await adminRes.text()).toContain("Source of Truth");

    const authHeaders = {
      Authorization: `Bearer ${env.MCP_API_KEY}`,
      "Content-Type": "application/json",
    };

    // Unauthenticated API access fails closed
    const unauth = await SELF.fetch("https://example.com/api/reference-docs");
    expect(unauth.status).toBe(401);
    const unauthBackup = await SELF.fetch("https://example.com/api/backup");
    expect(unauthBackup.status).toBe(401);

    // Upload via PUT /api/reference-docs/:slug
    const put1 = await SELF.fetch(
      "https://example.com/api/reference-docs/main-diet-plan",
      {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify({
          title: "رژیم غذایی اصلی",
          doc_type: "diet_plan",
          content_md: "# صبحانه\n- ۳ عدد تخم‌مرغ\n- ۵۰ گرم جو دوسر",
        }),
      },
    );
    expect(put1.status).toBe(200);
    const saved1 = (await put1.json()) as {
      slug: string;
      version: number;
      is_active: boolean;
    };
    expect(saved1.slug).toBe("main-diet-plan");
    expect(saved1.version).toBe(1);
    expect(saved1.is_active).toBe(true);

    // Update increments version
    const put2 = await SELF.fetch(
      "https://example.com/api/reference-docs/main-diet-plan",
      {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify({
          title: "رژیم غذایی اصلی (نسخه ۲)",
          doc_type: "diet_plan",
          content_md: "# صبحانه\n- ۴ عدد تخم‌مرغ\n- ۶۰ گرم جو دوسر",
        }),
      },
    );
    expect(put2.status).toBe(200);
    const saved2 = (await put2.json()) as { version: number };
    expect(saved2.version).toBe(2);

    // Read exact Markdown back via MCP tool get_reference_doc
    const mcpGet = await SELF.fetch("https://example.com/mcp", {
      method: "POST",
      headers: {
        ...authHeaders,
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 20,
        method: "tools/call",
        params: {
          name: "get_reference_doc",
          arguments: { slug: "main-diet-plan" },
        },
      }),
    });
    expect(mcpGet.status).toBe(200);
    const mcpGetJson = (await mcpGet.json()) as {
      result: { content: Array<{ text: string }> };
    };
    const parsedDoc = JSON.parse(
      mcpGetJson.result.content[0]?.text ?? "{}",
    ) as { content_md: string; version: number };
    expect(parsedDoc.version).toBe(2);
    expect(parsedDoc.content_md).toContain("۴ عدد تخم‌مرغ");

    // List via REST
    const listRes = await SELF.fetch("https://example.com/api/reference-docs", {
      headers: authHeaders,
    });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { count: number };
    expect(listJson.count).toBe(1);

    // Download full JSON backup (excludes OAuth tables)
    const backupRes = await SELF.fetch("https://example.com/api/backup", {
      headers: authHeaders,
    });
    expect(backupRes.status).toBe(200);
    expect(backupRes.headers.get("Content-Disposition")).toContain(
      "health-mcp-backup-",
    );
    expect(backupRes.headers.get("Cache-Control")).toBe("no-store");
    const backupJson = (await backupRes.json()) as {
      schema_version: number;
      counts: { reference_docs: number };
      data: {
        reference_docs: Array<{ slug: string }>;
        oauth_tokens?: unknown;
      };
    };
    expect(backupJson.schema_version).toBe(1);
    expect(backupJson.counts.reference_docs).toBe(1);
    expect(backupJson.data.reference_docs[0]?.slug).toBe("main-diet-plan");
    expect(backupJson.data.oauth_tokens).toBeUndefined();

    // Delete via REST
    const delRes = await SELF.fetch(
      "https://example.com/api/reference-docs/main-diet-plan",
      { method: "DELETE", headers: authHeaders },
    );
    expect(delRes.status).toBe(200);

    const getMissing = await SELF.fetch(
      "https://example.com/api/reference-docs/main-diet-plan",
      { headers: authHeaders },
    );
    expect(getMissing.status).toBe(404);
  });
});
