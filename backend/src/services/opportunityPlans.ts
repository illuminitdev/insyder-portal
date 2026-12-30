import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { Exa } from "exa-js";
import { z } from "zod";
import { getEnv } from "../config/env.js";
import { getDb } from "../db/client.js";
import {
  accounts,
  activities,
  committeeMembers,
  committeeRoles,
  competitors,
  contacts,
  drafts,
  evidence,
  offers,
  opportunityPlanRevisions,
  opportunityPlans,
  predictiveOpportunities,
  predictiveOpportunityEvidence,
  roleHypotheses,
  sources,
  supplierRecords,
  suppressions,
  tasks,
  type OpportunityPlanSections,
  type Plan30DayAction,
  type PlanClaim,
  type PlanSourceSnapshot,
} from "../db/schema/index.js";
import { conflict, notFound, unprocessable } from "../utils/errors.js";
import { newId } from "../utils/ids.js";
import { reconcileUsage, refundResearchBudget, reserveResearchBudget } from "./budget.js";
import { filterSuppressedContacts } from "./buyingCommittee.js";

const PROMPT_VERSION = "strategist-v1";

const planSectionsSchema = z.object({
  whyNow: z.object({
    summary: z.string().trim().min(1),
    contraryEvidence: z.array(z.string().trim()).default([]),
    claims: z
      .array(
        z.object({
          text: z.string().trim().min(1),
          evidenceIds: z.array(z.string().trim()).default([]),
        }),
      )
      .default([]),
  }),
  whoToApproach: z.object({
    recommendedRole: z.string().trim().min(1),
    rationale: z.string().trim().min(1),
    contactId: z.string().trim().nullable().default(null),
    contactName: z.string().trim().nullable().default(null),
    missingRoles: z
      .array(
        z.object({
          role: z.string().trim().min(1),
          verificationTask: z.string().trim().min(1),
        }),
      )
      .default([]),
    claims: z
      .array(
        z.object({
          text: z.string().trim().min(1),
          evidenceIds: z.array(z.string().trim()).default([]),
        }),
      )
      .default([]),
  }),
  whatToOffer: z.object({
    productName: z.string().trim().min(1),
    likelyObjection: z.string().trim().min(1),
    response: z.string().trim().min(1),
    collateralCited: z.array(z.string().trim()).default([]),
    caseStudies: z.array(z.string().trim()).default([]),
    claims: z
      .array(
        z.object({
          text: z.string().trim().min(1),
          evidenceIds: z.array(z.string().trim()).default([]),
        }),
      )
      .default([]),
  }),
  conversation: z.object({
    opening: z.string().trim().min(1),
    discoveryQuestions: z.array(z.string().trim().min(1)).min(1).max(6),
    nextStep: z.string().trim().min(1),
    budgetStatus: z.enum(["unknown", "sourced"]).default("unknown"),
    timingStatus: z.enum(["unknown", "sourced"]).default("unknown"),
  }),
  plan30Day: z
    .array(
      z.object({
        actionKey: z.string().trim().min(1),
        day: z.union([z.literal(1), z.literal(7), z.literal(14), z.literal(30)]),
        title: z.string().trim().min(1),
        ownerId: z.string().trim().nullable().default(null),
        dueAt: z.string().trim().min(1),
        objective: z.string().trim().min(1),
        completionCondition: z.string().trim().min(1),
        approvedTaskId: z.string().trim().nullable().optional(),
      }),
    )
    .min(1),
});

export function collectCitedEvidenceIds(sections: OpportunityPlanSections): string[] {
  const ids = new Set<string>();
  const addClaims = (claims: PlanClaim[]) => {
    for (const c of claims) {
      for (const id of c.evidenceIds) {
        if (id.trim()) ids.add(id.trim());
      }
    }
  };
  addClaims(sections.whyNow.claims);
  addClaims(sections.whoToApproach.claims);
  addClaims(sections.whatToOffer.claims);
  return Array.from(ids);
}

/**
 * Validates that every evidenceId cited in plan claims exists in the account's
 * accessible, active, non-revoked evidence set. Blocks fabricated or withdrawn IDs.
 */
export function validatePlanClaimEvidenceIds(
  sections: OpportunityPlanSections,
  accessibleActiveEvidenceIds: Set<string>,
): { valid: boolean; invalidIds: string[] } {
  const cited = collectCitedEvidenceIds(sections);
  const invalidIds = cited.filter((id) => !accessibleActiveEvidenceIds.has(id));
  return { valid: invalidIds.length === 0, invalidIds };
}

/**
 * Detects whether underlying evidence, contacts, or offer changed since the plan snapshot.
 */
export function computePlanStaleness(input: {
  snapshot: PlanSourceSnapshot;
  citedEvidenceIds: string[];
  activeEvidenceIds: Set<string>;
  currentContactIds: Set<string>;
  currentOfferVersion: number;
  currentCommitteeFingerprint?: string;
  currentSupplierFingerprint?: string;
}): string[] {
  const reasons: string[] = [];
  const withdrawnCited = input.citedEvidenceIds.filter((id) => !input.activeEvidenceIds.has(id));
  if (withdrawnCited.length > 0) {
    reasons.push(`Cited source(s) withdrawn or stale: ${withdrawnCited.join(", ")}`);
  }

  const snapEv = new Set(input.snapshot.evidenceIds);
  const newEvCount = Array.from(input.activeEvidenceIds).filter((id) => !snapEv.has(id)).length;
  if (newEvCount > 0) {
    reasons.push(`${newEvCount} new active evidence item(s) added since last generation`);
  }

  const snapContacts = new Set(input.snapshot.contactIds);
  const contactsChanged =
    Array.from(input.currentContactIds).some((id) => !snapContacts.has(id)) ||
    Array.from(snapContacts).some((id) => !input.currentContactIds.has(id));
  if (contactsChanged) {
    reasons.push("Account contacts changed since last generation");
  }

  if (input.currentOfferVersion !== input.snapshot.offerVersion) {
    reasons.push("Workspace offer configuration updated since last generation");
  }

  if (
    input.snapshot.committeeFingerprint !== undefined &&
    input.currentCommitteeFingerprint !== undefined &&
    input.snapshot.committeeFingerprint !== input.currentCommitteeFingerprint
  ) {
    reasons.push("Buying committee roles or members changed since last generation");
  }

  if (
    input.snapshot.supplierFingerprint !== undefined &&
    input.currentSupplierFingerprint !== undefined &&
    input.snapshot.supplierFingerprint !== input.currentSupplierFingerprint
  ) {
    reasons.push("Incumbent supplier evidence updated since last generation");
  }

  return reasons;
}

export type PlanSectionKey = "whyNow" | "whoToApproach" | "whatToOffer" | "conversation" | "plan30Day";

/**
 * Identifies which specific plan sections are affected by withdrawn/stale evidence or changed inputs (§03.2).
 */
export function computeStaleSections(input: {
  sections: OpportunityPlanSections;
  activeEvidenceIds: Set<string>;
  staleReasons: string[];
}): PlanSectionKey[] {
  const affected = new Set<PlanSectionKey>();
  const hasWithdrawn = (claims: PlanClaim[]) =>
    claims.some((c) => c.evidenceIds.some((id) => id.trim() && !input.activeEvidenceIds.has(id.trim())));

  if (hasWithdrawn(input.sections.whyNow.claims)) affected.add("whyNow");
  if (hasWithdrawn(input.sections.whoToApproach.claims)) affected.add("whoToApproach");
  if (hasWithdrawn(input.sections.whatToOffer.claims)) affected.add("whatToOffer");

  for (const r of input.staleReasons) {
    const lower = r.toLowerCase();
    if (lower.includes("new active evidence")) affected.add("whyNow");
    if (lower.includes("contacts") || lower.includes("buying committee")) affected.add("whoToApproach");
    if (lower.includes("offer") || lower.includes("supplier")) affected.add("whatToOffer");
  }
  return Array.from(affected);
}

