import { constantTimeEquals, sha256Hex } from "./auth";
import type {
  Env,
  OAuthClientRow,
  OAuthCodeRow,
  OAuthTokenRow,
} from "./types";

const AUTH_CODE_TTL_SECONDS = 300; // 5 minutes
const ACCESS_TOKEN_TTL_SECONDS = 86_400; // 24 hours
const REFRESH_TOKEN_TTL_SECONDS = 7_776_000; // 90 days
const DEFAULT_SCOPE = "mcp";

const encoder = new TextEncoder();

function nowUnix(): number {
  return Math.floor(Date.now() / 1000);
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function generateRandomToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

async function computePkceS256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(verifier));
  return base64UrlEncode(new Uint8Array(digest));
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isValidRedirectUri(uri: string): boolean {
  if (typeof uri !== "string" || uri.length === 0 || uri.length > 2048) {
    return false;
  }
  try {
    const parsed = new URL(uri);
    if (parsed.hash) {
      return false;
    }
    if (parsed.protocol === "https:") {
      return true;
    }
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function jsonNoStore(
  body: unknown,
  status: number,
  corsHeaders: Readonly<Record<string, string>>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      Pragma: "no-cache",
      ...corsHeaders,
    },
  });
}

function oauthError(
  error: string,
  description: string,
  status: number,
  corsHeaders: Readonly<Record<string, string>>,
): Response {
  return jsonNoStore(
    {
      error,
      error_description: description,
    },
    status,
    corsHeaders,
  );
}

function htmlResponse(html: string, status: number): Response {
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      Pragma: "no-cache",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https: http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'",
    },
  });
}

function renderAuthorizePage(params: {
  clientName: string;
  redirectOrigin: string;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  scope: string;
  errorMessage?: string;
}): Response {
  const errorBlock = params.errorMessage
    ? `<div class="error" role="alert">${escapeHtml(params.errorMessage)}</div>`
    : "";

  const html = `<!doctype html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>اتصال امن به Health MCP Server</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 20px;
      font-family: system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif;
      background: radial-gradient(circle at top, #132238 0%, #090d14 70%);
      color: #e8eef7;
    }
    .card {
      width: 100%;
      max-width: 430px;
      background: rgba(17, 25, 39, 0.92);
      border: 1px solid rgba(148, 163, 184, 0.2);
      border-radius: 18px;
      padding: 28px;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
    }
    .badge {
      display: inline-block;
      padding: 4px 10px;
      border-radius: 999px;
      background: rgba(16, 185, 129, 0.14);
      color: #34d399;
      font-size: 12px;
      font-weight: 600;
      margin-bottom: 14px;
    }
    h1 {
      margin: 0 0 10px;
      font-size: 21px;
      line-height: 1.4;
    }
    p {
      margin: 0 0 18px;
      font-size: 14px;
      line-height: 1.7;
      color: #b4c2d6;
    }
    .meta {
      background: rgba(15, 23, 42, 0.8);
      border: 1px solid rgba(148, 163, 184, 0.16);
      border-radius: 12px;
      padding: 12px 14px;
      margin-bottom: 18px;
      font-size: 13px;
      line-height: 1.7;
    }
    .meta strong { color: #f1f5f9; }
    .meta code {
      direction: ltr;
      display: inline-block;
      color: #7dd3fc;
      word-break: break-all;
    }
    label {
      display: block;
      margin-bottom: 8px;
      font-size: 13px;
      color: #cbd5e1;
      font-weight: 600;
    }
    input[type="password"] {
      width: 100%;
      padding: 12px 14px;
      border-radius: 10px;
      border: 1px solid rgba(148, 163, 184, 0.3);
      background: #0b1220;
      color: #f8fafc;
      font-size: 14px;
      direction: ltr;
      outline: none;
      margin-bottom: 16px;
    }
    input[type="password"]:focus {
      border-color: #38bdf8;
      box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.2);
    }
    button {
      width: 100%;
      border: 0;
      border-radius: 10px;
      padding: 12px 16px;
      background: linear-gradient(135deg, #10b981, #059669);
      color: #052e16;
      font-weight: 700;
      font-size: 15px;
      cursor: pointer;
    }
    button:hover { filter: brightness(1.06); }
    .error {
      background: rgba(239, 68, 68, 0.14);
      border: 1px solid rgba(248, 113, 113, 0.35);
      color: #fca5a5;
      border-radius: 10px;
      padding: 10px 12px;
      font-size: 13px;
      margin-bottom: 16px;
    }
    .note {
      margin-top: 14px;
      font-size: 12px;
      color: #8fa3bd;
      text-align: center;
    }
  </style>
</head>
<body>
  <main class="card">
    <span class="badge">OAuth 2.1 + PKCE</span>
    <h1>مجوز اتصال به Health MCP Server</h1>
    <p>برنامه زیر درخواست دسترسی به ابزارهای تغذیه، تمرین، حافظه سلامت و فایل‌های مرجع شما را دارد.</p>
    <div class="meta">
      <div><strong>نام برنامه:</strong> ${escapeHtml(params.clientName)}</div>
      <div><strong>مبدأ بازگشت:</strong> <code>${escapeHtml(params.redirectOrigin)}</code></div>
      <div><strong>سطح دسترسی:</strong> <code>${escapeHtml(params.scope)}</code></div>
    </div>
    ${errorBlock}
    <form method="POST" action="/authorize">
      <input type="hidden" name="client_id" value="${escapeHtml(params.clientId)}" />
      <input type="hidden" name="redirect_uri" value="${escapeHtml(params.redirectUri)}" />
      <input type="hidden" name="state" value="${escapeHtml(params.state)}" />
      <input type="hidden" name="code_challenge" value="${escapeHtml(params.codeChallenge)}" />
      <input type="hidden" name="code_challenge_method" value="${escapeHtml(params.codeChallengeMethod)}" />
      <input type="hidden" name="scope" value="${escapeHtml(params.scope)}" />
      <label for="api_key">کلید دسترسی (MCP_API_KEY)</label>
      <input id="api_key" name="api_key" type="password" required autocomplete="current-password" placeholder="Enter your MCP_API_KEY" />
      <button type="submit">تأیید و اتصال</button>
    </form>
    <div class="note">این کلید مستقیماً با مقدار ذخیره شده روی Cloudflare مقایسه می‌شود و ذخیره نمی‌شود.</div>
  </main>
</body>
</html>`;

  return htmlResponse(html, params.errorMessage ? 401 : 200);
}

