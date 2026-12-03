/** Colors of the web app (frontend src/styles/tokens/colors.css). */
const INK = '#10231d';
const FOREST = '#1c3a2e';
const CANVAS = '#f2f3eb';
const MUTED = '#4f5a56';
const DIVIDER = '#e7e8e4';
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

export interface EmailContent {
  /** Shown in the inbox list next to the subject. */
  preview: string;
  heading: string;
  paragraphs: string[];
  action: { label: string; url: string };
  /** Small print under the button, such as the expiry. */
  notes: string[];
}

export const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** Table layout and inline styles, because many mail clients ignore everything else. */
export function renderHtml(content: EmailContent): string {
  const url = escapeHtml(content.action.url);
  const paragraphs = content.paragraphs
    .map((p) => `<p style="margin:0 0 16px;font-size:16px;line-height:24px;">${escapeHtml(p)}</p>`)
    .join('');
  const notes = content.notes
    .map(
      (n) =>
        `<p style="margin:0 0 8px;font-size:14px;line-height:20px;color:${MUTED};">${escapeHtml(n)}</p>`,
    )
    .join('');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escapeHtml(content.heading)}</title>
</head>
<body style="margin:0;padding:0;background:${CANVAS};color:${INK};font-family:${FONT};">
<div style="display:none;max-height:0;overflow:hidden;">${escapeHtml(content.preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${CANVAS};">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
<tr><td style="padding:0 8px 16px;font-size:20px;font-weight:700;color:${FOREST};">MediFlow</td></tr>
<tr><td style="background:#ffffff;border-radius:16px;padding:32px 24px;">
<h1 style="margin:0 0 16px;font-size:22px;line-height:30px;">${escapeHtml(content.heading)}</h1>
${paragraphs}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px;"><tr>
<td style="border-radius:999px;background:${FOREST};">
<a href="${url}" style="display:inline-block;padding:12px 24px;font-size:16px;font-weight:600;color:#ffffff;text-decoration:none;">${escapeHtml(content.action.label)}</a>
</td></tr></table>
${notes}
<p style="margin:16px 0 0;padding-top:16px;border-top:1px solid ${DIVIDER};font-size:13px;line-height:20px;color:${MUTED};word-break:break-all;">If the button does not work, copy this link into your browser:<br><a href="${url}" style="color:${FOREST};">${url}</a></p>
</td></tr>
<tr><td style="padding:16px 8px;font-size:12px;line-height:18px;color:${MUTED};">This is an automatic message from MediFlow. Never share this link: MediFlow staff will never ask for it.</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

export function renderText(content: EmailContent): string {
  return [
    'MediFlow',
    '',
    content.heading,
    '',
    ...content.paragraphs.flatMap((p) => [p, '']),
    `${content.action.label}: ${content.action.url}`,
    '',
    ...content.notes,
    '',
    '--',
    'This is an automatic message from MediFlow. Never share this link: MediFlow staff will never ask for it.',
  ].join('\n');
}