function addDaysIso(base: Date, days: number): string {
  const d = new Date(base.getTime() + days * 86_400_000);
  return d.toISOString();
}

export function buildDeterministicPlanSections(input: {
  accountName: string;
  rationale: string;
  contraryEvidence: string[];
  buyingWindow: string | null;
  evidenceRows: Array<{ id: string; excerpt: string | null; title: string | null; eventType: string }>;
  contactsRows: Array<{ id: string; name: string; title: string | null }>;
  roleHypothesesRows: Array<{ roleTitle: string; rationale: string | null }>;
  committeeGaps?: Array<{ roleKey: string; label: string; status: string; gapReason: string | null }>;
  committeeMembers?: Array<{ contactId: string | null; personName: string; roleKey: string; status: string }>;
  incumbents?: Array<{
    competitorName: string;
    product: string | null;
    status: string;
    dateType: string | null;
    effectiveDate: Date | null;
    dateConfidence: string;
  }>;
  offer: {
    offering: string;
    offerItems: Array<{ name: string; description?: string; proofPoints?: string[]; bestFor?: string }>;
    buyerRoles: string[];
  };
  ownerId: string | null;
  now?: Date;
}): OpportunityPlanSections {
  const now = input.now ?? new Date();
  const topEvIds = input.evidenceRows.slice(0, 3).map((e) => e.id);
  const confirmedMember = input.committeeMembers?.find((m) => m.status === "confirmed");
  const primaryContact =
    (confirmedMember?.contactId
      ? input.contactsRows.find((c) => c.id === confirmedMember.contactId)
      : undefined) ??
    input.contactsRows[0] ??
    null;
  const fallbackRole =
    input.committeeGaps?.[0]?.label ||
    input.roleHypothesesRows[0]?.roleTitle ||
    input.offer.buyerRoles[0] ||
    "Head of Infrastructure / IT";
  const recommendedRole = primaryContact?.title || confirmedMember?.roleKey.replace(/_/g, " ") || fallbackRole;

  const missingRoles: Array<{ role: string; verificationTask: string }> = [];
  if (input.committeeGaps && input.committeeGaps.length > 0) {
    for (const gap of input.committeeGaps) {
      if (gap.status === "missing" || gap.status === "suggested") {
        missingRoles.push({
          role: gap.label,
          verificationTask:
            gap.gapReason || `Identify and verify the ${gap.label} at ${input.accountName}.`,
        });
      }
    }
  }
  if (!primaryContact && missingRoles.length === 0) {
    missingRoles.push({
      role: recommendedRole,
      verificationTask: `Identify and verify the ${recommendedRole} at ${input.accountName} via LinkedIn or company leadership page.`,
    });
  }
  const desiredRoles = input.offer.buyerRoles.length
    ? input.offer.buyerRoles.slice(0, 3)
    : ["Economic Buyer", "Technical Evaluator", "Procurement"];
  for (const r of desiredRoles) {
    const matched = input.contactsRows.some((c) => (c.title ?? "").toLowerCase().includes(r.toLowerCase()));
    if (!matched && !missingRoles.some((m) => m.role.toLowerCase() === r.toLowerCase())) {
      missingRoles.push({
        role: r,
        verificationTask: `Confirm who holds the ${r} responsibility at ${input.accountName}.`,
      });
    }
  }

  const firstItem = input.offer.offerItems[0];
  const productName = firstItem?.name || input.offer.offering || "Core Infrastructure Solution";
  const collateralCited = firstItem?.proofPoints?.length ? firstItem.proofPoints.slice(0, 3) : [];
  const hasContact = Boolean(primaryContact);
  const activeIncumbent = input.incumbents?.find((i) => i.status === "confirmed_use" || i.status === "possible_use");
  const renewalDateStr = activeIncumbent?.effectiveDate
    ? activeIncumbent.effectiveDate.toISOString().slice(0, 10)
    : null;
  const discoveryQuestions = [
    `What is driving the timeline behind ${input.accountName}'s recent infrastructure or hiring initiatives?`,
    "Who besides your team is involved in evaluating technical fit and procurement?",
    activeIncumbent
      ? `With your ${activeIncumbent.competitorName}${activeIncumbent.product ? ` (${activeIncumbent.product})` : ""} agreement${renewalDateStr ? ` (${activeIncumbent.dateType === "confirmed_renewal" ? "renewal" : "end date"} ${renewalDateStr})` : ""}, what criteria matter most in your upcoming review?`
      : "What would need to be true in the next 60–90 days for a new solution to be considered?",
  ];

  const plan30Day: Plan30DayAction[] = [
    {
      actionKey: "day_1",
      day: 1,
      title: hasContact
        ? `Verify ${primaryContact!.name}'s priorities against recent signals`
        : `Research and verify ${recommendedRole} at ${input.accountName}`,
      ownerId: input.ownerId,
      dueAt: addDaysIso(now, 1),
      objective: hasContact
        ? `Confirm ${primaryContact!.name}'s remit and map recent project signals to their scope.`
        : `Identify a named ${recommendedRole} contact with a verifiable source before outreach.`,
      completionCondition: hasContact
        ? "Contact brief and signal relevance confirmed in account notes."
        : "At least one verified contact added to the account.",
    },
    {
      actionKey: "day_7",
      day: 7,
      title: `Send tailored discovery outreach to ${hasContact ? primaryContact!.name : recommendedRole}`,
      ownerId: input.ownerId,
      dueAt: addDaysIso(now, 7),
      objective: `Reference the observed buying signals and propose a 15-minute discovery call.`,
      completionCondition: "Outreach draft reviewed, approved, and sent manually by seller.",
    },
    {
      actionKey: "day_14",
      day: 14,
      title: `Follow up with ${productName} value brief & map technical evaluator`,
      ownerId: input.ownerId,
      dueAt: addDaysIso(now, 14),
      objective: "Share relevant technical brief and confirm who leads evaluation.",
      completionCondition: "Follow-up logged and technical evaluator role status updated.",
    },
    {
      actionKey: "day_30",
      day: 30,
      title: "Review engagement outcome, qualification gaps, and next milestone",
      ownerId: input.ownerId,
      dueAt: addDaysIso(now, 30),
      objective: "Assess buyer response, confirm budget/timing status, or re-evaluate opportunity.",
      completionCondition: "Opportunity activity logged and next stage decided.",
    },
  ];

  return {
    whyNow: {
      summary: input.rationale || `${input.accountName} shows qualifying buying signals across independent sources.`,
      contraryEvidence: input.contraryEvidence,
      claims: topEvIds.length
        ? [
            {
              text: input.evidenceRows[0]?.excerpt || input.rationale,
              evidenceIds: topEvIds,
            },
          ]
        : [],
    },
    whoToApproach: {
      recommendedRole,
      rationale: primaryContact
        ? `${primaryContact.name} (${primaryContact.title ?? recommendedRole}) is the strongest sourced contact aligned with the active signals.`
        : `No verified contact is attached yet; start by identifying the ${recommendedRole} who owns this initiative.`,
      contactId: primaryContact?.id ?? null,
      contactName: primaryContact?.name ?? null,
      missingRoles,
      claims: topEvIds.length
        ? [{ text: `Role relevance inferred from active account signals.`, evidenceIds: topEvIds.slice(0, 1) }]
        : [],
    },
    whatToOffer: {
      productName,
      likelyObjection: activeIncumbent
        ? `We currently use ${activeIncumbent.competitorName}${activeIncumbent.product ? ` (${activeIncumbent.product})` : ""} and are not actively planning a switch.`
        : "We already have an incumbent setup or limited bandwidth to evaluate right now.",
      response: `Focus on how ${productName} reduces rollout friction and supports the specific expansion/upgrade signals observed.`,
      collateralCited,
      caseStudies: [], // Left blank unless approved case study collateral exists
      claims: [],
    },
    conversation: {
      opening: `Noticed ${input.accountName}'s recent activity around ${
        input.evidenceRows[0]?.eventType.replace(/_/g, " ") || "infrastructure expansion"
      } — curious how your team is prioritizing capacity and timelines over the next quarter?`,
      discoveryQuestions,
      nextStep: "Propose a 15-minute discovery call to validate project scope and decision roles.",
      budgetStatus: "unknown",
      timingStatus: input.buyingWindow ? "sourced" : "unknown",
    },
    plan30Day,
  };
}