function renderSimpleErrorPage(message: string): Response {
  const html = `<!doctype html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>خطای احراز هویت</title>
  <style>
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #090d14; color: #e8eef7; font-family: system-ui, Tahoma, sans-serif; padding: 20px; }
    .box { max-width: 440px; padding: 24px; border-radius: 16px; background: #111927; border: 1px solid rgba(248, 113, 113, 0.35); }
    h1 { margin: 0 0 8px; font-size: 18px; color: #fca5a5; }
    p { margin: 0; font-size: 14px; line-height: 1.7; color: #cbd5e1; }
  </style>
</head>
<body>
  <div class="box">
    <h1>درخواست OAuth نامعتبر است</h1>
    <p>${escapeHtml(message)}</p>
  </div>
</body>
</html>`;
  return htmlResponse(html, 400);
}

export function buildWwwAuthenticateHeader(origin: string): string {
  return `Bearer realm="health-mcp-server", resource_metadata="${origin}/.well-known/oauth-protected-resource"`;
}

export function handleProtectedResourceMetadata(
  origin: string,
  corsHeaders: Readonly<Record<string, string>>,
): Response {
  return jsonNoStore(
    {
      resource: `${origin}/mcp`,
      authorization_servers: [origin],
      bearer_methods_supported: ["header"],
      scopes_supported: [DEFAULT_SCOPE],
    },
    200,
    corsHeaders,
  );
}

