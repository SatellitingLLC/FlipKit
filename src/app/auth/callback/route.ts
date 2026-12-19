import { NextResponse } from "next/server";
import { resolveSafeNextUrl } from "@/lib/auth/redirect";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");

  if (!code) {
    return NextResponse.redirect(new URL("/login?error=missing_code", url.origin));
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      return NextResponse.redirect(new URL("/login?error=auth", url.origin));
    }
    return NextResponse.redirect(
      resolveSafeNextUrl(url.searchParams.get("next"), url.origin),
    );
  } catch {
    return NextResponse.redirect(new URL("/login?error=config", url.origin));
  }
}
