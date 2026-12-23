import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  freeResourceStatuses,
  freeResourceTypes,
  resourceRequestStatuses,
  type ResourceFormField,
} from "../../db/schema/index.js";
import { authenticateRequired, requirePlatformAdmin } from "../../middleware/authenticate.js";
import {
  createAdminResource,
  deleteAdminResource,
  deleteResourceSubmission,
  getAdminResourceDownloadUrl,
  listAdminResources,
  listAllResourceSubmissions,
  listResourceSubmissions,
  updateAdminResource,
  updateResourceSubmission,
} from "../../services/resources.js";
import { validationError } from "../../utils/errors.js";

const formFieldSchema = z.object({
  key: z.string().trim().min(1).max(60),
  label: z.string().trim().min(1).max(120),
  type: z.enum(["text", "email", "textarea"]),
  required: z.boolean(),
  placeholder: z.string().trim().max(120).optional(),
});

function parseFormFields(raw: string | undefined): ResourceFormField[] | undefined {
  if (!raw || !raw.trim()) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw validationError("formFieldsJson must be valid JSON");
  }
  return z.array(formFieldSchema).min(1).max(12).parse(parsed);
}

async function readMultipartResource(req: FastifyRequest, requireFile: boolean) {
  const fields: Record<string, string> = {};
  let uploaded: { fileName: string; mimeType: string; buffer: Buffer } | undefined;
  let coverImage: { fileName: string; mimeType: string; buffer: Buffer } | undefined;

  for await (const part of req.parts()) {
    if (part.type === "file") {
      const buffer = await part.toBuffer();
      if (part.fieldname === "coverImage") {
        if (buffer.length > 0) {
          coverImage = {
            fileName: part.filename || "cover.png",
            mimeType: part.mimetype || "image/png",
            buffer,
          };
        }
      } else if (!uploaded && buffer.length > 0) {
        uploaded = {
          fileName: part.filename || "document.pdf",
          mimeType: part.mimetype || "application/pdf",
          buffer,
        };
      }
    } else {
      fields[part.fieldname] = typeof part.value === "string" ? part.value : String(part.value ?? "");
    }
  }

  if (requireFile && !uploaded) {
    throw validationError("A document file is required");
  }

  return { fields, uploaded, coverImage };
}

/** Platform HQ endpoints for managing free guides & signals. */
export async function adminResourceRoutes(app: FastifyInstance) {
  const adminOnly = { preHandler: [authenticateRequired, requirePlatformAdmin] };

  app.get("/v1/admin/resources", adminOnly, async (req) => {
    const q = z
      .object({
        type: z.enum(freeResourceTypes).optional(),
        status: z.enum(freeResourceStatuses).optional(),
        search: z.string().trim().max(120).optional(),
      })
      .parse(req.query);
    return listAdminResources(q);
  });

  app.post("/v1/admin/resources", adminOnly, async (req, reply) => {
    const { fields, uploaded, coverImage } = await readMultipartResource(req, true);
    const meta = z
      .object({
        type: z.enum(freeResourceTypes),
        title: z.string().trim().min(1, "Title is required").max(220),
        slug: z.string().trim().max(220).optional(),
        description: z.string().trim().min(1, "Description is required").max(2000),
        category: z.string().trim().max(80).optional(),
        coverImageUrl: z.string().trim().max(500).optional(),
        formHeading: z.string().trim().max(200).optional(),
        status: z.enum(freeResourceStatuses).default("published"),
      })
      .parse(fields);

    const formFieldsJson = parseFormFields(fields.formFieldsJson);
    const created = await createAdminResource({
      ...meta,
      formFieldsJson,
      createdBy: req.actor!.userId,
      file: uploaded!,
      coverImage,
    });
    reply.status(201);
    return created;
  });

  app.patch("/v1/admin/resources/:id", adminOnly, async (req) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    if (req.isMultipart()) {
      const { fields, uploaded, coverImage } = await readMultipartResource(req, false);
      const meta = z
        .object({
          type: z.enum(freeResourceTypes).optional(),
          title: z.string().trim().min(1).max(220).optional(),
          slug: z.string().trim().max(220).optional(),
          description: z.string().trim().min(1).max(2000).optional(),
          category: z.string().trim().max(80).nullable().optional(),
          coverImageUrl: z.string().trim().max(500).nullable().optional(),
          formHeading: z.string().trim().max(200).nullable().optional(),
          status: z.enum(freeResourceStatuses).optional(),
        })
        .parse(fields);
      const formFieldsJson = parseFormFields(fields.formFieldsJson);
      return updateAdminResource(id, { ...meta, formFieldsJson, file: uploaded, coverImage });
    }

    const body = z
      .object({
        type: z.enum(freeResourceTypes).optional(),
        title: z.string().trim().min(1).max(220).optional(),
        slug: z.string().trim().max(220).optional(),
        description: z.string().trim().min(1).max(2000).optional(),
        category: z.string().trim().max(80).nullable().optional(),
        coverImageUrl: z.string().trim().max(500).nullable().optional(),
        formHeading: z.string().trim().max(200).nullable().optional(),
        formFieldsJson: z.array(formFieldSchema).min(1).max(12).optional(),
        status: z.enum(freeResourceStatuses).optional(),
      })
      .parse(req.body);
    return updateAdminResource(id, body);
  });

  app.delete("/v1/admin/resources/:id", adminOnly, async (req) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    return deleteAdminResource(id);
  });

  app.get("/v1/admin/resources/:id/download", adminOnly, async (req) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    return getAdminResourceDownloadUrl(id);
  });

  app.get("/v1/admin/resources/:id/submissions", adminOnly, async (req) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    return listResourceSubmissions(id);
  });

  app.get("/v1/admin/resource-submissions", adminOnly, async (req) => {
    const q = z
      .object({
        status: z.enum(resourceRequestStatuses).optional(),
        type: z.enum(freeResourceTypes).optional(),
        resourceId: z.string().trim().min(1).optional(),
        search: z.string().trim().max(120).optional(),
      })
      .parse(req.query);
    return listAllResourceSubmissions(q);
  });

  app.patch("/v1/admin/resource-submissions/:id", adminOnly, async (req) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    const body = z
      .object({
        status: z.enum(resourceRequestStatuses).optional(),
        notes: z.string().max(2000).nullable().optional(),
      })
      .parse(req.body);
    return updateResourceSubmission(id, body, req.actor!.userId);
  });

  app.delete("/v1/admin/resource-submissions/:id", adminOnly, async (req) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    return deleteResourceSubmission(id);
  });
}
