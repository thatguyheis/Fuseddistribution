import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/worker.js";

const ORIGIN = "https://fuseddistribution.com";
const REQUEST_ID = "a0123456-1234-4123-8123-123456789abc";
const MESSAGE = "Website or invoice reference: INV-123\r\n\r\nUpdate the billing contact.";
const request = (fields = {}) => new Request(ORIGIN + "/api/lead", {
  method: "POST",
  headers: { Origin: ORIGIN, "Content-Type": "application/json" },
  body: JSON.stringify({
    name: "Synthetic User", email: "buyer@example.invalid", message: MESSAGE,
    requestId: REQUEST_ID, supportCategory: "billing", ...fields,
  }),
});
const fixture = {
  SUBMISSION_RATE_LIMITER: { getByName: () => ({ allow: async () => true }) },
  LEAD_FROM_EMAIL: "sender@example.invalid", LEAD_DESTINATION_EMAIL: "queue@example.invalid",
  RESEND_API_KEY: "synthetic-only",
};

afterEach(() => vi.unstubAllGlobals());

describe("Fused support intake", () => {
  it("routes a support request with a stable reference, even when the courtesy email fails", async () => {
    const fetch = vi.fn(async (_url, options) => new Response(null, {
      status: options.headers["Idempotency-Key"]?.includes("confirmation") ? 503 : 200,
    }));
    vi.stubGlobal("fetch", fetch);
    for (let retry = 0; retry < 2; retry++) {
      const response = await worker.fetch(request(), fixture);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true, reference: "FD-A01234561234" });
    }
    expect(fetch).toHaveBeenCalledTimes(4);
    const messages = fetch.mock.calls.map(([, opts]) => ({
      id: opts.headers["Idempotency-Key"], mail: JSON.parse(opts.body),
    }));
    expect(messages[0].id).toBe("support/internal/" + REQUEST_ID);
    expect(messages[0].mail.subject).toBe("Fused Support FD-A01234561234: Billing or cancellation");
    expect(messages[0].mail.text).toContain("INV-123\n\nUpdate");
    expect(messages[0].mail.reply_to).toBe("buyer@example.invalid");
    expect(messages[2]).toEqual(messages[0]);
    expect(messages[1].id).toBe("support/confirmation/" + REQUEST_ID);
  });

  it("does not acknowledge the request when internal delivery fails", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 503 }));
    vi.stubGlobal("fetch", fetch);
    expect((await worker.fetch(request(), fixture)).status).toBe(502);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("passes routing information and a stable request key to the configured webhook", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const response = await worker.fetch(request(), { ...fixture, LEAD_WEBHOOK_URL: "https://webhook.example.invalid/intake" });
    expect(response.status).toBe(200);
    expect(fetch.mock.calls[0][1].headers["Idempotency-Key"]).toBe("support/" + REQUEST_ID);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
      requestId: REQUEST_ID, supportCategory: "billing", reference: "FD-A01234561234",
    });
  });

  it("accepts multiline legacy leads and blocks unsafe controls or invalid support categories", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const legacy = await worker.fetch(request({ supportCategory: undefined, requestId: undefined }), fixture);
    expect(legacy.status).toBe(200);
    expect(await legacy.json()).toEqual({ ok: true });
    const cases = [{ name: "User\nInjected" }, { message: "Injected\0text" }, { supportCategory: "invalid" }, { requestId: "untrusted" }];
    for (const fields of cases) {
      expect((await worker.fetch(request(fields), fixture)).status).toBe(400);
    }
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

const previewRequest = (fields = {}) => request({
  supportCategory: undefined,
  previewIntent: "preview",
  plan: "foundation",
  entryPage: "pricing",
  message: "Current website: example.invalid\n\nWe need more estimate requests.",
  ...fields,
});

describe("Fused website and consultation intake", () => {
  it("includes the selected plan and entry page in a website preview email", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    for (let retry = 0; retry < 2; retry++) {
      const response = await worker.fetch(previewRequest(), fixture);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true, reference: "FD-A01234561234" });
    }
    expect(fetch).toHaveBeenCalledTimes(4);
    const [, internal] = fetch.mock.calls[0];
    const [, confirmation] = fetch.mock.calls[1];
    expect(internal.headers["Idempotency-Key"]).toBe("preview/internal/" + REQUEST_ID);
    expect(fetch.mock.calls[2][1].headers["Idempotency-Key"]).toBe(internal.headers["Idempotency-Key"]);
    const mail = JSON.parse(internal.body);
    expect(mail.subject).toBe("Website preview request FD-A01234561234");
    expect(mail.text).toContain("Plan interest: Foundation\nEntry page: Pricing");
    expect(mail.text).toContain("Current website: example.invalid\n\nWe need more estimate requests.");
    expect(confirmation.headers["Idempotency-Key"]).toBe("preview/confirmation/" + REQUEST_ID);
    expect(JSON.parse(confirmation.body).text).toContain("Your reference is FD-A01234561234.");
  });

  it("passes consultation intent to the lead webhook without subscribing the prospect", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const options = { previewIntent: "consultation", plan: "undecided", entryPage: "projects" };
    const response = await worker.fetch(previewRequest(options), {
      ...fixture, LEAD_WEBHOOK_URL: "https://webhook.example.invalid/intake",
    });
    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, delivery] = fetch.mock.calls[0];
    expect(url).toBe("https://webhook.example.invalid/intake");
    expect(delivery.headers["Idempotency-Key"]).toBe("preview/" + REQUEST_ID);
    expect(JSON.parse(delivery.body)).toMatchObject({ ...options, requestId: REQUEST_ID });
  });

  it("rejects unsupported plan, intent, or page values before delivery", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    for (const fields of [
      { plan: "invalid" },
      { previewIntent: "booked" },
      { entryPage: "https://example.invalid" },
      { requestId: "not-a-uuid" },
      { supportCategory: "billing" },
    ]) {
      expect((await worker.fetch(previewRequest(fields), fixture)).status).toBe(400);
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});
