import { connection } from "next/server";
import { jsonOk } from "@/server/http";
import { checkReadiness } from "@/server/readiness";

export async function GET() {
  await connection();
  const result = await checkReadiness();
  return jsonOk(result, { status: result.httpStatus });
}
