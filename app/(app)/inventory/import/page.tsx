import { redirect } from "next/navigation";
import { can } from "@/lib/permissions";
import { loadInventoryContext } from "@/lib/inventory-data";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { InventoryTabs } from "@/components/inventory/inventory-tabs";
import { ImportForm } from "@/components/inventory/import-form";

export default async function ImportPage() {
  const ctx = await loadInventoryContext();
  if (!ctx) return null;
  if (!can(ctx.membership.role, "inventory.manage")) redirect("/inventory");
  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader title="Inventory" description="Bring in many items, or many stock movements, from a spreadsheet saved as CSV." />
      <InventoryTabs />
      {ctx.entities.length === 0 ? <EmptyState title="Add an entity first" description="Stock belongs to an entity." /> : <ImportForm entities={ctx.entities.map((e) => ({ id: e.id, name: e.name }))} />}
    </div>
  );
}
