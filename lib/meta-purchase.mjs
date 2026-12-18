import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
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

async function removeDelivered(eventId) {
  const data = await loadDelivered();
  if (data.delivered) delete data.delivered[eventId];
  await fs.mkdir(path.dirname(FILE), { recursive: true });
  await fs.writeFile(FILE, JSON.stringify(data, null, 2), { mode: 0o600 });
  await fs.chmod(FILE, 0o600);
  await persist.saveDataFile("meta-purchases.json");
}

export function metaEventId(paymentIntentId) {
  const safe = String(paymentIntentId || "payment_confirmed").replace(/[^a-zA-Z0-9]/g, "").slice(-24);
  return `purchase_${safe}`;
}

export async function sendMetaPurchase({ paymentIntentId, slug, contentName, amount, currency, sourceUrl, clientIp, userAgent, fbp, fbc, params = {} }) {
  const pixelId = process.env.META_PIXEL_ID || "1831168188120899";
  const accessToken = process.env.META_ACCESS_TOKEN || "";
  if (!accessToken) throw new Error("Meta CAPI access token is not configured.");

  const eventId = metaEventId(paymentIntentId);
  if (!await markDelivered(eventId)) return { ok: true, deduplicated: true, eventId };

  const body = {
    data: [{
      event_name: "Purchase",
      event_time: Math.floor(Date.now() / 1000),
      event_id: eventId,
      event_source_url: sourceUrl,
      action_source: "website",
      user_data: {
        ...(clientIp ? { client_ip_address: clientIp } : {}),
        ...(userAgent ? { client_user_agent: userAgent } : {}),
        ...(fbp ? { fbp } : {}),
        ...(fbc ? { fbc } : {}),
      },
      custom_data: {
        ...params, // parâmetros da URL primeiro: nunca podem sobrescrever os valores confirmados abaixo
        value: Number(amount || 0),
        currency: String(currency || "USD").toUpperCase(),
        content_name: contentName || slug || "donation",
        content_ids: slug ? [slug] : [],
        content_type: "product",
      },
    }],
  };

  const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(pixelId)}/events?access_token=${encodeURIComponent(accessToken)}`;
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) {
    await removeDelivered(eventId);
    throw new Error("Meta CAPI request failed.");
  }
  return { ok: true, deduplicated: false, eventId };
}
