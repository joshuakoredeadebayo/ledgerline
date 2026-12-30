import { createClient } from "@/lib/supabase/server";
import { getCurrentMembership } from "@/lib/actions/membership";

export interface InventoryContext {
  membership: NonNullable<Awaited<ReturnType<typeof getCurrentMembership>>>;
  supabase: any;
  entities: { id: string; name: string; currency: string }[];
  /** The entity chosen in the page's address (or the first one). */
  entity: { id: string; name: string; currency: string } | null;
}

/** Who is signed in, which entities they can use, and which one the page is showing. Null if not signed in. */
export async function loadInventoryContext(entityParam?: string): Promise<InventoryContext | null> {
  const membership = await getCurrentMembership();
  if (!membership) return null;
  const supabase = (await createClient()) as any;
  const { data } = await supabase.from("entities").select("id, name, currency").is("archived_at", null).order("name");
  const entities = (data ?? []) as { id: string; name: string; currency: string }[];
  return { membership, supabase, entities, entity: entities.find((e) => e.id === entityParam) ?? entities[0] ?? null };
}

export const todayIso = () => new Date().toISOString().slice(0, 10);
