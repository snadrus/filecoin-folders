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
});
