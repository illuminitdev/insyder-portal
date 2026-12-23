import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { apiPublicUrl } from "../config/env.js";
import { getDb } from "../db/client.js";
import {
  DEFAULT_RESOURCE_FORM_FIELDS,
  freeResourceRequests,
  freeResources,
  type FreeResourceStatus,
  type FreeResourceType,
  type ResourceFormField,
  type ResourceRequestStatus,
} from "../db/schema/index.js";
import { notFound, validationError } from "../utils/errors.js";
import { newId } from "../utils/ids.js";
import { freeResourceDownloadEmail, sendEmail } from "./email.js";
import {
  deleteResourceObject,
  downloadResourceObject,
  getPresignedDownloadUrl,
  isStorageConfigured,
  uploadResourceObject,
} from "./storage.js";

function slugify(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

async function ensureUniqueSlug(base: string, excludeId?: string): Promise<string> {
  const db = getDb();
  const clean = slugify(base) || `resource-${nanoid(6).toLowerCase()}`;
  let candidate = clean;
  for (let i = 0; i < 20; i++) {
    const existing = await db
      .select({ id: freeResources.id })
      .from(freeResources)
      .where(eq(freeResources.slug, candidate))
      .limit(1);
    if (!existing.length || existing[0]!.id === excludeId) return candidate;
    candidate = `${clean}-${i + 2}`;
  }
  return `${clean}-${nanoid(4).toLowerCase()}`;
}

function buildObjectKey(type: FreeResourceType, id: string, fileName: string): string {
  const safe = fileName.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 100) || "document.pdf";
  const folder = type === "signal" ? "signals" : "guides";
  return `${folder}/${id}/${nanoid(8)}-${safe}`;
}

function buildCoverObjectKey(id: string, fileName: string): string {
  const safe = fileName.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 100) || "cover.png";
  return `covers/${id}/${nanoid(8)}-${safe}`;
}

function buildCoverPath(id: string, coverKey: string): string {
  return `/v1/public/resources/cover/${encodeURIComponent(id)}?k=${encodeURIComponent(coverKey)}`;
}

export function resolveCoverImageUrl(raw: string | null | undefined, baseUrl?: string): string | null {
  if (!raw?.trim()) return null;
  const trimmed = raw.trim();
  const base = (baseUrl || apiPublicUrl()).replace(/\/+$/, "");
  const localMatch = trimmed.match(/^https?:\/\/(?:localhost|127\.0\.0\.1):\d+(\/v1\/public\/resources\/cover\/.+)$/i);
  if (localMatch) {
    return `${base}${localMatch[1]}`;
  }
  if (trimmed.startsWith("/v1/")) {
    return `${base}${trimmed}`;
  }
  return trimmed;
}

function buildPublicDownloadUrl(token: string): string {
  return `${apiPublicUrl()}/v1/public/resources/download/${encodeURIComponent(token)}`;
}

export async function listAdminResources(filter: {
  type?: FreeResourceType;
  status?: FreeResourceStatus;
  search?: string;
}) {
  const db = getDb();
  const conditions = [];
  if (filter.type) conditions.push(eq(freeResources.type, filter.type));
  if (filter.status) conditions.push(eq(freeResources.status, filter.status));
  if (filter.search?.trim()) {
    const term = `%${filter.search.trim()}%`;
    conditions.push(or(ilike(freeResources.title, term), ilike(freeResources.description, term)));
  }

  const rows = await db
    .select()
    .from(freeResources)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(freeResources.updatedAt));

  const submissionCounts = await db
    .select({
      resourceId: freeResourceRequests.resourceId,
      count: sql<number>`count(*)::int`,
    })
    .from(freeResourceRequests)
    .groupBy(freeResourceRequests.resourceId);

  const countMap = new Map(submissionCounts.map((r) => [r.resourceId, r.count]));
  return rows.map((r) => ({
    ...r,
    coverImageUrl: resolveCoverImageUrl(r.coverImageUrl),
    submissionCount: countMap.get(r.id) ?? 0,
  }));
}

