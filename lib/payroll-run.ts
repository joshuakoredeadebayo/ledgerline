import { computePayroll, prorationFor, type PayItem, type PayrollResult, type PayrollRules } from "@/lib/payroll";

/** An employee record as stored (amounts in naira). */
export interface EmployeeRecord {
  id: string;
  full_name: string;
  employee_number: string | null;
  job_title: string | null;
  hire_date: string;
  termination_date: string | null;
  annual_rent: number | string;
  pay_items: StoredItem[];
}

export interface StoredItem {
  id: string;
  name: string;
  kind: "earning" | "deduction";
  amount: number;
  taxable?: boolean;
  pensionable?: boolean;
  basic?: boolean;
  reducesTax?: boolean;
}

/** A payroll line as stored (amounts in naira). */
export interface LineRecord {
  employee_id: string;
  employee_name: string;
  employee_number: string | null;
  job_title: string | null;
  gross: number;
  taxable_monthly: number;
  paye: number;
  pension_employee: number;
  pension_employer: number;
  nhf: number;
  nsitf: number;
  itf: number;
  other_deductions: number;
  net: number;
  employer_cost: number;
  proration_num: number;
  proration_den: number;
  adjustments: StoredItem[];
  breakdown: { earnings: { name: string; amount: number }[]; deductions: { name: string; amount: number }[] };
  warnings: string[];
}

const kobo = (naira: number | string) => Math.round(Number(naira) * 100);
const naira = (cents: number) => cents / 100;

export const toPayItem = (i: StoredItem): PayItem => ({
  id: i.id,
  name: i.name,
  kind: i.kind,
  amountCents: kobo(i.amount),
  taxable: i.taxable !== false,
  pensionable: !!i.pensionable,
  basic: !!i.basic,
  reducesTax: !!i.reducesTax,
});

export const resultToLine = (
  emp: Pick<EmployeeRecord, "id" | "full_name" | "employee_number" | "job_title">,
  result: PayrollResult,
  proration: { num: number; den: number },
  adjustments: StoredItem[]
): LineRecord => ({
  employee_id: emp.id,
  employee_name: emp.full_name,
  employee_number: emp.employee_number,
  job_title: emp.job_title,
  gross: naira(result.grossCents),
  taxable_monthly: naira(result.taxableMonthlyCents),
  paye: naira(result.payeCents),
  pension_employee: naira(result.pensionEmployeeCents),
  pension_employer: naira(result.pensionEmployerCents),
  nhf: naira(result.nhfCents),
  nsitf: naira(result.nsitfCents),
  itf: naira(result.itfCents),
  other_deductions: naira(result.otherDeductionsCents),
  net: naira(result.netCents),
  employer_cost: naira(result.employerCostCents),
  proration_num: proration.num,
  proration_den: proration.den,
  adjustments,
  breakdown: {
    earnings: result.earnings.map((e) => ({ name: e.name, amount: naira(e.amountCents) })),
    deductions: result.deductions.map((d) => ({ name: d.name, amount: naira(d.amountCents) })),
  },
  warnings: result.warnings,
});

/** One employee's line for a month, or null if they weren't employed in it. */
export function buildLine(emp: EmployeeRecord, rules: PayrollRules, monthStart: string, adjustments: StoredItem[] = []): LineRecord | null {
  const proration = prorationFor(emp.hire_date, emp.termination_date, monthStart);
  if (proration.num === 0) return null;
  const result = computePayroll(
    {
      items: (emp.pay_items ?? []).map(toPayItem),
      adjustments: adjustments.map(toPayItem),
      annualRentCents: kobo(emp.annual_rent ?? 0),
      proration: proration.num === proration.den ? undefined : proration,
    },
    rules
  );
  return resultToLine(emp, result, proration, adjustments);
}

/** Every employee's line for a month. Anyone not employed that month is left out and counted. */
export function buildRunLines(
  employees: EmployeeRecord[],
  rules: PayrollRules,
  monthStart: string,
  adjustmentsByEmployee: Map<string, StoredItem[]> = new Map()
): { lines: LineRecord[]; skipped: number } {
  const lines: LineRecord[] = [];
  let skipped = 0;
  for (const e of employees) {
    const line = buildLine(e, rules, monthStart, adjustmentsByEmployee.get(e.id) ?? []);
    if (line) lines.push(line);
    else skipped++;
  }
  return { lines, skipped };
}

/** Run totals from lines, in whole kobo. */
export function totalsFromLines(lines: LineRecord[]) {
  const t = { grossCents: 0, payeCents: 0, pensionEmployeeCents: 0, pensionEmployerCents: 0, nhfCents: 0, nsitfCents: 0, itfCents: 0, otherDeductionsCents: 0, netCents: 0, employerCostCents: 0 };
  for (const l of lines) {
    t.grossCents += kobo(l.gross);
    t.payeCents += kobo(l.paye);
    t.pensionEmployeeCents += kobo(l.pension_employee);
    t.pensionEmployerCents += kobo(l.pension_employer);
    t.nhfCents += kobo(l.nhf);
    t.nsitfCents += kobo(l.nsitf);
    t.itfCents += kobo(l.itf);
    t.otherDeductionsCents += kobo(l.other_deductions);
    t.netCents += kobo(l.net);
    t.employerCostCents += kobo(l.employer_cost);
  }
  return t;
}
