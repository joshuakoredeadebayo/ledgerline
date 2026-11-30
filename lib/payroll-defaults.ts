import type { PayrollRules, TaxBand } from "@/lib/payroll";

/**
 * The rule set as people read and edit it: amounts in naira, rates in percent. `parseRules` turns it into the kobo and
 * basis points the calculation uses, and checks it makes sense.
 */
export interface RulesJson {
  bands: { upTo: number | null; ratePercent: number }[];
  pensionEmployeePercent: number;
  pensionEmployerPercent: number;
  nhfPercent: number;
  nsitfPercent: number;
  itfPercent: number;
  rentReliefPercent: number;
  rentReliefCap: number;
  minimumWageExemptMonthly: number;
}

/**
 * A starting point for Nigeria under the Nigeria Tax Act 2025 (in force from 1 January 2026): the first N800,000 of a
 * year's taxable income is untaxed, then 15%, 18%, 21%, 23% and 25%; rent relief of 20% of rent up to N500,000;
 * employees on the minimum wage (N70,000 a month) pay no income tax; pension at 8% employee and 10% employer.
 *
 * These are settings, not law written into the program: confirm them with a tax adviser and change them here when the
 * rules change. The housing fund starts switched off, because it does not apply to every private employer.
 * NSITF and ITF start at 1% each; check whether they apply to this employer.
 */
export const NIGERIA_2026_RULES: RulesJson = {
  bands: [
    { upTo: 800_000, ratePercent: 0 },
    { upTo: 3_000_000, ratePercent: 15 },
    { upTo: 12_000_000, ratePercent: 18 },
    { upTo: 25_000_000, ratePercent: 21 },
    { upTo: 50_000_000, ratePercent: 23 },
    { upTo: null, ratePercent: 25 },
  ],
  pensionEmployeePercent: 8,
  pensionEmployerPercent: 10,
  nhfPercent: 0,
  nsitfPercent: 1,
  itfPercent: 1,
  rentReliefPercent: 20,
  rentReliefCap: 500_000,
  minimumWageExemptMonthly: 70_000,
};

const kobo = (naira: number) => Math.round(naira * 100);
const bp = (percent: number) => Math.round(percent * 100);
const twoDecimals = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;

export function parseRules(json: unknown): { rules?: PayrollRules; problems: string[] } {
  const problems: string[] = [];
  const j = json as Partial<RulesJson> | null;
  if (!j || typeof j !== "object") return { problems: ["The payroll rules are missing."] };

  const num = (v: unknown, label: string, max: number, allowNull = false): number | null => {
    if (v === null && allowNull) return null;
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > max || !twoDecimals(v)) {
      problems.push(`${label} must be a number from 0 to ${max.toLocaleString()} with at most two decimal places.`);
      return 0;
    }
    return v;
  };

  const bands: TaxBand[] = [];
  const rawBands = Array.isArray(j.bands) ? j.bands : [];
  if (rawBands.length === 0) problems.push("Add at least one tax band.");
  let previous = 0;
  rawBands.forEach((b, i) => {
    const last = i === rawBands.length - 1;
    const upTo = num(b?.upTo ?? null, `Band ${i + 1} upper limit`, 1e13, true);
    const rate = num(b?.ratePercent, `Band ${i + 1} rate`, 100);
    if (last && upTo !== null) problems.push("The last tax band must have no upper limit.");
    if (!last && upTo === null) problems.push(`Band ${i + 1} needs an upper limit; only the last band is open-ended.`);
    if (upTo !== null && upTo <= previous) problems.push(`Band ${i + 1} must end above the band before it.`);
    if (upTo !== null) previous = upTo;
    bands.push({ upToCents: upTo === null ? null : kobo(upTo), rateBp: bp(rate ?? 0) });
  });

  const rules: PayrollRules = {
    bands,
    pensionEmployeeBp: bp(num(j.pensionEmployeePercent, "Employee pension rate", 100) ?? 0),
    pensionEmployerBp: bp(num(j.pensionEmployerPercent, "Employer pension rate", 100) ?? 0),
    nhfBp: bp(num(j.nhfPercent, "Housing fund rate", 100) ?? 0),
    nsitfBp: bp(num(j.nsitfPercent, "NSITF rate", 100) ?? 0),
    itfBp: bp(num(j.itfPercent, "ITF rate", 100) ?? 0),
    rentReliefBp: bp(num(j.rentReliefPercent, "Rent relief rate", 100) ?? 0),
    rentReliefCapCents: kobo(num(j.rentReliefCap, "Rent relief cap", 1e13) ?? 0),
    minimumWageExemptMonthlyCents: kobo(num(j.minimumWageExemptMonthly, "Minimum wage exemption", 1e13) ?? 0),
  };
  return problems.length > 0 ? { problems } : { rules, problems };
}