async function callExaForPlan(input: {
  accountName: string;
  rationale: string;
  contraryEvidence: string[];
  evidenceRows: Array<{ id: string; excerpt: string | null; title: string | null; eventType: string; url: string }>;
  contactsRows: Array<{ id: string; name: string; title: string | null }>;
  roleHypothesesRows: Array<{ roleTitle: string; rationale: string | null }>;
  committeeGaps?: Array<{ roleKey: string; label: string; status: string; gapReason: string | null }>;
  incumbents?: Array<{
    competitorName: string;
    product: string | null;
    status: string;
    dateType: string | null;
    effectiveDate: Date | null;
    dateConfidence: string;
  }>;
  permittedNotes?: string[];
  offer: {
    offering: string;
    sellerCompany: string | null;
    offerItems: Array<{ name: string; description?: string; proofPoints?: string[]; bestFor?: string }>;
    buyerRoles: string[];
  };
  instruction?: string;
  fallback: OpportunityPlanSections;
}): Promise<{ sections: OpportunityPlanSections; model: string }> {
  const env = getEnv();
  const apiKey = env.EXA_API_KEY.trim();
  if (!apiKey) {
    return { sections: input.fallback, model: "deterministic-fallback" };
  }

  const systemPrompt = `You are an enterprise B2B AI Sales Strategist for ${input.offer.sellerCompany || "Insyder"}.
Generate a grounded 30-day account engagement plan as strict JSON only (no markdown fences).

STRICT GROUNDING RULES:
1. Only cite evidenceIds from PROVIDED EVIDENCE. Never invent or guess an evidenceId.
2. Only use a contactName/contactId from PROVIDED CONTACTS. If PROVIDED CONTACTS is empty, set contactId: null and contactName: null.
3. Keep budgetStatus="unknown" and timingStatus="unknown" unless explicitly supported in evidence.
4. Leave caseStudies as [] unless explicitly listed in OFFER ITEMS.
5. Never invent stats or customer claims.`;

  const question = `Create a 30-day sales engagement plan for account "${input.accountName}".
${input.instruction ? `Guidance: ${input.instruction}\n` : ""}OPPORTUNITY RATIONALE: ${input.rationale}
CONTRARY EVIDENCE: ${JSON.stringify(input.contraryEvidence)}
PROVIDED EVIDENCE:
${JSON.stringify(input.evidenceRows.map((e) => ({ id: e.id, eventType: e.eventType, title: e.title, excerpt: e.excerpt })))}
PROVIDED CONTACTS:
${JSON.stringify(input.contactsRows)}
ROLE HYPOTHESES:
${JSON.stringify(input.roleHypothesesRows)}
BUYING COMMITTEE GAPS (Feature 04):
${JSON.stringify(input.committeeGaps ?? [])}
INCUMBENT SUPPLIERS (Feature 05 — never claim switch intent unless explicitly sourced):
${JSON.stringify(input.incumbents ?? [])}
PERMITTED ACCOUNT NOTES:
${JSON.stringify(input.permittedNotes ?? [])}
OFFER: ${input.offer.offering}
OFFER ITEMS: ${JSON.stringify(input.offer.offerItems)}
TARGET BUYER ROLES: ${JSON.stringify(input.offer.buyerRoles)}

Return ONLY valid JSON matching this exact structure (every field name must match):
{
  "whyNow": {
    "summary": "string",
    "contraryEvidence": ["string"],
    "claims": [{ "text": "string", "evidenceIds": ["ev_id"] }]
  },
  "whoToApproach": {
    "recommendedRole": "string",
    "rationale": "string",
    "contactId": "string or null",
    "contactName": "string or null",
    "missingRoles": [{ "role": "string", "verificationTask": "string" }],
    "claims": [{ "text": "string", "evidenceIds": ["ev_id"] }]
  },
  "whatToOffer": {
    "productName": "string",
    "likelyObjection": "string",
    "response": "string",
    "collateralCited": ["string"],
    "caseStudies": [],
    "claims": [{ "text": "string", "evidenceIds": ["ev_id"] }]
  },
  "conversation": {
    "opening": "string",
    "discoveryQuestions": ["q1", "q2", "q3"],
    "nextStep": "string",
    "budgetStatus": "unknown",
    "timingStatus": "unknown"
  },
  "plan30Day": [
    {
      "actionKey": "day_1",
      "day": 1,
      "title": "string",
      "ownerId": null,
      "dueAt": "${new Date(Date.now() + 86_400_000).toISOString()}",
      "objective": "string",
      "completionCondition": "string"
    },
    { "actionKey": "day_7", "day": 7, "title": "string", "ownerId": null, "dueAt": "${new Date(Date.now() + 7 * 86_400_000).toISOString()}", "objective": "string", "completionCondition": "string" },
    { "actionKey": "day_14", "day": 14, "title": "string", "ownerId": null, "dueAt": "${new Date(Date.now() + 14 * 86_400_000).toISOString()}", "objective": "string", "completionCondition": "string" },
    { "actionKey": "day_30", "day": 30, "title": "string", "ownerId": null, "dueAt": "${new Date(Date.now() + 30 * 86_400_000).toISOString()}", "objective": "string", "completionCondition": "string" }
  ]
}`;

  const outputSchema: Record<string, unknown> = {
    type: "object",
    required: ["whyNow", "whoToApproach", "whatToOffer", "conversation", "plan30Day"],
    properties: {
      whyNow: {
        type: "object",
        required: ["summary", "contraryEvidence", "claims"],
        properties: {
          summary: { type: "string" },
          contraryEvidence: { type: "array", items: { type: "string" } },
          claims: {
            type: "array",
            items: {
              type: "object",
              required: ["text", "evidenceIds"],
              properties: {
                text: { type: "string" },
                evidenceIds: { type: "array", items: { type: "string" } },
              },
            },
          },
        },
      },
      whoToApproach: {
        type: "object",
        required: ["recommendedRole", "rationale", "contactId", "contactName", "missingRoles", "claims"],
        properties: {
          recommendedRole: { type: "string" },
          rationale: { type: "string" },
          contactId: { type: ["string", "null"] },
          contactName: { type: ["string", "null"] },
          missingRoles: {
            type: "array",
            items: {
              type: "object",
              required: ["role", "verificationTask"],
              properties: {
                role: { type: "string" },
                verificationTask: { type: "string" },
              },
            },
          },
          claims: {
            type: "array",
            items: {
              type: "object",
              required: ["text", "evidenceIds"],
              properties: {
                text: { type: "string" },
                evidenceIds: { type: "array", items: { type: "string" } },
              },
            },
          },
        },
      },
      whatToOffer: {
        type: "object",
        required: ["productName", "likelyObjection", "response", "collateralCited", "caseStudies", "claims"],
        properties: {
          productName: { type: "string" },
          likelyObjection: { type: "string" },
          response: { type: "string" },
          collateralCited: { type: "array", items: { type: "string" } },
          caseStudies: { type: "array", items: { type: "string" } },
          claims: {
            type: "array",
            items: {
              type: "object",
              required: ["text", "evidenceIds"],
              properties: {
                text: { type: "string" },
                evidenceIds: { type: "array", items: { type: "string" } },
              },
            },
          },
        },
      },
      conversation: {
        type: "object",
        required: ["opening", "discoveryQuestions", "nextStep", "budgetStatus", "timingStatus"],
        properties: {
          opening: { type: "string" },
          discoveryQuestions: { type: "array", items: { type: "string" } },
          nextStep: { type: "string" },
          budgetStatus: { type: "string", enum: ["unknown", "sourced"] },
          timingStatus: { type: "string", enum: ["unknown", "sourced"] },
        },
      },
      plan30Day: {
        type: "array",
        items: {
          type: "object",
          required: ["actionKey", "day", "title", "ownerId", "dueAt", "objective", "completionCondition"],
          properties: {
            actionKey: { type: "string" },
            day: { type: "number", enum: [1, 7, 14, 30] },
            title: { type: "string" },
            ownerId: { type: ["string", "null"] },
            dueAt: { type: "string" },
            objective: { type: "string" },
            completionCondition: { type: "string" },
          },
        },
      },
    },
  };

  try {
    const exa = new Exa(apiKey);
    const res = await exa.answer(question, {
      text: false,
      systemPrompt,
      outputSchema,
    });

    let rawObj: unknown = res.answer;
    if (typeof rawObj === "string") {
      const cleanedJson = rawObj
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/i, "");
      const firstBrace = cleanedJson.indexOf("{");
      const lastBrace = cleanedJson.lastIndexOf("}");
      const jsonSlice =
        firstBrace >= 0 && lastBrace > firstBrace ? cleanedJson.slice(firstBrace, lastBrace + 1) : cleanedJson;
      rawObj = JSON.parse(jsonSlice);
    }

    const parsed = planSectionsSchema.safeParse(rawObj);
    if (!parsed.success) {
      console.warn("[strategist] Exa JSON validation failed:", parsed.error.issues.slice(0, 3));
      return { sections: input.fallback, model: "deterministic-fallback" };
    }

    // Strip any hallucinated evidenceIds & contactIds from AI output so saved draft is strictly grounded
    const allowedEvIds = new Set(input.evidenceRows.map((e) => e.id));
    const allowedContactIds = new Set(input.contactsRows.map((c) => c.id));
    const cleanClaims = (claims: PlanClaim[]) =>
      claims.map((c) => ({
        ...c,
        evidenceIds: c.evidenceIds.filter((id) => allowedEvIds.has(id)),
      }));

    const data = parsed.data;
    const validContact =
      data.whoToApproach.contactId && allowedContactIds.has(data.whoToApproach.contactId)
        ? input.contactsRows.find((c) => c.id === data.whoToApproach.contactId)!
        : null;

    const cleaned: OpportunityPlanSections = {
      whyNow: {
        ...data.whyNow,
        claims: cleanClaims(data.whyNow.claims),
      },
      whoToApproach: {
        ...data.whoToApproach,
        contactId: validContact?.id ?? null,
        contactName: validContact?.name ?? null,
        claims: cleanClaims(data.whoToApproach.claims),
      },
      whatToOffer: {
        ...data.whatToOffer,
        claims: cleanClaims(data.whatToOffer.claims),
      },
      conversation: data.conversation,
      plan30Day: data.plan30Day.map((a, idx) => ({
        ...a,
        ownerId: a.ownerId ?? input.fallback.plan30Day[idx]?.ownerId ?? null,
      })),
    };

    return { sections: cleaned, model: "exa-answer" };
  } catch (err) {
    console.warn("[strategist] Exa answer failed:", err instanceof Error ? err.message : err);
    return { sections: input.fallback, model: "deterministic-fallback" };
  }
}

