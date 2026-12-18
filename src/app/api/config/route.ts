import { connection } from "next/server";
import { getPublicConfig } from "@/lib/config/server";
import { jsonOk } from "@/server/http";

export async function GET() {
  // Read configuration per request so deployment-time env changes take effect without a rebuild.
  await connection();
  return jsonOk(getPublicConfig());
}
