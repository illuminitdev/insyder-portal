"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Briefcase,
  Building2,
  Check,
  CheckCircle2,
  Download,
  FileText,
  FolderDown,
  Inbox,
  Mail,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Users,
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
  createAdminResource,
  DEFAULT_RESOURCE_FORM_FIELDS,
  deleteAdminResource,
  deleteResourceSubmission,
  getAdminResourceDownloadUrl,
  listAdminResources,
  listAllResourceSubmissions,
  RESOURCE_LEADS_CHANGED,
  updateAdminResource,
  updateResourceSubmission,
  type AdminResource,
  type FreeResourceStatus,
  type FreeResourceType,
  type ResourceFormField,
  type ResourceRequestStatus,
  type ResourceSubmission,
} from "@/lib/api/resources";

const STATUS_BADGE: Record<FreeResourceStatus, { tone: "green" | "amber" | "default"; label: string }> = {
  published: { tone: "green", label: "Published" },
  draft: { tone: "amber", label: "Draft" },
  archived: { tone: "default", label: "Archived" },
};

const LEAD_TABS: Array<{ key: ResourceRequestStatus; label: string }> = [
  { key: "new", label: "New" },
  { key: "contacted", label: "Contacted" },
  { key: "closed", label: "Closed" },
];

const LEAD_STATUS_BADGE: Record<ResourceRequestStatus, { tone: "amber" | "blue" | "default"; label: string }> = {
  new: { tone: "amber", label: "New" },
  contacted: { tone: "blue", label: "Contacted" },
  closed: { tone: "default", label: "Closed" },
};

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDateTime(value: string) {
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? "—"
    : d.toLocaleString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
}

