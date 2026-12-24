"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Eye,
  FileText,
  History,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  SkipForward,
  Trash2,
  X,
} from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { LoadingState } from "@/components/common/LoadingState";
import { ErrorState } from "@/components/common/ErrorState";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { formatDate } from "@/lib/utils/dates";
import {
  approveBlogTopic,
  createAdminBlogPost,
  createBlogTopic,
  deleteAdminBlogPost,
  deleteBlogTopic,
  discoverBlogTopics,
  generateBlogFromTopic,
  getBlogAutomationLogs,
  getBlogDiscoveryProfile,
  getBlogSettings,
  listAdminBlogPosts,
  listBlogTopics,
  regenerateBlogPost,
  regenerateBlogSection,
  rejectBlogTopic,
  rerunPostQualityReview,
  runBlogAutomationNow,
  updateAdminBlogPost,
  updateBlogDiscoveryProfile,
  updateBlogSettings,
  updateBlogTopic,
  uploadBlogCoverImage,
  type AdminBlogPost,
  type AdminBlogPostInput,
  type BlogAutomationLog,
  type BlogAutomationLogsSummary,
  type BlogDiscoveryProfile,
  type BlogPostSource,
  type BlogPostStatus,
  type BlogSettings,
  type BlogTopic,
  type BlogTopicStatus,
} from "@/lib/api/blog";

const STATUS_BADGE: Record<BlogPostStatus, { tone: "default" | "blue" | "green" | "amber"; label: string }> = {
  draft: { tone: "default", label: "Draft" },
  approved: { tone: "blue", label: "Approved" },
  scheduled: { tone: "amber", label: "Scheduled" },
  published: { tone: "green", label: "Published" },
  archived: { tone: "default", label: "Archived" },
};

const TOPIC_BADGE: Record<BlogTopicStatus, { tone: "amber" | "green" | "blue" | "default"; label: string }> = {
  pending: { tone: "amber", label: "Pending Review" },
  approved: { tone: "blue", label: "Approved" },
  rejected: { tone: "default", label: "Rejected" },
  generating: { tone: "amber", label: "Generating" },
  generated: { tone: "green", label: "Generated" },
  published: { tone: "green", label: "Published" },
  used: { tone: "green", label: "Generated" },
  skipped: { tone: "default", label: "Rejected" },
};

function extractMarkdownSections(md: string): string[] {
  const headings: string[] = [];
  for (const line of md.split(/\r?\n/)) {
    const m = /^##\s+(.+)$/.exec(line.trim());
    if (m && m[1]) headings.push(m[1].trim());
  }
  return headings;
}

function toSlug(s: string): string {
  return s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function toDateInputValue(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 10);
}

/** Lightweight preview renderer for Markdown inside the Platform HQ editor. */
function MarkdownPreview({ md }: { md: string }) {
  const lines = md.split("\n");
  return (
    <div className="space-y-3 text-sm leading-relaxed text-[var(--foreground)]">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={i} className="h-1" />;
        if (trimmed.startsWith("### ")) {
          return (
            <h3 key={i} className="pt-2 text-base font-bold text-[var(--foreground)]">
              {trimmed.slice(4)}
            </h3>
          );
        }
        if (trimmed.startsWith("## ")) {
          return (
            <h2 key={i} className="pt-3 text-lg font-bold text-[var(--foreground)]">
              {trimmed.slice(3)}
            </h2>
          );
        }
        if (trimmed.startsWith("# ")) {
          return (
            <h1 key={i} className="pt-3 text-xl font-bold text-[var(--foreground)]">
              {trimmed.slice(2)}
            </h1>
          );
        }
        if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
          return (
            <li key={i} className="ml-5 list-disc text-[var(--muted)]">
              {trimmed.slice(2)}
            </li>
          );
        }
        if (trimmed.startsWith("> ")) {
          return (
            <blockquote key={i} className="border-l-2 border-[var(--brand)] pl-3 italic text-[var(--muted)]">
              {trimmed.slice(2)}
            </blockquote>
          );
        }
        return (
          <p key={i} className="text-[var(--foreground)]">
            {trimmed}
          </p>
        );
      })}
    </div>
  );
}

const EMPTY_FORM: AdminBlogPostInput = {
  title: "",
  slug: "",
  excerpt: "",
  contentMd: "",
  coverImageUrl: "",
  authorName: "Insyder Team",
  authorRole: "Revenue Research",
  category: "Playbooks",
  tags: [],
  seoTitle: "",
  seoDescription: "",
  status: "draft",
  scheduledFor: null,
};