export async function createAdminResource(input: {
  type: FreeResourceType;
  title: string;
  slug?: string;
  description: string;
  category?: string | null;
  coverImageUrl?: string | null;
  formHeading?: string | null;
  formFieldsJson?: ResourceFormField[];
  status: FreeResourceStatus;
  createdBy?: string | null;
  file: {
    fileName: string;
    mimeType: string;
    buffer: Buffer;
  };
  coverImage?: {
    fileName: string;
    mimeType: string;
    buffer: Buffer;
  };
}) {
  if (!isStorageConfigured()) {
    throw validationError("Object storage is not configured on the server");
  }
  if (!input.file.buffer.length) {
    throw validationError("Uploaded file is empty");
  }

  const id = newId("res");
  const slug = await ensureUniqueSlug(input.slug || input.title);
  const fileKey = buildObjectKey(input.type, id, input.file.fileName);

  await uploadResourceObject({
    key: fileKey,
    body: input.file.buffer,
    contentType: input.file.mimeType || "application/octet-stream",
  });

  let coverImageUrl = input.coverImageUrl?.trim() || null;
  if (input.coverImage && input.coverImage.buffer.length > 0) {
    const coverKey = buildCoverObjectKey(id, input.coverImage.fileName);
    await uploadResourceObject({
      key: coverKey,
      body: input.coverImage.buffer,
      contentType: input.coverImage.mimeType || "image/png",
    });
    coverImageUrl = buildCoverPath(id, coverKey);
  }

  const now = new Date();
  const db = getDb();
  const [created] = await db
    .insert(freeResources)
    .values({
      id,
      type: input.type,
      slug,
      title: input.title.trim(),
      description: input.description.trim(),
      category: input.category?.trim() || null,
      coverImageUrl,
      fileName: input.file.fileName,
      fileKey,
      fileSize: input.file.buffer.length,
      mimeType: input.file.mimeType || "application/octet-stream",
      formHeading: input.formHeading?.trim() || null,
      formFieldsJson: input.formFieldsJson?.length ? input.formFieldsJson : DEFAULT_RESOURCE_FORM_FIELDS,
      status: input.status,
      publishedAt: input.status === "published" ? now : null,
      createdBy: input.createdBy ?? null,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  return {
    ...created!,
    coverImageUrl: resolveCoverImageUrl(created!.coverImageUrl),
    submissionCount: 0,
  };
}

export async function updateAdminResource(
  id: string,
  input: {
    type?: FreeResourceType;
    title?: string;
    slug?: string;
    description?: string;
    category?: string | null;
    coverImageUrl?: string | null;
    formHeading?: string | null;
    formFieldsJson?: ResourceFormField[];
    status?: FreeResourceStatus;
    file?: {
      fileName: string;
      mimeType: string;
      buffer: Buffer;
    };
    coverImage?: {
      fileName: string;
      mimeType: string;
      buffer: Buffer;
    };
  },
) {
  const db = getDb();
  const [existing] = await db.select().from(freeResources).where(eq(freeResources.id, id)).limit(1);
  if (!existing) throw notFound("Resource not found");

  const nextType = input.type ?? existing.type;
  let nextSlug = existing.slug;
  if (input.slug !== undefined && input.slug.trim()) {
    nextSlug = await ensureUniqueSlug(input.slug, id);
  }

  let nextFileName = existing.fileName;
  let nextFileKey = existing.fileKey;
  let nextFileSize = existing.fileSize;
  let nextMimeType = existing.mimeType;

  if (input.file) {
    if (!isStorageConfigured()) {
      throw validationError("Object storage is not configured on the server");
    }
    const newKey = buildObjectKey(nextType, id, input.file.fileName);
    await uploadResourceObject({
      key: newKey,
      body: input.file.buffer,
      contentType: input.file.mimeType || "application/octet-stream",
    });
    await deleteResourceObject(existing.fileKey).catch(() => undefined);
    nextFileName = input.file.fileName;
    nextFileKey = newKey;
    nextFileSize = input.file.buffer.length;
    nextMimeType = input.file.mimeType || "application/octet-stream";
  }

  let nextCoverImageUrl =
    input.coverImageUrl !== undefined ? input.coverImageUrl?.trim() || null : existing.coverImageUrl;

  if (input.coverImage && input.coverImage.buffer.length > 0) {
    if (!isStorageConfigured()) {
      throw validationError("Object storage is not configured on the server");
    }
    const coverKey = buildCoverObjectKey(id, input.coverImage.fileName);
    await uploadResourceObject({
      key: coverKey,
      body: input.coverImage.buffer,
      contentType: input.coverImage.mimeType || "image/png",
    });
    nextCoverImageUrl = buildCoverPath(id, coverKey);
  }

  const now = new Date();
  const nextStatus = input.status ?? existing.status;
  const publishedAt =
    nextStatus === "published" ? (existing.publishedAt ?? now) : existing.publishedAt;

  const [updated] = await db
    .update(freeResources)
    .set({
      type: nextType,
      slug: nextSlug,
      title: input.title !== undefined ? input.title.trim() : existing.title,
      description: input.description !== undefined ? input.description.trim() : existing.description,
      category: input.category !== undefined ? input.category?.trim() || null : existing.category,
      coverImageUrl: nextCoverImageUrl,
      formHeading: input.formHeading !== undefined ? input.formHeading?.trim() || null : existing.formHeading,
      formFieldsJson: input.formFieldsJson !== undefined ? input.formFieldsJson : existing.formFieldsJson,
      status: nextStatus,
      publishedAt,
      fileName: nextFileName,
      fileKey: nextFileKey,
      fileSize: nextFileSize,
      mimeType: nextMimeType,
      updatedAt: now,
    })
    .where(eq(freeResources.id, id))
    .returning();

  return {
    ...updated!,
    coverImageUrl: resolveCoverImageUrl(updated!.coverImageUrl),
  };
}

export async function deleteAdminResource(id: string) {
  const db = getDb();
  const [existing] = await db.select().from(freeResources).where(eq(freeResources.id, id)).limit(1);
  if (!existing) throw notFound("Resource not found");

  await db.delete(freeResources).where(eq(freeResources.id, id));
  await deleteResourceObject(existing.fileKey).catch(() => undefined);
  return { ok: true };
}

export async function getAdminResourceDownloadUrl(id: string) {
  const db = getDb();
  const [existing] = await db.select().from(freeResources).where(eq(freeResources.id, id)).limit(1);
  if (!existing) throw notFound("Resource not found");
  const url = await getPresignedDownloadUrl({
    key: existing.fileKey,
    fileName: existing.fileName,
    expiresInSeconds: 900,
  });
  return { url, fileName: existing.fileName };
}

export async function listResourceSubmissions(resourceId: string) {
  const db = getDb();
  const [resource] = await db
    .select({ id: freeResources.id, title: freeResources.title })
    .from(freeResources)
    .where(eq(freeResources.id, resourceId))
    .limit(1);
  if (!resource) throw notFound("Resource not found");

  const submissions = await db
    .select()
    .from(freeResourceRequests)
    .where(eq(freeResourceRequests.resourceId, resourceId))
    .orderBy(desc(freeResourceRequests.createdAt))
    .limit(200);

  return { resource, submissions };
}

export async function listAllResourceSubmissions(filter: {
  status?: ResourceRequestStatus;
  type?: FreeResourceType;
  resourceId?: string;
  search?: string;
}) {
  const db = getDb();

  // Compute status counts across all submissions (or filtered by resourceId/type)
  const baseConditions = [];
  if (filter.type) baseConditions.push(eq(freeResources.type, filter.type));
  if (filter.resourceId) baseConditions.push(eq(freeResourceRequests.resourceId, filter.resourceId));
  if (filter.search?.trim()) {
    const term = `%${filter.search.trim()}%`;
    baseConditions.push(
      or(
        ilike(freeResourceRequests.name, term),
        ilike(freeResourceRequests.email, term),
        ilike(freeResourceRequests.company, term),
        ilike(freeResources.title, term),
      ),
    );
  }

  const countRows = await db
    .select({
      status: freeResourceRequests.status,
      count: sql<number>`count(*)::int`,
    })
    .from(freeResourceRequests)
    .innerJoin(freeResources, eq(freeResourceRequests.resourceId, freeResources.id))
    .where(baseConditions.length ? and(...baseConditions) : undefined)
    .groupBy(freeResourceRequests.status);

  const counts = { new: 0, contacted: 0, closed: 0 };
  for (const r of countRows) {
    if (r.status === "new" || r.status === "contacted" || r.status === "closed") {
      counts[r.status] = r.count;
    }
  }

  const listConditions = [...baseConditions];
  if (filter.status) listConditions.push(eq(freeResourceRequests.status, filter.status));

  const items = await db
    .select({
      id: freeResourceRequests.id,
      resourceId: freeResourceRequests.resourceId,
      resourceTitle: freeResources.title,
      resourceType: freeResources.type,
      resourceSlug: freeResources.slug,
      fileName: freeResources.fileName,
      name: freeResourceRequests.name,
      email: freeResourceRequests.email,
      company: freeResourceRequests.company,
      role: freeResourceRequests.role,
      extraFieldsJson: freeResourceRequests.extraFieldsJson,
      emailSent: freeResourceRequests.emailSent,
      downloadedAt: freeResourceRequests.downloadedAt,
      status: freeResourceRequests.status,
      notes: freeResourceRequests.notes,
      updatedBy: freeResourceRequests.updatedBy,
      updatedAt: freeResourceRequests.updatedAt,
      createdAt: freeResourceRequests.createdAt,
    })
    .from(freeResourceRequests)
    .innerJoin(freeResources, eq(freeResourceRequests.resourceId, freeResources.id))
    .where(listConditions.length ? and(...listConditions) : undefined)
    .orderBy(desc(freeResourceRequests.createdAt))
    .limit(200);

  return { items, counts };
}

export async function updateResourceSubmission(
  id: string,
  input: { status?: ResourceRequestStatus; notes?: string | null },
  actorUserId: string,
) {
  const db = getDb();
  const [existing] = await db
    .select({ id: freeResourceRequests.id })
    .from(freeResourceRequests)
    .where(eq(freeResourceRequests.id, id))
    .limit(1);
  if (!existing) throw notFound("Submission not found");

  const [updated] = await db
    .update(freeResourceRequests)
    .set({
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.notes !== undefined ? { notes: input.notes?.trim() || null } : {}),
      updatedBy: actorUserId,
      updatedAt: new Date(),
    })
    .where(eq(freeResourceRequests.id, id))
    .returning();

  return updated!;
}

export async function deleteResourceSubmission(id: string) {
  const db = getDb();
  const [existing] = await db
    .select({ id: freeResourceRequests.id })
    .from(freeResourceRequests)
    .where(eq(freeResourceRequests.id, id))
    .limit(1);
  if (!existing) throw notFound("Submission not found");

  await db.delete(freeResourceRequests).where(eq(freeResourceRequests.id, id));
  return { ok: true };
}

export async function listPublicResources(input: {
  type?: FreeResourceType;
  category?: string;
  page: number;
  limit: number;
  baseUrl?: string;
}) {
  const db = getDb();
  const conditions = [eq(freeResources.status, "published")];
  if (input.type) conditions.push(eq(freeResources.type, input.type));
  if (input.category) conditions.push(eq(freeResources.category, input.category));

  const offset = (input.page - 1) * input.limit;
  const rows = await db
    .select({
      id: freeResources.id,
      type: freeResources.type,
      slug: freeResources.slug,
      title: freeResources.title,
      description: freeResources.description,
      category: freeResources.category,
      coverImageUrl: freeResources.coverImageUrl,
      fileName: freeResources.fileName,
      fileSize: freeResources.fileSize,
      formHeading: freeResources.formHeading,
      formFieldsJson: freeResources.formFieldsJson,
      publishedAt: freeResources.publishedAt,
    })
    .from(freeResources)
    .where(and(...conditions))
    .orderBy(desc(freeResources.publishedAt), desc(freeResources.createdAt))
    .limit(input.limit)
    .offset(offset);

  const [countRow] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(freeResources)
    .where(and(...conditions));

  return {
    items: rows.map((r) => ({
      ...r,
      coverImageUrl: resolveCoverImageUrl(r.coverImageUrl, input.baseUrl),
    })),
    total: countRow?.total ?? 0,
    page: input.page,
    limit: input.limit,
  };
}

export async function getPublicResourceBySlug(slug: string, baseUrl?: string) {
  const db = getDb();
  const [row] = await db
    .select({
      id: freeResources.id,
      type: freeResources.type,
      slug: freeResources.slug,
      title: freeResources.title,
      description: freeResources.description,
      category: freeResources.category,
      coverImageUrl: freeResources.coverImageUrl,
      fileName: freeResources.fileName,
      fileSize: freeResources.fileSize,
      formHeading: freeResources.formHeading,
      formFieldsJson: freeResources.formFieldsJson,
      publishedAt: freeResources.publishedAt,
    })
    .from(freeResources)
    .where(and(eq(freeResources.slug, slug), eq(freeResources.status, "published")))
    .limit(1);

  if (!row) throw notFound("Resource not found");
  return {
    ...row,
    coverImageUrl: resolveCoverImageUrl(row.coverImageUrl, baseUrl),
  };
}

export async function submitResourceRequest(
  slug: string,
  input: {
    name: string;
    email: string;
    company?: string;
    role?: string;
    extraFields?: Record<string, string>;
  },
) {
  const db = getDb();
  const [resource] = await db
    .select()
    .from(freeResources)
    .where(and(eq(freeResources.slug, slug), eq(freeResources.status, "published")))
    .limit(1);

  if (!resource) throw notFound("Resource not found");

  // Validate required custom fields configured on this document's form
  const fields = resource.formFieldsJson ?? DEFAULT_RESOURCE_FORM_FIELDS;
  const standardValues: Record<string, string | undefined> = {
    name: input.name,
    email: input.email,
    company: input.company,
    role: input.role,
  };
  for (const field of fields) {
    if (!field.required) continue;
    const val = (standardValues[field.key] ?? input.extraFields?.[field.key] ?? "").trim();
    if (!val) {
      throw validationError(`${field.label} is required`);
    }
  }

  const requestId = newId("rrq");
  const downloadToken = nanoid(32);
  const downloadUrl = buildPublicDownloadUrl(downloadToken);

  await db.insert(freeResourceRequests).values({
    id: requestId,
    resourceId: resource.id,
    name: input.name.trim(),
    email: input.email.trim().toLowerCase(),
    company: input.company?.trim() || null,
    role: input.role?.trim() || null,
    extraFieldsJson: input.extraFields && Object.keys(input.extraFields).length ? input.extraFields : null,
    downloadToken,
    emailSent: false,
  });

  let attachment: { filename: string; content: string; contentType?: string } | undefined;
  try {
    const fileBuf = await downloadResourceObject(resource.fileKey);
    attachment = {
      filename: resource.fileName,
      content: fileBuf.toString("base64"),
      contentType: resource.mimeType,
    };
  } catch (err) {
    console.warn("[resources] Could not fetch file for email attachment, sending link only:", err);
  }

  const emailSent = await sendEmail(
    freeResourceDownloadEmail({
      name: input.name.trim(),
      email: input.email.trim().toLowerCase(),
      resourceTitle: resource.title,
      resourceType: resource.type,
      downloadUrl: `${downloadUrl}?view=1`,
      attachment,
    }),
  );

  if (emailSent) {
    await db
      .update(freeResourceRequests)
      .set({ emailSent: true })
      .where(eq(freeResourceRequests.id, requestId));
  }

  return {
    ok: true,
    requestId,
    downloadToken,
    downloadUrl,
    emailSent,
    resource: {
      id: resource.id,
      type: resource.type,
      slug: resource.slug,
      title: resource.title,
      fileName: resource.fileName,
    },
  };
}

export async function getPublicResourceCoverUrl(id: string, key: string) {
  if (!key.startsWith(`covers/${id}/`)) {
    throw notFound("Cover image not found");
  }
  return getPresignedDownloadUrl({
    key,
    fileName: pathBaseName(key),
    expiresInSeconds: 3600,
    disposition: "inline",
  });
}

function pathBaseName(key: string) {
  const parts = key.split("/");
  return parts[parts.length - 1] || "cover.png";
}

export async function resolveResourceDownloadByToken(token: string) {
  const db = getDb();
  const [row] = await db
    .select({
      requestId: freeResourceRequests.id,
      downloadedAt: freeResourceRequests.downloadedAt,
      resourceId: freeResources.id,
      fileKey: freeResources.fileKey,
      fileName: freeResources.fileName,
      mimeType: freeResources.mimeType,
      title: freeResources.title,
      status: freeResources.status,
    })
    .from(freeResourceRequests)
    .innerJoin(freeResources, eq(freeResourceRequests.resourceId, freeResources.id))
    .where(eq(freeResourceRequests.downloadToken, token))
    .limit(1);

  if (!row) throw notFound("Download link is invalid or expired");
  if (row.status === "archived") {
    throw notFound("This resource is no longer available");
  }

  const presignedUrl = await getPresignedDownloadUrl({
    key: row.fileKey,
    fileName: row.fileName,
    expiresInSeconds: 900,
  });

  // Record first download timestamp & increment download count
  const now = new Date();
  if (!row.downloadedAt) {
    await db
      .update(freeResourceRequests)
      .set({ downloadedAt: now })
      .where(eq(freeResourceRequests.id, row.requestId));
  }
  await db
    .update(freeResources)
    .set({ downloadCount: sql`${freeResources.downloadCount} + 1` })
    .where(eq(freeResources.id, row.resourceId));

  return {
    presignedUrl,
    fileName: row.fileName,
    mimeType: row.mimeType,
    title: row.title,
  };
}
