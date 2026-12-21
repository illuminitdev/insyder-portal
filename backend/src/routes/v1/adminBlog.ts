import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { blogPostSources, blogPostStatuses, blogTopicStatuses } from "../../db/schema/index.js";
import { authenticateRequired, requirePlatformAdmin } from "../../middleware/authenticate.js";
import {
  createAdminBlogPost,
  createBlogTopic,
  deleteAdminBlogPost,
  deleteBlogTopic,
  getBlogSettings,
  listAdminBlogPosts,
  listBlogTopics,
  updateAdminBlogPost,
  updateBlogSettings,
  updateBlogTopic,
} from "../../services/blog.js";
import { listBlogAutomationLogs, runBlogAutomation } from "../../services/blogAutomation.js";
import {
  createBlogRssFeed,
  deleteBlogRssFeed,
  listBlogRssFeeds,
  updateBlogRssFeed,
} from "../../services/blogRss.js";

const postBodySchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(220),
  slug: z.string().trim().max(220).optional(),
  excerpt: z.string().trim().min(1, "Excerpt is required").max(600),
  contentMd: z.string().min(1, "Content is required"),
  coverImageUrl: z.string().trim().max(500).nullable().optional(),
  authorName: z.string().trim().max(120).optional(),
  authorRole: z.string().trim().max(120).nullable().optional(),
  category: z.string().trim().max(80).nullable().optional(),
  tags: z.array(z.string().trim().max(50)).max(15).optional(),
  seoTitle: z.string().trim().max(220).nullable().optional(),
  seoDescription: z.string().trim().max(300).nullable().optional(),
  status: z.enum(blogPostStatuses).default("draft"),
  scheduledFor: z.string().datetime().nullable().optional(),
});

const topicBodySchema = z.object({
  topic: z.string().trim().min(1, "Topic is required").max(300),
  targetKeyword: z.string().trim().max(120).nullable().optional(),
  category: z.string().trim().max(80).nullable().optional(),
  angle: z.string().trim().max(500).nullable().optional(),
  priority: z.coerce.number().int().min(-100).max(1000).optional(),
});

/** Platform admin blog management endpoints (Platform HQ → Blog). */
export async function adminBlogRoutes(app: FastifyInstance) {
  const adminOnly = { preHandler: [authenticateRequired, requirePlatformAdmin] };

  app.get("/v1/admin/blog", adminOnly, async (req) => {
    const q = z
      .object({
        status: z.enum(blogPostStatuses).optional(),
        source: z.enum(blogPostSources).optional(),
        search: z.string().trim().max(120).optional(),
      })
      .parse(req.query);
    return listAdminBlogPosts(q);
  });

  app.post("/v1/admin/blog", adminOnly, async (req, reply) => {
    const body = postBodySchema.parse(req.body);
    const created = await createAdminBlogPost(body);
    reply.status(201);
    return created;
  });

  app.patch("/v1/admin/blog/:id", adminOnly, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = postBodySchema.partial().parse(req.body);
    return updateAdminBlogPost(id, body);
  });

  app.delete("/v1/admin/blog/:id", adminOnly, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return deleteAdminBlogPost(id);
  });

  // ── Topics Queue ───────────────────────────────────────────────────────────

  app.get("/v1/admin/blog/topics", adminOnly, async () => listBlogTopics());

  app.post("/v1/admin/blog/topics", adminOnly, async (req, reply) => {
    const body = topicBodySchema.parse(req.body);
    const created = await createBlogTopic(body);
    reply.status(201);
    return created;
  });

  app.patch("/v1/admin/blog/topics/:id", adminOnly, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = topicBodySchema
      .extend({ status: z.enum(blogTopicStatuses).optional() })
      .partial()
      .parse(req.body);
    return updateBlogTopic(id, body);
  });

  app.delete("/v1/admin/blog/topics/:id", adminOnly, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return deleteBlogTopic(id);
  });

  // ── Automation Settings & Manual Trigger ───────────────────────────────────

  app.get("/v1/admin/blog/settings", adminOnly, async () => getBlogSettings());

  app.patch("/v1/admin/blog/settings", adminOnly, async (req) => {
    const body = z
      .object({
        autoPublish: z.boolean().optional(),
        dailyLimit: z.coerce.number().int().min(1).max(10).optional(),
      })
      .parse(req.body);
    return updateBlogSettings(body);
  });

  app.post("/v1/admin/blog/run-automation", adminOnly, async (req) => {
    const body = z.object({ feedId: z.string().uuid().optional() }).parse(req.body ?? {});
    return runBlogAutomation({ forceOne: true, trigger: "manual", feedId: body.feedId });
  });

  app.get("/v1/admin/blog/logs", adminOnly, async () => {
    return listBlogAutomationLogs(50);
  });

  // ── RSS Feeds (Curated Content Source) ───────────────────────────────────

  app.get("/v1/admin/blog/feeds", adminOnly, async () => listBlogRssFeeds());

  app.post("/v1/admin/blog/feeds", adminOnly, async (req, reply) => {
    const body = z
      .object({
        name: z.string().trim().min(1, "Feed name is required").max(120),
        url: z.string().trim().url("Enter a valid feed URL").max(500),
        category: z.string().trim().max(80).nullable().optional(),
      })
      .parse(req.body);
    const created = await createBlogRssFeed(body);
    reply.status(201);
    return created;
  });

  app.patch("/v1/admin/blog/feeds/:id", adminOnly, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = z
      .object({
        name: z.string().trim().min(1).max(120).optional(),
        url: z.string().trim().url().max(500).optional(),
        category: z.string().trim().max(80).nullable().optional(),
        enabled: z.boolean().optional(),
      })
      .parse(req.body);
    return updateBlogRssFeed(id, body);
  });

  app.delete("/v1/admin/blog/feeds/:id", adminOnly, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return deleteBlogRssFeed(id);
  });
}
