import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getEnv, marketingSiteUrl, portalUrl } from "../config/env.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let cachedLogoBase64: string | null | undefined;

function getInlineLogoBase64(): string | null {
  if (cachedLogoBase64 !== undefined) return cachedLogoBase64;
  const candidates = [
    path.resolve(__dirname, "../../assets/logo-email.png"),
    path.resolve(process.cwd(), "assets/logo-email.png"),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        cachedLogoBase64 = fs.readFileSync(p).toString("base64");
        return cachedLogoBase64;
      }
    } catch {
      // ignore
    }
  }
  cachedLogoBase64 = null;
  return null;
}

export function isEmailConfigured() {
  return Boolean(getEnv().RESEND_API_KEY.trim());
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export type EmailAttachment = {
  filename: string;
  content: string; // base64-encoded file content
  contentType?: string;
  contentId?: string; // inline CID for <img src="cid:...">
};

/**
 * Sends one email through Resend (https://resend.com). Returns false instead of throwing, so a
 * mail outage never undoes the work that triggered it; callers record that it wasn't sent.
 * Without RESEND_API_KEY nothing is sent and only the recipient and subject are logged.
 */
export async function sendEmail(msg: {
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments?: EmailAttachment[];
}): Promise<boolean> {
  const env = getEnv();
  if (!isEmailConfigured()) {
    console.warn(`[email] RESEND_API_KEY not set; not sent to ${msg.to}: "${msg.subject}"`);
    return false;
  }
  try {
    const payload: Record<string, unknown> = {
      from: env.EMAIL_FROM,
      to: [msg.to],
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
    };
    if (msg.attachments?.length) {
      payload.attachments = msg.attachments.map((a) => ({
        filename: a.filename,
        content: a.content,
        ...(a.contentType ? { content_type: a.contentType } : {}),
        ...(a.contentId ? { content_id: a.contentId } : {}),
      }));
    }
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY.trim()}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      console.error(`[email] Resend rejected the email to ${msg.to} (HTTP ${res.status}): ${await res.text().catch(() => "")}`);
      return false;
    }
    return true;
  } catch (err) {
    console.error(`[email] Could not reach Resend for ${msg.to}:`, err instanceof Error ? err.message : err);
    return false;
  }
}

/** Login details for a new company admin: their email and a temporary password they must change at first login. */
export function loginDetailsEmail(input: { name: string; email: string; tempPassword: string; planName: string; companyName: string }) {
  const login = `${portalUrl()}/login`;
  const first = input.name.split(" ")[0] || input.name;
  const subject = "Your Insyder login details";
  const text = [
    `Hi ${first},`,
    "",
    `Thanks for choosing the Insyder ${input.planName} plan. Your workspace for ${input.companyName} is ready.`,
    "",
    `Log in: ${login}`,
    `Email: ${input.email}`,
    `Temporary password: ${input.tempPassword}`,
    "",
    "You'll be asked to choose your own password when you first log in.",
    "",
    "The Insyder team",
  ].join("\n");
  const html = `<!doctype html><html><body style="margin:0;background:#F5F2EA;font-family:Arial,Helvetica,sans-serif;color:#0D1B2A">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:14px;overflow:hidden">
<tr><td style="background:#0D1B2A;padding:22px 28px;color:#ffffff;font-size:22px;font-weight:700;letter-spacing:-0.5px">insyder</td></tr>
<tr><td style="padding:28px">
<p style="margin:0 0 14px;font-size:16px">Hi ${escapeHtml(first)},</p>
<p style="margin:0 0 20px;font-size:15px;line-height:1.55">Thanks for choosing the Insyder <b>${escapeHtml(input.planName)}</b> plan. Your workspace for <b>${escapeHtml(input.companyName)}</b> is ready.</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;background:#F5F2EA;border-radius:10px;margin:0 0 22px">
<tr><td style="padding:16px 18px;font-size:14px;line-height:1.8">
<span style="color:#5B6777">Email</span><br><b>${escapeHtml(input.email)}</b><br>
<span style="color:#5B6777">Temporary password</span><br><b style="font-family:Consolas,Menlo,monospace;font-size:16px;letter-spacing:0.5px">${escapeHtml(input.tempPassword)}</b>
</td></tr></table>
<a href="${login}" style="display:inline-block;background:#7FD3CB;color:#0D1B2A;text-decoration:none;font-weight:700;font-size:15px;padding:13px 24px;border-radius:999px">Log in to Insyder</a>
<p style="margin:22px 0 0;font-size:13px;line-height:1.55;color:#5B6777">You'll be asked to choose your own password when you first log in. If you didn't sign up for Insyder, you can ignore this email.</p>
</td></tr></table></td></tr></table></body></html>`;
  return { to: input.email, subject, text, html };
}