export default function PlatformResourcesPage() {
  const [view, setView] = useState<"documents" | "leads">(() => {
    if (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("tab") === "leads") {
      return "leads";
    }
    return "documents";
  });

  const [items, setItems] = useState<AdminResource[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [typeFilter, setTypeFilter] = useState<FreeResourceType | "all">("all");
  const [statusFilter, setStatusFilter] = useState<FreeResourceStatus | "all">("all");
  const [search, setSearch] = useState("");

  // Lead Submissions full-page state
  const [leadStatus, setLeadStatus] = useState<ResourceRequestStatus>("new");
  const [leadResourceId, setLeadResourceId] = useState<string>("");
  const [leadSearch, setLeadSearch] = useState("");
  const [leadsData, setLeadsData] = useState<{
    items: ResourceSubmission[];
    counts: Record<ResourceRequestStatus, number>;
  } | null>(null);
  const [leadsError, setLeadsError] = useState<string | null>(null);
  const [busyLeadId, setBusyLeadId] = useState<string | null>(null);

  // Document Editor Modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<AdminResource | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [type, setType] = useState<FreeResourceType>("guide");
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [formHeading, setFormHeading] = useState("");
  const [coverImageUrl, setCoverImageUrl] = useState("");
  const [coverImageFile, setCoverImageFile] = useState<File | null>(null);
  const [coverPreviewUrl, setCoverPreviewUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<FreeResourceStatus>("published");
  const [formFields, setFormFields] = useState<ResourceFormField[]>(DEFAULT_RESOURCE_FORM_FIELDS);
  const [file, setFile] = useState<File | null>(null);
  const [replaceFile, setReplaceFile] = useState(false);

  const loadDocuments = useCallback(async () => {
    try {
      const data = await listAdminResources({
        type: typeFilter === "all" ? undefined : typeFilter,
        status: statusFilter === "all" ? undefined : statusFilter,
        search: search.trim() || undefined,
      });
      setItems(data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load guides & signals");
    }
  }, [typeFilter, statusFilter, search]);

  const loadLeads = useCallback(async () => {
    try {
      const data = await listAllResourceSubmissions({
        status: leadStatus,
        resourceId: leadResourceId || undefined,
        search: leadSearch.trim() || undefined,
      });
      setLeadsData(data);
      setLeadsError(null);
    } catch (e) {
      setLeadsError(e instanceof Error ? e.message : "Could not load lead submissions");
    }
  }, [leadStatus, leadResourceId, leadSearch]);

  useEffect(() => {
    if (!coverImageFile) {
      setCoverPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(coverImageFile);
    setCoverPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [coverImageFile]);

  useEffect(() => {
    void loadDocuments();
  }, [loadDocuments]);

  useEffect(() => {
    void loadLeads();
  }, [loadLeads]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  function openCreate() {
    setEditing(null);
    setType("guide");
    setTitle("");
    setSlug("");
    setCategory("");
    setDescription("");
    setFormHeading("Get your free copy");
    setCoverImageUrl("");
    setCoverImageFile(null);
    setStatus("published");
    setFormFields(DEFAULT_RESOURCE_FORM_FIELDS);
    setFile(null);
    setReplaceFile(false);
    setFormError(null);
    setEditorOpen(true);
  }

  function openEdit(r: AdminResource) {
    setEditing(r);
    setType(r.type);
    setTitle(r.title);
    setSlug(r.slug);
    setCategory(r.category ?? "");
    setDescription(r.description);
    setFormHeading(r.formHeading ?? "");
    setCoverImageUrl(r.coverImageUrl ?? "");
    setCoverImageFile(null);
    setStatus(r.status);
    setFormFields(r.formFieldsJson?.length ? r.formFieldsJson : DEFAULT_RESOURCE_FORM_FIELDS);
    setFile(null);
    setReplaceFile(false);
    setFormError(null);
    setEditorOpen(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!title.trim()) return setFormError("Title is required.");
    if (!description.trim()) return setFormError("Description is required.");
    if (!editing && !file) return setFormError("Please select a file (e.g. PDF) to upload.");

    const fd = new FormData();
    fd.set("type", type);
    fd.set("title", title.trim());
    if (slug.trim()) fd.set("slug", slug.trim());
    fd.set("description", description.trim());
    if (category.trim()) fd.set("category", category.trim());
    if (formHeading.trim()) fd.set("formHeading", formHeading.trim());
    if (coverImageUrl.trim()) fd.set("coverImageUrl", coverImageUrl.trim());
    else if (editing) fd.set("coverImageUrl", "");
    fd.set("status", status);
    fd.set("formFieldsJson", JSON.stringify(formFields));
    if (file) fd.set("file", file);
    if (coverImageFile) fd.set("coverImage", coverImageFile);

    setSaving(true);
    try {
      if (editing) {
        await updateAdminResource(editing.id, fd);
        setNotice(`Updated "${title.trim()}".`);
      } else {
        await createAdminResource(fd);
        setNotice(`Uploaded "${title.trim()}".`);
      }
      setEditorOpen(false);
      await loadDocuments();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to save resource");
    } finally {
      setSaving(false);
    }
  }

  async function handleDownload(r: AdminResource) {
    try {
      const { url } = await getAdminResourceDownloadUrl(r.id);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate download link");
    }
  }

  async function handleDelete(r: AdminResource) {
    if (!window.confirm(`Delete "${r.title}"? This also removes its uploaded file and submission history.`)) return;
    try {
      await deleteAdminResource(r.id);
      setNotice(`Deleted "${r.title}".`);
      await loadDocuments();
      await loadLeads();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete resource");
    }
  }

  function openLeadsForResource(r: AdminResource) {
    setLeadResourceId(r.id);
    setLeadStatus("new");
    setView("leads");
  }

  async function handleLeadStatus(lead: ResourceSubmission, nextStatus: ResourceRequestStatus) {
    setBusyLeadId(lead.id);
    try {
      await updateResourceSubmission(lead.id, { status: nextStatus });
      window.dispatchEvent(new Event(RESOURCE_LEADS_CHANGED));
      setNotice(`Marked ${lead.name} as ${nextStatus}.`);
      await loadLeads();
    } catch (err) {
      setLeadsError(err instanceof Error ? err.message : "Could not update submission");
    } finally {
      setBusyLeadId(null);
    }
  }

  async function handleDeleteLead(lead: ResourceSubmission) {
    if (!window.confirm(`Remove submission from ${lead.name} (${lead.email})?`)) return;
    setBusyLeadId(lead.id);
    try {
      await deleteResourceSubmission(lead.id);
      window.dispatchEvent(new Event(RESOURCE_LEADS_CHANGED));
      setNotice(`Removed submission from ${lead.name}.`);
      await loadLeads();
      await loadDocuments();
    } catch (err) {
      setLeadsError(err instanceof Error ? err.message : "Could not delete submission");
    } finally {
      setBusyLeadId(null);
    }
  }

  function addFormField() {
    const idx = formFields.length + 1;
    setFormFields([
      ...formFields,
      { key: `field_${idx}`, label: `Custom field ${idx}`, type: "text", required: false, placeholder: "" },
    ]);
  }

  function updateField(index: number, patch: Partial<ResourceFormField>) {
    setFormFields((prev) => prev.map((f, i) => (i === index ? { ...f, ...patch } : f)));
  }

  function removeField(index: number) {
    setFormFields((prev) => prev.filter((_, i) => i !== index));
  }

  const newLeadsCount = leadsData?.counts.new ?? 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Free Guides & Signals"
        description="Upload downloadable documents, configure lead-capture forms, and manage incoming submissions from the Insyder website."
        actions={
          <Button variant="primary" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            Upload Guide / Signal
          </Button>
        }
      />

      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--line)] pb-3">
        <button
          type="button"
          onClick={() => setView("documents")}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${
            view === "documents"
              ? "bg-[var(--navy)] text-white"
              : "border border-[var(--line)] bg-white text-[var(--muted)] hover:text-[var(--ink)]"
          }`}
        >
          <FolderDown className="h-4 w-4" />
          Guides & Signals
          {items ? <span className="text-xs opacity-80">({items.length})</span> : null}
        </button>
        <button
          type="button"
          onClick={() => setView("leads")}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${
            view === "leads"
              ? "bg-[var(--navy)] text-white"
              : "border border-[var(--line)] bg-white text-[var(--muted)] hover:text-[var(--ink)]"
          }`}
        >
          <Users className="h-4 w-4" />
          Lead Submissions
          {newLeadsCount > 0 && (
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                view === "leads" ? "bg-white/20 text-white" : "bg-amber-100 text-amber-800"
              }`}
            >
              {newLeadsCount} new
            </span>
          )}
        </button>
      </div>

      {notice && (
        <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            {notice}
          </span>
          <button type="button" onClick={() => setNotice(null)} className="text-xs underline">
            Dismiss
          </button>
        </div>
      )}

      {view === "documents" ? (
        <>
          <Card className="p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex rounded-lg border border-[var(--line)] bg-white p-0.5 text-xs">
                {(["all", "guide", "signal"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTypeFilter(t)}
                    className={`rounded-md px-3 py-1.5 font-medium capitalize transition ${
                      typeFilter === t ? "bg-[var(--navy)] text-white" : "text-[var(--muted)] hover:text-[var(--ink)]"
                    }`}
                  >
                    {t === "all" ? "All types" : `${t}s`}
                  </button>
                ))}
              </div>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as FreeResourceStatus | "all")}
                className="rounded-lg border border-[var(--line)] bg-white px-3 py-1.5 text-xs text-[var(--ink)]"
              >
                <option value="all">All statuses</option>
                <option value="published">Published</option>
                <option value="draft">Draft</option>
                <option value="archived">Archived</option>
              </select>

              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted)]" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search guides & signals..."
                  className="w-full rounded-lg border border-[var(--line)] bg-white py-1.5 pl-8 pr-3 text-xs text-[var(--ink)]"
                />
              </div>
            </div>
          </Card>

          {error ? (
            <ErrorState message={error} />
          ) : !items ? (
            <LoadingState label="Loading guides & signals..." />
          ) : items.length === 0 ? (
            <Card className="p-10 text-center">
              <FolderDown className="mx-auto mb-3 h-9 w-9 text-[var(--muted)]" />
              <p className="text-sm font-medium text-[var(--ink)]">No guides or signals uploaded yet</p>
              <p className="mt-1 text-xs text-[var(--muted)]">
                Upload a PDF guide or signal report to make it available on the website with its own download form.
              </p>
              <div className="mt-4">
                <Button variant="primary" onClick={openCreate}>
                  <Plus className="h-4 w-4" />
                  Upload first document
                </Button>
              </div>
            </Card>
          ) : (
            <div className="grid gap-4">
              {items.map((r) => {
                const st = STATUS_BADGE[r.status];
                return (
                  <Card key={r.id} className="p-5">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={r.type === "signal" ? "blue" : "default"}>
                            {r.type === "signal" ? "Free Signal" : "Free Guide"}
                          </Badge>
                          <Badge tone={st.tone}>{st.label}</Badge>
                          {r.category && <span className="text-xs text-[var(--muted)]">{r.category}</span>}
                        </div>
                        <h3 className="text-base font-semibold text-[var(--ink)]">{r.title}</h3>
                        <p className="line-clamp-2 text-sm text-[var(--muted)]">{r.description}</p>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs text-[var(--muted)]">
                          <span className="flex items-center gap-1">
                            <FileText className="h-3.5 w-3.5" />
                            {r.fileName} ({formatBytes(r.fileSize)})
                          </span>
                          <span>Slug: /{r.slug}</span>
                          <span>{r.formFieldsJson?.length ?? 4} form fields</span>
                          <span>{r.submissionCount} submissions</span>
                          <span>{r.downloadCount} downloads</span>
                          <span>Updated {formatDate(r.updatedAt)}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          variant="secondary"
                          className="px-2.5 py-1 text-xs"
                          onClick={() => openLeadsForResource(r)}
                        >
                          <Users className="h-3.5 w-3.5" />
                          Leads ({r.submissionCount})
                        </Button>
                        <Button variant="secondary" className="px-2.5 py-1 text-xs" onClick={() => handleDownload(r)}>
                          <Download className="h-3.5 w-3.5" />
                          File
                        </Button>
                        <Button variant="secondary" className="px-2.5 py-1 text-xs" onClick={() => openEdit(r)}>
                          <Pencil className="h-3.5 w-3.5" />
                          Edit
                        </Button>
                        <Button variant="secondary" className="px-2.5 py-1 text-xs" onClick={() => handleDelete(r)}>
                          <Trash2 className="h-3.5 w-3.5 text-red-600" />
                        </Button>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </>
      ) : (
        <>
          <Card className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {LEAD_TABS.map((t) => {
                  const count = leadsData?.counts[t.key] ?? 0;
                  const active = leadStatus === t.key;
                  return (
                    <button
                      key={t.key}
                      type="button"
                      onClick={() => setLeadStatus(t.key)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                        active
                          ? "bg-[var(--navy)] text-white"
                          : "border border-[var(--line)] bg-white text-[var(--muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      {t.label} ({count})
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={leadResourceId}
                  onChange={(e) => setLeadResourceId(e.target.value)}
                  className="rounded-lg border border-[var(--line)] bg-white px-3 py-1.5 text-xs text-[var(--ink)]"
                >
                  <option value="">All guides & signals</option>
                  {(items ?? []).map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.type === "signal" ? "[Signal]" : "[Guide]"} {r.title}
                    </option>
                  ))}
                </select>

                <div className="relative min-w-[200px]">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted)]" />
                  <input
                    type="search"
                    value={leadSearch}
                    onChange={(e) => setLeadSearch(e.target.value)}
                    placeholder="Search name, email, company..."
                    className="w-full rounded-lg border border-[var(--line)] bg-white py-1.5 pl-8 pr-3 text-xs text-[var(--ink)]"
                  />
                </div>
              </div>
            </div>
          </Card>

          {leadsError ? (
            <ErrorState message={leadsError} />
          ) : !leadsData ? (
            <LoadingState label="Loading lead submissions..." />
          ) : leadsData.items.length === 0 ? (
            <Card className="p-10 text-center">
              <Inbox className="mx-auto mb-3 h-9 w-9 text-[var(--muted)]" />
              <p className="text-sm font-medium text-[var(--ink)]">No {leadStatus} submissions</p>
              <p className="mt-1 text-xs text-[var(--muted)]">
                Visitors who submit a Free Guide or Free Signal form on the website will appear here.
              </p>
            </Card>
          ) : (
            <div className="grid gap-4">
              {leadsData.items.map((lead) => {
                const st = LEAD_STATUS_BADGE[lead.status];
                const busy = busyLeadId === lead.id;

                return (
                  <Card key={lead.id} className="p-5">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-base font-semibold text-[var(--ink)]">{lead.name}</span>
                          <Badge tone={st.tone}>{st.label}</Badge>
                          <Badge tone={lead.resourceType === "signal" ? "blue" : "default"}>
                            {lead.resourceType === "signal" ? "Free Signal" : "Free Guide"}
                          </Badge>
                          <Badge tone={lead.emailSent ? "green" : "amber"}>
                            {lead.emailSent ? "Email sent" : "Email not sent"}
                          </Badge>
                          {lead.downloadedAt && <Badge tone="blue">Downloaded</Badge>}
                        </div>

                        <div className="text-sm font-medium text-[var(--ink)]">
                          Requested: {lead.resourceTitle}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--muted)]">
                          <a
                            href={`mailto:${lead.email}`}
                            className="flex items-center gap-1 text-[var(--navy)] hover:underline"
                          >
                            <Mail className="h-3.5 w-3.5" />
                            {lead.email}
                          </a>
                          {lead.company && (
                            <span className="flex items-center gap-1">
                              <Building2 className="h-3.5 w-3.5" />
                              {lead.company}
                            </span>
                          )}
                          {lead.role && (
                            <span className="flex items-center gap-1">
                              <Briefcase className="h-3.5 w-3.5" />
                              {lead.role}
                            </span>
                          )}
                          <span>Submitted {formatDateTime(lead.createdAt)}</span>
                        </div>

                        {lead.extraFieldsJson && Object.keys(lead.extraFieldsJson).length > 0 && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {Object.entries(lead.extraFieldsJson).map(([k, v]) => (
                              <span
                                key={k}
                                className="rounded border border-[var(--line)] bg-[#fafaf8] px-2 py-0.5 text-xs text-[var(--muted)]"
                              >
                                <strong className="text-[var(--ink)]">{k}:</strong> {v}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {lead.status === "new" && (
                          <Button
                            variant="secondary"
                            className="px-2.5 py-1 text-xs"
                            disabled={busy}
                            onClick={() => handleLeadStatus(lead, "contacted")}
                          >
                            <Check className="h-3.5 w-3.5" />
                            Mark contacted
                          </Button>
                        )}
                        {lead.status !== "closed" ? (
                          <Button
                            variant="secondary"
                            className="px-2.5 py-1 text-xs"
                            disabled={busy}
                            onClick={() => handleLeadStatus(lead, "closed")}
                          >
                            Close
                          </Button>
                        ) : (
                          <Button
                            variant="secondary"
                            className="px-2.5 py-1 text-xs"
                            disabled={busy}
                            onClick={() => handleLeadStatus(lead, "new")}
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Reopen
                          </Button>
                        )}
                        <Button
                          variant="secondary"
                          className="px-2.5 py-1 text-xs"
                          disabled={busy}
                          onClick={() => handleDeleteLead(lead)}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-red-600" />
                        </Button>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </>
      )}

      <Modal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editing ? `Edit ${editing.type === "signal" ? "Signal" : "Guide"}` : "Upload Free Guide or Signal"}
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--ink)]">Type</label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as FreeResourceType)}
                className="w-full rounded-lg border border-[var(--line)] px-3 py-2 text-sm"
              >
                <option value="guide">Free Guide</option>
                <option value="signal">Free Signal</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--ink)]">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as FreeResourceStatus)}
                className="w-full rounded-lg border border-[var(--line)] px-3 py-2 text-sm"
              >
                <option value="published">Published (live on website)</option>
                <option value="draft">Draft</option>
                <option value="archived">Archived</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--ink)]">Title</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                type === "signal"
                  ? "e.g. Q1 Enterprise AI Infrastructure Buying Signals"
                  : "e.g. 2026 GPU Infrastructure Buying Signals Guide"
              }
              className="w-full rounded-lg border border-[var(--line)] px-3 py-2 text-sm"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--ink)]">Slug (optional)</label>
              <input
                type="text"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="auto-generated-from-title"
                className="w-full rounded-lg border border-[var(--line)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--ink)]">Category (optional)</label>
              <input
                type="text"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="e.g. AI Infrastructure"
                className="w-full rounded-lg border border-[var(--line)] px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--ink)]">Description</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              placeholder="Short summary shown on the website card and download page..."
              className="w-full rounded-lg border border-[var(--line)] px-3 py-2 text-sm"
              required
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--ink)]">
              Cover Image (optional)
            </label>
            {coverPreviewUrl || coverImageUrl ? (
              <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--line)] bg-[#fafaf8] p-2.5">
                <div className="flex min-w-0 items-center gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={coverPreviewUrl || coverImageUrl}
                    alt="Cover preview"
                    className="h-12 w-20 shrink-0 rounded-md border border-[var(--line)] object-cover bg-white"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-[var(--ink)]">
                      {coverImageFile ? coverImageFile.name : "Uploaded cover image"}
                    </p>
                    {coverImageFile ? (
                      <p className="text-[11px] text-[var(--muted)]">Ready to upload</p>
                    ) : null}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setCoverImageFile(null);
                    setCoverImageUrl("");
                  }}
                  aria-label="Remove cover image"
                  title="Remove cover image"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--line)] bg-white text-[var(--muted)] hover:text-red-600"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <div className="space-y-2 rounded-lg border border-[var(--line)] bg-[#fafaf8] p-2.5">
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => setCoverImageFile(e.target.files?.[0] ?? null)}
                  className="block w-full text-xs text-[var(--muted)] file:mr-3 file:rounded-lg file:border file:border-[var(--line)] file:bg-white file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-[var(--ink)]"
                />
                <input
                  type="url"
                  value={coverImageUrl}
                  onChange={(e) => setCoverImageUrl(e.target.value)}
                  placeholder="Or paste an external image URL (https://...)"
                  className="w-full rounded-lg border border-[var(--line)] bg-white px-3 py-1.5 text-xs"
                />
              </div>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--ink)]">
              Document File (PDF, DOCX, CSV, etc. up to 25 MB)
            </label>
            {file || (editing && !replaceFile) ? (
              <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--line)] bg-[#fafaf8] p-2.5">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-[var(--line)] bg-white text-[var(--navy)]">
                    <FileText className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-[var(--ink)]">
                      {file ? file.name : editing!.fileName}
                    </p>
                    <p className="text-[11px] text-[var(--muted)]">
                      {file ? `${formatBytes(file.size)} · Ready to upload` : formatBytes(editing!.fileSize)}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (file) {
                      setFile(null);
                    } else {
                      setReplaceFile(true);
                    }
                  }}
                  aria-label="Remove or replace document file"
                  title="Remove or replace document file"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--line)] bg-white text-[var(--muted)] hover:text-red-600"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <div className="rounded-lg border border-[var(--line)] bg-[#fafaf8] p-2.5">
                <input
                  type="file"
                  onChange={(e) => {
                    setFile(e.target.files?.[0] ?? null);
                    setReplaceFile(false);
                  }}
                  className="block w-full text-xs text-[var(--muted)] file:mr-3 file:rounded-lg file:border file:border-[var(--line)] file:bg-white file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-[var(--ink)]"
                />
              </div>
            )}
          </div>

          <div className="space-y-3 rounded-lg border border-[var(--line)] bg-[#fafaf8] p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--ink)]">Lead-Capture Form Configuration</span>
              <button type="button" onClick={addFormField} className="text-xs font-medium text-[var(--navy)] underline">
                + Add field
              </button>
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--muted)]">Form heading</label>
              <input
                type="text"
                value={formHeading}
                onChange={(e) => setFormHeading(e.target.value)}
                placeholder="Get your free copy"
                className="w-full rounded-lg border border-[var(--line)] bg-white px-3 py-1.5 text-xs"
              />
            </div>
            <div className="space-y-2">
              {formFields.map((f, idx) => (
                <div
                  key={idx}
                  className="flex flex-wrap items-center gap-2 rounded border border-[var(--line)] bg-white p-2 text-xs"
                >
                  <input
                    type="text"
                    value={f.label}
                    onChange={(e) => updateField(idx, { label: e.target.value })}
                    placeholder="Label"
                    className="w-32 rounded border border-[var(--line)] px-2 py-1"
                  />
                  <input
                    type="text"
                    value={f.key}
                    onChange={(e) => updateField(idx, { key: e.target.value })}
                    placeholder="key"
                    className="w-24 rounded border border-[var(--line)] px-2 py-1 font-mono"
                  />
                  <select
                    value={f.type}
                    onChange={(e) => updateField(idx, { type: e.target.value as ResourceFormField["type"] })}
                    className="rounded border border-[var(--line)] px-2 py-1"
                  >
                    <option value="text">Text</option>
                    <option value="email">Email</option>
                    <option value="textarea">Textarea</option>
                  </select>
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={f.required}
                      onChange={(e) => updateField(idx, { required: e.target.checked })}
                    />
                    Req
                  </label>
                  {formFields.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeField(idx)}
                      className="ml-auto text-red-600 hover:underline"
                    >
                      Remove
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setEditorOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? "Uploading..." : editing ? "Save changes" : "Upload & Save"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
