/**
 * Payroll arithmetic, with no database access so it can be tested on its own.
 *
 * All money is whole kobo (1/100 of a naira) and every percentage is in basis points (hundredths of a percent:
 * 8% is 800). Multiplications go through BigInt so a very large payroll can't lose precision, and every figure is
 * rounded half-up to the kobo as it is worked out. Net pay is then taken from the rounded figures, so a payslip's
 * lines always add up to the kobo.
 *
 * The statutory rates and tax bands are NOT built in. They come from a rule set that the organization controls
 * (see lib/payroll-defaults.ts for the Nigerian starting point), and each payroll run keeps a copy of the rules it
 * used, so a later change in the law never rewrites an earlier month.
 *
 * Tax is worked out by annualizing the month (the usual "constant monthly pay" method): taxable pay x 12, less
 * relief, through the bands, divided back by 12. It does not do a cumulative year-to-date true-up.
 */

export interface TaxBand {
  /** The top of this band in kobo of annual taxable income; null for the last, open-ended band. */
  upToCents: number | null;
  rateBp: number;
}

export interface PayrollRules {
  bands: TaxBand[];
  pensionEmployeeBp: number;
  pensionEmployerBp: number;
  /** National Housing Fund, on basic pay. 0 switches it off. */
  nhfBp: number;
  /** Employer contributions on gross pay. */
  nsitfBp: number;
  itfBp: number;
  /** Rent relief: this share of the rent paid in the year, up to a cap. */
  rentReliefBp: number;
  rentReliefCapCents: number;
  /** An employee whose monthly gross is at or below this pays no income tax. 0 switches it off. */
  minimumWageExemptMonthlyCents: number;
}

export interface PayItem {
  id: string;
  name: string;
  kind: "earning" | "deduction";
  amountCents: number;
  /** Earnings: counts toward taxable pay. */
  taxable?: boolean;
  /** Earnings: counts toward the pension base (usually basic, housing and transport). */
  pensionable?: boolean;
  /** Earnings: this is the basic salary (the NHF base). */
  basic?: boolean;
  /** Deductions: lowers taxable pay (for example a recognised insurance premium). */
  reducesTax?: boolean;
  /** Earnings: scale by days worked when the employee joined or left mid-month. Default true. */
  prorate?: boolean;
}

export interface EmployeePayInput {
  items: PayItem[];
  /** One-off items for this month (a bonus, an unpaid day). Not scaled for part months. */
  adjustments?: PayItem[];
  annualRentCents?: number;
  proration?: { num: number; den: number };
}

export interface PayrollResult {
  grossCents: number;
  basicCents: number;
  pensionableCents: number;
  taxableEarningsCents: number;
  pensionEmployeeCents: number;
  pensionEmployerCents: number;
  nhfCents: number;
  nsitfCents: number;
  itfCents: number;
  otherDeductionsCents: number;
  taxableMonthlyCents: number;
  rentReliefAnnualCents: number;
  chargeableAnnualCents: number;
  payeCents: number;
  netCents: number;
  employerCostCents: number;
  earnings: { name: string; amountCents: number }[];
  deductions: { name: string; amountCents: number }[];
  warnings: string[];
}

// ── Arithmetic ─────────────────────────────────────────────────────────────────

function divRoundHalfUp(n: bigint, d: bigint): bigint {
  if (n < 0n) return -divRoundHalfUp(-n, d);
  return (n * 2n + d) / (2n * d);
}

/** `cents` x `bp` / 10,000, rounded half-up to the kobo. */
export const percentOf = (cents: number, bp: number): number => Number(divRoundHalfUp(BigInt(cents) * BigInt(bp), 10000n));

const scale = (cents: number, num: number, den: number): number => Number(divRoundHalfUp(BigInt(cents) * BigInt(num), BigInt(den)));

/** Tax on an annual chargeable income. The sum is rounded once, at the end, not band by band. */
export function bandsTax(chargeableCents: number, bands: TaxBand[]): number {
  let lower = 0;
  let numerator = 0n;
  for (const band of bands) {
    const upper = band.upToCents ?? Number.MAX_SAFE_INTEGER;
    const portion = Math.max(0, Math.min(chargeableCents, upper) - lower);
    numerator += BigInt(portion) * BigInt(band.rateBp);
    lower = upper;
    if (chargeableCents <= upper) break;
  }
  return Number(divRoundHalfUp(numerator, 10000n));
}

// ── One employee, one month ────────────────────────────────────────────────────