async function loadOpportunityContext(workspaceId: string, opportunityId: string) {
  const db = getDb();
  const [opp] = await db
    .select()
    .from(predictiveOpportunities)
    .where(and(eq(predictiveOpportunities.id, opportunityId), eq(predictiveOpportunities.workspaceId, workspaceId)))
    .limit(1);
  if (!opp) throw notFound("Opportunity not found");

  const [acc] = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.id, opp.accountId), isNull(accounts.deletedAt)))
    .limit(1);
  if (!acc) throw notFound("Account not found");

  const linkedEvRows = await db
    .select({
      id: evidence.id,
      excerpt: evidence.excerpt,
      title: sources.title,
      url: sources.canonicalUrl,
      eventType: evidence.eventType,
      status: evidence.status,
      stale: evidence.stale,
      revokedAt: sources.revokedAt,
    })
    .from(predictiveOpportunityEvidence)
    .innerJoin(evidence, eq(predictiveOpportunityEvidence.evidenceId, evidence.id))
    .innerJoin(sources, eq(evidence.sourceId, sources.id))
    .where(eq(predictiveOpportunityEvidence.predictiveOpportunityId, opp.id));

  // Also include other active non-revoked evidence on the account
  const accEvRows = await db
    .select({
      id: evidence.id,
      excerpt: evidence.excerpt,
      title: sources.title,
      url: sources.canonicalUrl,
      eventType: evidence.eventType,
      status: evidence.status,
      stale: evidence.stale,
      revokedAt: sources.revokedAt,
    })
    .from(evidence)
    .innerJoin(sources, eq(evidence.sourceId, sources.id))
    .where(eq(evidence.accountId, opp.accountId))
    .orderBy(desc(evidence.createdAt))
    .limit(30);

  const byId = new Map<string, (typeof linkedEvRows)[number]>();
  for (const r of [...linkedEvRows, ...accEvRows]) {
    if (!byId.has(r.id)) byId.set(r.id, r);
  }
  const allEvidence = Array.from(byId.values());
  const activeEvidence = allEvidence.filter((e) => e.status === "active" && e.stale === 0 && e.revokedAt === null);

  const rawContactsRows = await db
    .select({ id: contacts.id, name: contacts.name, title: contacts.title, email: contacts.email })
    .from(contacts)
    .where(eq(contacts.accountId, opp.accountId))
    .limit(20);

  const suppressionRows = await db
    .select({ addressOrDomain: suppressions.addressOrDomain, expiresAt: suppressions.expiresAt })
    .from(suppressions)
    .where(eq(suppressions.workspaceId, workspaceId));

  const { allowed: contactsRows } = filterSuppressedContacts(rawContactsRows, suppressionRows);

  const roleHypothesesRows = await db
    .select({ roleTitle: roleHypotheses.roleTitle, rationale: roleHypotheses.rationale })
    .from(roleHypotheses)
    .where(eq(roleHypotheses.accountId, opp.accountId))
    .limit(10);

  // Feature 04: Buying committee roles & members for this opportunity
  const committeeRoleRows = await db
    .select({
      roleKey: committeeRoles.roleKey,
      label: committeeRoles.roleLabel,
      status: committeeRoles.status,
      gapReason: committeeRoles.gapReason,
      updatedAt: committeeRoles.updatedAt,
    })
    .from(committeeRoles)
    .where(eq(committeeRoles.opportunityId, opp.id));

  const committeeMemberRows = await db
    .select({
      id: committeeMembers.id,
      contactId: committeeMembers.contactId,
      personName: committeeMembers.personName,
      roleKey: committeeMembers.roleKey,
      status: committeeMembers.status,
      updatedAt: committeeMembers.updatedAt,
    })
    .from(committeeMembers)
    .where(eq(committeeMembers.opportunityId, opp.id));

  const committeeFingerprint = [
    ...committeeRoleRows.map((r) => `${r.roleKey}:${r.status}`).sort(),
    ...committeeMemberRows
      .filter((m) => m.status !== "archived")
      .map((m) => `${m.id}:${m.roleKey}:${m.status}`)
      .sort(),
  ].join("|");

  // Feature 05: Incumbent supplier records (non-rejected) for this account
  const incumbentRows = await db
    .select({
      id: supplierRecords.id,
      competitorName: competitors.name,
      product: supplierRecords.product,
      status: supplierRecords.status,
      dateType: supplierRecords.dateType,
      effectiveDate: supplierRecords.effectiveDate,
      dateConfidence: supplierRecords.dateConfidence,
      updatedAt: supplierRecords.updatedAt,
    })
    .from(supplierRecords)
    .innerJoin(competitors, eq(supplierRecords.competitorId, competitors.id))
    .where(and(eq(supplierRecords.workspaceId, workspaceId), eq(supplierRecords.accountId, opp.accountId)));

  const activeIncumbents = incumbentRows.filter((r) => r.status !== "rejected");
  const supplierFingerprint = activeIncumbents
    .map(
      (r) =>
        `${r.id}:${r.status}:${r.dateType ?? ""}:${r.effectiveDate?.toISOString() ?? ""}:${r.dateConfidence}`,
    )
    .sort()
    .join("|");

  // Permitted account summary & recent activity notes on the account
  const activityNotesRows = await db
    .select({ note: activities.note, kind: activities.kind, createdAt: activities.createdAt })
    .from(activities)
    .where(and(eq(activities.workspaceId, workspaceId), eq(activities.accountId, opp.accountId)))
    .orderBy(desc(activities.createdAt))
    .limit(5);

  const permittedNotes = [
    ...(acc.companySummary ? [acc.companySummary] : []),
    ...activityNotesRows
      .filter((a) => Boolean(a.note && a.note.trim()))
      .map((a) => `${a.kind} (${a.createdAt.toISOString().slice(0, 10)}): ${a.note!.trim()}`),
  ];

  const [offerRow] = await db
    .select()
    .from(offers)
    .where(eq(offers.workspaceId, workspaceId))
    .orderBy(desc(offers.version))
    .limit(1);

  let offerItems: Array<{ name: string; description?: string; proofPoints?: string[]; bestFor?: string }> = [];
  let buyerRoles: string[] = [];
  try {
    offerItems = JSON.parse(offerRow?.offerItemsJson ?? "[]");
  } catch {}
  try {
    buyerRoles = JSON.parse(offerRow?.buyerRolesJson ?? "[]");
  } catch {}

  return {
    opp,
    acc,
    allEvidence,
    activeEvidence,
    contactsRows,
    roleHypothesesRows,
    committeeRoleRows,
    committeeMemberRows,
    committeeFingerprint,
    incumbents: activeIncumbents,
    supplierFingerprint,
    permittedNotes,
    offer: {
      offering: offerRow?.offering ?? "",
      sellerCompany: offerRow?.sellerCompany ?? null,
      offerItems,
      buyerRoles,
      version: offerRow?.version ?? 1,
    },
  };
}