export function handleAuthorizationServerMetadata(
  origin: string,
  corsHeaders: Readonly<Record<string, string>>,
): Response {
  return jsonNoStore(
    {
      issuer: origin,
      authorization_endpoint: `${origin}/authorize`,
      token_endpoint: `${origin}/token`,
      registration_endpoint: `${origin}/register`,
      revocation_endpoint: `${origin}/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: [DEFAULT_SCOPE],
    },
    200,
    corsHeaders,
  );
}

async function getRegisteredClient(
  db: D1Database,
  clientId: string,
): Promise<{ row: OAuthClientRow; redirectUris: string[] } | null> {
  const row = await db
    .prepare("SELECT * FROM oauth_clients WHERE client_id = ?")
    .bind(clientId)
    .first<OAuthClientRow>();
  if (!row) {
    return null;
  }
  try {
    const parsed = JSON.parse(row.redirect_uris_json) as unknown;
    if (!Array.isArray(parsed)) {
      return null;
    }
    const redirectUris = parsed.filter(
      (item): item is string => typeof item === "string",
    );
    return { row, redirectUris };
  } catch {
    return null;
  }
}

async function cleanupExpiredOAuthRecords(db: D1Database): Promise<void> {
  const now = nowUnix();
  await db.batch([
    db.prepare("DELETE FROM oauth_codes WHERE expires_at <= ?").bind(now),
    db
      .prepare("DELETE FROM oauth_tokens WHERE refresh_expires_at <= ?")
      .bind(now),
  ]);
}

async function mintTokenPair(
  db: D1Database,
  clientId: string,
  scope: string,
): Promise<{
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
}> {
  const now = nowUnix();
  const accessToken = `hmcp_at_${generateRandomToken(32)}`;
  const refreshToken = `hmcp_rt_${generateRandomToken(32)}`;
  const [accessHash, refreshHash] = await Promise.all([
    sha256Hex(accessToken),
    sha256Hex(refreshToken),
  ]);

  await db
    .prepare(
      `INSERT INTO oauth_tokens (
        access_token_hash, refresh_token_hash, client_id, scope,
        access_expires_at, refresh_expires_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      accessHash,
      refreshHash,
      clientId,
      scope,
      now + ACCESS_TOKEN_TTL_SECONDS,
      now + REFRESH_TOKEN_TTL_SECONDS,
      now,
    )
    .run();

  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: refreshToken,
    scope,
  };
}

export async function handleRegister(
  request: Request,
  env: Pick<Env, "DB">,
  corsHeaders: Readonly<Record<string, string>>,
): Promise<Response> {
  let payload: Record<string, unknown>;
  try {
    payload = (await request.json()) as Record<string, unknown>;
  } catch {
    return oauthError(
      "invalid_client_metadata",
      "Request body must be valid JSON.",
      400,
      corsHeaders,
    );
  }

  const rawRedirectUris = payload.redirect_uris;
  if (!Array.isArray(rawRedirectUris) || rawRedirectUris.length === 0) {
    return oauthError(
      "invalid_redirect_uri",
      "redirect_uris must be a non-empty array of HTTPS or localhost URLs.",
      400,
      corsHeaders,
    );
  }

  const redirectUris = rawRedirectUris.filter(
    (uri): uri is string => typeof uri === "string" && isValidRedirectUri(uri),
  );
  if (redirectUris.length !== rawRedirectUris.length || redirectUris.length > 10) {
    return oauthError(
      "invalid_redirect_uri",
      "All redirect_uris must be valid HTTPS or localhost HTTP URLs without fragments.",
      400,
      corsHeaders,
    );
  }

  const clientName =
    typeof payload.client_name === "string" && payload.client_name.trim().length > 0
      ? payload.client_name.trim().slice(0, 120)
      : "MCP Client";

  const clientId = `mcp_${generateRandomToken(18)}`;
  const issuedAt = nowUnix();

  await env.DB.prepare(
    `INSERT INTO oauth_clients (
      client_id, client_name, redirect_uris_json, token_endpoint_auth_method, created_at
    ) VALUES (?, ?, ?, 'none', ?)`,
  )
    .bind(clientId, clientName, JSON.stringify(redirectUris), issuedAt)
    .run();

  return jsonNoStore(
    {
      client_id: clientId,
      client_id_issued_at: issuedAt,
      client_name: clientName,
      redirect_uris: redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: DEFAULT_SCOPE,
    },
    201,
    corsHeaders,
  );
}

export async function handleAuthorizeGet(
  request: Request,
  env: Pick<Env, "DB">,
): Promise<Response> {
  const url = new URL(request.url);
  const responseType = url.searchParams.get("response_type") ?? "";
  const clientId = url.searchParams.get("client_id") ?? "";
  const redirectUri = url.searchParams.get("redirect_uri") ?? "";
  const state = url.searchParams.get("state") ?? "";
  const codeChallenge = url.searchParams.get("code_challenge") ?? "";
  const codeChallengeMethod =
    url.searchParams.get("code_challenge_method") ?? "";
  const scope = url.searchParams.get("scope")?.trim() || DEFAULT_SCOPE;

  if (responseType !== "code") {
    return renderSimpleErrorPage("فقط response_type=code پشتیبانی می‌شود.");
  }
  if (!clientId || !redirectUri) {
    return renderSimpleErrorPage("پارامترهای client_id یا redirect_uri ارسال نشده است.");
  }
  if (!codeChallenge || codeChallengeMethod !== "S256") {
    return renderSimpleErrorPage("استفاده از PKCE با روش S256 الزامی است.");
  }

  const client = await getRegisteredClient(env.DB, clientId);
  if (!client || !client.redirectUris.includes(redirectUri)) {
    return renderSimpleErrorPage("کلاینت یا آدرس redirect_uri ثبت نشده است.");
  }

  return renderAuthorizePage({
    clientName: client.row.client_name || "MCP Client",
    redirectOrigin: new URL(redirectUri).origin,
    clientId,
    redirectUri,
    state,
    codeChallenge,
    codeChallengeMethod,
    scope,
  });
}

export async function handleAuthorizePost(
  request: Request,
  env: Pick<Env, "DB" | "MCP_API_KEY">,
): Promise<Response> {
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return renderSimpleErrorPage("فرمت فرم ارسالی معتبر نیست.");
  }

  const clientId = String(formData.get("client_id") ?? "");
  const redirectUri = String(formData.get("redirect_uri") ?? "");
  const state = String(formData.get("state") ?? "");
  const codeChallenge = String(formData.get("code_challenge") ?? "");
  const codeChallengeMethod = String(formData.get("code_challenge_method") ?? "");
  const scope = String(formData.get("scope") ?? "").trim() || DEFAULT_SCOPE;
  const submittedKey = String(formData.get("api_key") ?? "").trim();

  if (!clientId || !redirectUri || !codeChallenge || codeChallengeMethod !== "S256") {
    return renderSimpleErrorPage("پارامترهای OAuth کامل یا معتبر نیستند.");
  }

  const client = await getRegisteredClient(env.DB, clientId);
  if (!client || !client.redirectUris.includes(redirectUri)) {
    return renderSimpleErrorPage("کلاینت یا آدرس redirect_uri ثبت نشده است.");
  }

  const expectedKey = env.MCP_API_KEY?.trim();
  const validKey =
    Boolean(expectedKey) &&
    submittedKey.length > 0 &&
    (await constantTimeEquals(submittedKey, expectedKey as string));

  if (!validKey) {
    return renderAuthorizePage({
      clientName: client.row.client_name || "MCP Client",
      redirectOrigin: new URL(redirectUri).origin,
      clientId,
      redirectUri,
      state,
      codeChallenge,
      codeChallengeMethod,
      scope,
      errorMessage: "کلید MCP_API_KEY وارد شده صحیح نیست.",
    });
  }

  const rawCode = `hmcp_code_${generateRandomToken(32)}`;
  const codeHash = await sha256Hex(rawCode);
  const now = nowUnix();

  await env.DB.prepare(
    `INSERT INTO oauth_codes (
      code_hash, client_id, redirect_uri, code_challenge,
      code_challenge_method, scope, expires_at
    ) VALUES (?, ?, ?, ?, 'S256', ?, ?)`,
  )
    .bind(
      codeHash,
      clientId,
      redirectUri,
      codeChallenge,
      scope,
      now + AUTH_CODE_TTL_SECONDS,
    )
    .run();

  await cleanupExpiredOAuthRecords(env.DB);

  const callbackUrl = new URL(redirectUri);
  callbackUrl.searchParams.set("code", rawCode);
  if (state) {
    callbackUrl.searchParams.set("state", state);
  }

  return new Response(null, {
    status: 302,
    headers: {
      Location: callbackUrl.toString(),
      "Cache-Control": "no-store",
    },
  });
}

