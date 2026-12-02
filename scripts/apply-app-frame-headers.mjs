#!/usr/bin/env node
/**
 * Apply the same anti-framing policy as apps/provenstorage/public/_headers to
 * fifolders.scionbase.ai (GitHub Pages origin). Cloudflare Pages already honors
 * _headers on cal.scionbase.ai. This script:
 *   1. Orange-clouds the fifolders CNAME so zone rules can run
 *   2. Upserts two HTTP response-header transform rules (app vs /wallet/)
 *
 * Requires CLOUDFLARE_API_TOKEN with Zone.DNS (Edit) and Zone.Transform Rules
 * (Edit) on scionbase.ai. Never prints the token.
 */
const ZONE_NAME = "scionbase.ai";
const HOST = "fifolders.scionbase.ai";
const RULE_PREFIX = "provenstorage-anti-framing";
const APP_CSP = "frame-ancestors 'self'; base-uri 'self'; object-src 'none'";
const WALLET_CSP = "base-uri 'self'; object-src 'none'; form-action 'none'";
const APP_EXPR =
  `(http.host eq "${HOST}" and not (http.request.uri.path eq "/wallet" or starts_with(http.request.uri.path, "/wallet/")))`;
const WALLET_EXPR =
  `(http.host eq "${HOST}" and (http.request.uri.path eq "/wallet" or starts_with(http.request.uri.path, "/wallet/")))`;

const token = process.env.CLOUDFLARE_API_TOKEN;
if (!token) {
  console.error("CLOUDFLARE_API_TOKEN is not set");
  process.exit(1);
}

async function cf(method, path, body) {
  const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  if (!json.success) {
    const err = (json.errors || []).map((e) => e.message).join("; ") || `HTTP ${res.status}`;
    throw new Error(err);
  }
  return json;
}

const zones = await cf("GET", `/zones?name=${encodeURIComponent(ZONE_NAME)}`);
const zone = zones.result?.[0];
if (!zone) throw new Error(`zone ${ZONE_NAME} not found`);
const zoneId = zone.id;

const recs = await cf("GET", `/zones/${zoneId}/dns_records?name=${encodeURIComponent(HOST)}&type=CNAME`);
const rec = recs.result?.[0];
if (!rec) throw new Error(`CNAME ${HOST} not found`);
if (rec.proxied !== true) {
  await cf("PATCH", `/zones/${zoneId}/dns_records/${rec.id}`, { proxied: true, type: "CNAME", name: rec.name, content: rec.content });
  console.log(`proxied ${HOST} through Cloudflare (origin unchanged)`);
} else {
  console.log(`${HOST} is already proxied`);
}

const phase = "http_response_headers_transform";
const entry = await cf("GET", `/zones/${zoneId}/rulesets/phases/${phase}/entrypoint`);
const rulesetId = entry.result?.id;
const existing = (entry.result?.rules || []).filter((r) => !String(r.description || "").startsWith(RULE_PREFIX));
const ours = [
  {
    action: "rewrite",
    description: `${RULE_PREFIX}: app pages`,
    expression: APP_EXPR,
    enabled: true,
    action_parameters: {
      headers: {
        "X-Frame-Options": { operation: "set", value: "SAMEORIGIN" },
        "Content-Security-Policy": { operation: "set", value: APP_CSP },
        "X-Content-Type-Options": { operation: "set", value: "nosniff" },
        "Referrer-Policy": { operation: "set", value: "strict-origin-when-cross-origin" },
      },
    },
  },
  {
    action: "rewrite",
    description: `${RULE_PREFIX}: limited wallet embed`,
    expression: WALLET_EXPR,
    enabled: true,
    action_parameters: {
      headers: {
        "Content-Security-Policy": { operation: "set", value: WALLET_CSP },
        "X-Content-Type-Options": { operation: "set", value: "nosniff" },
        "Referrer-Policy": { operation: "set", value: "strict-origin-when-cross-origin" },
      },
    },
  },
];
const rules = [...existing, ...ours];
if (!rulesetId) {
  await cf("POST", `/zones/${zoneId}/rulesets`, {
    name: "default",
    kind: "zone",
    phase,
    rules,
  });
} else {
  await cf("PUT", `/zones/${zoneId}/rulesets/${rulesetId}`, { rules });
}
console.log(`upserted ${ours.length} ${RULE_PREFIX} rules on ${HOST}`);