export default function PlatformBlogPage() {
  const [tab, setTab] = useState<"posts" | "topics" | "logs">("posts");
  const [statusFilter, setStatusFilter] = useState<BlogPostStatus | "all">("all");
  const [sourceFilter, setSourceFilter] = useState<BlogPostSource | "all">("all");
  const [search, setSearch] = useState("");

  const [postsData, setPostsData] = useState<Awaited<ReturnType<typeof listAdminBlogPosts>> | null>(null);
  const [topics, setTopics] = useState<BlogTopic[]>([]);
  const [logsSummary, setLogsSummary] = useState<BlogAutomationLogsSummary>({
    totalRuns: 0,
    cronRuns: 0,
    manualRuns: 0,
    totalFetched: 0,
    totalDuplicates: 0,
  });
  const [logs, setLogs] = useState<BlogAutomationLog[]>([]);
  const [settings, setSettings] = useState<BlogSettings>({ autoPublish: false, dailyLimit: 2 });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Topic Discovery & Business Profile
  const [discoverFocus, setDiscoverFocus] = useState("");
  const [discoverInclude, setDiscoverInclude] = useState("");
  const [discoverExclude, setDiscoverExclude] = useState("");
  const [discovering, setDiscovering] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [discoverOpen, setDiscoverOpen] = useState(false);
  const [addTopicOpen, setAddTopicOpen] = useState(false);
  const [profile, setProfile] = useState<BlogDiscoveryProfile | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [reviewTopic, setReviewTopic] = useState<BlogTopic | null>(null);
  const [topicStatusFilter, setTopicStatusFilter] = useState<string>("all");
  const [topicCategoryFilter, setTopicCategoryFilter] = useState<string>("all");
  const [topicMinScoreFilter, setTopicMinScoreFilter] = useState<number>(0);
  const [topicDateFilter, setTopicDateFilter] = useState<string>("all");
  const [newTopic, setNewTopic] = useState("");
  const [newKeyword, setNewKeyword] = useState("");
  const [newCategory, setNewCategory] = useState("");
  const [newAngle, setNewAngle] = useState("");
  const [addingTopic, setAddingTopic] = useState(false);
  const [generatingTopicId, setGeneratingTopicId] = useState<string | null>(null);

  // Post Editor Modal
  const [editing, setEditing] = useState<AdminBlogPost | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorTab, setEditorTab] = useState<"editor" | "sources" | "review">("editor");
  const [previewMode, setPreviewMode] = useState(false);
  const [slugLocked, setSlugLocked] = useState(false);
  const [form, setForm] = useState<AdminBlogPostInput>(EMPTY_FORM);
  const [tagsInput, setTagsInput] = useState("");
  const [savingPost, setSavingPost] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [reviewingPost, setReviewingPost] = useState(false);
  const [regeneratingPost, setRegeneratingPost] = useState(false);
  const [regenInstruction, setRegenInstruction] = useState("");
  const [selectedSection, setSelectedSection] = useState("");
  const [sectionInstruction, setSectionInstruction] = useState("");
  const [regeneratingSection, setRegeneratingSection] = useState(false);
  const [runningAuto, setRunningAuto] = useState(false);

  const [postsPage, setPostsPage] = useState(1);
  const [logsPage, setLogsPage] = useState(1);
  const PER_PAGE = 10;

  const [marketingBase, setMarketingBase] = useState(
    (process.env.NEXT_PUBLIC_MARKETING_URL ?? "http://localhost:3001").trim().replace(/\/+$/, ""),
  );

  useEffect(() => {
    if (typeof window !== "undefined") {
      const host = window.location.hostname;
      const isLocal = host === "localhost" || host === "127.0.0.1" || host.endsWith(".local");
      const envUrl = (process.env.NEXT_PUBLIC_MARKETING_URL ?? "").trim();
      if (!isLocal && (!envUrl || /localhost|127\.0\.0\.1/.test(envUrl))) {
        const parts = host.split(".");
        const rootDomain = parts.length > 2 ? parts.slice(-2).join(".") : host;
        setMarketingBase(`https://${rootDomain}`);
      }
    }
  }, []);

  const loadPosts = useCallback(async () => {
    try {
      const res = await listAdminBlogPosts({
        status: statusFilter === "all" ? undefined : statusFilter,
        source: sourceFilter === "all" ? undefined : sourceFilter,
        search: search.trim() || undefined,
      });
      setPostsData(res);
      setPostsPage(1);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load blog posts");
    }
  }, [statusFilter, sourceFilter, search]);

  const loadTopicsAndSettings = useCallback(async () => {
    try {
      const [tRes, sRes, lRes, pRes] = await Promise.all([
        listBlogTopics(),
        getBlogSettings(),
        getBlogAutomationLogs(),
        getBlogDiscoveryProfile(),
      ]);
      setTopics(tRes.topics);
      setSettings(sRes);
      setLogsSummary(lRes.summary);
      setLogs(lRes.logs);
      setProfile(pRes);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load blog topics");
    }
  }, []);

  useEffect(() => {
    void loadPosts();
  }, [loadPosts]);

  useEffect(() => {
    void loadTopicsAndSettings();
  }, [loadTopicsAndSettings]);

  function openNewPost() {
    setEditing(null);
    setEditorTab("editor");
    setForm(EMPTY_FORM);
    setTagsInput("");
    setSlugLocked(false);
    setPreviewMode(false);
    setRegenInstruction("");
    setEditorOpen(true);
  }

  function openEditPost(post: AdminBlogPost, initialTab: "editor" | "sources" | "review" = "editor") {
    setEditing(post);
    setEditorTab(initialTab);
    setForm({
      title: post.title,
      slug: post.slug,
      excerpt: post.excerpt,
      contentMd: post.contentMd,
      coverImageUrl: post.coverImageUrl ?? "",
      authorName: post.authorName,
      authorRole: post.authorRole ?? "",
      category: post.category ?? "",
      tags: post.tags,
      seoTitle: post.seoTitle ?? "",
      seoDescription: post.seoDescription ?? "",
      status: post.status,
      scheduledFor: post.scheduledFor,
    });
    setTagsInput(post.tags.join(", "));
    setSlugLocked(true);
    setPreviewMode(false);
    setRegenInstruction("");
    const secs = extractMarkdownSections(post.contentMd);
    setSelectedSection(secs[0] ?? "");
    setSectionInstruction("");
    setEditorOpen(true);
  }

  async function savePost(e: React.FormEvent) {
    e.preventDefault();
    setSavingPost(true);
    setNotice(null);
    try {
      const payload: AdminBlogPostInput = {
        ...form,
        tags: tagsInput
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
        coverImageUrl: form.coverImageUrl?.trim() || null,
        authorRole: form.authorRole?.trim() || null,
        category: form.category?.trim() || null,
        seoTitle: form.seoTitle?.trim() || null,
        seoDescription: form.seoDescription?.trim() || null,
        scheduledFor:
          form.status === "scheduled" && form.scheduledFor
            ? new Date(form.scheduledFor).toISOString()
            : null,
      };
      if (editing) {
        await updateAdminBlogPost(editing.id, payload);
        setNotice(`Updated "${payload.title}".`);
      } else {
        await createAdminBlogPost(payload);
        setNotice(`Created "${payload.title}".`);
      }
      setEditorOpen(false);
      await loadPosts();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save blog post");
    } finally {
      setSavingPost(false);
    }
  }

  async function removePost(post: AdminBlogPost) {
    if (!confirm(`Delete "${post.title}"? This cannot be undone.`)) return;
    try {
      await deleteAdminBlogPost(post.id);
      setNotice(`Deleted "${post.title}".`);
      await loadPosts();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete post");
    }
  }

  async function changeDailyLimit(limit: number) {
    try {
      const updated = await updateBlogSettings({ dailyLimit: limit });
      setSettings(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update daily limit");
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!profile) return;
    setSavingProfile(true);
    setError(null);
    try {
      const saved = await updateBlogDiscoveryProfile(profile);
      setProfile(saved);
      setProfileOpen(false);
      setNotice("Business & SEO discovery profile saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save profile");
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleDiscoverTopics(e: React.FormEvent) {
    e.preventDefault();
    setDiscovering(true);
    setError(null);
    setNotice(null);
    try {
      const includeKeywords = discoverInclude
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const excludeKeywords = discoverExclude
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await discoverBlogTopics({
        focus: discoverFocus.trim() || undefined,
        includeKeywords: includeKeywords.length > 0 ? includeKeywords : undefined,
        excludeKeywords: excludeKeywords.length > 0 ? excludeKeywords : undefined,
        count: 5,
      });
      setNotice(`Discovered ${res.discovered} new topic${res.discovered === 1 ? "" : "s"} for review.`);
      await loadTopicsAndSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not discover topics");
    } finally {
      setDiscovering(false);
    }
  }

  async function handleApproveTopic(t: BlogTopic) {
    setError(null);
    try {
      const updated = await approveBlogTopic(t.id);
      if (reviewTopic?.id === t.id) setReviewTopic(updated);
      setNotice(`Approved topic "${t.topic}" for blog generation.`);
      await loadTopicsAndSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not approve topic");
    }
  }

  async function handleRejectTopic(t: BlogTopic) {
    setError(null);
    try {
      const updated = await rejectBlogTopic(t.id);
      if (reviewTopic?.id === t.id) setReviewTopic(updated);
      setNotice(`Rejected topic "${t.topic}".`);
      await loadTopicsAndSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reject topic");
    }
  }

  async function handleAddTopic(e: React.FormEvent) {
    e.preventDefault();
    if (!newTopic.trim()) return;
    setAddingTopic(true);
    setError(null);
    try {
      await createBlogTopic({
        topic: newTopic.trim(),
        targetKeyword: newKeyword.trim() || null,
        category: newCategory.trim() || null,
        angle: newAngle.trim() || null,
        priority: 10,
      });
      setNewTopic("");
      setNewKeyword("");
      setNewCategory("");
      setNewAngle("");
      setNotice("Topic added for review.");
      await loadTopicsAndSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add topic");
    } finally {
      setAddingTopic(false);
    }
  }

  async function handleGenerateFromTopic(t: BlogTopic) {
    setGeneratingTopicId(t.id);
    setNotice(null);
    setError(null);
    try {
      const post = await generateBlogFromTopic(t.id);
      setNotice(`Generated draft "${post.title}" with research sources and quality review.`);
      await Promise.all([loadPosts(), loadTopicsAndSettings()]);
      openEditPost(post);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Could not generate blog for "${t.topic}"`);
    } finally {
      setGeneratingTopicId(null);
    }
  }

  async function handleRerunQualityReview() {
    if (!editing) return;
    setReviewingPost(true);
    setError(null);
    try {
      const updated = await rerunPostQualityReview(editing.id);
      setEditing(updated);
      setNotice("Editorial quality review updated.");
      await loadPosts();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not run quality review");
    } finally {
      setReviewingPost(false);
    }
  }

  async function handleRegeneratePost() {
    if (!editing) return;
    setRegeneratingPost(true);
    setError(null);
    try {
      const updated = await regenerateBlogPost(editing.id, regenInstruction.trim() || undefined);
      openEditPost(updated, "review");
      setNotice("Article regenerated as draft with updated research & quality review.");
      await loadPosts();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not regenerate article");
    } finally {
      setRegeneratingPost(false);
    }
  }

  async function handleRegenerateSection() {
    if (!editing || !selectedSection) return;
    setRegeneratingSection(true);
    setError(null);
    try {
      const updated = await regenerateBlogSection(
        editing.id,
        selectedSection,
        sectionInstruction.trim() || undefined,
      );
      setEditing(updated);
      setForm((f) => ({ ...f, contentMd: updated.contentMd }));
      setSectionInstruction("");
      setNotice(`Regenerated section "## ${selectedSection}".`);
      await loadPosts();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not regenerate section");
    } finally {
      setRegeneratingSection(false);
    }
  }

  async function handleRunAutomation() {
    setRunningAuto(true);
    setNotice(null);
    try {
      const res = await runBlogAutomationNow();
      setNotice(
        `Automation complete: ${res.publishedScheduled} scheduled published, ${res.generated} new post generated.`,
      );
      await Promise.all([loadPosts(), loadTopicsAndSettings()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Automation run failed");
    } finally {
      setRunningAuto(false);
    }
  }

  if (error && !postsData) return <ErrorState message={error} />;
  if (!postsData) return <LoadingState />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Blog"
        description="Manage articles, scheduled releases, and the daily automated publishing queue."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={handleRunAutomation} disabled={runningAuto}>
              {runningAuto ? "Generating…" : "Run automation now"}
            </Button>
            <Button variant="primary" onClick={openNewPost}>
              <Plus size={15} />
              New post
            </Button>
          </div>
        }
      />

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-800">{error}</div>
      ) : null}
      {notice ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
          {notice}
        </div>
      ) : null}

      {/* Top Tabs */}
      <div className="flex items-center gap-2 border-b border-[var(--line)] pb-3">
        <button
          type="button"
          onClick={() => setTab("posts")}
          className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${
            tab === "posts"
              ? "bg-[var(--navy)] text-white"
              : "text-[var(--muted)] hover:bg-[var(--chip-bg)] hover:text-[var(--foreground)]"
          }`}
        >
          <FileText size={15} />
          Posts ({Object.values(postsData.counts).reduce((a, b) => a + b, 0)})
        </button>
        <button
          type="button"
          onClick={() => setTab("topics")}
          className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${
            tab === "topics"
              ? "bg-[var(--navy)] text-white"
              : "text-[var(--muted)] hover:bg-[var(--chip-bg)] hover:text-[var(--foreground)]"
          }`}
        >
          <Search size={15} />
          AI Topic Discovery ({topics.filter((t) => t.status === "pending").length} pending)
        </button>
        <button
          type="button"
          onClick={() => setTab("logs")}
          className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${
            tab === "logs"
              ? "bg-[var(--navy)] text-white"
              : "text-[var(--muted)] hover:bg-[var(--chip-bg)] hover:text-[var(--foreground)]"
          }`}
        >
          <History size={15} />
          Run History ({logsSummary.totalRuns})
        </button>
      </div>

      {tab === "posts" ? (
        <div className="space-y-4">
          {/* Filters */}
          <Card>
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative min-w-[220px] flex-1">
                <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)]" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search title or slug…"
                  className="h-9 w-full rounded-lg border border-[var(--line)] bg-white pl-9 pr-3 text-sm outline-none focus:border-[var(--brand)]"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as BlogPostStatus | "all")}
                className="h-9 rounded-lg border border-[var(--line)] bg-white px-3 text-sm"
                aria-label="Filter by status"
              >
                <option value="all">All statuses</option>
                <option value="published">Published ({postsData.counts.published})</option>
                <option value="approved">Approved ({postsData.counts.approved ?? 0})</option>
                <option value="scheduled">Scheduled ({postsData.counts.scheduled})</option>
                <option value="draft">Draft ({postsData.counts.draft})</option>
                <option value="archived">Archived ({postsData.counts.archived})</option>
              </select>
              <select
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value as BlogPostSource | "all")}
                className="h-9 rounded-lg border border-[var(--line)] bg-white px-3 text-sm"
                aria-label="Filter by source"
              >
                <option value="all">All sources</option>
                <option value="manual">Manual</option>
                <option value="automated">Automated</option>
              </select>
            </div>
          </Card>

          {/* Posts list */}
          {postsData.posts.length === 0 ? (
            <Card>
              <div className="py-10 text-center text-sm text-[var(--muted)]">
                No blog posts match your filters yet. Click <strong>New post</strong> or{" "}
                <strong>Run automation now</strong> to create one.
              </div>
            </Card>
          ) : (
            <div className="space-y-2">
              {postsData.posts.slice((postsPage - 1) * PER_PAGE, postsPage * PER_PAGE).map((post) => {
                const badge = STATUS_BADGE[post.status];
                return (
                  <Card key={post.id} className="px-4 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <h3 className="truncate text-sm font-semibold text-[var(--foreground)]">{post.title}</h3>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
                          <Badge tone={badge.tone}>{badge.label}</Badge>
                          <Badge tone={post.source === "automated" ? "blue" : "default"}>
                            {post.source === "automated" ? "Automated" : "Manual"}
                          </Badge>
                          {post.category ? <span className="font-medium">{post.category}</span> : null}
                          <span>·</span>
                          {post.status === "scheduled" && post.scheduledFor ? (
                            <span className="inline-flex items-center gap-1 text-amber-700">
                              <Calendar size={12} /> Scheduled {formatDate(post.scheduledFor)}
                            </span>
                          ) : post.publishedAt ? (
                            <span>Published {formatDate(post.publishedAt)}</span>
                          ) : (
                            <span>Updated {formatDate(post.updatedAt)}</span>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {post.status === "draft" ? (
                          <Button
                            variant="primary"
                            className="px-2.5 py-1.5 text-xs"
                            onClick={async () => {
                              try {
                                await updateAdminBlogPost(post.id, { status: "approved" });
                                setNotice(`Approved "${post.title}" for the next cron publish.`);
                                await loadPosts();
                              } catch (err) {
                                setError(err instanceof Error ? err.message : "Could not approve post");
                              }
                            }}
                          >
                            <Check size={13} /> Approve for Cron
                          </Button>
                        ) : null}
                        {post.status === "published" ? (
                          <a
                            href={`${marketingBase}/blog/${encodeURIComponent(post.slug)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-2xs transition-all hover:bg-slate-50"
                            title="Open published post"
                          >
                            <ExternalLink size={13} /> View
                          </a>
                        ) : null}
                        <Button variant="secondary" className="px-2.5 py-1.5 text-xs" onClick={() => openEditPost(post)}>
                          <Pencil size={14} /> Edit
                        </Button>
                        <Button variant="secondary" className="px-2.5 py-1.5 text-xs" onClick={() => void removePost(post)} aria-label={`Delete ${post.title}`}>
                          <Trash2 size={14} />
                        </Button>
                      </div>
                    </div>
                  </Card>
                );
              })}
              {postsData.posts.length > PER_PAGE ? (
                <div className="flex items-center justify-between pt-2 text-xs text-[var(--muted)]">
                  <span>
                    Page {postsPage} of {Math.ceil(postsData.posts.length / PER_PAGE)} ({postsData.posts.length} posts)
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      className="px-2.5 py-1.5 text-xs"
                      disabled={postsPage <= 1}
                      onClick={() => setPostsPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <Button
                      variant="secondary"
                      className="px-2.5 py-1.5 text-xs"
                      disabled={postsPage >= Math.ceil(postsData.posts.length / PER_PAGE)}
                      onClick={() => setPostsPage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </div>
      ) : tab === "topics" ? (
        <div className="space-y-4">
          {/* Automation Settings */}
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className="text-sm font-semibold text-[var(--foreground)]">Daily Automation Settings</h3>
                <p className="text-xs text-[var(--muted)]">
                  Runs daily at 09:00 UTC (2:30 PM IST) via Vercel Cron, publishing scheduled posts first and saving new AI-generated articles as Drafts for editorial review.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2 text-sm">
                  <span className="text-[var(--muted)]">Daily limit:</span>
                  <select
                    value={settings.dailyLimit}
                    onChange={(e) => void changeDailyLimit(Number(e.target.value))}
                    className="h-8 rounded-md border border-[var(--line)] bg-white px-2 text-sm"
                  >
                    <option value={1}>1 / day</option>
                    <option value={2}>2 / day</option>
                    <option value={3}>3 / day</option>
                    <option value={5}>5 / day</option>
                    <option value={10}>10 / day</option>
                  </select>
                </label>
                <span className="rounded-full bg-[var(--chip-bg)] px-2.5 py-1 text-xs font-medium text-[var(--muted)]">
                  AI drafts never auto-publish
                </span>
              </div>
            </div>
          </Card>

          {/* Topic Actions Bar */}
          <Card className="p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-[var(--foreground)]">Topic Actions</h3>
                <p className="text-xs text-[var(--muted)]">
                  Discover new topics with Exa + Gemini, add a custom topic, or configure your business profile.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant={discoverOpen ? "secondary" : "primary"}
                  onClick={() => {
                    setDiscoverOpen((o) => !o);
                    setAddTopicOpen(false);
                    setProfileOpen(false);
                  }}
                >
                  <Search size={15} />
                  {discoverOpen ? "Close Discovery" : "AI Topic Discovery"}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setAddTopicOpen((o) => !o);
                    setDiscoverOpen(false);
                    setProfileOpen(false);
                  }}
                >
                  <Plus size={15} />
                  {addTopicOpen ? "Close Custom Topic" : "Add Custom Topic"}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setProfileOpen((o) => !o);
                    setDiscoverOpen(false);
                    setAddTopicOpen(false);
                  }}
                >
                  <Settings2 size={14} />
                  {profileOpen ? "Close Business Profile" : "Business Profile"}
                </Button>
              </div>
            </div>

            {discoverOpen ? (
              <form
                onSubmit={async (e) => {
                  await handleDiscoverTopics(e);
                  setDiscoverOpen(false);
                }}
                className="mt-4 space-y-2.5 border-t border-[var(--line)] pt-4"
              >
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={discoverFocus}
                    onChange={(e) => setDiscoverFocus(e.target.value)}
                    placeholder="Optional focus (e.g. data center expansion, RevOps, AI infrastructure)"
                    className="h-9 min-w-[240px] flex-1 rounded-lg border border-[var(--line)] px-3 text-sm"
                  />
                  <Button type="submit" variant="primary" disabled={discovering}>
                    <Search size={15} /> {discovering ? "Discovering…" : "Discover Topics"}
                  </Button>
                </div>
                <div className="grid gap-2 md:grid-cols-2">
                  <input
                    type="text"
                    value={discoverInclude}
                    onChange={(e) => setDiscoverInclude(e.target.value)}
                    placeholder="Include keywords (comma-separated, e.g. buying signals, hyperscaler)"
                    className="h-8 rounded-lg border border-[var(--line)] px-3 text-xs"
                  />
                  <input
                    type="text"
                    value={discoverExclude}
                    onChange={(e) => setDiscoverExclude(e.target.value)}
                    placeholder="Exclude keywords (comma-separated, e.g. consumer, crypto)"
                    className="h-8 rounded-lg border border-[var(--line)] px-3 text-xs"
                  />
                </div>
              </form>
            ) : null}

            {addTopicOpen ? (
              <form
                onSubmit={async (e) => {
                  await handleAddTopic(e);
                  setAddTopicOpen(false);
                }}
                className="mt-4 grid gap-3 border-t border-[var(--line)] pt-4 md:grid-cols-4"
              >
                <input
                  type="text"
                  required
                  value={newTopic}
                  onChange={(e) => setNewTopic(e.target.value)}
                  placeholder="Topic title"
                  className="h-9 rounded-lg border border-[var(--line)] px-3 text-sm md:col-span-2"
                />
                <input
                  type="text"
                  value={newKeyword}
                  onChange={(e) => setNewKeyword(e.target.value)}
                  placeholder="Target keyword"
                  className="h-9 rounded-lg border border-[var(--line)] px-3 text-sm"
                />
                <input
                  type="text"
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  placeholder="Category (e.g. Infrastructure)"
                  className="h-9 rounded-lg border border-[var(--line)] px-3 text-sm"
                />
                <input
                  type="text"
                  value={newAngle}
                  onChange={(e) => setNewAngle(e.target.value)}
                  placeholder="Editorial angle / context (optional)"
                  className="h-9 rounded-lg border border-[var(--line)] px-3 text-sm md:col-span-3"
                />
                <Button type="submit" variant="primary" disabled={addingTopic}>
                  <Plus size={15} /> {addingTopic ? "Adding…" : "Add topic"}
                </Button>
              </form>
            ) : null}

            {profileOpen && profile ? (
              <form onSubmit={handleSaveProfile} className="mt-4 space-y-3 border-t border-[var(--line)] pt-4">
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                    Website Name
                    <input
                      type="text"
                      required
                      value={profile.websiteName}
                      onChange={(e) => setProfile({ ...profile, websiteName: e.target.value })}
                      className="h-8 w-full rounded-lg border border-[var(--line)] px-2.5 text-sm text-[var(--foreground)]"
                    />
                  </label>
                  <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                    Industry &amp; Niche
                    <input
                      type="text"
                      required
                      value={profile.industry}
                      onChange={(e) => setProfile({ ...profile, industry: e.target.value })}
                      className="h-8 w-full rounded-lg border border-[var(--line)] px-2.5 text-sm text-[var(--foreground)]"
                    />
                  </label>
                </div>
                <label className="block space-y-1 text-xs font-medium text-[var(--muted)]">
                  Website Description
                  <textarea
                    rows={2}
                    required
                    value={profile.websiteDescription}
                    onChange={(e) => setProfile({ ...profile, websiteDescription: e.target.value })}
                    className="w-full rounded-lg border border-[var(--line)] p-2 text-sm text-[var(--foreground)]"
                  />
                </label>
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                    Products &amp; Services
                    <textarea
                      rows={2}
                      required
                      value={profile.productsServices}
                      onChange={(e) => setProfile({ ...profile, productsServices: e.target.value })}
                      className="w-full rounded-lg border border-[var(--line)] p-2 text-sm text-[var(--foreground)]"
                    />
                  </label>
                  <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                    Target Audience
                    <textarea
                      rows={2}
                      required
                      value={profile.targetAudience}
                      onChange={(e) => setProfile({ ...profile, targetAudience: e.target.value })}
                      className="w-full rounded-lg border border-[var(--line)] p-2 text-sm text-[var(--foreground)]"
                    />
                  </label>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                    Primary SEO Keywords (comma-separated)
                    <input
                      type="text"
                      value={profile.primaryKeywords.join(", ")}
                      onChange={(e) =>
                        setProfile({
                          ...profile,
                          primaryKeywords: e.target.value.split(",").map((s) => s.trim()).filter(Boolean),
                        })
                      }
                      className="h-8 w-full rounded-lg border border-[var(--line)] px-2.5 text-sm text-[var(--foreground)]"
                    />
                  </label>
                  <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                    Secondary SEO Keywords (comma-separated)
                    <input
                      type="text"
                      value={profile.secondaryKeywords.join(", ")}
                      onChange={(e) =>
                        setProfile({
                          ...profile,
                          secondaryKeywords: e.target.value.split(",").map((s) => s.trim()).filter(Boolean),
                        })
                      }
                      className="h-8 w-full rounded-lg border border-[var(--line)] px-2.5 text-sm text-[var(--foreground)]"
                    />
                  </label>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                    Default Included Keywords (comma-separated)
                    <input
                      type="text"
                      value={profile.includedKeywords.join(", ")}
                      onChange={(e) =>
                        setProfile({
                          ...profile,
                          includedKeywords: e.target.value.split(",").map((s) => s.trim()).filter(Boolean),
                        })
                      }
                      className="h-8 w-full rounded-lg border border-[var(--line)] px-2.5 text-sm text-[var(--foreground)]"
                    />
                  </label>
                  <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                    Default Excluded Keywords (comma-separated)
                    <input
                      type="text"
                      value={profile.excludedKeywords.join(", ")}
                      onChange={(e) =>
                        setProfile({
                          ...profile,
                          excludedKeywords: e.target.value.split(",").map((s) => s.trim()).filter(Boolean),
                        })
                      }
                      className="h-8 w-full rounded-lg border border-[var(--line)] px-2.5 text-sm text-[var(--foreground)]"
                    />
                  </label>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                    Categories (comma-separated)
                    <input
                      type="text"
                      value={profile.categories.join(", ")}
                      onChange={(e) =>
                        setProfile({
                          ...profile,
                          categories: e.target.value.split(",").map((s) => s.trim()).filter(Boolean),
                        })
                      }
                      className="h-8 w-full rounded-lg border border-[var(--line)] px-2.5 text-sm text-[var(--foreground)]"
                    />
                  </label>
                  <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                    Geographic Targeting
                    <input
                      type="text"
                      value={profile.geography}
                      onChange={(e) => setProfile({ ...profile, geography: e.target.value })}
                      className="h-8 w-full rounded-lg border border-[var(--line)] px-2.5 text-sm text-[var(--foreground)]"
                    />
                  </label>
                </div>
                <div className="flex justify-end">
                  <Button type="submit" variant="primary" disabled={savingProfile}>
                    {savingProfile ? "Saving…" : "Save Business Profile"}
                  </Button>
                </div>
              </form>
            ) : null}
          </Card>

          {/* Topics Filters */}
          {topics.length > 0 ? (() => {
            const getTopicStage = (t: BlogTopic): "pending" | "approved" | "generated" | "scheduled" | "published" | "other" => {
              const linked = t.usedPostId ? postsData.posts.find((p) => p.id === t.usedPostId) : undefined;
              if (linked?.status === "scheduled") return "scheduled";
              if (linked?.status === "published" || t.status === "published") return "published";
              if (t.status === "pending") return "pending";
              if (t.status === "approved") return "approved";
              if (t.status === "generating" || t.status === "generated") return "generated";
              return "other";
            };
            const stageCounts = {
              all: topics.length,
              pending: 0,
              approved: 0,
              generated: 0,
              scheduled: 0,
              published: 0,
              other: 0,
            };
            for (const t of topics) {
              stageCounts[getTopicStage(t)]++;
            }
            const stageTabs: Array<{ key: string; label: string; count: number }> = [
              { key: "all", label: "All", count: stageCounts.all },
              { key: "pending", label: "Pending Review", count: stageCounts.pending },
              { key: "approved", label: "Approved", count: stageCounts.approved },
              { key: "generated", label: "Generated", count: stageCounts.generated },
              { key: "scheduled", label: "Scheduled", count: stageCounts.scheduled },
              { key: "published", label: "Published", count: stageCounts.published },
              ...(stageCounts.other > 0 ? [{ key: "other", label: "Rejected / Other", count: stageCounts.other }] : []),
            ];

            return (
              <Card className="space-y-3 p-3.5">
                <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--line)] pb-3">
                  {stageTabs.map((tab) => {
                    const active = topicStatusFilter === tab.key;
                    return (
                      <button
                        key={tab.key}
                        type="button"
                        onClick={() => setTopicStatusFilter(tab.key)}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                          active
                            ? "bg-[var(--navy)] text-white"
                            : "border border-[var(--line)] bg-white text-[var(--muted)] hover:text-[var(--foreground)]"
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                            active ? "bg-white/20 text-white" : "bg-[var(--chip-bg)] text-[var(--muted)]"
                          }`}
                        >
                          {tab.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <select
                    value={topicCategoryFilter}
                    onChange={(e) => setTopicCategoryFilter(e.target.value)}
                    className="h-8 rounded-lg border border-[var(--line)] bg-white px-2.5 text-xs text-[var(--foreground)]"
                  >
                    <option value="all">All categories</option>
                    {[...new Set(topics.map((t) => t.category).filter((c): c is string => Boolean(c)))].map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                  <select
                    value={topicMinScoreFilter}
                    onChange={(e) => setTopicMinScoreFilter(Number(e.target.value))}
                    className="h-8 rounded-lg border border-[var(--line)] bg-white px-2.5 text-xs text-[var(--foreground)]"
                  >
                    <option value={0}>Any relevance score</option>
                    <option value={80}>Score 80+</option>
                    <option value={70}>Score 70+</option>
                    <option value={60}>Score 60+</option>
                  </select>
                  <select
                    value={topicDateFilter}
                    onChange={(e) => setTopicDateFilter(e.target.value)}
                    className="h-8 rounded-lg border border-[var(--line)] bg-white px-2.5 text-xs text-[var(--foreground)]"
                  >
                    <option value="all">Any discovery date</option>
                    <option value="today">Today</option>
                    <option value="7d">Last 7 days</option>
                    <option value="30d">Last 30 days</option>
                  </select>
                </div>
              </Card>
            );
          })() : null}

          {/* Topics List */}
          {(() => {
            const nowMs = Date.now();
            const filteredTopics = topics.filter((t) => {
              if (topicStatusFilter !== "all") {
                const linked = t.usedPostId ? postsData.posts.find((p) => p.id === t.usedPostId) : undefined;
                const stage =
                  linked?.status === "scheduled"
                    ? "scheduled"
                    : linked?.status === "published" || t.status === "published"
                      ? "published"
                      : t.status === "pending"
                        ? "pending"
                        : t.status === "approved"
                          ? "approved"
                          : t.status === "generating" || t.status === "generated"
                            ? "generated"
                            : "other";
                if (stage !== topicStatusFilter) return false;
              }
              if (topicCategoryFilter !== "all" && t.category !== topicCategoryFilter) return false;
              if (topicMinScoreFilter > 0 && t.relevanceScore < topicMinScoreFilter) return false;
              if (topicDateFilter !== "all") {
                const ageDays = (nowMs - new Date(t.createdAt).getTime()) / 86_400_000;
                if (topicDateFilter === "today" && ageDays > 1) return false;
                if (topicDateFilter === "7d" && ageDays > 7) return false;
                if (topicDateFilter === "30d" && ageDays > 30) return false;
              }
              return true;
            });

            if (filteredTopics.length === 0) {
              return (
                <Card>
                  <div className="py-8 text-center text-sm text-[var(--muted)]">
                    {topics.length === 0
                      ? "No topics yet. Click Discover Topics above to research and evaluate blog topics via Exa & Gemini."
                      : "No topics match the selected filters."}
                  </div>
                </Card>
              );
            }

            return (
              <div className="space-y-3">
                {filteredTopics.map((t) => {
                  const tb = TOPIC_BADGE[t.status] ?? TOPIC_BADGE.pending;
                  const scoreTone = t.relevanceScore >= 80 ? "green" : t.relevanceScore >= 60 ? "amber" : "default";
                  const isGenerating = generatingTopicId === t.id || t.status === "generating";
                  const linkedPost = t.usedPostId
                    ? postsData.posts.find((p) => p.id === t.usedPostId)
                    : undefined;
                  return (
                    <Card key={t.id} className="p-4">
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="min-w-0 flex-1 space-y-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            {linkedPost?.status === "scheduled" ? (
                              <Badge tone="amber">Scheduled</Badge>
                            ) : linkedPost?.status === "published" ? (
                              <Badge tone="green">Published</Badge>
                            ) : (
                              <Badge tone={tb.tone}>{isGenerating ? "Generating…" : tb.label}</Badge>
                            )}
                            {t.relevanceScore > 0 ? (
                              <Badge tone={scoreTone}>Relevance {t.relevanceScore}/100</Badge>
                            ) : null}
                            {t.category ? (
                              <span className="text-xs font-medium text-[var(--muted)]">{t.category}</span>
                            ) : null}
                            {t.searchIntent ? (
                              <span className="rounded bg-[var(--chip-bg)] px-2 py-0.5 text-xs text-[var(--foreground)]">
                                {t.searchIntent}
                              </span>
                            ) : null}
                            <span className="text-xs text-[var(--muted)]">
                              Discovered {formatDate(t.createdAt)}
                            </span>
                          </div>

                          <div>
                            <h4 className="text-base font-semibold leading-snug text-[var(--foreground)]">
                              {t.topic}
                            </h4>
                            {t.description ? (
                              <p className="mt-1 text-sm leading-relaxed text-[var(--muted)]">{t.description}</p>
                            ) : null}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-[var(--muted)]">
                            {t.targetKeyword ? (
                              <span>
                                <strong className="text-[var(--foreground)]">Keyword:</strong> {t.targetKeyword}
                              </span>
                            ) : null}
                            {t.targetAudience ? (
                              <span>
                                <strong className="text-[var(--foreground)]">Audience:</strong> {t.targetAudience}
                              </span>
                            ) : null}
                            <span>
                              <strong className="text-[var(--foreground)]">Sources:</strong>{" "}
                              {t.researchSources?.length || t.supportingUrls.length}
                            </span>
                            {t.outline.length > 0 ? (
                              <span>
                                <strong className="text-[var(--foreground)]">Outline:</strong> {t.outline.length} sections
                              </span>
                            ) : null}
                          </div>
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          <Button
                            variant="secondary"
                            className="px-2.5 py-1.5 text-xs"
                            onClick={() => setReviewTopic(t)}
                          >
                            <Eye size={13} /> Review Details
                          </Button>
                          {t.status === "pending" ? (
                            <>
                              <Button
                                variant="primary"
                                className="px-2.5 py-1.5 text-xs"
                                onClick={() => void handleApproveTopic(t)}
                              >
                                <Check size={13} /> Approve
                              </Button>
                              <Button
                                variant="secondary"
                                className="px-2.5 py-1.5 text-xs"
                                onClick={() => void handleRejectTopic(t)}
                              >
                                <X size={13} /> Reject
                              </Button>
                            </>
                          ) : t.status === "approved" ? (
                            <>
                              <Button
                                variant="primary"
                                className="px-2.5 py-1.5 text-xs"
                                disabled={isGenerating}
                                onClick={() => void handleGenerateFromTopic(t)}
                              >
                                <FileText size={13} />
                                {isGenerating ? "Generating…" : "Generate blog"}
                              </Button>
                              <Button
                                variant="secondary"
                                className="px-2.5 py-1.5 text-xs"
                                onClick={() => void handleRejectTopic(t)}
                              >
                                <X size={13} /> Reject
                              </Button>
                            </>
                          ) : t.status === "rejected" || t.status === "skipped" ? (
                            <Button
                              variant="secondary"
                              className="px-2.5 py-1.5 text-xs"
                              onClick={() => void updateBlogTopic(t.id, { status: "pending" }).then(loadTopicsAndSettings)}
                            >
                              Restore
                            </Button>
                          ) : linkedPost || t.usedPostId ? (
                            <Button
                              variant="secondary"
                              className="px-2.5 py-1.5 text-xs"
                              onClick={async () => {
                                if (linkedPost) {
                                  openEditPost(linkedPost, "editor");
                                  return;
                                }
                                try {
                                  const all = await listAdminBlogPosts({});
                                  const found = all.posts.find((p) => p.id === t.usedPostId);
                                  if (found) openEditPost(found, "editor");
                                  else setError("Linked blog post could not be found (it may have been deleted).");
                                } catch (err) {
                                  setError(err instanceof Error ? err.message : "Could not load blog post");
                                }
                              }}
                            >
                              <Pencil size={13} /> Edit Post
                            </Button>
                          ) : null}
                          <Button
                            variant="secondary"
                            className="px-2 py-1.5 text-xs"
                            onClick={() => void deleteBlogTopic(t.id).then(loadTopicsAndSettings)}
                            aria-label="Delete topic"
                          >
                            <Trash2 size={13} />
                          </Button>
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            );
          })()}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Run Summary Tiles */}
          <div className="grid gap-3 sm:grid-cols-4">
            <Card>
              <p className="text-xs font-medium text-[var(--muted)]">Total Runs</p>
              <p className="mt-1 text-2xl font-bold text-[var(--foreground)]">{logsSummary.totalRuns}</p>
              <p className="mt-0.5 text-xs text-[var(--muted)]">
                {logsSummary.cronRuns} cron · {logsSummary.manualRuns} manual
              </p>
            </Card>
            <Card>
              <p className="text-xs font-medium text-[var(--muted)]">Cron Runs</p>
              <p className="mt-1 text-2xl font-bold text-[var(--foreground)]">{logsSummary.cronRuns}</p>
              <p className="mt-0.5 text-xs text-[var(--muted)]">Scheduled automatic runs</p>
            </Card>
            <Card>
              <p className="text-xs font-medium text-[var(--muted)]">Posts Fetched</p>
              <p className="mt-1 text-2xl font-bold text-emerald-700">{logsSummary.totalFetched}</p>
              <p className="mt-0.5 text-xs text-[var(--muted)]">New articles imported</p>
            </Card>
            <Card>
              <p className="text-xs font-medium text-[var(--muted)]">Duplicates Skipped</p>
              <p className="mt-1 text-2xl font-bold text-amber-700">{logsSummary.totalDuplicates}</p>
              <p className="mt-0.5 text-xs text-[var(--muted)]">Already-imported URLs</p>
            </Card>
          </div>

          {/* Generation History & Editorial Quality Reports */}
          <Card>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[var(--foreground)]">
                  Generation History &amp; Editorial Quality Reports
                </h3>
                <p className="text-xs text-[var(--muted)]">
                  Review AI-generated drafts, quality scores, and flagged claims before publishing.
                </p>
              </div>
            </div>
            {(() => {
              const generatedPosts = postsData.posts.filter(
                (p) => p.source === "automated" || Boolean(p.qualityReview),
              );
              if (generatedPosts.length === 0) {
                return (
                  <p className="py-4 text-center text-xs text-[var(--muted)]">
                    No AI-generated articles yet.
                  </p>
                );
              }
              return (
                <div className="divide-y divide-[var(--line)]">
                  {generatedPosts.slice(0, 10).map((p) => {
                    const sb = STATUS_BADGE[p.status];
                    const qr = p.qualityReview;
                    const scoreTone =
                      qr && qr.overallScore >= 80 ? "green" : qr && qr.overallScore >= 60 ? "amber" : "default";
                    return (
                      <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge tone={sb.tone}>{sb.label}</Badge>
                            {qr ? <Badge tone={scoreTone}>Quality {qr.overallScore}/100</Badge> : null}
                            {qr && qr.unsupportedClaims.length > 0 ? (
                              <Badge tone="amber">{qr.unsupportedClaims.length} flagged claim(s)</Badge>
                            ) : null}
                            <span className="text-xs text-[var(--muted)]">{formatDate(p.createdAt)}</span>
                          </div>
                          <p className="mt-1 truncate text-sm font-medium text-[var(--foreground)]">{p.title}</p>
                        </div>
                        <Button
                          variant="secondary"
                          className="px-2.5 py-1.5 text-xs"
                          onClick={() => openEditPost(p, "review")}
                        >
                          <CheckCircle2 size={13} /> View Quality Report
                        </Button>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </Card>

          {logs.length === 0 ? (
            <Card>
              <div className="py-8 text-center text-sm text-[var(--muted)]">
                No automation runs recorded yet. Click <strong>Run automation now</strong> or wait for the scheduled cron.
              </div>
            </Card>
          ) : (
            <div className="space-y-2">
              {logs.slice((logsPage - 1) * PER_PAGE, logsPage * PER_PAGE).map((log) => (
                <Card key={log.id}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={log.trigger === "cron" ? "blue" : "default"}>
                          {log.trigger === "cron" ? "Cron" : "Manual"}
                        </Badge>
                        <Badge
                          tone={
                            log.status === "success" ? "green" : log.status === "skipped" ? "amber" : "default"
                          }
                        >
                          {log.status}
                        </Badge>
                        {log.note ? <span className="text-xs text-[var(--muted)]">{log.note}</span> : null}
                      </div>
                      <p className="text-sm font-medium text-[var(--foreground)]">
                        Fetched {log.fetchedCount} post{log.fetchedCount === 1 ? "" : "s"} ·{" "}
                        {log.duplicatesSkipped} duplicate{log.duplicatesSkipped === 1 ? "" : "s"} skipped
                        {log.scheduledPublished > 0 ? ` · ${log.scheduledPublished} scheduled published` : ""}
                      </p>
                      <p className="text-xs text-[var(--muted)]">
                        Topics used:{" "}
                        {log.feedsChecked.length > 0 ? log.feedsChecked.join(", ") : "None"}
                      </p>
                    </div>
                    <div className="text-right text-xs text-[var(--muted)]">
                      {new Date(log.createdAt).toLocaleString()}
                    </div>
                  </div>
                </Card>
              ))}
              {logs.length > PER_PAGE ? (
                <div className="flex items-center justify-between pt-2 text-xs text-[var(--muted)]">
                  <span>
                    Page {logsPage} of {Math.ceil(logs.length / PER_PAGE)} ({logs.length} runs)
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      className="px-2.5 py-1.5 text-xs"
                      disabled={logsPage <= 1}
                      onClick={() => setLogsPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <Button
                      variant="secondary"
                      className="px-2.5 py-1.5 text-xs"
                      disabled={logsPage >= Math.ceil(logs.length / PER_PAGE)}
                      onClick={() => setLogsPage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </div>
      )}

      {/* Post Editor Modal */}
      <Modal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editing ? "Edit blog post" : "New blog post"}
        size="lg"
      >
        {editing ? (
          <div className="mb-4 flex flex-wrap items-center gap-1.5 border-b border-[var(--line)] pb-3">
            <button
              type="button"
              onClick={() => setEditorTab("editor")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                editorTab === "editor"
                  ? "bg-[var(--brand)] text-white"
                  : "bg-[var(--chip-bg)] text-[var(--foreground)] hover:bg-[var(--line)]/50"
              }`}
            >
              <Pencil size={13} /> Editor &amp; SEO
            </button>
            <button
              type="button"
              onClick={() => setEditorTab("sources")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                editorTab === "sources"
                  ? "bg-[var(--brand)] text-white"
                  : "bg-[var(--chip-bg)] text-[var(--foreground)] hover:bg-[var(--line)]/50"
              }`}
            >
              <BookOpen size={13} /> Research Sources ({editing.researchSources?.length ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setEditorTab("review")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                editorTab === "review"
                  ? "bg-[var(--brand)] text-white"
                  : "bg-[var(--chip-bg)] text-[var(--foreground)] hover:bg-[var(--line)]/50"
              }`}
            >
              <CheckCircle2 size={13} /> Quality Review
              {editing.qualityReview ? ` (${editing.qualityReview.overallScore}/100)` : ""}
            </button>
          </div>
        ) : null}

        {editorTab === "sources" && editing ? (
          <div className="space-y-4">
            <div className="rounded-lg border border-[var(--line)] bg-[var(--chip-bg)]/40 p-3 text-xs text-[var(--muted)]">
              Inspect the Exa research sources gathered for this article before publishing. Source links are kept here for editorial verification.
            </div>
            {editing.researchSources && editing.researchSources.length > 0 ? (
              <div className="max-h-[420px] space-y-2.5 overflow-y-auto pr-1">
                {editing.researchSources.map((src, idx) => (
                  <div
                    key={`${src.url}-${idx}`}
                    className="rounded-lg border border-[var(--line)] bg-white p-3 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-semibold text-[var(--brand-active)] hover:underline"
                        >
                          {src.title || src.url} <ExternalLink size={11} />
                        </a>
                        {src.publisher ? (
                          <p className="text-[11px] font-medium text-[var(--muted)]">{src.publisher}</p>
                        ) : null}
                      </div>
                      {src.publishedDate ? (
                        <span className="shrink-0 text-[11px] text-[var(--muted)]">
                          {src.publishedDate.slice(0, 10)}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[11px] text-[var(--muted)]">{src.url}</p>
                    {src.snippet ? (
                      <p className="mt-1.5 leading-relaxed text-[var(--foreground)]/85">{src.snippet}</p>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : (
              <p className="py-6 text-center text-sm text-[var(--muted)]">
                No research sources recorded for this post.
              </p>
            )}
            <div className="flex justify-end border-t border-[var(--line)] pt-4">
              <Button type="button" variant="secondary" onClick={() => setEditorOpen(false)}>
                Close
              </Button>
            </div>
          </div>
        ) : editorTab === "review" && editing ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--chip-bg)]/40 p-3">
              <div>
                <p className="text-xs font-semibold text-[var(--foreground)]">
                  Editorial Quality Review
                  {editing.qualityReview ? ` · Overall Score: ${editing.qualityReview.overallScore}/100` : ""}
                </p>
                <p className="text-[11px] text-[var(--muted)]">
                  {editing.qualityReview?.disclaimer ??
                    "AI-generated review is an editorial aid, not proof of factual accuracy or originality."}
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                className="px-3 py-1.5 text-xs"
                onClick={() => void handleRerunQualityReview()}
                disabled={reviewingPost || regeneratingPost}
              >
                <RefreshCw size={13} className={reviewingPost ? "animate-spin" : ""} />
                {reviewingPost ? "Reviewing…" : "Re-run Quality Review"}
              </Button>
            </div>

            {editing.qualityReview ? (
              <div className="space-y-4 text-xs">
                {editing.qualityReview.summary ? (
                  <p className="rounded-lg border border-[var(--line)] bg-white p-3 leading-relaxed text-[var(--foreground)]">
                    {editing.qualityReview.summary}
                  </p>
                ) : null}

                {editing.qualityReview.unsupportedClaims.length > 0 ? (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950">
                    <div className="mb-1 flex items-center gap-1.5 font-semibold">
                      <AlertTriangle size={14} /> Flagged / Unsupported Claims
                    </div>
                    <ul className="list-disc space-y-1 pl-4">
                      {editing.qualityReview.unsupportedClaims.map((claim, i) => (
                        <li key={i}>{claim}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {editing.qualityReview.issues.length > 0 ? (
                  <div className="rounded-lg border border-[var(--line)] bg-white p-3">
                    <p className="mb-1 font-semibold text-[var(--foreground)]">Identified Issues</p>
                    <ul className="list-disc space-y-1 pl-4 text-[var(--muted)]">
                      {editing.qualityReview.issues.map((issue, i) => (
                        <li key={i}>{issue}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {editing.qualityReview.suggestedCorrections.length > 0 ? (
                  <div className="rounded-lg border border-[var(--line)] bg-white p-3">
                    <p className="mb-1 font-semibold text-[var(--foreground)]">Suggested Corrections</p>
                    <ul className="list-disc space-y-1 pl-4 text-[var(--muted)]">
                      {editing.qualityReview.suggestedCorrections.map((fix, i) => (
                        <li key={i}>{fix}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                <div className="grid gap-2 md:grid-cols-2">
                  {editing.qualityReview.criteria.map((c) => (
                    <div key={c.name} className="rounded-lg border border-[var(--line)] bg-white p-2.5">
                      <div className="flex items-center justify-between font-semibold text-[var(--foreground)]">
                        <span>{c.name}</span>
                        <span>{c.score}/10</span>
                      </div>
                      <p className="mt-1 text-[11px] text-[var(--muted)]">{c.notes}</p>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="py-4 text-center text-sm text-[var(--muted)]">
                No quality review recorded yet. Click &ldquo;Re-run Quality Review&rdquo; to evaluate this article.
              </p>
            )}

            <div className="space-y-2 rounded-lg border border-[var(--line)] bg-[var(--chip-bg)]/30 p-3">
              <label className="block text-xs font-medium text-[var(--muted)]">
                Regenerate Article with Editorial Instructions (optional)
                <input
                  type="text"
                  value={regenInstruction}
                  onChange={(e) => setRegenInstruction(e.target.value)}
                  placeholder="e.g. Expand the buying signals comparison table and tighten the intro"
                  className="mt-1 h-9 w-full rounded-lg border border-[var(--line)] bg-white px-3 text-xs text-[var(--foreground)]"
                />
              </label>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[var(--muted)]">
                  Re-researches via Exa, regenerates as Draft, and runs a fresh quality review.
                </span>
                <Button
                  type="button"
                  variant="primary"
                  className="px-3 py-1.5 text-xs"
                  onClick={() => void handleRegeneratePost()}
                  disabled={regeneratingPost || reviewingPost}
                >
                  <RefreshCw size={13} />
                  {regeneratingPost ? "Regenerating…" : "Regenerate Article"}
                </Button>
              </div>
            </div>

            <div className="flex justify-end border-t border-[var(--line)] pt-4">
              <Button type="button" variant="secondary" onClick={() => setEditorOpen(false)}>
                Close
              </Button>
            </div>
          </div>
        ) : (
        <form onSubmit={savePost} className="space-y-4">
          <div className="grid gap-3 md:grid-cols-2">
            <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
              Title *
              <input
                type="text"
                required
                value={form.title}
                onChange={(e) => {
                  const title = e.target.value;
                  setForm((f) => ({
                    ...f,
                    title,
                    slug: slugLocked ? f.slug : toSlug(title),
                  }));
                }}
                className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-sm text-[var(--foreground)]"
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
              Slug *
              <input
                type="text"
                required
                value={form.slug ?? ""}
                onChange={(e) => {
                  setSlugLocked(true);
                  setForm((f) => ({ ...f, slug: toSlug(e.target.value) }));
                }}
                className="h-9 w-full rounded-lg border border-[var(--line)] px-3 font-mono text-sm text-[var(--foreground)]"
              />
            </label>
          </div>

          <label className="block space-y-1 text-xs font-medium text-[var(--muted)]">
            Excerpt *
            <textarea
              required
              rows={2}
              value={form.excerpt}
              onChange={(e) => setForm((f) => ({ ...f, excerpt: e.target.value }))}
              className="w-full rounded-lg border border-[var(--line)] p-2.5 text-sm text-[var(--foreground)]"
            />
          </label>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--muted)]">Content (Markdown) *</span>
              <button
                type="button"
                onClick={() => setPreviewMode((p) => !p)}
                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--brand-active)] hover:underline"
              >
                <Eye size={13} /> {previewMode ? "Edit Markdown" : "Preview"}
              </button>
            </div>
            {previewMode ? (
              <div className="max-h-72 overflow-y-auto rounded-lg border border-[var(--line)] bg-[var(--chip-bg)]/40 p-4">
                <MarkdownPreview md={form.contentMd} />
              </div>
            ) : (
              <textarea
                required
                rows={10}
                value={form.contentMd}
                onChange={(e) => setForm((f) => ({ ...f, contentMd: e.target.value }))}
                placeholder="## Heading&#10;&#10;Write your article in Markdown…"
                className="w-full rounded-lg border border-[var(--line)] p-3 font-mono text-xs text-[var(--foreground)]"
              />
            )}
            {editing && extractMarkdownSections(form.contentMd).length > 0 ? (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--line)] bg-[var(--chip-bg)]/30 p-2.5">
                <select
                  value={selectedSection}
                  onChange={(e) => setSelectedSection(e.target.value)}
                  className="h-8 max-w-[240px] rounded-md border border-[var(--line)] bg-white px-2 text-xs text-[var(--foreground)]"
                >
                  {extractMarkdownSections(form.contentMd).map((sec) => (
                    <option key={sec} value={sec}>
                      ## {sec}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={sectionInstruction}
                  onChange={(e) => setSectionInstruction(e.target.value)}
                  placeholder="Optional instruction for this section…"
                  className="h-8 min-w-[180px] flex-1 rounded-md border border-[var(--line)] bg-white px-2.5 text-xs text-[var(--foreground)]"
                />
                <Button
                  type="button"
                  variant="secondary"
                  className="px-2.5 py-1.5 text-xs"
                  disabled={regeneratingSection || !selectedSection}
                  onClick={() => void handleRegenerateSection()}
                >
                  <RefreshCw size={12} className={regeneratingSection ? "animate-spin" : ""} />
                  {regeneratingSection ? "Regenerating…" : "Regenerate section"}
                </Button>
              </div>
            ) : null}
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
              Category
              <input
                type="text"
                value={form.category ?? ""}
                onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                placeholder="Playbooks"
                className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-sm text-[var(--foreground)]"
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-[var(--muted)] md:col-span-2">
              Tags (comma-separated)
              <input
                type="text"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                placeholder="buying-signals, outbound, revops"
                className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-sm text-[var(--foreground)]"
              />
            </label>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-1.5 text-xs font-medium text-[var(--muted)]">
              <span>Cover Image (upload or paste URL)</span>
              <input
                type="file"
                accept="image/*"
                disabled={uploadingCover}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setUploadingCover(true);
                  try {
                    const { url } = await uploadBlogCoverImage(file);
                    setForm((f) => ({ ...f, coverImageUrl: url }));
                    setNotice("Cover image uploaded to Neon Object Storage.");
                  } catch (err) {
                    setError(err instanceof Error ? err.message : "Could not upload cover image");
                  } finally {
                    setUploadingCover(false);
                  }
                }}
                className="block w-full text-xs text-[var(--muted)] file:mr-2.5 file:rounded-lg file:border file:border-[var(--line)] file:bg-white file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-[var(--foreground)]"
              />
              <input
                type="url"
                value={form.coverImageUrl ?? ""}
                onChange={(e) => setForm((f) => ({ ...f, coverImageUrl: e.target.value }))}
                placeholder={uploadingCover ? "Uploading image..." : "https://..."}
                className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-sm text-[var(--foreground)]"
              />
            </div>
            <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
              SEO Title
              <input
                type="text"
                value={form.seoTitle ?? ""}
                onChange={(e) => setForm((f) => ({ ...f, seoTitle: e.target.value }))}
                className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-sm text-[var(--foreground)]"
              />
            </label>
          </div>

          <label className="block space-y-1 text-xs font-medium text-[var(--muted)]">
            SEO Description
            <input
              type="text"
              value={form.seoDescription ?? ""}
              onChange={(e) => setForm((f) => ({ ...f, seoDescription: e.target.value }))}
              className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-sm text-[var(--foreground)]"
            />
          </label>

          {editing?.seoMeta ? (
            <div className="space-y-2 rounded-lg border border-[var(--line)] bg-[var(--chip-bg)]/35 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[var(--foreground)]">AI SEO &amp; Image Metadata</span>
                <span className="text-[11px] text-[var(--muted)]">
                  Intent: {editing.seoMeta.searchIntent || "—"}
                </span>
              </div>
              <div className="grid gap-2 md:grid-cols-2">
                <div>
                  <span className="font-medium text-[var(--muted)]">Primary keyword: </span>
                  <span className="text-[var(--foreground)]">{editing.seoMeta.primaryKeyword || "—"}</span>
                </div>
                <div>
                  <span className="font-medium text-[var(--muted)]">Secondary keywords: </span>
                  <span className="text-[var(--foreground)]">
                    {editing.seoMeta.secondaryKeywords?.join(", ") || "—"}
                  </span>
                </div>
              </div>
              {editing.seoMeta.featuredImageDescription || editing.seoMeta.featuredImageAlt ? (
                <div className="space-y-0.5 border-t border-[var(--line)]/60 pt-2">
                  <div>
                    <span className="font-medium text-[var(--muted)]">Featured image brief: </span>
                    <span>{editing.seoMeta.featuredImageDescription || "—"}</span>
                  </div>
                  <div>
                    <span className="font-medium text-[var(--muted)]">Alt text: </span>
                    <span>{editing.seoMeta.featuredImageAlt || "—"}</span>
                  </div>
                </div>
              ) : null}
              {editing.seoMeta.suggestedInternalLinks && editing.seoMeta.suggestedInternalLinks.length > 0 ? (
                <div className="border-t border-[var(--line)]/60 pt-2">
                  <span className="font-medium text-[var(--muted)]">Suggested internal links: </span>
                  <span className="text-[var(--foreground)]">
                    {editing.seoMeta.suggestedInternalLinks
                      .map((l) => `${l.anchor} (${l.path})`)
                      .join(" · ")}
                  </span>
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="grid gap-3 md:grid-cols-2">
            <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
              Status
              <select
                value={form.status}
                onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as BlogPostStatus }))}
                className="h-9 w-full rounded-lg border border-[var(--line)] bg-white px-3 text-sm text-[var(--foreground)]"
              >
                <option value="draft">Draft</option>
                <option value="approved">Approved (publish on next cron)</option>
                <option value="scheduled">Scheduled</option>
                <option value="published">Published</option>
                <option value="archived">Archived</option>
              </select>
            </label>
            {form.status === "scheduled" ? (
              <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                Scheduled Date
                <input
                  type="date"
                  required
                  value={toDateInputValue(form.scheduledFor ?? null)}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      scheduledFor: e.target.value ? `${e.target.value}T00:00:00.000Z` : null,
                    }))
                  }
                  className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-sm text-[var(--foreground)]"
                />
                <span className="block text-[11px] font-normal text-[var(--muted)]">
                  Publishes on this date when the daily cron runs (09:00 UTC / 2:30 PM IST).
                </span>
              </label>
            ) : null}
          </div>

          <div className="flex justify-end gap-2 border-t border-[var(--line)] pt-4">
            <Button type="button" variant="secondary" onClick={() => setEditorOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={savingPost}>
              {savingPost ? "Saving…" : editing ? "Save changes" : "Create post"}
            </Button>
          </div>
        </form>
        )}
      </Modal>

      {/* Detailed Topic Review Modal */}
      <Modal
        open={Boolean(reviewTopic)}
        onClose={() => setReviewTopic(null)}
        title="Topic Review"
        size="lg"
      >
        {reviewTopic ? (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={(TOPIC_BADGE[reviewTopic.status] ?? TOPIC_BADGE.pending).tone}>
                {(TOPIC_BADGE[reviewTopic.status] ?? TOPIC_BADGE.pending).label}
              </Badge>
              <Badge
                tone={
                  reviewTopic.relevanceScore >= 80
                    ? "green"
                    : reviewTopic.relevanceScore >= 60
                      ? "amber"
                      : "default"
                }
              >
                Relevance {reviewTopic.relevanceScore}/100
              </Badge>
              {reviewTopic.category ? (
                <span className="font-medium text-[var(--muted)]">{reviewTopic.category}</span>
              ) : null}
              <span className="text-[var(--muted)]">Discovered {formatDate(reviewTopic.createdAt)}</span>
            </div>

            <div>
              <h4 className="text-base font-semibold text-[var(--foreground)]">{reviewTopic.topic}</h4>
              {reviewTopic.description ? (
                <p className="mt-1 text-sm leading-relaxed text-[var(--muted)]">{reviewTopic.description}</p>
              ) : null}
            </div>

            {reviewTopic.scoreBreakdown ? (
              <div className="grid gap-2 rounded-lg border border-[var(--line)] bg-[var(--chip-bg)]/35 p-3 sm:grid-cols-5">
                {[
                  ["Niche", reviewTopic.scoreBreakdown.nicheRelevance],
                  ["Audience", reviewTopic.scoreBreakdown.audienceRelevance],
                  ["Service Fit", reviewTopic.scoreBreakdown.serviceRelevance],
                  ["Opportunity", reviewTopic.scoreBreakdown.contentOpportunity],
                  ["Research", reviewTopic.scoreBreakdown.researchQuality],
                ].map(([label, val]) => (
                  <div key={String(label)} className="rounded bg-white p-2 text-center">
                    <div className="text-[11px] text-[var(--muted)]">{label}</div>
                    <div className="text-sm font-bold text-[var(--foreground)]">{val}/20</div>
                  </div>
                ))}
              </div>
            ) : null}

            <div className="grid gap-2 rounded-lg border border-[var(--line)] bg-white p-3 md:grid-cols-2">
              <div>
                <strong className="text-[var(--foreground)]">Primary Keyword:</strong>{" "}
                <span className="text-[var(--muted)]">{reviewTopic.targetKeyword || "—"}</span>
              </div>
              <div>
                <strong className="text-[var(--foreground)]">Secondary Keywords:</strong>{" "}
                <span className="text-[var(--muted)]">
                  {reviewTopic.secondaryKeywords.length > 0 ? reviewTopic.secondaryKeywords.join(", ") : "—"}
                </span>
              </div>
              <div>
                <strong className="text-[var(--foreground)]">Target Audience:</strong>{" "}
                <span className="text-[var(--muted)]">{reviewTopic.targetAudience || "—"}</span>
              </div>
              <div>
                <strong className="text-[var(--foreground)]">Search Intent:</strong>{" "}
                <span className="text-[var(--muted)]">{reviewTopic.searchIntent || "—"}</span>
              </div>
              <div className="md:col-span-2">
                <strong className="text-[var(--foreground)]">Search Demand:</strong>{" "}
                <span className="text-[var(--muted)]">Unavailable (not estimated)</span>
              </div>
              {reviewTopic.relevanceReason ? (
                <div className="md:col-span-2">
                  <strong className="text-[var(--foreground)]">Why relevant:</strong>{" "}
                  <span className="text-[var(--muted)]">{reviewTopic.relevanceReason}</span>
                </div>
              ) : null}
              {reviewTopic.contentOpportunity ? (
                <div className="md:col-span-2">
                  <strong className="text-[var(--foreground)]">Content opportunity:</strong>{" "}
                  <span className="text-[var(--muted)]">{reviewTopic.contentOpportunity}</span>
                </div>
              ) : null}
            </div>

            {reviewTopic.outline.length > 0 ? (
              <div className="rounded-lg border border-[var(--line)] bg-white p-3">
                <p className="mb-1.5 font-semibold text-[var(--foreground)]">Suggested Outline</p>
                <ol className="list-decimal space-y-1 pl-4 text-[var(--muted)]">
                  {reviewTopic.outline.map((sec, i) => (
                    <li key={i}>{sec}</li>
                  ))}
                </ol>
              </div>
            ) : null}

            <div className="space-y-2">
              <p className="font-semibold text-[var(--foreground)]">Research Evidence</p>
              {reviewTopic.researchSources && reviewTopic.researchSources.length > 0 ? (
                <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                  {reviewTopic.researchSources.map((src, i) => (
                    <div key={`${src.url}-${i}`} className="rounded-lg border border-[var(--line)] bg-white p-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <a
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-[var(--brand-active)] hover:underline"
                          >
                            {src.title || src.url} <ExternalLink size={11} />
                          </a>
                          {src.publisher ? (
                            <p className="text-[11px] font-medium text-[var(--muted)]">{src.publisher}</p>
                          ) : null}
                        </div>
                        {src.publishedDate ? (
                          <span className="shrink-0 text-[11px] text-[var(--muted)]">
                            {src.publishedDate.slice(0, 10)}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-[var(--muted)]">{src.url}</p>
                      {src.snippet ? (
                        <p className="mt-1 leading-relaxed text-[var(--foreground)]/85">{src.snippet}</p>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : reviewTopic.supportingUrls.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {reviewTopic.supportingUrls.map((u, idx) => (
                    <a
                      key={u}
                      href={u}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[var(--brand-active)] hover:underline"
                    >
                      Source {idx + 1} <ExternalLink size={11} />
                    </a>
                  ))}
                </div>
              ) : (
                <p className="text-[var(--muted)]">No research sources attached.</p>
              )}
            </div>

            <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--line)] pt-3">
              {reviewTopic.status === "pending" ? (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => void handleRejectTopic(reviewTopic)}
                  >
                    <X size={13} /> Reject
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    onClick={() => void handleApproveTopic(reviewTopic)}
                  >
                    <Check size={13} /> Approve Topic
                  </Button>
                </>
              ) : reviewTopic.status === "approved" ? (
                <Button
                  type="button"
                  variant="primary"
                  disabled={generatingTopicId === reviewTopic.id}
                  onClick={() => {
                    const target = reviewTopic;
                    setReviewTopic(null);
                    void handleGenerateFromTopic(target);
                  }}
                >
                  <FileText size={13} /> Generate Blog
                </Button>
              ) : null}
              <Button type="button" variant="secondary" onClick={() => setReviewTopic(null)}>
                Close
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
