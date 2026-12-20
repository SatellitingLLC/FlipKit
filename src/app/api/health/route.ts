import { connection } from "next/server";
import { jsonOk } from "@/server/http";

export async function GET() {
  await connection();
  return jsonOk({
    status: "ok",
    app: "FlipKit",
    version: "0.2.0",
    timestamp: new Date().toISOString(),
  });
}