export async function estimateOpportunityPlan(workspaceId: string, opportunityId: string) {
  const ctx = await loadOpportunityContext(workspaceId, opportunityId);
  if (ctx.opp.stage !== "accepted") {
    throw conflict("Accept the opportunity before generating a 30-day sales plan.");
  }

  const missingResearchNotes: string[] = [];
  if (ctx.contactsRows.length === 0) {
    missingResearchNotes.push("No verified contacts yet — the plan will recommend target roles and a discovery task.");
  }
  if (ctx.activeEvidence.length === 0) {
    missingResearchNotes.push("Limited active evidence — you can still generate an editable first draft.");
  }

  return {
    opportunityId: ctx.opp.id,
    accountId: ctx.acc.id,
    accountName: ctx.acc.name,
    unitEstimate: 1,
    evidenceCount: ctx.activeEvidence.length,
    contactCount: ctx.contactsRows.length,
    missingResearchNotes,
  };
}

export async function getOpportunityPlan(workspaceId: string, opportunityId: string) {
  const ctx = await loadOpportunityContext(workspaceId, opportunityId);
  const db = getDb();

  const [plan] = await db
    .select()
    .from(opportunityPlans)
    .where(and(eq(opportunityPlans.opportunityId, opportunityId), eq(opportunityPlans.workspaceId, workspaceId)))
    .limit(1);

  if (!plan) {
    return {
      opportunity: {
        id: ctx.opp.id,
        accountId: ctx.acc.id,
        accountName: ctx.acc.name,
        stage: ctx.opp.stage,
        score: ctx.opp.score,
        ownerId: ctx.opp.ownerId,
        rationale: ctx.opp.rationale,
      },
      plan: null,
      currentRevision: null,
      revisions: [],
      staleReasons: [] as string[],
      staleSections: [] as PlanSectionKey[],
      evidenceList: ctx.activeEvidence.map((e) => ({
        id: e.id,
        title: e.title,
        url: e.url,
        excerpt: e.excerpt,
        eventType: e.eventType,
      })),
    };
  }

  const revisions = await db
    .select()
    .from(opportunityPlanRevisions)
    .where(eq(opportunityPlanRevisions.planId, plan.id))
    .orderBy(desc(opportunityPlanRevisions.revisionNumber));

  const currentRevision = revisions.find((r) => r.id === plan.currentRevisionId) ?? revisions[0] ?? null;

  const activeSet = new Set(ctx.activeEvidence.map((e) => e.id));
  const contactSet = new Set(ctx.contactsRows.map((c) => c.id));
  const citedIds = currentRevision ? collectCitedEvidenceIds(currentRevision.sectionsJson) : [];
  const staleReasons = computePlanStaleness({
    snapshot: plan.sourceSnapshotJson,
    citedEvidenceIds: citedIds,
    activeEvidenceIds: activeSet,
    currentContactIds: contactSet,
    currentOfferVersion: ctx.offer.version,
    currentCommitteeFingerprint: ctx.committeeFingerprint,
    currentSupplierFingerprint: ctx.supplierFingerprint,
  });

  const staleSections = currentRevision
    ? computeStaleSections({
        sections: currentRevision.sectionsJson,
        activeEvidenceIds: activeSet,
        staleReasons,
      })
    : ([] as PlanSectionKey[]);

  if (staleReasons.length > 0 && plan.status !== "stale") {
    await db
      .update(opportunityPlans)
      .set({ status: "stale", staleReasonsJson: staleReasons, updatedAt: new Date() })
      .where(eq(opportunityPlans.id, plan.id));
    plan.status = "stale";
    plan.staleReasonsJson = staleReasons;
  }

  return {
    opportunity: {
      id: ctx.opp.id,
      accountId: ctx.acc.id,
      accountName: ctx.acc.name,
      stage: ctx.opp.stage,
      score: ctx.opp.score,
      ownerId: ctx.opp.ownerId,
      rationale: ctx.opp.rationale,
    },
    plan,
    currentRevision,
    revisions,
    staleReasons,
    staleSections,
    evidenceList: ctx.activeEvidence.map((e) => ({
      id: e.id,
      title: e.title,
      url: e.url,
      excerpt: e.excerpt,
      eventType: e.eventType,
    })),
  };
}

