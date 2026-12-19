import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { renderAdminPage } from "./admin";
import { isAuthorizedOrOAuth } from "./auth";
import {
  deleteReferenceDocBySlug,
  exportDomainBackup,
  getReferenceDocBySlug,
  listReferenceDocs,
  normalizeReferenceSlug,
  upsertReferenceDoc,
} from "./db/queries";
import { createHealthMcpServer } from "./mcp/server";
import {
  buildWwwAuthenticateHeader,
  handleAuthorizationServerMetadata,
  handleAuthorizeGet,
  handleAuthorizePost,
  handleProtectedResourceMetadata,
  handleRegister,
  handleRevoke,
  handleToken,
} from "./oauth";
import type { Env } from "./types";

const CORS_HEADERS: Readonly<Record<string, string>> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, Accept, Mcp-Session-Id, Last-Event-ID, MCP-Protocol-Version",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, MCP-Protocol-Version",
  "Access-Control-Max-Age": "86400",
};

const upsertDocBodySchema = z.object({
  title: z.string().trim().min(1).max(200),
  doc_type: z
    .enum(["diet_plan", "training_plan", "rules", "medical", "general"])
    .optional(),
  content_md: z.string().min(1).max(200_000),
  is_active: z.boolean().optional(),
});

function withCorsHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(CORS_HEADERS)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonResponse(
  body: unknown,
  status: number,
  extraHeaders?: Record<string, string>,
): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    ...CORS_HEADERS,
    ...extraHeaders,
  });
  return new Response(JSON.stringify(body), { status, headers });
}

function unauthorizedMcpResponse(origin: string): Response {
  return jsonResponse({ error: "Unauthorized" }, 401, {
    "WWW-Authenticate": buildWwwAuthenticateHeader(origin),
  });
}

async function handleReferenceDocsApi(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  origin: string,
): Promise<Response> {
  const authorized = await isAuthorizedOrOAuth(request, env);
  if (!authorized) {
    return unauthorizedMcpResponse(origin);
  }

  if (pathname === "/api/reference-docs") {
    if (method !== "GET") {
      return jsonResponse({ error: "Method Not Allowed" }, 405, {
        Allow: "GET, OPTIONS",
      });
    }
    const docs = await listReferenceDocs(env.DB, { active_only: false });
    return jsonResponse({ count: docs.length, docs }, 200);
  }

  const rawSlug = pathname.slice("/api/reference-docs/".length);
  let slug: string;
  try {
    slug = normalizeReferenceSlug(decodeURIComponent(rawSlug));
  } catch (err) {
    return jsonResponse(
      {
        error:
          err instanceof Error
            ? err.message
            : "Invalid reference document slug.",
      },
      400,
    );
  }

  if (method === "GET") {
    const doc = await getReferenceDocBySlug(env.DB, slug);
    if (!doc) {
      return jsonResponse({ error: "Reference document not found." }, 404);
    }
    return jsonResponse(doc, 200);
  }

  if (method === "PUT") {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return jsonResponse({ error: "Request body must be valid JSON." }, 400);
    }
    const parsed = upsertDocBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonResponse(
        {
          error:
            parsed.error.issues[0]?.message ??
            "Invalid reference document payload.",
        },
        400,
      );
    }
    const saved = await upsertReferenceDoc(env.DB, {
      slug,
      ...parsed.data,
    });
    return jsonResponse(saved, 200);
  }

  if (method === "DELETE") {
    const deleted = await deleteReferenceDocBySlug(env.DB, slug);
    if (!deleted) {
      return jsonResponse({ error: "Reference document not found." }, 404);
    }
    return jsonResponse({ deleted: true, slug }, 200);
  }

  return jsonResponse({ error: "Method Not Allowed" }, 405, {
    Allow: "GET, PUT, DELETE, OPTIONS",
  });
}

