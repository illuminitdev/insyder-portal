import { api } from "./client";

export type BlogPostStatus = "draft" | "approved" | "scheduled" | "published" | "archived";
export type BlogPostSource = "manual" | "automated";
export type BlogTopicStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "generating"
  | "generated"
  | "published"
  | "used"
  | "skipped";

export type BlogSeoMeta = {
  primaryKeyword: string;
  secondaryKeywords: string[];
  searchIntent: string;
  suggestedInternalLinks: Array<{ anchor: string; path: string; reason: string }>;
  featuredImageDescription: string;
  featuredImageAlt: string;
  faqs: Array<{ question: string; answer: string }>;
  unverifiedClaims?: string[];
};

export type BlogResearchSource = {
  title: string;
  url: string;
  publisher?: string | null;
  publishedDate?: string | null;
  author?: string | null;
  snippet?: string;
};

export type TopicScoreBreakdown = {
  nicheRelevance: number;
  audienceRelevance: number;
  serviceRelevance: number;
  contentOpportunity: number;
  researchQuality: number;
};

export type BlogQualityReviewCriterion = {
  name: string;
  score: number;
  notes: string;
};

export type BlogQualityReview = {
  overallScore: number;
  summary: string;
  criteria: BlogQualityReviewCriterion[];
  issues: string[];
  suggestedCorrections: string[];
  unsupportedClaims: string[];
  reviewedAt: string;
  disclaimer: string;
};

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
  seoMeta: BlogSeoMeta | null;
  researchSources: BlogResearchSource[] | null;
  qualityReview: BlogQualityReview | null;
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
  description: string | null;
  targetKeyword: string | null;
  secondaryKeywords: string[];
  category: string | null;
  angle: string | null;
  relevanceReason: string | null;
  targetAudience: string | null;
  searchIntent: string | null;
  contentOpportunity: string | null;
  relevanceScore: number;
  scoreBreakdown?: TopicScoreBreakdown | null;
  supportingUrls: string[];
  researchSources?: BlogResearchSource[];
  outline: string[];
  priority: number;
  status: BlogTopicStatus;
  usedPostId: string | null;
  usedPost?: {
    id: string;
    title: string;
    slug: string;
    status: BlogPostStatus;
    qualityScore: number | null;
  } | null;
  createdAt: string;
};

export type BlogDiscoveryProfile = {
  websiteName: string;
  websiteDescription: string;
  industry: string;
  productsServices: string;
  targetAudience: string;
  primaryKeywords: string[];
  secondaryKeywords: string[];
  includedKeywords: string[];
  excludedKeywords: string[];
  categories: string[];
  geography: string;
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

export async function uploadBlogCoverImage(file: File) {
  const fd = new FormData();
  fd.set("file", file);
  return api<{ url: string }>("/v1/admin/blog/cover-image", {
    method: "POST",
    body: fd,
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

export async function runBlogAutomationNow() {
  return api<{ publishedScheduled: number; generated: number; topicsUsed?: string[]; skippedReason?: string }>(
    "/v1/admin/blog/run-automation",
    { method: "POST", body: "{}" },
  );
}

export async function discoverBlogTopics(body?: {
  focus?: string;
  count?: number;
  includeKeywords?: string[];
  excludeKeywords?: string[];
}) {
  return api<{ discovered: number; topics: BlogTopic[] }>("/v1/admin/blog/topics/discover", {
    method: "POST",
    body: JSON.stringify(body ?? {}),
  });
}

export async function approveBlogTopic(id: string) {
  return api<BlogTopic>(`/v1/admin/blog/topics/${encodeURIComponent(id)}/approve`, {
    method: "POST",
    body: "{}",
  });
}

export async function rejectBlogTopic(id: string) {
  return api<BlogTopic>(`/v1/admin/blog/topics/${encodeURIComponent(id)}/reject`, {
    method: "POST",
    body: "{}",
  });
}

export async function generateBlogFromTopic(id: string) {
  return api<AdminBlogPost>(
    `/v1/admin/blog/topics/${encodeURIComponent(id)}/generate`,
    { method: "POST", body: JSON.stringify({}) },
  );
}

export async function rerunPostQualityReview(id: string) {
  return api<AdminBlogPost>(
    `/v1/admin/blog/${encodeURIComponent(id)}/review`,
    { method: "POST", body: JSON.stringify({}) },
  );
}

export async function regenerateBlogPost(id: string, instruction?: string) {
  return api<AdminBlogPost>(
    `/v1/admin/blog/${encodeURIComponent(id)}/regenerate`,
    { method: "POST", body: JSON.stringify({ instruction: instruction || undefined }) },
  );
}

export async function regenerateBlogSection(id: string, sectionHeading: string, instruction?: string) {
  return api<AdminBlogPost>(
    `/v1/admin/blog/${encodeURIComponent(id)}/regenerate-section`,
    {
      method: "POST",
      body: JSON.stringify({
        sectionHeading,
        instruction: instruction || undefined,
      }),
    },
  );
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

export async function getBlogDiscoveryProfile() {
  return api<BlogDiscoveryProfile>("/v1/admin/blog/discovery-profile");
}

export async function updateBlogDiscoveryProfile(body: Partial<BlogDiscoveryProfile>) {
  return api<BlogDiscoveryProfile>("/v1/admin/blog/discovery-profile", {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export async function getBlogAutomationLogs() {
  return api<{ summary: BlogAutomationLogsSummary; logs: BlogAutomationLog[] }>("/v1/admin/blog/logs");
}