export async function generateOpportunityPlan(
  workspaceId: string,
  opportunityId: string,
  actorId: string,
  input: { confirmCost: boolean; instruction?: string; preserveUserEdits?: boolean },
) {
  if (!input.confirmCost) {
    throw unprocessable("Cost confirmation (confirmCost: true) is required before generating a plan.");
  }

  const ctx = await loadOpportunityContext(workspaceId, opportunityId);
  if (ctx.opp.stage !== "accepted") {
    throw conflict("Accept the opportunity before generating a 30-day sales plan.");
  }

  await reserveResearchBudget(ctx.opp.tenantId, 1);

  try {
    const fallback = buildDeterministicPlanSections({
      accountName: ctx.acc.name,
      rationale: ctx.opp.rationale,
      contraryEvidence: ctx.opp.contraryEvidenceJson ?? [],
      buyingWindow: ctx.opp.buyingWindow,
      evidenceRows: ctx.activeEvidence,
      contactsRows: ctx.contactsRows,
      roleHypothesesRows: ctx.roleHypothesesRows,
      committeeGaps: ctx.committeeRoleRows,
      committeeMembers: ctx.committeeMemberRows,
      incumbents: ctx.incumbents,
      offer: ctx.offer,
      ownerId: ctx.opp.ownerId ?? actorId,
    });

    const { sections, model } = await callExaForPlan({
      accountName: ctx.acc.name,
      rationale: ctx.opp.rationale,
      contraryEvidence: ctx.opp.contraryEvidenceJson ?? [],
      evidenceRows: ctx.activeEvidence,
      contactsRows: ctx.contactsRows,
      roleHypothesesRows: ctx.roleHypothesesRows,
      committeeGaps: ctx.committeeRoleRows,
      incumbents: ctx.incumbents,
      permittedNotes: ctx.permittedNotes,
      offer: ctx.offer,
      instruction: input.instruction,
      fallback,
    });

    const snapshot: PlanSourceSnapshot = {
      evidenceIds: ctx.activeEvidence.map((e) => e.id),
      contactIds: ctx.contactsRows.map((c) => c.id),
      offerVersion: ctx.offer.version,
      committeeFingerprint: ctx.committeeFingerprint,
      supplierFingerprint: ctx.supplierFingerprint,
      capturedAt: new Date().toISOString(),
    };

    const db = getDb();
    const [existing] = await db
      .select()
      .from(opportunityPlans)
      .where(eq(opportunityPlans.opportunityId, oppId(ctx.opp.id)))
      .limit(1);

    const now = new Date();
    const planId = existing?.id ?? newId("pln");
    const revId = newId("prv");
    let nextRevNum = 1;

    if (existing) {
      const prevRevs = await db
        .select({
          id: opportunityPlanRevisions.id,
          revisionNumber: opportunityPlanRevisions.revisionNumber,
          userEdited: opportunityPlanRevisions.userEdited,
          sectionsJson: opportunityPlanRevisions.sectionsJson,
        })
        .from(opportunityPlanRevisions)
        .where(eq(opportunityPlanRevisions.planId, existing.id))
        .orderBy(desc(opportunityPlanRevisions.revisionNumber))
        .limit(5);
      nextRevNum = (prevRevs[0]?.revisionNumber ?? 0) + 1;

      // Preserve user edits across sections on the active revision if requested (§03.2)
      const currentRev = prevRevs.find((r) => r.id === existing.currentRevisionId) ?? prevRevs[0];
      if (input.preserveUserEdits && currentRev?.userEdited) {
        const prevSec = currentRev.sectionsJson;
        const activeEvIds = new Set(ctx.activeEvidence.map((e) => e.id));
        const filterActiveClaims = (claims: PlanClaim[], fallbackClaims: PlanClaim[]) => {
          const valid = claims
            .map((c) => ({ ...c, evidenceIds: c.evidenceIds.filter((id) => activeEvIds.has(id)) }))
            .filter((c) => c.evidenceIds.length > 0 || c.text.trim().length > 0);
          return valid.length > 0 ? valid : fallbackClaims;
        };
        sections.whyNow = {
          ...sections.whyNow,
          summary: prevSec.whyNow.summary,
          claims: filterActiveClaims(prevSec.whyNow.claims, sections.whyNow.claims),
        };
        sections.whoToApproach = {
          ...sections.whoToApproach,
          recommendedRole: prevSec.whoToApproach.recommendedRole,
          rationale: prevSec.whoToApproach.rationale,
          contactId: prevSec.whoToApproach.contactId,
          contactName: prevSec.whoToApproach.contactName,
          claims: filterActiveClaims(prevSec.whoToApproach.claims, sections.whoToApproach.claims),
        };
        sections.whatToOffer = {
          ...sections.whatToOffer,
          productName: prevSec.whatToOffer.productName,
          likelyObjection: prevSec.whatToOffer.likelyObjection,
          response: prevSec.whatToOffer.response,
          collateralCited: prevSec.whatToOffer.collateralCited,
          caseStudies: prevSec.whatToOffer.caseStudies,
          claims: filterActiveClaims(prevSec.whatToOffer.claims, sections.whatToOffer.claims),
        };
        sections.conversation = prevSec.conversation;
        sections.plan30Day = prevSec.plan30Day;
      }
    } else {
      await db.insert(opportunityPlans).values({
        id: planId,
        tenantId: ctx.opp.tenantId,
        workspaceId,
        opportunityId: ctx.opp.id,
        accountId: ctx.acc.id,
        status: "draft",
        currentRevisionId: revId,
        version: 1,
        staleReasonsJson: [],
        sourceSnapshotJson: snapshot,
        createdBy: actorId,
        createdAt: now,
        updatedAt: now,
      });
    }

    const actualUnitCost = model === "exa-answer" ? 1 : 0;

    await db.insert(opportunityPlanRevisions).values({
      id: revId,
      planId,
      revisionNumber: nextRevNum,
      model,
      promptVersion: PROMPT_VERSION,
      unitCost: actualUnitCost,
      sectionsJson: sections,
      userEdited: false,
      createdBy: actorId,
      createdAt: now,
    });

    if (existing) {
      await db
        .update(opportunityPlans)
        .set({
          status: "draft",
          currentRevisionId: revId,
          version: existing.version + 1,
          staleReasonsJson: [],
          sourceSnapshotJson: snapshot,
          updatedAt: now,
        })
        .where(eq(opportunityPlans.id, planId));
    }

    await reconcileUsage(ctx.opp.tenantId, 1, actualUnitCost);
    return getOpportunityPlan(workspaceId, opportunityId);
  } catch (err) {
    await refundResearchBudget(ctx.opp.tenantId, 1).catch(() => undefined);
    throw err;
  }
}

