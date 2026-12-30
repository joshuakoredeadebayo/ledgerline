"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { importItems, importMovements, type ImportResult } from "@/lib/actions/inventory";
import { MAX_IMPORT_BYTES, parseItemsCsv, parseMovementsCsv, type RowProblem } from "@/lib/inventory-import";
import { formatQty } from "@/lib/inventory";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Mode = "items" | "movements";

const SAMPLES: Record<Mode, string> = {
  items: "SKU,Name,Unit,Reorder point,Opening quantity,Unit cost\nPEN-BLUE-01,Blue ballpoint pen,box,10,100,250.00\nPAPER-A4,A4 paper ream,ream,20,50,1800.50\n",
  movements: "SKU,Date,Type,Quantity,Unit cost,Reference\nPEN-BLUE-01,2026-12-01,Received,50,260.00,PO-1001\nPEN-BLUE-01,2026-12-03,Sold,30,,INV-2044\nPAPER-A4,2026-12-04,Damaged,2,,Water damage\n",
};

const HELP: Record<Mode, string> = {
  items: "One line per item. Needed: SKU and Name. Optional: Unit, Reorder point, Opening quantity and Unit cost (opening stock is only set for items that have no stock history yet). An item whose SKU already exists is updated.",
  movements: "One line per movement. Needed: SKU, Date, Type (received, sold/issued, adjustment in, adjustment out) and Quantity; Unit cost is needed for received stock. Each item is all-or-nothing.",
};

