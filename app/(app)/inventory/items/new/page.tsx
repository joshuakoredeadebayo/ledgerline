import { redirect } from "next/navigation";
import { can } from "@/lib/permissions";
import { loadInventoryContext } from "@/lib/inventory-data";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { ItemForm } from "@/components/inventory/item-form";

export default async function NewItemPage({ searchParams }: { searchParams: Promise<{ entity?: string }> }) {
  const sp = await searchParams;
  const ctx = await loadInventoryContext(sp.entity);
  if (!ctx || !can(ctx.membership.role, "inventory.manage")) redirect("/inventory");
  if (!ctx.entity) return <EmptyState title="Add an entity first" description="Stock belongs to an entity." />;
  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader back={{ href: "/inventory", label: "Inventory" }} title="New item" description="Add the item first, then record the stock you hold (or import it all from a spreadsheet)." />
      <ItemForm entities={ctx.entities} canDelete={false} initial={{ entityId: ctx.entity.id, sku: "", name: "", unit: "pcs", reorderPoint: "0", active: true }} />
    </div>
  );
}
