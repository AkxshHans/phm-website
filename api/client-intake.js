// POST /api/client-intake  ·  "Let's Talk" contact form → phmconsulting.advisory@gmail.com
// Vercel serverless function (Node runtime). Same job as the old Netlify function,
// rewritten because this site now deploys on Vercel, which does not run Netlify functions.
//
// Set these in Vercel: Project → Settings → Environment Variables
//   RESEND_API_KEY  email provider API key (Resend)
//   FROM_EMAIL      authenticated sender, e.g. "PHM Website <enquiries@phmconsulting.ca>"
//   SITE_ORIGIN     https://phmconsulting.ca (comma-separate extra origins, e.g. the staging URL)

const RECIPIENT = "phmconsulting.advisory@gmail.com"; // fixed: visitors cannot change it
const MIN_FILL_MS = 3000; // spam: humans take longer than 3 seconds
const BUDGET_OPTIONS = ["Not sure yet", "Prefer to discuss"];

const FIELDS = [ // key, email label, max, required
  ["name", "Your name", 120, true],
  ["organization", "Organization", 180, false],
  ["email", "Email address", 254, true],
  ["phone", "Phone number", 50, false],
  ["service", "How can we help?", 150, true],
  ["challenge", "What's your biggest challenge?", 3000, false],
  ["budgetAmount", "Approximate budget (CAD)", 15, false],
  ["budgetOption", "Budget", 30, false],
];

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const oneLine = (s) => String(s).replace(/[\r\n]+/g, " ").trim();

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ ok: false });

  const allowed = (process.env.SITE_ORIGIN || "").split(",").map((s) => s.trim()).filter(Boolean);
  const origin = req.headers.origin;
  if (!origin || (allowed.length && !allowed.includes(origin))) return res.status(403).json({ ok: false });
  if (!(req.headers["content-type"] || "").includes("application/json")) return res.status(415).json({ ok: false });

  const d = req.body;
  if (!d || typeof d !== "object" || d.schemaVersion !== "2.0") return res.status(400).json({ ok: false });

  // Spam protection: hidden honeypot field and a minimum fill time
  if (typeof d.websiteConfirm === "string" && d.websiteConfirm.trim() !== "") return res.status(400).json({ ok: false });
  if (typeof d.elapsedMs !== "number" || d.elapsedMs < MIN_FILL_MS) return res.status(400).json({ ok: false });

  const c = {};
  for (const [k, , max, required] of FIELDS) {
    if (d[k] !== undefined && typeof d[k] !== "string") return res.status(400).json({ ok: false });
    const v = (d[k] || "").trim();
    if (required && !v) return res.status(400).json({ ok: false });
    if (v.length > max) return res.status(400).json({ ok: false });
    c[k] = v;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(c.email)) return res.status(400).json({ ok: false });
  if (!c.service || /[\u0000-\u001f<>]/.test(c.service)) return res.status(400).json({ ok: false });
  if (c.budgetOption && !BUDGET_OPTIONS.includes(c.budgetOption)) return res.status(400).json({ ok: false });
  if (c.budgetAmount && c.budgetOption) return res.status(400).json({ ok: false }); // mutually exclusive
  if (c.budgetAmount && !/^\$?\s?\d{1,3}(,?\d{3})*(\.\d{1,2})?$/.test(c.budgetAmount)) return res.status(400).json({ ok: false });

  const receivedAt = new Date().toISOString();
  const rows = FIELDS.filter(([k]) => c[k]).map(([k, label]) => [label, k === "budgetAmount" ? `CAD $${c[k].replace(/^\$\s?/, "")}` : c[k]]);
  rows.push(["Received", receivedAt]);
  const text = rows.map(([l, v]) => `${l}:\n${v}\n`).join("\n");
  const html = `<table cellpadding="8" style="font-family:Arial,sans-serif;border-collapse:collapse">${rows
    .map(([l, v]) => `<tr><td style="vertical-align:top;font-weight:bold;border-bottom:1px solid #ddd">${esc(l)}</td><td style="border-bottom:1px solid #ddd;white-space:pre-wrap">${esc(v)}</td></tr>`).join("")}</table>`;

  let sent = false;
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.FROM_EMAIL, to: [RECIPIENT], reply_to: oneLine(c.email),
        subject: oneLine(`New PHM enquiry — ${c.service}${c.organization ? " — " + c.organization : ""}`),
        text, html,
      }),
      signal: AbortSignal.timeout(15000),
    });
    sent = r.ok;
    if (!sent) console.error("contact form: Resend rejected the request", r.status, await r.text().catch(() => ""));
  } catch (e) {
    sent = false;
    console.error("contact form: email provider did not accept the enquiry", e);
  }
  if (!sent) return res.status(502).json({ ok: false });

  return res.status(200).json({ ok: true });
}
