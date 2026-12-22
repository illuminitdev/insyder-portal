"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Calendar,
  ExternalLink,
  Eye,
  FileText,
  History,
  Pencil,
  Plus,
  Rss,
  Search,
  Trash2,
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
  createAdminBlogPost,
  createBlogRssFeed,
  deleteAdminBlogPost,
  deleteBlogRssFeed,
  getBlogAutomationLogs,
  getBlogSettings,
  listAdminBlogPosts,
  listBlogRssFeeds,
  runBlogAutomationNow,
  updateAdminBlogPost,
  updateBlogRssFeed,
  updateBlogSettings,
  type AdminBlogPost,
  type AdminBlogPostInput,
  type BlogAutomationLog,
  type BlogAutomationLogsSummary,
  type BlogPostSource,
  type BlogPostStatus,
  type BlogRssFeed,
  type BlogSettings,
} from "@/lib/api/blog";

const STATUS_BADGE: Record<BlogPostStatus, { tone: "default" | "blue" | "green" | "amber"; label: string }> = {
  draft: { tone: "default", label: "Draft" },
  scheduled: { tone: "amber", label: "Scheduled" },
  published: { tone: "green", label: "Published" },
  archived: { tone: "default", label: "Archived" },
};

function toSlug(s: string): string {
  return s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function toDatetimeLocalValue(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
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
  const [tab, setTab] = useState<"posts" | "feeds" | "logs">("posts");
  const [statusFilter, setStatusFilter] = useState<BlogPostStatus | "all">("all");
  const [sourceFilter, setSourceFilter] = useState<BlogPostSource | "all">("all");
  const [search, setSearch] = useState("");

  const [postsData, setPostsData] = useState<Awaited<ReturnType<typeof listAdminBlogPosts>> | null>(null);
  const [feeds, setFeeds] = useState<BlogRssFeed[]>([]);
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

  // RSS Feed Add Form
  const [feedName, setFeedName] = useState("");
  const [feedUrl, setFeedUrl] = useState("");
  const [feedCategory, setFeedCategory] = useState("");
  const [addingFeed, setAddingFeed] = useState(false);

  // Post Editor Modal
  const [editing, setEditing] = useState<AdminBlogPost | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [previewMode, setPreviewMode] = useState(false);
  const [slugLocked, setSlugLocked] = useState(false);
  const [form, setForm] = useState<AdminBlogPostInput>(EMPTY_FORM);
  const [tagsInput, setTagsInput] = useState("");
  const [savingPost, setSavingPost] = useState(false);
  const [runningAuto, setRunningAuto] = useState(false);
  const [runningFeedId, setRunningFeedId] = useState<string | null>(null);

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
      const [fRes, sRes, lRes] = await Promise.all([listBlogRssFeeds(), getBlogSettings(), getBlogAutomationLogs()]);
      setFeeds(fRes.feeds);
      setSettings(sRes);
      setLogsSummary(lRes.summary);
      setLogs(lRes.logs);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load RSS feeds");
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
    setForm(EMPTY_FORM);
    setTagsInput("");
    setSlugLocked(false);
    setPreviewMode(false);
    setEditorOpen(true);
  }

  function openEditPost(post: AdminBlogPost) {
    setEditing(post);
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

  async function toggleAutoPublish() {
    try {
      const updated = await updateBlogSettings({ autoPublish: !settings.autoPublish });
      setSettings(updated);
      setNotice(
        updated.autoPublish
          ? "Automation will publish generated posts immediately."
          : "Automation will save generated posts as drafts for review.",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update settings");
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

  async function handleAddFeed(e: React.FormEvent) {
    e.preventDefault();
    if (!feedName.trim() || !feedUrl.trim()) return;
    setAddingFeed(true);
    setError(null);
    try {
      await createBlogRssFeed({
        name: feedName.trim(),
        url: feedUrl.trim(),
        category: feedCategory.trim() || null,
      });
      setFeedName("");
      setFeedUrl("");
      setNotice("RSS feed added.");
      await loadTopicsAndSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add RSS feed");
    } finally {
      setAddingFeed(false);
    }
  }

  async function handleRunFeed(feed: BlogRssFeed) {
    setRunningFeedId(feed.id);
    setNotice(null);
    setError(null);
    try {
      const res = await runBlogAutomationNow(feed.id);
      setNotice(`${feed.name}: ${res.generated} post imported.`);
      await Promise.all([loadPosts(), loadTopicsAndSettings()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Could not fetch ${feed.name}`);
    } finally {
      setRunningFeedId(null);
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
          onClick={() => setTab("feeds")}
          className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${
            tab === "feeds"
              ? "bg-[var(--navy)] text-white"
              : "text-[var(--muted)] hover:bg-[var(--chip-bg)] hover:text-[var(--foreground)]"
          }`}
        >
          <Rss size={15} />
          RSS Feeds ({feeds.filter((f) => f.enabled).length} active)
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
      ) : tab === "feeds" ? (
        <div className="space-y-4">
          {/* Automation Settings */}
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className="text-sm font-semibold text-[var(--foreground)]">Daily Automation Settings</h3>
                <p className="text-xs text-[var(--muted)]">
                  Runs daily at 09:00 UTC (2:30 PM IST) via Vercel Cron, publishing scheduled posts first and importing curated RSS posts.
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
                <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
                  <input
                    type="checkbox"
                    checked={settings.autoPublish}
                    onChange={() => void toggleAutoPublish()}
                    className="h-4 w-4 accent-[var(--brand)]"
                  />
                  Auto-publish imported posts
                </label>
              </div>
            </div>
          </Card>

          <Card>
            <div className="mb-3">
              <h3 className="text-sm font-semibold text-[var(--foreground)]">Add RSS / Atom Feed</h3>
              <p className="text-xs text-[var(--muted)]">
                The automation job checks enabled feeds first and creates curated summary posts with attribution links (no OpenAI key required).
              </p>
            </div>
            <form onSubmit={handleAddFeed} className="grid gap-3 md:grid-cols-4">
              <input
                type="text"
                required
                value={feedName}
                onChange={(e) => setFeedName(e.target.value)}
                placeholder="Source name (e.g. Data Center Dynamics)"
                className="h-9 rounded-lg border border-[var(--line)] px-3 text-sm"
              />
              <input
                type="url"
                required
                value={feedUrl}
                onChange={(e) => setFeedUrl(e.target.value)}
                placeholder="https://example.com/feed.xml"
                className="h-9 rounded-lg border border-[var(--line)] px-3 text-sm md:col-span-2"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  value={feedCategory}
                  onChange={(e) => setFeedCategory(e.target.value)}
                  placeholder="Category (e.g. Infrastructure)"
                  className="h-9 min-w-0 flex-1 rounded-lg border border-[var(--line)] px-3 text-sm"
                />
                <Button type="submit" variant="primary" disabled={addingFeed}>
                  <Plus size={15} /> {addingFeed ? "Adding…" : "Add"}
                </Button>
              </div>
            </form>
          </Card>

          {feeds.length === 0 ? (
            <Card>
              <div className="py-8 text-center text-sm text-[var(--muted)]">
                No RSS feeds configured yet. Add a feed URL above and click <strong>Run automation now</strong> to import curated posts.
              </div>
            </Card>
          ) : (
            <div className="space-y-2">
              {feeds.map((f) => (
                <Card key={f.id}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={f.enabled ? "green" : "default"}>{f.enabled ? "Active" : "Paused"}</Badge>
                        {f.category ? <span className="text-xs font-medium text-[var(--muted)]">{f.category}</span> : null}
                        {f.lastFetchedAt ? (
                          <span className="text-xs text-[var(--muted)]">Last fetched {formatDate(f.lastFetchedAt)}</span>
                        ) : (
                          <span className="text-xs text-[var(--muted)]">Never fetched</span>
                        )}
                      </div>
                      <p className="text-sm font-semibold text-[var(--foreground)]">{f.name}</p>
                      <p className="truncate font-mono text-xs text-[var(--muted)]">{f.url}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="secondary"
                        className="px-2.5 py-1.5 text-xs"
                        disabled={runningFeedId === f.id}
                        onClick={() => void handleRunFeed(f)}
                      >
                        {runningFeedId === f.id ? "Running…" : "Run"}
                      </Button>
                      <Button
                        variant="secondary"
                        className="px-2.5 py-1.5 text-xs"
                        onClick={() => void updateBlogRssFeed(f.id, { enabled: !f.enabled }).then(loadTopicsAndSettings)}
                      >
                        {f.enabled ? "Pause" : "Enable"}
                      </Button>
                      <Button
                        variant="secondary"
                        className="px-2 py-1.5 text-xs"
                        onClick={() => void deleteBlogRssFeed(f.id).then(loadTopicsAndSettings)}
                        aria-label={`Delete ${f.name}`}
                      >
                        <Trash2 size={13} />
                      </Button>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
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
                        Feeds checked:{" "}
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
            <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
              Cover Image URL
              <input
                type="url"
                value={form.coverImageUrl ?? ""}
                onChange={(e) => setForm((f) => ({ ...f, coverImageUrl: e.target.value }))}
                placeholder="https://..."
                className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-sm text-[var(--foreground)]"
              />
            </label>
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

          <div className="grid gap-3 md:grid-cols-2">
            <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
              Status
              <select
                value={form.status}
                onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as BlogPostStatus }))}
                className="h-9 w-full rounded-lg border border-[var(--line)] bg-white px-3 text-sm text-[var(--foreground)]"
              >
                <option value="draft">Draft</option>
                <option value="scheduled">Scheduled</option>
                <option value="published">Published</option>
                <option value="archived">Archived</option>
              </select>
            </label>
            {form.status === "scheduled" ? (
              <label className="space-y-1 text-xs font-medium text-[var(--muted)]">
                Scheduled For
                <input
                  type="datetime-local"
                  required
                  value={toDatetimeLocalValue(form.scheduledFor ?? null)}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      scheduledFor: e.target.value ? new Date(e.target.value).toISOString() : null,
                    }))
                  }
                  className="h-9 w-full rounded-lg border border-[var(--line)] px-3 text-sm text-[var(--foreground)]"
                />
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
      </Modal>
    </div>
  );
}