/** Choose a CSV, check it in the browser (so problems are found line by line before anything is saved), then import it. */
export function ImportForm({ entities }: { entities: { id: string; name: string }[] }) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("items");
  const [entityId, setEntityId] = useState(entities[0]?.id ?? "");
  const [text, setText] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [fileError, setFileError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [pending, startTransition] = useTransition();

  const parsed = text === null ? null : mode === "items" ? parseItemsCsv(text) : parseMovementsCsv(text);
  const problems: RowProblem[] = parsed?.problems ?? [];

  const choose = async (file: File | undefined) => {
    setResult(null);
    setFileError(null);
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) return setFileError("That file is larger than 5 MB. Split it into smaller files.");
    if (!/\.(csv|txt)$/i.test(file.name)) return setFileError("Choose a CSV file (in Excel: Save As, then CSV).");
    setFileName(file.name);
    setText(await file.text());
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([SAMPLES[mode]], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = mode === "items" ? "inventory-items-sample.csv" : "inventory-movements-sample.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div className="inline-flex rounded-full bg-ink-50 p-0.5 text-sm font-medium">
        {(["items", "movements"] as const).map((m) => (
          <button key={m} type="button" onClick={() => { setMode(m); setResult(null); }} aria-pressed={mode === m} className={cn("rounded-full px-4 py-1.5 transition-colors", mode === m ? "bg-white text-accent-700 shadow-sm" : "text-ink-500 hover:text-ink-800")}>
            {m === "items" ? "Items and opening stock" : "Stock movements"}
          </button>
        ))}
      </div>
      <p className="max-w-3xl text-sm text-ink-600">{HELP[mode]}</p>

      <div className="flex flex-wrap items-end gap-3">
        {entities.length > 1 && (
          <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
            Entity
            <select value={entityId} onChange={(e) => setEntityId(e.target.value)} className="h-10 rounded-lg border border-ink-200 bg-white px-3 text-sm">
              {entities.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          </label>
        )}
        <div>
          <input type="file" accept=".csv,.txt,text/csv" className="sr-only" id="inv-file" onChange={(e) => void choose(e.target.files?.[0])} />
          <label htmlFor="inv-file" className="inline-flex h-10 cursor-pointer items-center rounded-lg border border-ink-200 bg-white px-4 text-sm font-medium text-ink-800 hover:bg-ink-50">Choose a CSV file…</label>
        </div>
        <button type="button" onClick={download} className="text-sm font-medium text-accent-600 hover:text-accent-700">Download a sample file</button>
      </div>
      {fileName && <p className="text-sm text-ink-600">File: <span className="font-medium text-ink-900">{fileName}</span></p>}
      {fileError && <p role="alert" className="text-sm text-status-exception">{fileError}</p>}

      {parsed && (
        <section className="space-y-3 rounded-2xl border border-ink-100 bg-white p-5 shadow-subtle">
          <p className="text-sm text-ink-800">
            <span className="font-semibold">{parsed.rows.length.toLocaleString()}</span> line{parsed.rows.length === 1 ? "" : "s"} ready
            {problems.length > 0 && <>, <span className="font-semibold text-status-exception">{problems.length} with a problem</span></>}.
          </p>
          {problems.length > 0 && (
            <ul className="max-h-60 space-y-1 overflow-y-auto rounded-lg bg-status-exceptionBg px-4 py-3 text-sm text-status-exception">
              {problems.slice(0, 50).map((p) => <li key={`${p.row}-${p.message}`}>Line {p.row}: {p.message}</li>)}
              {problems.length > 50 && <li>…and {problems.length - 50} more.</li>}
            </ul>
          )}
          {parsed.rows.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-ink-100">
              <table className="w-full text-xs">
                <thead><tr className="bg-ink-50 text-left text-ink-500"><th className="px-3 py-2">Line</th><th className="px-3 py-2">SKU</th><th className="px-3 py-2">{mode === "items" ? "Name" : "Type / date"}</th><th className="px-3 py-2 text-right">Quantity</th></tr></thead>
                <tbody className="divide-y divide-ink-100">
                  {parsed.rows.slice(0, 8).map((r: any) => (
                    <tr key={r.row}><td className="px-3 py-1.5 text-ink-500">{r.row}</td><td className="px-3 py-1.5">{r.sku}</td><td className="px-3 py-1.5">{mode === "items" ? r.name : `${r.kind.replace("_", " ")} · ${r.date}`}</td><td className="px-3 py-1.5 text-right tabular-nums">{mode === "items" ? (r.openingQty ? formatQty(r.openingQty) : "—") : formatQty(r.qty)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex items-center gap-3">
            <Button
              loading={pending}
              disabled={problems.length > 0 || parsed.rows.length === 0 || !entityId}
              onClick={() =>
                startTransition(async () => {
                  setResult(null);
                  const res = await (mode === "items" ? importItems({ entityId, csv: text! }) : importMovements({ entityId, csv: text! }));
                  setResult(res);
                  if (!res.error || res.movements || res.created !== undefined) router.refresh();
                })
              }
            >
              Import {parsed.rows.length.toLocaleString()} line{parsed.rows.length === 1 ? "" : "s"}
            </Button>
            {problems.length > 0 && <span className="text-sm text-ink-500">Fix the lines above in your file, then choose it again.</span>}
          </div>
        </section>
      )}

      {result && (
        <section className={cn("rounded-2xl border p-5 text-sm", result.error ? "border-status-exception/20 bg-status-exceptionBg" : "border-status-matched/30 bg-status-matchedBg")}>
          {result.error && <p className="font-medium text-status-exception">{result.error}</p>}
          {!result.error && mode === "items" && (
            <p className="text-ink-800">Done: <b>{result.created}</b> item{result.created === 1 ? "" : "s"} added, <b>{result.updated}</b> updated, opening stock set for <b>{result.openings}</b>{result.skippedOpenings ? <>, and <b>{result.skippedOpenings}</b> skipped because they already have stock history</> : null}.</p>
          )}
          {!result.error && mode === "movements" && <p className="text-ink-800">Done: <b>{result.movements?.toLocaleString()}</b> movement{result.movements === 1 ? "" : "s"} saved across <b>{result.itemsChanged}</b> item{result.itemsChanged === 1 ? "" : "s"}.</p>}
          {result.problems && <ul className="mt-2 space-y-1 text-status-exception">{result.problems.map((p) => <li key={`${p.row}-${p.message}`}>Line {p.row}: {p.message}</li>)}</ul>}
        </section>
      )}
    </div>
  );
}
