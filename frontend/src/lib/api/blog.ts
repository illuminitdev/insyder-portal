import { api } from "./client";

export type BlogPostStatus = "draft" | "scheduled" | "published" | "archived";
export type BlogPostSource = "manual" | "automated";
export type BlogTopicStatus = "pending" | "used" | "skipped";

export type AdminBlogPost = {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  contentMd: string;
  coverImageUrl: string | null;
  authorName: string;
  authorRole: string | null;
  category: string | null;
  tags: string[];
  readingTimeMin: number;
  seoTitle: string | null;
  seoDescription: string | null;
  status: BlogPostStatus;
  source: BlogPostSource;
  scheduledFor: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type BlogTopic = {
  id: string;
  topic: string;
  targetKeyword: string | null;
  category: string | null;
  angle: string | null;
  priority: number;
  status: BlogTopicStatus;
  usedPostId: string | null;
  createdAt: string;
};

export type BlogSettings = {
  autoPublish: boolean;
  dailyLimit: number;
};

export type AdminBlogPostInput = {
  title: string;
  slug?: string;
  excerpt: string;
  contentMd: string;
  coverImageUrl?: string | null;
  authorName?: string;
  authorRole?: string | null;
  category?: string | null;
  tags?: string[];
  seoTitle?: string | null;
  seoDescription?: string | null;
  status: BlogPostStatus;
  scheduledFor?: string | null;
};

export async function listAdminBlogPosts(params?: {
  status?: BlogPostStatus;
  source?: BlogPostSource;
  search?: string;
}) {
  const qs = new URLSearchParams();
  if (params?.status) qs.set("status", params.status);
  if (params?.source) qs.set("source", params.source);
  if (params?.search) qs.set("search", params.search);
  const query = qs.toString();
  return api<{
    posts: AdminBlogPost[];
    counts: Record<BlogPostStatus, number>;
  }>(`/v1/admin/blog${query ? `?${query}` : ""}`);
}

export async function createAdminBlogPost(body: AdminBlogPostInput) {
  return api<AdminBlogPost>("/v1/admin/blog", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function updateAdminBlogPost(id: string, body: Partial<AdminBlogPostInput>) {
  return api<AdminBlogPost>(`/v1/admin/blog/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export async function deleteAdminBlogPost(id: string) {
  return api<{ deleted: boolean }>(`/v1/admin/blog/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function listBlogTopics() {
  return api<{ topics: BlogTopic[] }>("/v1/admin/blog/topics");
}

export async function createBlogTopic(body: {
  topic: string;
  targetKeyword?: string | null;
  category?: string | null;
  angle?: string | null;
  priority?: number;
}) {
  return api<BlogTopic>("/v1/admin/blog/topics", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function updateBlogTopic(
  id: string,
  body: Partial<{
    topic: string;
    targetKeyword: string | null;
    category: string | null;
    angle: string | null;
    priority: number;
    status: BlogTopicStatus;
  }>,
) {
  return api<BlogTopic>(`/v1/admin/blog/topics/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export async function deleteBlogTopic(id: string) {
  return api<{ deleted: boolean }>(`/v1/admin/blog/topics/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function getBlogSettings() {
  return api<BlogSettings>("/v1/admin/blog/settings");
}

export async function updateBlogSettings(body: Partial<BlogSettings>) {
  return api<BlogSettings>("/v1/admin/blog/settings", {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export async function runBlogAutomationNow(feedId?: string) {
  return api<{ publishedScheduled: number; generated: number; skippedReason?: string }>(
    "/v1/admin/blog/run-automation",
    { method: "POST", body: JSON.stringify(feedId ? { feedId } : {}) },
  );
}

export type BlogRssFeed = {
  id: string;
  name: string;
  url: string;
  category: string | null;
  enabled: boolean;
  lastFetchedAt: string | null;
  createdAt: string;
};

export async function listBlogRssFeeds() {
  return api<{ feeds: BlogRssFeed[] }>("/v1/admin/blog/feeds");
}

export async function createBlogRssFeed(body: { name: string; url: string; category?: string | null }) {
  return api<BlogRssFeed>("/v1/admin/blog/feeds", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function updateBlogRssFeed(
  id: string,
  body: Partial<{ name: string; url: string; category: string | null; enabled: boolean }>,
) {
  return api<BlogRssFeed>(`/v1/admin/blog/feeds/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export async function deleteBlogRssFeed(id: string) {
  return api<{ deleted: boolean }>(`/v1/admin/blog/feeds/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export type BlogAutomationLog = {
  id: string;
  trigger: "cron" | "manual";
  feedsChecked: string[];
  fetchedCount: number;
  duplicatesSkipped: number;
  scheduledPublished: number;
  status: string;
  note: string | null;
  createdAt: string;
};

export type BlogAutomationLogsSummary = {
  totalRuns: number;
  cronRuns: number;
  manualRuns: number;
  totalFetched: number;
  totalDuplicates: number;
};

export async function getBlogAutomationLogs() {
  return api<{ summary: BlogAutomationLogsSummary; logs: BlogAutomationLog[] }>("/v1/admin/blog/logs");
}
