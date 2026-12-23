import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { freeResourceTypes } from "../../db/schema/index.js";
import {
  getPublicResourceBySlug,
  getPublicResourceCoverUrl,
  listPublicResources,
  resolveResourceDownloadByToken,
  submitResourceRequest,
} from "../../services/resources.js";
import { assertIntakeKey } from "../../utils/intakeKey.js";

const requestBodySchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  email: z.string().trim().email("Enter a valid email").max(200),
  company: z.string().trim().max(200).optional(),
  role: z.string().trim().max(120).optional(),
  extraFields: z.record(z.string().trim().max(1000)).optional(),
});

/**
 * Public API for free guides & signals consumed by the marketing website
 * (server-to-server via DEMO_INTAKE_KEY) plus token-based direct download.
 */
function requestApiBase(req: { protocol: string; headers: Record<string, unknown> }): string | undefined {
  const host = typeof req.headers.host === "string" ? req.headers.host.trim() : "";
  if (!host) return undefined;
  const proto =
    typeof req.headers["x-forwarded-proto"] === "string"
      ? req.headers["x-forwarded-proto"].split(",")[0]!.trim()
      : req.protocol || "http";
  return `${proto}://${host}`;
}

export async function publicResourceRoutes(app: FastifyInstance) {
  app.get("/v1/public/resources", async (req) => {
    assertIntakeKey(req);
    const q = z
      .object({
        type: z.enum(freeResourceTypes).optional(),
        category: z.string().trim().max(80).optional(),
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(50).default(24),
      })
      .parse(req.query);
    return listPublicResources({ ...q, baseUrl: requestApiBase(req) });
  });

  // Register /download/:token and /cover/:id before /:slug
  app.get("/v1/public/resources/cover/:id", async (req, reply) => {
    const { id } = z.object({ id: z.string().trim().min(1).max(128) }).parse(req.params);
    const { k } = z.object({ k: z.string().trim().min(1).max(400) }).parse(req.query);
    const url = await getPublicResourceCoverUrl(id, k);
    return reply.redirect(url, 302);
  });

  app.get("/v1/public/resources/download/:token", async (req, reply) => {
    const { token } = z.object({ token: z.string().trim().min(16).max(128) }).parse(req.params);
    const { view } = z.object({ view: z.string().optional() }).parse(req.query);

    if (view === "1") {
      const safeToken = encodeURIComponent(token);
      const rawUrl = `/v1/public/resources/download/${safeToken}`;
      const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Downloading from Insyder...</title>
</head>
<body style="margin:0;background:#F5F2EA;font-family:Arial,Helvetica,sans-serif;color:#0D1B2A;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px;">
  <div style="max-width:460px;width:100%;background:#ffffff;border-radius:16px;padding:32px;box-shadow:0 8px 30px rgba(13,27,42,0.08);text-align:center;">
    <div style="font-size:20px;font-weight:700;letter-spacing:-0.4px;margin-bottom:12px;">insyder</div>
    <h1 style="margin:0 0 10px;font-size:20px;">Your download is starting…</h1>
    <p style="margin:0 0 22px;font-size:14px;line-height:1.55;color:#5B6777;">Check your browser's Downloads bar. If it doesn't start automatically, click the button below.</p>
    <a href="${rawUrl}" style="display:inline-block;background:#7FD3CB;color:#0D1B2A;text-decoration:none;font-weight:700;font-size:14px;padding:12px 22px;border-radius:999px;">Download file</a>
    <p style="margin:18px 0 0;font-size:12px;color:#5B6777;">You can close this tab once the download finishes.</p>
  </div>
  <script>setTimeout(function(){ window.location.href = ${JSON.stringify(rawUrl)}; }, 200);</script>
</body>
</html>`;
      return reply.type("text/html; charset=utf-8").send(html);
    }

    const { presignedUrl } = await resolveResourceDownloadByToken(token);
    return reply.redirect(presignedUrl, 302);
  });

  app.get("/v1/public/resources/:slug", async (req) => {
    assertIntakeKey(req);
    const { slug } = z.object({ slug: z.string().trim().min(1).max(200) }).parse(req.params);
    return getPublicResourceBySlug(slug, requestApiBase(req));
  });

  app.post("/v1/public/resources/:slug/request", async (req, reply) => {
    assertIntakeKey(req);
    const { slug } = z.object({ slug: z.string().trim().min(1).max(200) }).parse(req.params);
    const body = requestBodySchema.parse(req.body);
    const result = await submitResourceRequest(slug, body);
    reply.status(201);
    return result;
  });
}