export default {
  async fetch(
    request: Request,
    env: Env,
    _ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);
    const { pathname, origin } = url;
    const method = request.method.toUpperCase();

    if (method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: CORS_HEADERS,
      });
    }

    try {
      if (pathname === "/health") {
        if (method !== "GET") {
          return jsonResponse({ error: "Method Not Allowed" }, 405, {
            Allow: "GET, OPTIONS",
          });
        }
        return jsonResponse(
          {
            status: "ok",
            timestamp: new Date().toISOString(),
          },
          200,
        );
      }

      // OAuth 2.1 Discovery Metadata (RFC 9728 + RFC 8414)
      if (
        pathname === "/.well-known/oauth-protected-resource" ||
        pathname === "/.well-known/oauth-protected-resource/mcp"
      ) {
        if (method !== "GET") {
          return jsonResponse({ error: "Method Not Allowed" }, 405, {
            Allow: "GET, OPTIONS",
          });
        }
        return handleProtectedResourceMetadata(origin, CORS_HEADERS);
      }

      if (
        pathname === "/.well-known/oauth-authorization-server" ||
        pathname === "/.well-known/openid-configuration"
      ) {
        if (method !== "GET") {
          return jsonResponse({ error: "Method Not Allowed" }, 405, {
            Allow: "GET, OPTIONS",
          });
        }
        return handleAuthorizationServerMetadata(origin, CORS_HEADERS);
      }

      // OAuth 2.1 Dynamic Client Registration
      if (pathname === "/register") {
        if (method !== "POST") {
          return jsonResponse({ error: "Method Not Allowed" }, 405, {
            Allow: "POST, OPTIONS",
          });
        }
        return await handleRegister(request, env, CORS_HEADERS);
      }

      // OAuth 2.1 Authorization Endpoint (Consent / Login using MCP_API_KEY)
      if (pathname === "/authorize") {
        if (method === "GET") {
          return await handleAuthorizeGet(request, env);
        }
        if (method === "POST") {
          return await handleAuthorizePost(request, env);
        }
        return jsonResponse({ error: "Method Not Allowed" }, 405, {
          Allow: "GET, POST, OPTIONS",
        });
      }

      // OAuth 2.1 Token Endpoint (authorization_code with PKCE S256 + refresh_token rotation)
      if (pathname === "/token") {
        if (method !== "POST") {
          return jsonResponse({ error: "Method Not Allowed" }, 405, {
            Allow: "POST, OPTIONS",
          });
        }
        return await handleToken(request, env, CORS_HEADERS);
      }

      // OAuth 2.1 Revocation Endpoint
      if (pathname === "/revoke") {
        if (method !== "POST") {
          return jsonResponse({ error: "Method Not Allowed" }, 405, {
            Allow: "POST, OPTIONS",
          });
        }
        return await handleRevoke(request, env, CORS_HEADERS);
      }

      // Source-of-Truth Markdown Upload UI
      if (pathname === "/admin") {
        if (method !== "GET") {
          return jsonResponse({ error: "Method Not Allowed" }, 405, {
            Allow: "GET, OPTIONS",
          });
        }
        return renderAdminPage();
      }

      // Protected Full JSON Backup Export (excludes OAuth session/token hashes)
      if (pathname === "/api/backup") {
        if (method !== "GET") {
          return jsonResponse({ error: "Method Not Allowed" }, 405, {
            Allow: "GET, OPTIONS",
          });
        }
        const authorized = await isAuthorizedOrOAuth(request, env);
        if (!authorized) {
          return unauthorizedMcpResponse(origin);
        }
        const backup = await exportDomainBackup(env.DB);
        const dateStamp = backup.exported_at.slice(0, 10);
        return new Response(JSON.stringify(backup, null, 2), {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Disposition": `attachment; filename="health-mcp-backup-${dateStamp}.json"`,
            "Cache-Control": "no-store",
            Pragma: "no-cache",
            ...CORS_HEADERS,
          },
        });
      }

      // Protected REST API for Reference Documents
      if (
        pathname === "/api/reference-docs" ||
        pathname.startsWith("/api/reference-docs/")
      ) {
        return await handleReferenceDocsApi(
          request,
          env,
          pathname,
          method,
          origin,
        );
      }

      // Protected Remote MCP Streamable HTTP Endpoint
      if (pathname === "/mcp") {
        if (method !== "POST" && method !== "GET" && method !== "DELETE") {
          return jsonResponse({ error: "Method Not Allowed" }, 405, {
            Allow: "GET, POST, DELETE, OPTIONS",
          });
        }

        const authorized = await isAuthorizedOrOAuth(request, env);
        if (!authorized) {
          return unauthorizedMcpResponse(origin);
        }

        const server = createHealthMcpServer(env);
        const transport = new WebStandardStreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
          enableJsonResponse: true,
        });

        try {
          await server.connect(transport);
          const response = await transport.handleRequest(request);
          return withCorsHeaders(response);
        } finally {
          await Promise.allSettled([transport.close(), server.close()]);
        }
      }

      return jsonResponse({ error: "Not Found" }, 404);
    } catch (error) {
      console.error("[Worker Error]", error);
      return jsonResponse({ error: "Internal Server Error" }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
