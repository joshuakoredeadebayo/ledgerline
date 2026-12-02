import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { cookies } from "next/headers";
import { hardenCookieOptions } from "@/lib/security/cookies";
import type { Database } from "@/types/database";

/**
 * Server-side Supabase client for use in Server Components, Server Actions,
 * and Route Handlers. Reads the user's session from cookies, so RLS policies
 * apply exactly as they would for that authenticated user — this is the
 * client you should reach for by default on the server.
 */
export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, hardenCookieOptions(options))
            );
          } catch {
            // Called from a Server Component — safe to ignore since
            // middleware refreshes the session on every request.
          }
        },
      },
    }
  );
}
