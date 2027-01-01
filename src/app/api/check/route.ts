import { createCheckHandler } from "@/api/check-handler.ts";
import { getPool } from "@/db/pool.ts";
import { ValhallaProvider } from "@/routing/valhalla.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

let valhalla: ValhallaProvider | undefined;

const limit = Number(process.env.API_RATE_LIMIT_PER_MINUTE);

export const POST = createCheckHandler({
  getPool,
  ...(Number.isFinite(limit) && limit > 0 ? { rateLimitPerMinute: limit } : {}),
  providers: {
    get valhalla() {
      const url = process.env.VALHALLA_URL;
      valhalla ??= new ValhallaProvider({ pool: getPool(), ...(url ? { url } : {}) });
      return valhalla;
    },
  },
});
