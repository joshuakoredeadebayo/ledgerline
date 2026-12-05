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

/**
 * Saves a QuickBooks connection (new, or a re-connection of the same company). Done here, on the server, because the
 * database no longer lets a signed-in person's own session touch the token columns, and an "insert or update" needs
 * permission to read the columns it updates. `organizationId` must come from the caller's verified membership.
 */
export async function saveQuickBooksConnection(row: {
  organizationId: string;
  realmId: string;
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: string;
  companyName: string;
  createdBy: string;
  entityId?: string | null;
}): Promise<{ id: string | null; error?: string }> {
  const admin = createAdminClient() as any;
  const { data, error } = await admin
    .from("quickbooks_items")
    .upsert(
      {
        organization_id: row.organizationId,
        realm_id: row.realmId,
        access_token: row.accessToken,
        refresh_token: row.refreshToken,
        access_token_expires_at: row.accessTokenExpiresAt,
        company_name: row.companyName,
        status: "active",
        created_by: row.createdBy,
        // Only set when connecting for a specific entity; reconnecting a shared connection leaves it alone.
        ...(row.entityId ? { entity_id: row.entityId } : {}),
      },
      { onConflict: "organization_id,realm_id" }
    )
    .select("id")
    .single();
  return error ? { id: null, error: error.message } : { id: (data?.id as string) ?? null };
}

/** Saves a newly connected bank (the access token stays on the server). */
export async function saveBankConnection(row: {
  organizationId: string;
  itemId: string;
  accessToken: string;
  institutionName: string | null;
  createdBy: string;
}): Promise<{ id: string | null; error?: string }> {
  const admin = createAdminClient() as any;
  const { data, error } = await admin
    .from("plaid_items")
    .insert({ organization_id: row.organizationId, item_id: row.itemId, access_token: row.accessToken, institution_name: row.institutionName, created_by: row.createdBy })
    .select("id")
    .single();
  return error || !data ? { id: null, error: error?.message ?? "Could not save the bank connection." } : { id: data.id as string };
}
