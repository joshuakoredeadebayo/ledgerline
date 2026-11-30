import type { PayrollRules } from "@/lib/payroll";
import { NIGERIA_2026_RULES, parseRules } from "@/lib/payroll-defaults";

/** The payroll rules in force for each entity, falling back to the Nigerian starting rules where none are saved yet. */
export async function loadRulesByEntity(supabase: any, entityIds: string[]): Promise<Record<string, PayrollRules>> {
  const fallback = parseRules(NIGERIA_2026_RULES).rules!;
  const out: Record<string, PayrollRules> = {};
  for (const id of entityIds) out[id] = fallback;
  if (entityIds.length === 0) return out;
  const { data } = await supabase.from("payroll_settings").select("entity_id, rules").in("entity_id", entityIds);
  for (const row of (data ?? []) as { entity_id: string; rules: unknown }[]) {
    const parsed = parseRules(row.rules);
    if (parsed.rules) out[row.entity_id] = parsed.rules;
  }
  return out;
}