async function parseTokenRequestBody(
  request: Request,
): Promise<Record<string, string> | null> {
  const contentType = request.headers.get("Content-Type")?.toLowerCase() ?? "";
  try {
    if (contentType.includes("application/json")) {
      const json = (await request.json()) as Record<string, unknown>;
      const result: Record<string, string> = {};
      for (const [k, v] of Object.entries(json)) {
        if (typeof v === "string") {
          result[k] = v;
        }
      }
      return result;
    }
    if (contentType.includes("application/x-www-form-urlencoded")) {
      const formData = await request.formData();
      const result: Record<string, string> = {};
      for (const [k, v] of formData.entries()) {
        if (typeof v === "string") {
          result[k] = v;
        }
      }
      return result;
    }
    const text = await request.text();
    const params = new URLSearchParams(text);
    const result: Record<string, string> = {};
    for (const [k, v] of params.entries()) {
      result[k] = v;
    }
    return result;
  } catch {
    return null;
  }
}

export async function handleToken(
  request: Request,
  env: Pick<Env, "DB">,
  corsHeaders: Readonly<Record<string, string>>,
): Promise<Response> {
  const params = await parseTokenRequestBody(request);
  if (!params) {
    return oauthError(
      "invalid_request",
      "Unable to parse token request body.",
      400,
      corsHeaders,
    );
  }

  const grantType = params.grant_type ?? "";

  if (grantType === "authorization_code") {
    const code = params.code ?? "";
    const codeVerifier = params.code_verifier ?? "";
    const clientId = params.client_id ?? "";
    const redirectUri = params.redirect_uri ?? "";

    if (!code || !codeVerifier) {
      return oauthError(
        "invalid_request",
        "code and code_verifier are required.",
        400,
        corsHeaders,
      );
    }

    const codeHash = await sha256Hex(code);
    const authCode = await env.DB.prepare(
      "DELETE FROM oauth_codes WHERE code_hash = ? RETURNING *",
    )
      .bind(codeHash)
      .first<OAuthCodeRow>();

    if (!authCode || authCode.expires_at <= nowUnix()) {
      return oauthError(
        "invalid_grant",
        "Authorization code is invalid or expired.",
        400,
        corsHeaders,
      );
    }

    if (clientId && authCode.client_id !== clientId) {
      return oauthError(
        "invalid_grant",
        "client_id does not match authorization code.",
        400,
        corsHeaders,
      );
    }

    if (redirectUri && authCode.redirect_uri !== redirectUri) {
      return oauthError(
        "invalid_grant",
        "redirect_uri does not match authorization code.",
        400,
        corsHeaders,
      );
    }

    const computedChallenge = await computePkceS256(codeVerifier);
    if (!(await constantTimeEquals(computedChallenge, authCode.code_challenge))) {
      return oauthError(
        "invalid_grant",
        "PKCE code_verifier verification failed.",
        400,
        corsHeaders,
      );
    }

    const tokenResponse = await mintTokenPair(
      env.DB,
      authCode.client_id,
      authCode.scope || DEFAULT_SCOPE,
    );
    await cleanupExpiredOAuthRecords(env.DB);
    return jsonNoStore(tokenResponse, 200, corsHeaders);
  }

  if (grantType === "refresh_token") {
    const refreshToken = params.refresh_token ?? "";
    const clientId = params.client_id ?? "";
    if (!refreshToken) {
      return oauthError(
        "invalid_request",
        "refresh_token is required.",
        400,
        corsHeaders,
      );
    }

    const refreshHash = await sha256Hex(refreshToken);
    const existing = await env.DB.prepare(
      "DELETE FROM oauth_tokens WHERE refresh_token_hash = ? RETURNING *",
    )
      .bind(refreshHash)
      .first<OAuthTokenRow>();

    if (!existing || existing.refresh_expires_at <= nowUnix()) {
      return oauthError(
        "invalid_grant",
        "Refresh token is invalid or expired.",
        400,
        corsHeaders,
      );
    }

    if (clientId && existing.client_id !== clientId) {
      return oauthError(
        "invalid_grant",
        "client_id does not match refresh token.",
        400,
        corsHeaders,
      );
    }

    const tokenResponse = await mintTokenPair(
      env.DB,
      existing.client_id,
      existing.scope || DEFAULT_SCOPE,
    );
    await cleanupExpiredOAuthRecords(env.DB);
    return jsonNoStore(tokenResponse, 200, corsHeaders);
  }

  return oauthError(
    "unsupported_grant_type",
    "Supported grant types are authorization_code and refresh_token.",
    400,
    corsHeaders,
  );
}

export async function handleRevoke(
  request: Request,
  env: Pick<Env, "DB">,
  corsHeaders: Readonly<Record<string, string>>,
): Promise<Response> {
  const params = await parseTokenRequestBody(request);
  const token = params?.token ?? "";
  if (token) {
    const hash = await sha256Hex(token);
    await env.DB.prepare(
      "DELETE FROM oauth_tokens WHERE access_token_hash = ? OR refresh_token_hash = ?",
    )
      .bind(hash, hash)
      .run();
  }
  return jsonNoStore({ revoked: true }, 200, corsHeaders);
}
