import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getPublicBlogPostBySlug, listPublicBlogPosts, listPublicBlogSlugs } from "../../services/blog.js";
import { runBlogAutomation } from "../../services/blogAutomation.js";
import { assertIntakeKey } from "../../utils/intakeKey.js";

/** Public blog read API consumed by the marketing site (server-to-server via DEMO_INTAKE_KEY). */
export async function publicBlogRoutes(app: FastifyInstance) {
  app.get("/v1/public/blog", async (req) => {
    assertIntakeKey(req);
    const q = z
      .object({
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(50).default(12),
        tag: z.string().trim().max(100).optional(),
      })
      .parse(req.query);
    return listPublicBlogPosts(q);
  });

  // Must be registered before :slug so "/slugs" doesn't match ":slug"
  app.get("/v1/public/blog/slugs", async (req) => {
    assertIntakeKey(req);
    return listPublicBlogSlugs();
  });

  app.get("/v1/public/blog/:slug", async (req) => {
    assertIntakeKey(req);
    const { slug } = z.object({ slug: z.string().trim().min(1).max(200) }).parse(req.params);
    return getPublicBlogPostBySlug(slug);
  });

  /** HTTP cron trigger (e.g. Vercel Cron) to run daily blog automation even if worker timers slept. */
  app.post("/v1/public/blog/cron", async (req) => {
    assertIntakeKey(req);
    const result = await runBlogAutomation({ trigger: "cron" });
    return { ok: true, ...result };
  });
}
