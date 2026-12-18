import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "./config.mjs";
import { persist } from "./persist.mjs";

const FILE = path.join(config.data, "meta-purchases.json");

async function loadDelivered() {
  try { return JSON.parse(await fs.readFile(FILE, "utf8")); } catch { return { delivered: {} }; }
}

async function markDelivered(eventId) {
  const data = await loadDelivered();
  data.delivered ||= {};
  if (data.delivered[eventId]) return false;
  data.delivered[eventId] = Date.now();
  await fs.mkdir(path.dirname(FILE), { recursive: true });
  await fs.writeFile(FILE, JSON.stringify(data, null, 2), { mode: 0o600 });
  await fs.chmod(FILE, 0o600);
  await persist.saveDataFile("meta-purchases.json");
  return true;
}

function sha256(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return normalized ? crypto.createHash("sha256").update(normalized).digest("hex") : undefined;
}

export function metaEventId(kind, paymentIntentId) {
  return `${kind}_${sha256(paymentIntentId).slice(0, 24)}_${config.org || "cats-rescue"}`;
}

export async function sendMetaPurchase({ paymentIntentId, eventId, slug, amount, currency, sourceUrl, clientIp, userAgent, fbp, fbc, params = {} }) {
  const pixelId = process.env.META_PIXEL_ID || "1831168188120899";
  const accessToken = process.env.META_ACCESS_TOKEN || "";
  if (!pixelId || !accessToken) throw new Error("Meta CAPI is not configured.");
  if (!await markDelivered(eventId)) return { ok: true, deduplicated: true };

  const userData = {
    ...(clientIp ? { client_ip_address: clientIp } : {}),
    ...(userAgent ? { client_user_agent: userAgent } : {}),
    ...(fbp ? { fbp } : {}),
    ...(fbc ? { fbc } : {}),
  };

  const customData = {
    value: Number(amount || 0),
    currency: String(currency || "USD").toUpperCase(),
    content_name: "online payment 004",
    content_type: "product",
    content_ids: [slug || ""].filter(Boolean),
  };

  const body = {
    data: [{
      event_name: "Purchase",
      event_time: Math.floor(Date.now() / 1000),
      event_id: eventId,
      event_source_url: sourceUrl,
      action_source: "website",
      user_data: userData,
      custom_data: customData,
      ...(Object.keys(params).length ? { custom_data: { ...customData, ...params } } : {}),
    }],
  };

  const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(pixelId)}/events?access_token=${encodeURIComponent(accessToken)}`;
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    console.error("[meta-capi]", res.status, detail.slice(0, 300));
    throw new Error("Meta CAPI request failed.");
  }
  return { ok: true, deduplicated: false };
}

export function metaHashes(email, phone) {
  return { em: sha256(email), ph: sha256(phone) };
}