export function computePayroll(input: EmployeePayInput, rules: PayrollRules): PayrollResult {
  const warnings: string[] = [];
  const frac = input.proration ?? { num: 1, den: 1 };

  const earnings: (PayItem & { cents: number })[] = [];
  const deductions: (PayItem & { cents: number })[] = [];
  const add = (item: PayItem, oneOff: boolean) => {
    if (item.kind === "earning") {
      const scaled = !oneOff && item.prorate !== false && frac.num !== frac.den ? scale(item.amountCents, frac.num, frac.den) : item.amountCents;
      earnings.push({ ...item, cents: scaled });
    } else deductions.push({ ...item, cents: item.amountCents });
  };
  for (const i of input.items) add(i, false);
  for (const i of input.adjustments ?? []) add(i, true);

  const sum = (rows: { cents: number }[]) => rows.reduce((n, r) => n + r.cents, 0);
  const gross = sum(earnings);
  const basic = sum(earnings.filter((e) => e.basic));
  const pensionable = sum(earnings.filter((e) => e.pensionable));
  const taxableEarnings = sum(earnings.filter((e) => e.taxable !== false));

  const pensionEe = percentOf(pensionable, rules.pensionEmployeeBp);
  const pensionEr = percentOf(pensionable, rules.pensionEmployerBp);
  const nhf = percentOf(basic, rules.nhfBp);
  const nsitf = percentOf(gross, rules.nsitfBp);
  const itf = percentOf(gross, rules.itfBp);
  if (rules.nhfBp > 0 && basic === 0 && gross > 0) warnings.push("No item is marked as basic salary, so the housing fund wasn't charged.");

  const taxReducing = sum(deductions.filter((d) => d.reducesTax));
  const taxableMonthly = Math.max(0, taxableEarnings - pensionEe - nhf - taxReducing);

  const rentRelief = Math.min(rules.rentReliefCapCents, percentOf(input.annualRentCents ?? 0, rules.rentReliefBp));
  const chargeableAnnual = Math.max(0, taxableMonthly * 12 - rentRelief);
  let paye = Number(divRoundHalfUp(BigInt(bandsTax(chargeableAnnual, rules.bands)), 12n));
  if (rules.minimumWageExemptMonthlyCents > 0 && gross <= rules.minimumWageExemptMonthlyCents) paye = 0;

  const other = sum(deductions);
  const net = gross - paye - pensionEe - nhf - other;
  if (net < 0) warnings.push("Deductions are larger than pay, so net pay is negative.");
  if (gross === 0) warnings.push("This employee has no pay for the month.");

  return {
    grossCents: gross,
    basicCents: basic,
    pensionableCents: pensionable,
    taxableEarningsCents: taxableEarnings,
    pensionEmployeeCents: pensionEe,
    pensionEmployerCents: pensionEr,
    nhfCents: nhf,
    nsitfCents: nsitf,
    itfCents: itf,
    otherDeductionsCents: other,
    taxableMonthlyCents: taxableMonthly,
    rentReliefAnnualCents: rentRelief,
    chargeableAnnualCents: chargeableAnnual,
    payeCents: paye,
    netCents: net,
    employerCostCents: gross + pensionEr + nsitf + itf,
    earnings: earnings.map((e) => ({ name: e.name, amountCents: e.cents })),
    deductions: deductions.map((d) => ({ name: d.name, amountCents: d.cents })),
    warnings,
  };
}

// ── Part months ────────────────────────────────────────────────────────────────

const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const dayNumber = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86_400_000;

/**
 * The share of a month an employee was employed: calendar days from the later of their start date and the first of
 * the month, to the earlier of their leaving date and the end of the month. { num: 0 } means not employed that month.
 */
export function prorationFor(hireDate: string, terminationDate: string | null, monthStart: string): { num: number; den: number } {
  const y = Number(monthStart.slice(0, 4));
  const m = Number(monthStart.slice(5, 7));
  const den = daysInMonth(y, m);
  const monthEnd = `${monthStart.slice(0, 8)}${String(den).padStart(2, "0")}`;
  const start = hireDate > monthStart ? hireDate : monthStart;
  const end = terminationDate && terminationDate < monthEnd ? terminationDate : monthEnd;
  if (start > end) return { num: 0, den };
  const days = dayNumber(end) - dayNumber(start) + 1;
  return days >= den ? { num: den, den } : { num: days, den };
}

// ── A whole run ────────────────────────────────────────────────────────────────

export interface RunTotals {
  grossCents: number;
  payeCents: number;
  pensionEmployeeCents: number;
  pensionEmployerCents: number;
  nhfCents: number;
  nsitfCents: number;
  itfCents: number;
  otherDeductionsCents: number;
  netCents: number;
  employerCostCents: number;
}

