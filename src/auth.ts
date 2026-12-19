const encoder = new TextEncoder();

/**
 * Extracts a Bearer token from an Authorization header value.
 * Returns null if the header is missing or malformed.
 */
export function extractBearerToken(headerValue: string | null): string | null {
  if (!headerValue) {
    return null;
  }

  const trimmed = headerValue.trim();
  const spaceIndex = trimmed.indexOf(" ");
  if (spaceIndex === -1) {
    return null;
  }

  const scheme = trimmed.slice(0, spaceIndex);
  if (scheme.toLowerCase() !== "bearer") {
    return null;
  }

  const token = trimmed.slice(spaceIndex + 1).trim();
  if (token.length === 0 || token.includes(" ")) {
    return null;
  }

  return token;
}

/**
 * Computes lowercase hex SHA-256 digest of a UTF-8 string.
 */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Constant-time string comparison using SHA-256 digests so neither token
 * contents nor token lengths leak through timing side channels.
 */
export async function constantTimeEquals(a: string, b: string): Promise<boolean> {
  const [digestA, digestB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);

  const bytesA = new Uint8Array(digestA);
  const bytesB = new Uint8Array(digestB);

  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= (bytesA[i] ?? 0) ^ (bytesB[i] ?? 0);
  }
  return diff === 0;
}

/**
 * Verifies the incoming request carries a valid Authorization: Bearer <MCP_API_KEY> header.
 * Fails closed when MCP_API_KEY is unset or empty.
 */
export async function isAuthorized(
  request: Request,
  expectedApiKey: string | undefined,
): Promise<boolean> {
  if (typeof expectedApiKey !== "string" || expectedApiKey.trim().length === 0) {
    return false;
  }

  const providedToken = extractBearerToken(request.headers.get("Authorization"));
  if (!providedToken) {
    return false;
  }

  return constantTimeEquals(providedToken, expectedApiKey.trim());
}

/**
 * Verifies either the master MCP_API_KEY (constant-time) OR a valid, non-expired
 * OAuth 2.1 access token stored (SHA-256 hashed) in D1.
 */
export async function isAuthorizedOrOAuth(
  request: Request,
  env: { DB: D1Database; MCP_API_KEY: string | undefined },
): Promise<boolean> {
  const expectedKey = env.MCP_API_KEY?.trim();
  if (!expectedKey) {
    return false;
  }

  const providedToken = extractBearerToken(request.headers.get("Authorization"));
  if (!providedToken) {
    return false;
  }

  if (await constantTimeEquals(providedToken, expectedKey)) {
    return true;
  }

  try {
    const tokenHash = await sha256Hex(providedToken);
    const nowUnix = Math.floor(Date.now() / 1000);
    const row = await env.DB.prepare(
      `SELECT access_token_hash
       FROM oauth_tokens
       WHERE access_token_hash = ? AND access_expires_at > ?`,
    )
      .bind(tokenHash, nowUnix)
      .first<{ access_token_hash: string }>();

    return row !== null;
  } catch (error) {
    console.error("[Auth OAuth lookup failed]", error);
    return false;
  }
}
