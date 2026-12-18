import { connection } from "next/server";
import { getAppMode } from "@/lib/config/server";
import { jsonOk } from "@/server/http";

export async function GET() {
  await connection();
  return jsonOk({
    status: "ok",
    app: "FlipKit",
    version: "0.1.0",
    mode: getAppMode(),
    timestamp: new Date().toISOString(),
  });
}