export function sumResults(results: PayrollResult[]): RunTotals {
  const t: RunTotals = { grossCents: 0, payeCents: 0, pensionEmployeeCents: 0, pensionEmployerCents: 0, nhfCents: 0, nsitfCents: 0, itfCents: 0, otherDeductionsCents: 0, netCents: 0, employerCostCents: 0 };
  for (const r of results) {
    t.grossCents += r.grossCents;
    t.payeCents += r.payeCents;
    t.pensionEmployeeCents += r.pensionEmployeeCents;
    t.pensionEmployerCents += r.pensionEmployerCents;
    t.nhfCents += r.nhfCents;
    t.nsitfCents += r.nsitfCents;
    t.itfCents += r.itfCents;
    t.otherDeductionsCents += r.otherDeductionsCents;
    t.netCents += r.netCents;
    t.employerCostCents += r.employerCostCents;
  }
  return t;
}

// ── The journal entry for a run ────────────────────────────────────────────────

export type PayrollAccountRole =
  | "salaries_expense"
  | "pension_er_expense"
  | "nsitf_expense"
  | "itf_expense"
  | "paye_payable"
  | "pension_payable"
  | "nhf_payable"
  | "nsitf_payable"
  | "itf_payable"
  | "other_deductions_payable"
  | "net_pay_payable";

export const PAYROLL_ACCOUNT_ROLES: { role: PayrollAccountRole; label: string; type: "expense" | "liability"; defaultName: string }[] = [
  { role: "salaries_expense", label: "Salaries and wages (cost)", type: "expense", defaultName: "Salaries and wages" },
  { role: "pension_er_expense", label: "Employer pension (cost)", type: "expense", defaultName: "Employer pension contribution" },
  { role: "nsitf_expense", label: "NSITF (cost)", type: "expense", defaultName: "NSITF contribution" },
  { role: "itf_expense", label: "ITF (cost)", type: "expense", defaultName: "ITF contribution" },
  { role: "paye_payable", label: "PAYE owed to the tax authority", type: "liability", defaultName: "PAYE payable" },
  { role: "pension_payable", label: "Pension owed to the pension administrators", type: "liability", defaultName: "Pension payable" },
  { role: "nhf_payable", label: "Housing fund owed", type: "liability", defaultName: "NHF payable" },
  { role: "nsitf_payable", label: "NSITF owed", type: "liability", defaultName: "NSITF payable" },
  { role: "itf_payable", label: "ITF owed", type: "liability", defaultName: "ITF payable" },
  { role: "other_deductions_payable", label: "Other deductions owed", type: "liability", defaultName: "Other payroll deductions payable" },
  { role: "net_pay_payable", label: "Net salaries owed to staff", type: "liability", defaultName: "Net salaries payable" },
];

export interface JournalLineOut {
  accountId: string;
  debit: number;
  credit: number;
  memo: string;
}

/**
 * Salaries and employer contributions are costs (debits); what is owed to staff and to each authority is credited.
 * Gross = PAYE + employee pension + housing fund + other deductions + net, so debits and credits always agree.
 */
export function buildPayrollJournal(t: RunTotals, accounts: Partial<Record<PayrollAccountRole, string>>): { lines: JournalLineOut[]; problems: string[] } {
  const problems: string[] = [];
  const lines: JournalLineOut[] = [];
  const money = (c: number) => c / 100;
  const label = (role: PayrollAccountRole) => PAYROLL_ACCOUNT_ROLES.find((r) => r.role === role)!.label;

  const push = (role: PayrollAccountRole, side: "debit" | "credit", cents: number, memo: string) => {
    if (cents === 0) return;
    const accountId = accounts[role];
    if (!accountId) {
      problems.push(`Choose an account for “${label(role)}” in Payroll settings.`);
      return;
    }
    lines.push({ accountId, debit: side === "debit" ? money(cents) : 0, credit: side === "credit" ? money(cents) : 0, memo });
  };

  push("salaries_expense", "debit", t.grossCents, "Gross salaries");
  push("pension_er_expense", "debit", t.pensionEmployerCents, "Employer pension");
  push("nsitf_expense", "debit", t.nsitfCents, "NSITF");
  push("itf_expense", "debit", t.itfCents, "ITF");
  push("paye_payable", "credit", t.payeCents, "PAYE withheld");
  push("pension_payable", "credit", t.pensionEmployeeCents + t.pensionEmployerCents, "Pension: employee and employer shares");
  push("nhf_payable", "credit", t.nhfCents, "Housing fund withheld");
  push("nsitf_payable", "credit", t.nsitfCents, "NSITF due");
  push("itf_payable", "credit", t.itfCents, "ITF due");
  push("other_deductions_payable", "credit", t.otherDeductionsCents, "Other deductions withheld");
  push("net_pay_payable", "credit", t.netCents, "Net pay due to staff");

  if (problems.length === 0) {
    const debits = lines.reduce((n, l) => n + Math.round(l.debit * 100), 0);
    const credits = lines.reduce((n, l) => n + Math.round(l.credit * 100), 0);
    if (debits !== credits) problems.push(`The payroll doesn't balance (debits ${debits / 100}, credits ${credits / 100}). Check for a negative net pay.`);
  }
  return { lines, problems };
}
