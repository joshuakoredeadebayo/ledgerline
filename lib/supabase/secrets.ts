import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * The only place bank and QuickBooks access tokens are read.
 *
 * These tokens let anyone holding them pull a company's financial data, so they are kept out of reach of ordinary
 * signed-in sessions: the database refuses to show those columns to a user's own session (see
 * supabase/migrations/0024_lock_token_columns.sql), and this server-only code reads them with the service client
 * instead. Every read here is pinned to the caller's organization, which callers take from their verified membership.
 */

export async function getPlaidAccessToken(itemId: string, organizationId: string): Promise<string | null> {
  const admin = createAdminClient() as any;
  const { data } = await admin.from("plaid_items").select("access_token").eq("id", itemId).eq("organization_id", organizationId).maybeSingle();
  return (data?.access_token as string | undefined) ?? null;
}

export interface QuickBooksTokens {
  access_token: string;
  refresh_token: string;
  access_token_expires_at: string;
}

export async function getQuickBooksTokens(itemId: string, organizationId: string): Promise<QuickBooksTokens | null> {
  const admin = createAdminClient() as any;
  const { data } = await admin
    .from("quickbooks_items")
    .select("access_token, refresh_token, access_token_expires_at")
    .eq("id", itemId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  return (data as QuickBooksTokens | null) ?? null;
}
