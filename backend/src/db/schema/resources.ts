import { boolean, index, integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const freeResourceTypes = ["guide", "signal"] as const;
export type FreeResourceType = (typeof freeResourceTypes)[number];

export const freeResourceStatuses = ["draft", "published", "archived"] as const;
export type FreeResourceStatus = (typeof freeResourceStatuses)[number];

export const resourceRequestStatuses = ["new", "contacted", "closed"] as const;
export type ResourceRequestStatus = (typeof resourceRequestStatuses)[number];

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

/**
 * Free guides & signals uploaded in Platform HQ, stored in Neon Object Storage,
 * and gated behind a per-document lead form on the marketing website.
 */
export const freeResources = pgTable(
  "free_resources",
  {
    id: text("id").primaryKey(),
    type: text("type").notNull().$type<FreeResourceType>(),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    category: text("category"),
    coverImageUrl: text("cover_image_url"),
    fileName: text("file_name").notNull(),
    fileKey: text("file_key").notNull(),
    fileSize: integer("file_size").notNull(),
    mimeType: text("mime_type").notNull(),
    formHeading: text("form_heading"),
    formFieldsJson: jsonb("form_fields_json").$type<ResourceFormField[]>().notNull().default(DEFAULT_RESOURCE_FORM_FIELDS),
    status: text("status").notNull().$type<FreeResourceStatus>().default("draft"),
    downloadCount: integer("download_count").notNull().default(0),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("free_resources_status_type_idx").on(t.status, t.type, t.publishedAt),
  ],
);

/**
 * Form submissions for free guides & signals. Each submission generates a download token
 * so the visitor can download immediately and receive the link by email.
 */
export const freeResourceRequests = pgTable(
  "free_resource_requests",
  {
    id: text("id").primaryKey(),
    resourceId: text("resource_id")
      .notNull()
      .references(() => freeResources.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    email: text("email").notNull(),
    company: text("company"),
    role: text("role"),
    extraFieldsJson: jsonb("extra_fields_json").$type<Record<string, string>>(),
    downloadToken: text("download_token").notNull().unique(),
    emailSent: boolean("email_sent").notNull().default(false),
    downloadedAt: timestamp("downloaded_at", { withTimezone: true }),
    status: text("status").notNull().$type<ResourceRequestStatus>().default("new"),
    notes: text("notes"),
    updatedBy: text("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("free_resource_requests_res_idx").on(t.resourceId, t.createdAt),
    index("free_resource_requests_email_idx").on(t.email),
  ],
);
