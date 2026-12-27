import { Router } from "express";
import { getPool } from "../db.js";
import { ensureDeliveryState } from "../../chatwoot-dispatcher/index.js";

// Salud de la entrega Chatwoot -> AntonIA. Endpoint público: sólo totales, sin
// contenido, identificadores ni mensajes de error.
export const WINDOW_HOURS = 6;
const CACHE_MS = 60_000;

export function deliveryStatus({ delivered = 0, failed = 0 } = {}) {
  if (!failed) return "ok";
  return delivered ? "degraded" : "down";
}

export function createDeliveryHealthRouter({ pool, now = Date.now } = {}) {
  const router = Router();
  let cached = null;

  async function read() {
    if (cached && now() - cached.at < CACHE_MS) return cached.body;
    const db = pool || getPool();
    await ensureDeliveryState(db);
    const { rows: [row] } = await db.query(
      `SELECT count(*) FILTER (WHERE dispatch_state='delivered')::int AS delivered,
              count(*) FILTER (WHERE dispatch_state='needs_review')::int AS failed,
              max(dispatch_finished_at) FILTER (WHERE dispatch_state='delivered') AS last_delivered_at
         FROM chatwoot.raw_events
        WHERE event_type='message_created' AND received_at > now() - make_interval(hours => $1)`,
      [WINDOW_HOURS]
    );
    const body = { status: deliveryStatus(row), window_hours: WINDOW_HOURS, ...row };
    cached = { at: now(), body };
    return body;
  }

  // 503 cuando ningún mensaje llegó a AntonIA, para que un monitor externo avise.
  router.get("/", async (_req, res) => {
    try {
      const body = await read();
      res.status(body.status === "down" ? 503 : 200).json(body);
    } catch (err) {
      console.error("[chatwoot-webhook] delivery health:", err.message);
      res.status(503).json({ status: "unknown" });
    }
  });

  return router;
}
