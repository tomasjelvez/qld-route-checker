import { createCheckHandler } from "@/api/check-handler.ts";
import { getPool } from "@/db/pool.ts";
import { ValhallaProvider } from "@/routing/valhalla.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

let valhalla: ValhallaProvider | undefined;

export const POST = createCheckHandler({
  getPool,
  providers: {
    get valhalla() {
      const url = process.env.VALHALLA_URL;
      valhalla ??= new ValhallaProvider({ pool: getPool(), ...(url ? { url } : {}) });
      return valhalla;
    },
  },
});
