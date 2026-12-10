const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const SUPPORT_TOPICS = Object.freeze({
  "site-outage": "Website outage",
  billing: "Billing or cancellation",
  "content-approval": "Content approval",
  "file-export": "Website or file export",
  reserve: "Fused Reserve",
  other: "Other support",
});

const PREVIEW_INTENTS = {
  preview: "Website preview",
  consultation: "Consultation",
};

const PREVIEW_PLANS = {
  undecided: "Still deciding",
  foundation: "Foundation",
  standard: "Standard",
  expansion: "Expansion",
};

const PREVIEW_ENTRY_PAGES = {
  "website-preview": "Direct preview form",
  "web-design": "Web Design",
  "local-seo": "Local SEO",
  pricing: "Pricing",
  projects: "Projects",
  "case-study": "Coins and Auctions case study",
  "reel-production": "Reel Production",
};

function requestReference(payload, RequestError) {
  if (typeof payload.requestId !== "string" || !REQUEST_ID.test(payload.requestId)) {
    throw new RequestError("We could not verify this request. Refresh the page and try again.");
  }
  const requestId = payload.requestId.toLowerCase();
  return {
    requestId,
    reference: "FD-" + requestId.replaceAll("-", "").slice(0, 12).toUpperCase(),
  };
}

function validChoice(choices, value) {
  return typeof value === "string" && Object.hasOwn(choices, value);
}

export function validateLeadRouting(payload, RequestError) {
  if (Object.hasOwn(payload, "previewIntent")) {
    const { previewIntent, plan, entryPage } = payload;
    if (Object.hasOwn(payload, "supportCategory") ||
        !validChoice(PREVIEW_INTENTS, previewIntent) ||
        !validChoice(PREVIEW_PLANS, plan) ||
        !validChoice(PREVIEW_ENTRY_PAGES, entryPage)) {
      throw new RequestError("The request options are invalid. Refresh the page and try again.");
    }
    return { previewIntent, plan, entryPage, ...requestReference(payload, RequestError) };
  }
  if (!Object.hasOwn(payload, "supportCategory")) return {};
  if (typeof payload.supportCategory !== "string" || !Object.hasOwn(SUPPORT_TOPICS, payload.supportCategory)) {
    throw new RequestError("Choose a valid support category.");
  }
  return { supportCategory: payload.supportCategory, ...requestReference(payload, RequestError) };
}

export function cleanLeadMessage(value, RequestError) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new RequestError("Message must be text.");
  const message = value.replace(/\r\n?/g, "\n").trim();
  if (message.length > 3000 || /[\u0000-\u0008\u000B-\u001F\u007F]/.test(message)) {
    throw new RequestError("Message is invalid.");
  }
  return message;
}

export async function sendLeadToWebhook(payload, env) {
  const headers = { "Content-Type": "application/json" };
  if (payload.requestId) {
    const channel = payload.previewIntent ? "preview" : "support";
    headers["Idempotency-Key"] = channel + "/" + payload.requestId;
  }
  const response = await fetch(env.LEAD_WEBHOOK_URL, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`Webhook delivery failed with status ${response.status}.`);
}

async function sendEmail(mail, env, key) {
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${env.RESEND_API_KEY}`,
  };
  if (key) headers["Idempotency-Key"] = key;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers,
    body: JSON.stringify({ from: env.LEAD_FROM_EMAIL, ...mail }),
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error(`Resend delivery failed with status ${response.status}.`);
}

export async function sendLeadWithResend(payload, env, ctx) {
  const category = SUPPORT_TOPICS[payload.supportCategory];
  const intent = PREVIEW_INTENTS[payload.previewIntent];
  const reference = payload.reference;
  let subject = `New Fused Distribution lead from ${payload.name}`;
  let confirmationSubject = "We received your request";
  let channel = "";
  const routing = [];
  if (category) {
    subject = `Fused Support ${reference}: ${category}`;
    confirmationSubject = `Fused Support received your request ${reference}`;
    channel = "support";
    routing.push(`Reference: ${reference}`, `Support category: ${category}`, "");
  }
  if (intent) {
    subject = `${intent} request ${reference}`;
    confirmationSubject = `Fused received your ${intent.toLowerCase()} request ${reference}`;
    channel = "preview";
    routing.push(
      `Reference: ${reference}`,
      `Request type: ${intent}`,
      `Plan interest: ${PREVIEW_PLANS[payload.plan]}`,
      `Entry page: ${PREVIEW_ENTRY_PAGES[payload.entryPage]}`,
      "",
    );
  }
  const lines = [
    ...routing,
    `Name: ${payload.name}`,
    `Company: ${payload.company || "Not provided"}`,
    `Email: ${payload.email}`,
    `Phone: ${payload.phone || "Not provided"}`,
    "",
    "Message:",
    payload.message,
  ];
  await sendEmail({
    to: [env.LEAD_DESTINATION_EMAIL],
    reply_to: payload.email,
    subject,
    text: lines.join("\n"),
  }, env, channel && channel + "/internal/" + payload.requestId);

  // A missing courtesy email must not turn a received request into a failed submission.
  const confirmation = sendEmail({
    to: [payload.email],
    subject: confirmationSubject,
    text: [
      `Hi ${payload.name},`,
      "",
      "We received your message and will follow up.",
      ...(reference ? [`Your ${category ? "support " : ""}reference is ${reference}.`] : []),
      "",
      "If you have anything to add, just reply to this email.",
      "",
      "Fused Distribution",
      "help@fuseddistribution.com",
    ].join("\n"),
  }, env, channel && channel + "/confirmation/" + payload.requestId)
    .catch(error => console.warn(JSON.stringify({ event: "lead_confirmation_failed", error: error.name })));
  if (ctx) ctx.waitUntil(confirmation);
  else await confirmation;
}
