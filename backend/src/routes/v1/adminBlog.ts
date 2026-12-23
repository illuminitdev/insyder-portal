import type { FastifyInstance } from "fastify";
import { nanoid } from "nanoid";
import { z } from "zod";
import { apiPublicUrl } from "../../config/env.js";
import { blogPostSources, blogPostStatuses, blogTopicStatuses } from "../../db/schema/index.js";
import { isStorageConfigured, uploadResourceObject } from "../../services/storage.js";
import { validationError } from "../../utils/errors.js";
import { authenticateRequired, requirePlatformAdmin } from "../../middleware/authenticate.js";
import {
  createAdminBlogPost,
  createBlogTopic,
  deleteAdminBlogPost,
  deleteBlogTopic,
  getBlogDiscoveryProfile,
  getBlogSettings,
  listAdminBlogPosts,
  listBlogTopics,
  updateAdminBlogPost,
  updateBlogDiscoveryProfile,
  updateBlogSettings,
  updateBlogTopic,
} from "../../services/blog.js";
import { listBlogAutomationLogs, runBlogAutomation } from "../../services/blogAutomation.js";
import {
  discoverBlogTopics,
  generateBlogFromTopic,
  regenerateBlogPost,
  regenerateBlogSection,
  rerunPostQualityReview,
} from "../../services/blogTopicsAi.js";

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

  app.post("/v1/admin/blog/cover-image", adminOnly, async (req) => {
    if (!isStorageConfigured()) {
      throw validationError("Object storage is not configured on the server");
    }
    const part = await req.file();
    if (!part) throw validationError("An image file is required");
    const buffer = await part.toBuffer();
    if (!buffer.length) throw validationError("Uploaded image is empty");
    const safeName = (part.filename || "cover.png").replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 100);
    const key = `blog-covers/${nanoid(10)}-${safeName}`;
    await uploadResourceObject({
      key,
      body: buffer,
      contentType: part.mimetype || "image/png",
    });
    return {
      url: `${apiPublicUrl()}/v1/public/blog/cover?k=${encodeURIComponent(key)}`,
    };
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

  app.post("/v1/admin/blog/:id/review", adminOnly, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return rerunPostQualityReview(id);
  });

  app.post("/v1/admin/blog/:id/regenerate", adminOnly, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = z.object({ instruction: z.string().trim().max(1000).optional() }).parse(req.body ?? {});
    return regenerateBlogPost(id, body.instruction);
  });

  app.post("/v1/admin/blog/:id/regenerate-section", adminOnly, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = z
      .object({
        sectionHeading: z.string().trim().min(1, "Section heading is required").max(220),
        instruction: z.string().trim().max(1000).optional(),
      })
      .parse(req.body ?? {});
    return regenerateBlogSection(id, body.sectionHeading, body.instruction);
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

  app.post("/v1/admin/blog/topics/discover", adminOnly, async (req) => {
    const body = z
      .object({
        focus: z.string().trim().max(200).optional(),
        count: z.coerce.number().int().min(1).max(10).default(5),
        includeKeywords: z.array(z.string().trim().max(80)).max(15).optional(),
        excludeKeywords: z.array(z.string().trim().max(80)).max(15).optional(),
      })
      .parse(req.body ?? {});
    return discoverBlogTopics(body);
  });

  app.post("/v1/admin/blog/topics/:id/approve", adminOnly, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return updateBlogTopic(id, { status: "approved" });
  });

  app.post("/v1/admin/blog/topics/:id/reject", adminOnly, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return updateBlogTopic(id, { status: "rejected" });
  });

  app.post("/v1/admin/blog/topics/:id/generate", adminOnly, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return generateBlogFromTopic(id);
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

  app.post("/v1/admin/blog/run-automation", adminOnly, async () => {
    return runBlogAutomation({ forceOne: true, trigger: "manual" });
  });

  app.get("/v1/admin/blog/logs", adminOnly, async () => {
    return listBlogAutomationLogs(50);
  });

  // ── Discovery Business & SEO Profile ───────────────────────────────────────

  app.get("/v1/admin/blog/discovery-profile", adminOnly, async () => getBlogDiscoveryProfile());

  app.patch("/v1/admin/blog/discovery-profile", adminOnly, async (req) => {
    const body = z
      .object({
        websiteName: z.string().trim().min(1).max(120).optional(),
        websiteDescription: z.string().trim().min(1).max(1000).optional(),
        industry: z.string().trim().min(1).max(200).optional(),
        productsServices: z.string().trim().min(1).max(1000).optional(),
        targetAudience: z.string().trim().min(1).max(500).optional(),
        primaryKeywords: z.array(z.string().trim().max(80)).max(20).optional(),
        secondaryKeywords: z.array(z.string().trim().max(80)).max(20).optional(),
        includedKeywords: z.array(z.string().trim().max(80)).max(20).optional(),
        excludedKeywords: z.array(z.string().trim().max(80)).max(20).optional(),
        categories: z.array(z.string().trim().max(80)).max(20).optional(),
        geography: z.string().trim().max(150).optional(),
      })
      .parse(req.body);
    return updateBlogDiscoveryProfile(body);
  });
}