function oppId(id: string) {
  return id;
}

export async function updateOpportunityPlan(
  workspaceId: string,
  planId: string,
  input: { expectedVersion: number; sections: OpportunityPlanSections },
  actorId: string,
) {
  const parsed = planSectionsSchema.safeParse(input.sections);
  if (!parsed.success) {
    throw unprocessable(
      parsed.error.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message)).join("; "),
    );
  }
  const validated = parsed.data;
  const db = getDb();
  const [plan] = await db
    .select()
    .from(opportunityPlans)
    .where(and(eq(opportunityPlans.id, planId), eq(opportunityPlans.workspaceId, workspaceId)))
    .limit(1);
  if (!plan) throw notFound("Plan not found");
  if (plan.version !== input.expectedVersion) {
    throw conflict("Plan has been modified in another session. Refresh before saving.");
  }

  const ctx = await loadOpportunityContext(workspaceId, plan.opportunityId);
  const activeSet = new Set(ctx.activeEvidence.map((e) => e.id));
  const check = validatePlanClaimEvidenceIds(validated, activeSet);
  if (!check.valid) {
    throw unprocessable(`Plan cites inaccessible or withdrawn evidence ID(s): ${check.invalidIds.join(", ")}`);
  }

  const prevRevs = await db
    .select({ revisionNumber: opportunityPlanRevisions.revisionNumber })
    .from(opportunityPlanRevisions)
    .where(eq(opportunityPlanRevisions.planId, plan.id))
    .orderBy(desc(opportunityPlanRevisions.revisionNumber))
    .limit(1);

  const now = new Date();
  const revId = newId("prv");
  await db.insert(opportunityPlanRevisions).values({
    id: revId,
    planId: plan.id,
    revisionNumber: (prevRevs[0]?.revisionNumber ?? 0) + 1,
    model: "manual-edit",
    promptVersion: PROMPT_VERSION,
    unitCost: 0,
    sectionsJson: validated,
    userEdited: true,
    createdBy: actorId,
    createdAt: now,
  });

  await db
    .update(opportunityPlans)
    .set({
      currentRevisionId: revId,
      version: plan.version + 1,
      updatedAt: now,
    })
    .where(eq(opportunityPlans.id, plan.id));

  return getOpportunityPlan(workspaceId, plan.opportunityId);
}

