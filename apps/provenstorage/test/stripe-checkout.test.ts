import { describe, expect, it } from "vitest";
import { createCheckoutSession } from "../sponsor/stripe.js";

describe("createCheckoutSession payment methods", () => {
  it("omits a card-only payment method restriction and enables Link phone collection", async () => {
    let body = "";
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      body = String(init?.body ?? "");
      return new Response(JSON.stringify({ id: "cs_test_methods", url: "https://checkout.stripe.com/c/pay/cs_test_methods", livemode: false }), { status: 200 });
    }) as typeof fetch;
    const session = await createCheckoutSession("sk_test_x", {
      lineItems: [
        { name: "Storage credits", cents: 500 },
        { name: "Account setup", cents: 150 },
      ],
      successUrl: "https://cal.scionbase.ai/?checkout=success",
      cancelUrl: "https://cal.scionbase.ai/?checkout=cancel",
      metadata: { network: "calibration", identity: "0xabc" },
      clientReferenceId: "ref-1",
    }, fetchImpl);
    expect(session).toEqual({ id: "cs_test_methods", url: "https://checkout.stripe.com/c/pay/cs_test_methods", livemode: false });
    expect(body).toContain("mode=payment");
    expect(body).toContain("phone_number_collection%5Benabled%5D=true");
    expect(body).toContain("line_items%5B0%5D%5Bprice_data%5D%5Bunit_amount%5D=500");
    expect(body).toContain("line_items%5B1%5D%5Bprice_data%5D%5Bunit_amount%5D=150");
    expect(body).toContain("metadata%5Bnetwork%5D=calibration");
    expect(body).toContain("payment_intent_data%5Bmetadata%5D%5Bnetwork%5D=calibration");
    expect(body).not.toContain("payment_method_types");
    expect(body).not.toContain("allowed_payment_method_types");
  });

  it("embedded mode: ui_mode=embedded, redirects only if required (to the success URL), returns the client secret", async () => {
    let body = "";
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      body = String(init?.body ?? "");
      return new Response(JSON.stringify({ id: "cs_test_embed", url: null, client_secret: "cs_test_embed_secret_x", livemode: false }), { status: 200 });
    }) as typeof fetch;
    const session = await createCheckoutSession("sk_test_x", {
      lineItems: [{ name: "Storage credits", cents: 500 }],
      successUrl: "https://cal.scionbase.ai/?checkout=success",
      cancelUrl: "https://cal.scionbase.ai/?checkout=cancel",
      metadata: { network: "calibration" },
      clientReferenceId: "ref-2",
      embedded: true,
    }, fetchImpl);
    expect(session).toEqual({ id: "cs_test_embed", url: "", livemode: false, clientSecret: "cs_test_embed_secret_x" });
    expect(body).toContain("ui_mode=embedded_page");
    expect(body).toContain("redirect_on_completion=if_required");
    expect(body).toContain("return_url=");
    expect(body).not.toContain("success_url");
    expect(body).not.toContain("cancel_url");
    expect(body).toContain("phone_number_collection%5Benabled%5D=true");
  });

  it("embedded mode falls back to the pre-dahlia ui_mode name when the account's API version wants it", async () => {
    const bodies: string[] = [];
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      const form = String(init?.body ?? "");
      bodies.push(form);
      if (form.includes("ui_mode=embedded_page")) return new Response(JSON.stringify({ error: { message: "Invalid ui_mode: must be one of hosted, embedded, or custom" } }), { status: 400 });
      return new Response(JSON.stringify({ id: "cs_test_old", url: null, client_secret: "cs_test_old_secret", livemode: false }), { status: 200 });
    }) as typeof fetch;
    const session = await createCheckoutSession("sk_test_x", { lineItems: [{ name: "x", cents: 500 }], successUrl: "https://cal.scionbase.ai/?checkout=success", cancelUrl: "https://cal.scionbase.ai/?checkout=cancel", metadata: {}, clientReferenceId: "r", embedded: true }, fetchImpl);
    expect(session.clientSecret).toBe("cs_test_old_secret");
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toContain("ui_mode=embedded&");
  });
});