/** Email sent to a visitor when they submit the form for a free guide or signal. */
export function freeResourceDownloadEmail(input: {
  name: string;
  email: string;
  resourceTitle: string;
  resourceType: "guide" | "signal";
  downloadUrl: string;
  attachment?: EmailAttachment;
}) {
  const first = input.name.split(" ")[0] || input.name;
  const typeLabel = input.resourceType === "signal" ? "free signal" : "free guide";
  const ctaLabel = input.resourceType === "signal" ? "Download signal" : "Download guide";
  const siteUrl = marketingSiteUrl();
  const inlineLogo = getInlineLogoBase64();
  const logoSrc = inlineLogo ? "cid:insyder-logo" : `${siteUrl}/assets/logo-email.png`;
  const subject = `Your ${typeLabel}: ${input.resourceTitle}`;
  const hasAttachment = Boolean(input.attachment);
  const badgeLabel = input.resourceType === "signal" ? "FREE SIGNAL" : "FREE GUIDE";
  const safeBadgeLabel = escapeHtml(badgeLabel);
  const safeFileName = input.attachment?.filename ? escapeHtml(input.attachment.filename) : null;

  const text = [
    `Hi ${first},`,
    "",
    hasAttachment
      ? `Thanks for requesting "${input.resourceTitle}" from Insyder. Your copy (${input.attachment!.filename}) is attached to this email, or you can download it anytime below:`
      : `Thanks for requesting "${input.resourceTitle}" from Insyder. Download your copy below:`,
    "",
    input.downloadUrl,
    "",
    `Want to see how Insyder surfaces buying signals automatically? Visit ${siteUrl}`,
    "",
    "You received this email because you requested this resource on the Insyder website.",
    `Insyder — ${siteUrl}`,
  ].join("\n");

  const safeFirst = escapeHtml(first);
  const safeTypeLabel = escapeHtml(typeLabel);
  const safeTitle = escapeHtml(input.resourceTitle);
  const safeCta = escapeHtml(ctaLabel);
  const safeDownloadUrl = escapeHtml(input.downloadUrl);
  const safeSiteUrl = escapeHtml(siteUrl);
  const safeLogoUrl = escapeHtml(logoSrc);

  const html = `<!doctype html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <title>${escapeHtml(subject)}</title>
  <!--[if mso]>
  <noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript>
  <![endif]-->
</head>
<body style="margin:0;padding:0;background-color:#F4F1E8;font-family:Arial,Helvetica,sans-serif;color:#0D1B2A;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F4F1E8" style="background-color:#F4F1E8;padding:32px 16px;">
    <tr>
      <td align="center" valign="top">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#FFFFFF" style="max-width:540px;width:100%;background-color:#FFFFFF;border-radius:14px;overflow:hidden;">
          <tr>
            <td bgcolor="#0D1B2A" style="background-color:#0D1B2A;padding:22px 28px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="left" valign="middle">
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td valign="middle" style="padding-right:10px;">
                          <img src="${safeLogoUrl}" width="28" height="28" alt="Insyder" style="display:block;border:0;outline:none;text-decoration:none;color:#FFFFFF;font-size:11px;" />
                        </td>
                        <td valign="middle" style="color:#FFFFFF;font-family:Arial,Helvetica,sans-serif;font-size:21px;font-weight:700;letter-spacing:-0.4px;line-height:28px;">
                          insyder
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td align="right" valign="middle">
                    <span style="display:inline-block;background-color:#162A40;color:#7FD3CB;font-family:Arial,Helvetica,sans-serif;font-size:11px;font-weight:700;letter-spacing:0.8px;padding:5px 10px;border-radius:999px;">${safeBadgeLabel}</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td bgcolor="#FFFFFF" style="background-color:#FFFFFF;padding:30px 28px 26px;">
              <p style="margin:0 0 12px;font-size:17px;font-weight:700;line-height:1.4;color:#0D1B2A;">Hi ${safeFirst},</p>
              <p style="margin:0 0 22px;font-size:15px;line-height:1.6;color:#2B3A4A;">
                ${
                  hasAttachment
                    ? `Thanks for requesting our ${safeTypeLabel}. Your copy is <strong>attached to this email</strong>, or you can download it anytime using the button below.`
                    : `Thanks for requesting our ${safeTypeLabel} from Insyder. Your copy is ready to download below.`
                }
              </p>

              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#FAF8F3" style="background-color:#FAF8F3;border:1px solid #E6E1D3;border-left:4px solid #7FD3CB;border-radius:10px;margin:0 0 24px;">
                <tr>
                  <td style="padding:16px 18px;">
                    <div style="font-size:11px;font-weight:700;letter-spacing:0.8px;color:#0E6B67;margin:0 0 6px;">${safeBadgeLabel}</div>
                    <div style="font-size:16px;font-weight:700;line-height:1.4;color:#0D1B2A;margin:0${safeFileName ? " 0 8px" : ""};">${safeTitle}</div>
                    ${
                      safeFileName
                        ? `<div style="font-size:12px;line-height:1.4;color:#5B6777;">Attached file: <strong style="color:#0D1B2A;">${safeFileName}</strong></div>`
                        : ""
                    }
                  </td>
                </tr>
              </table>

              <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;">
                <tr>
                  <td align="left">
                    <!--[if mso]>
                    <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${safeDownloadUrl}" style="height:44px;v-text-anchor:middle;width:196px;" arcsize="50%" stroke="f" fillcolor="#7FD3CB">
                      <w:anchorlock/>
                      <center style="color:#0D1B2A;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:bold;">${safeCta}</center>
                    </v:roundrect>
                    <![endif]-->
                    <!--[if !mso]><!-->
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td align="center" bgcolor="#7FD3CB" style="background-color:#7FD3CB;border-radius:999px;">
                          <a href="${safeDownloadUrl}" target="_blank" style="display:inline-block;padding:13px 26px;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:700;color:#0D1B2A;text-decoration:none;border-radius:999px;">${safeCta}</a>
                        </td>
                      </tr>
                    </table>
                    <!--<![endif]-->
                  </td>
                </tr>
              </table>

              <p style="margin:0 0 22px;font-size:12px;line-height:1.55;color:#5B6777;">
                If the button doesn't work, copy and paste this link into your browser:<br />
                <a href="${safeDownloadUrl}" style="color:#0E6B67;text-decoration:underline;word-break:break-all;">${safeDownloadUrl}</a>
              </p>

              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #ECE8DC;">
                <tr>
                  <td style="padding-top:16px;font-size:13px;line-height:1.55;color:#5B6777;">
                    Want to see how <strong style="color:#0D1B2A;">Insyder</strong> finds accounts showing live buying signals automatically?
                    <a href="${safeSiteUrl}" style="color:#0E6B67;font-weight:700;text-decoration:none;">Explore Insyder &rarr;</a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td bgcolor="#FAF8F3" style="background-color:#FAF8F3;padding:18px 28px;border-top:1px solid #E6E1D3;">
              <p style="margin:0 0 6px;font-size:12px;line-height:1.5;color:#5B6777;">
                <strong>Insyder</strong> &middot; <a href="${safeSiteUrl}" style="color:#0E6B67;text-decoration:none;">${safeSiteUrl}</a>
              </p>
              <p style="margin:0;font-size:11px;line-height:1.5;color:#6E7A8A;">
                You received this email because you requested this ${safeTypeLabel} on the Insyder website.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
  const allAttachments: EmailAttachment[] = [];
  if (inlineLogo) {
    allAttachments.push({
      filename: "logo-email.png",
      content: inlineLogo,
      contentType: "image/png",
      contentId: "insyder-logo",
    });
  }
  if (input.attachment) {
    allAttachments.push(input.attachment);
  }

  return {
    to: input.email,
    subject,
    text,
    html,
    ...(allAttachments.length ? { attachments: allAttachments } : {}),
  };
}