export async function approveOpportunityPlan(
  workspaceId: string,
  planId: string,
  input: { expectedVersion: number; selectedActionKeys: string[] },
  actorId: string,
) {
  const db = getDb();
  const [plan] = await db
    .select()
    .from(opportunityPlans)
    .where(and(eq(opportunityPlans.id, planId), eq(opportunityPlans.workspaceId, workspaceId)))
    .limit(1);
  if (!plan) throw notFound("Plan not found");
  if (plan.version !== input.expectedVersion && plan.status !== "approved") {
    throw conflict("Plan version is stale. Refresh before approving.");
  }

  const [rev] = await db
    .select()
    .from(opportunityPlanRevisions)
    .where(eq(opportunityPlanRevisions.id, plan.currentRevisionId ?? ""))
    .limit(1);
  if (!rev) throw notFound("Plan revision not found");

  const ctx = await loadOpportunityContext(workspaceId, plan.opportunityId);
  const activeSet = new Set(ctx.activeEvidence.map((e) => e.id));
  const evCheck = validatePlanClaimEvidenceIds(rev.sectionsJson, activeSet);
  if (!evCheck.valid) {
    throw conflict(`Cannot approve plan citing fabricated or withdrawn evidence: ${evCheck.invalidIds.join(", ")}`);
  }

  const selectedSet = new Set(input.selectedActionKeys);
  const now = new Date();
  const createdTaskIds: string[] = [];

  const updatedActions = await Promise.all(
    rev.sectionsJson.plan30Day.map(async (action) => {
      if (!selectedSet.has(action.actionKey)) return action;

      const idempotencyKey = `plan_action:${plan.id}:${action.actionKey}`;
      const candidateTaskId = newId("tsk");
      await db
        .insert(tasks)
        .values({
          id: candidateTaskId,
          tenantId: plan.tenantId,
          workspaceId,
          accountId: plan.accountId,
          type: action.day === 7 ? "email" : "follow_up",
          ownerUserId: action.ownerId || ctx.opp.ownerId || actorId,
          dueAt: new Date(action.dueAt),
          instruction: `${action.title} — ${action.objective} (Done when: ${action.completionCondition})`,
          status: "open",
          priority: action.day === 1 ? "high" : "normal",
          idempotencyKey,
          createdBy: actorId,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing({ target: [tasks.workspaceId, tasks.idempotencyKey] });

      const [taskRow] = await db
        .select({ id: tasks.id })
        .from(tasks)
        .where(and(eq(tasks.workspaceId, workspaceId), eq(tasks.idempotencyKey, idempotencyKey)))
        .limit(1);

      const finalTaskId = taskRow?.id ?? candidateTaskId;
      createdTaskIds.push(finalTaskId);
      return { ...action, approvedTaskId: finalTaskId };
    }),
  );

  await db
    .update(opportunityPlanRevisions)
    .set({ sectionsJson: { ...rev.sectionsJson, plan30Day: updatedActions } })
    .where(eq(opportunityPlanRevisions.id, rev.id));

  await db
    .update(opportunityPlans)
    .set({
      status: "approved",
      approvedBy: actorId,
      approvedAt: now,
      updatedAt: now,
    })
    .where(eq(opportunityPlans.id, plan.id));

  return {
    ok: true,
    planId: plan.id,
    createdTaskIds,
    plan: await getOpportunityPlan(workspaceId, plan.opportunityId),
  };
}

export async function openDraftFromOpportunityPlan(workspaceId: string, planId: string, actorId: string) {
  const db = getDb();
  const [plan] = await db
    .select()
    .from(opportunityPlans)
    .where(and(eq(opportunityPlans.id, planId), eq(opportunityPlans.workspaceId, workspaceId)))
    .limit(1);
  if (!plan) throw notFound("Plan not found");

  const [rev] = await db
    .select()
    .from(opportunityPlanRevisions)
    .where(eq(opportunityPlanRevisions.id, plan.currentRevisionId ?? ""))
    .limit(1);
  if (!rev) throw notFound("Plan revision not found");

  const sections = rev.sectionsJson;
  const citedIds = collectCitedEvidenceIds(sections);
  const draftId = newId("drf");
  const now = new Date();

  let safeContactId: string | null = sections.whoToApproach.contactId ?? null;
  if (safeContactId) {
    const [contactRow] = await db
      .select({ id: contacts.id, name: contacts.name, email: contacts.email })
      .from(contacts)
      .where(and(eq(contacts.id, safeContactId), eq(contacts.workspaceId, workspaceId)))
      .limit(1);
    if (!contactRow) {
      safeContactId = null;
    } else {
      const suppressionRows = await db
        .select({ addressOrDomain: suppressions.addressOrDomain, expiresAt: suppressions.expiresAt })
        .from(suppressions)
        .where(eq(suppressions.workspaceId, workspaceId));
      const { allowed } = filterSuppressedContacts([contactRow], suppressionRows);
      if (allowed.length === 0) {
        safeContactId = null;
      }
    }
  }

  await db.insert(drafts).values({
    id: draftId,
    tenantId: plan.tenantId,
    workspaceId,
    accountId: plan.accountId,
    contactId: safeContactId,
    channel: "email",
    subject: `Quick question on ${sections.whatToOffer.productName}`,
    body: `${sections.conversation.opening}\n\n${sections.conversation.nextStep}`,
    evidenceIdsJson: JSON.stringify(citedIds),
    hypothesesJson: JSON.stringify([]),
    authorUserId: actorId,
    createdAt: now,
    updatedAt: now,
  });

  return { ok: true, draftId };
}

/**
 * §04.1: Adds a discovery question from a Buying Committee gap into the opportunity's
 * active 30-day plan revision (if a plan already exists).
 */
export async function addDiscoveryQuestionToPlan(
  workspaceId: string,
  opportunityId: string,
  question: string,
  actorId: string,
) {
  const trimmed = question.trim();
  if (!trimmed) throw unprocessable("Discovery question cannot be empty.");

  const db = getDb();
  const [plan] = await db
    .select()
    .from(opportunityPlans)
    .where(and(eq(opportunityPlans.opportunityId, opportunityId), eq(opportunityPlans.workspaceId, workspaceId)))
    .limit(1);

  if (!plan || !plan.currentRevisionId) {
    return { ok: true, added: false, reason: "no_plan" as const };
  }

  const [rev] = await db
    .select()
    .from(opportunityPlanRevisions)
    .where(eq(opportunityPlanRevisions.id, plan.currentRevisionId))
    .limit(1);
  if (!rev) {
    return { ok: true, added: false, reason: "no_revision" as const };
  }

  const existingQuestions = rev.sectionsJson.conversation.discoveryQuestions;
  if (existingQuestions.some((q) => q.trim().toLowerCase() === trimmed.toLowerCase())) {
    return { ok: true, added: false, reason: "already_present" as const, planId: plan.id };
  }

  const updatedSections: OpportunityPlanSections = {
    ...rev.sectionsJson,
    conversation: {
      ...rev.sectionsJson.conversation,
      discoveryQuestions: [...existingQuestions.slice(0, 5), trimmed],
    },
  };

  const nextRevId = newId("prv");
  const nextRevNum = rev.revisionNumber + 1;
  const now = new Date();

  await db.insert(opportunityPlanRevisions).values({
    id: nextRevId,
    planId: plan.id,
    revisionNumber: nextRevNum,
    model: "committee-gap-question",
    promptVersion: PROMPT_VERSION,
    unitCost: 0,
    sectionsJson: updatedSections,
    userEdited: true,
    createdBy: actorId,
    createdAt: now,
  });

  await db
    .update(opportunityPlans)
    .set({
      currentRevisionId: nextRevId,
      version: sql`${opportunityPlans.version} + 1`,
      updatedAt: now,
    })
    .where(eq(opportunityPlans.id, plan.id));

  return { ok: true, added: true, planId: plan.id, revisionId: nextRevId };
}

/**
 * §03.2: Creates a manual editable plan draft when AI generation is unavailable or fails (0 unit cost).
 */
export async function createManualOpportunityPlan(
  workspaceId: string,
  opportunityId: string,
  actorId: string,
) {
  const ctx = await loadOpportunityContext(workspaceId, opportunityId);
  if (ctx.opp.stage !== "accepted") {
    throw conflict("Accept the opportunity before creating a 30-day sales plan.");
  }

  const db = getDb();
  const [existing] = await db
    .select()
    .from(opportunityPlans)
    .where(eq(opportunityPlans.opportunityId, ctx.opp.id))
    .limit(1);
  if (existing) {
    return getOpportunityPlan(workspaceId, opportunityId);
  }

  const sections = buildDeterministicPlanSections({
    accountName: ctx.acc.name,
    rationale: ctx.opp.rationale,
    contraryEvidence: ctx.opp.contraryEvidenceJson ?? [],
    buyingWindow: ctx.opp.buyingWindow,
    evidenceRows: ctx.activeEvidence,
    contactsRows: ctx.contactsRows,
    roleHypothesesRows: ctx.roleHypothesesRows,
    committeeGaps: ctx.committeeRoleRows,
    committeeMembers: ctx.committeeMemberRows,
    incumbents: ctx.incumbents,
    offer: ctx.offer,
    ownerId: ctx.opp.ownerId ?? actorId,
  });

  const snapshot: PlanSourceSnapshot = {
    evidenceIds: ctx.activeEvidence.map((e) => e.id),
    contactIds: ctx.contactsRows.map((c) => c.id),
    offerVersion: ctx.offer.version,
    committeeFingerprint: ctx.committeeFingerprint,
    supplierFingerprint: ctx.supplierFingerprint,
    capturedAt: new Date().toISOString(),
  };

  const now = new Date();
  const planId = newId("pln");
  const revId = newId("prv");

  await db.insert(opportunityPlans).values({
    id: planId,
    tenantId: ctx.opp.tenantId,
    workspaceId,
    opportunityId: ctx.opp.id,
    accountId: ctx.acc.id,
    status: "draft",
    currentRevisionId: revId,
    version: 1,
    staleReasonsJson: [],
    sourceSnapshotJson: snapshot,
    createdBy: actorId,
    createdAt: now,
    updatedAt: now,
  });

  await db.insert(opportunityPlanRevisions).values({
    id: revId,
    planId,
    revisionNumber: 1,
    model: "manual-editor",
    promptVersion: PROMPT_VERSION,
    unitCost: 0,
    sectionsJson: sections,
    userEdited: true,
    createdBy: actorId,
    createdAt: now,
  });

  return getOpportunityPlan(workspaceId, opportunityId);
}

/**
 * §03.2: Restores a prior revision (e.g. last approved plan) as the active draft revision.
 */
export async function restoreOpportunityPlanRevision(
  workspaceId: string,
  planId: string,
  revisionId: string,
  actorId: string,
) {
  const db = getDb();
  const [plan] = await db
    .select()
    .from(opportunityPlans)
    .where(and(eq(opportunityPlans.id, planId), eq(opportunityPlans.workspaceId, workspaceId)))
    .limit(1);
  if (!plan) throw notFound("Plan not found");

  const [targetRev] = await db
    .select()
    .from(opportunityPlanRevisions)
    .where(and(eq(opportunityPlanRevisions.id, revisionId), eq(opportunityPlanRevisions.planId, plan.id)))
    .limit(1);
  if (!targetRev) throw notFound("Revision not found");

  const prevRevs = await db
    .select({ revisionNumber: opportunityPlanRevisions.revisionNumber })
    .from(opportunityPlanRevisions)
    .where(eq(opportunityPlanRevisions.planId, plan.id))
    .orderBy(desc(opportunityPlanRevisions.revisionNumber))
    .limit(1);

  const now = new Date();
  const newRevId = newId("prv");
  await db.insert(opportunityPlanRevisions).values({
    id: newRevId,
    planId: plan.id,
    revisionNumber: (prevRevs[0]?.revisionNumber ?? 0) + 1,
    model: `restored-rev-${targetRev.revisionNumber}`,
    promptVersion: PROMPT_VERSION,
    unitCost: 0,
    sectionsJson: targetRev.sectionsJson,
    userEdited: true,
    createdBy: actorId,
    createdAt: now,
  });

  await db
    .update(opportunityPlans)
    .set({
      currentRevisionId: newRevId,
      version: plan.version + 1,
      updatedAt: now,
    })
    .where(eq(opportunityPlans.id, plan.id));

  return getOpportunityPlan(workspaceId, plan.opportunityId);
}
