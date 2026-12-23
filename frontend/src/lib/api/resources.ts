import { api } from "./client";

export const RESOURCE_LEADS_CHANGED = "insyder:resource-leads-changed";

export type FreeResourceType = "guide" | "signal";
export type FreeResourceStatus = "draft" | "published" | "archived";
export type ResourceRequestStatus = "new" | "contacted" | "closed";

export type ResourceFormField = {
  key: string;
  label: string;
  type: "text" | "email" | "textarea";
  required: boolean;
  placeholder?: string;
};

export const DEFAULT_RESOURCE_FORM_FIELDS: ResourceFormField[] = [
  { key: "name", label: "Full name", type: "text", required: true, placeholder: "Jane Doe" },
  { key: "email", label: "Work email", type: "email", required: true, placeholder: "jane@company.com" },
  { key: "company", label: "Company", type: "text", required: false, placeholder: "Acme Cloud" },
  { key: "role", label: "Role", type: "text", required: false, placeholder: "VP Sales / SDR" },
];

export type AdminResource = {
  id: string;
  type: FreeResourceType;
  slug: string;
  title: string;
  description: string;
  category: string | null;
  coverImageUrl: string | null;
  fileName: string;
  fileKey: string;
  fileSize: number;
  mimeType: string;
  formHeading: string | null;
  formFieldsJson: ResourceFormField[];
  status: FreeResourceStatus;
  downloadCount: number;
  submissionCount: number;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ResourceSubmission = {
  id: string;
  resourceId: string;
  resourceTitle: string;
  resourceType: FreeResourceType;
  resourceSlug: string;
  fileName: string;
  name: string;
  email: string;
  company: string | null;
  role: string | null;
  extraFieldsJson: Record<string, string> | null;
  emailSent: boolean;
  downloadedAt: string | null;
  status: ResourceRequestStatus;
  notes: string | null;
  updatedBy: string | null;
  updatedAt: string;
  createdAt: string;
};

export function listAdminResources(params: {
  type?: FreeResourceType;
  status?: FreeResourceStatus;
  search?: string;
} = {}) {
  const sp = new URLSearchParams();
  if (params.type) sp.set("type", params.type);
  if (params.status) sp.set("status", params.status);
  if (params.search?.trim()) sp.set("search", params.search.trim());
  const qs = sp.toString();
  return api<AdminResource[]>(`/v1/admin/resources${qs ? `?${qs}` : ""}`);
}

export function createAdminResource(form: FormData) {
  return api<AdminResource>("/v1/admin/resources", {
    method: "POST",
    body: form,
  });
}

export function updateAdminResource(id: string, form: FormData) {
  return api<AdminResource>(`/v1/admin/resources/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: form,
  });
}

export function deleteAdminResource(id: string) {
  return api<{ ok: true }>(`/v1/admin/resources/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function getAdminResourceDownloadUrl(id: string) {
  return api<{ url: string; fileName: string }>(`/v1/admin/resources/${encodeURIComponent(id)}/download`);
}

export function listResourceSubmissions(id: string) {
  return api<{
    resource: { id: string; title: string };
    submissions: ResourceSubmission[];
  }>(`/v1/admin/resources/${encodeURIComponent(id)}/submissions`);
}

export function listAllResourceSubmissions(params: {
  status?: ResourceRequestStatus;
  type?: FreeResourceType;
  resourceId?: string;
  search?: string;
} = {}) {
  const sp = new URLSearchParams();
  if (params.status) sp.set("status", params.status);
  if (params.type) sp.set("type", params.type);
  if (params.resourceId) sp.set("resourceId", params.resourceId);
  if (params.search?.trim()) sp.set("search", params.search.trim());
  const qs = sp.toString();
  return api<{
    items: ResourceSubmission[];
    counts: Record<ResourceRequestStatus, number>;
  }>(`/v1/admin/resource-submissions${qs ? `?${qs}` : ""}`);
}

export function updateResourceSubmission(
  id: string,
  body: { status?: ResourceRequestStatus; notes?: string | null },
) {
  return api<ResourceSubmission>(`/v1/admin/resource-submissions/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function deleteResourceSubmission(id: string) {
  return api<{ ok: true }>(`/v1/admin/resource-submissions/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}
