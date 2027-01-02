import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/server";
import { CHARACTER_LIMIT, ENDPOINTS } from "../constants.js";
import {
  buildPaginationInfo,
  buildTruncationWarning,
  extractRecords,
  formatToolError,
  queryEndpoint,
  truncateIfNeeded,
} from "../services/fdicClient.js";
import { FdicAnalysisOutputSchema } from "../schemas/output.js";
import { withoutPlaceholderRatios } from "./shared/financialMetrics.js";
import {
  ANALYSIS_TIMEOUT_MS,
  MAX_CONCURRENCY,
  asNumber,
  buildCertFilters,
  getDefaultReportDate,
  getReportDateOneYearPrior,
  mapWithConcurrency,
  validateQuarterEndDate,
} from "./shared/queryUtils.js";
import { sendProgressNotification } from "./shared/progress.js";
import { withRequestAbortScope } from "./shared/abortSignal.js";

type InstitutionRecord = Record<string, unknown>;
type ComparisonRecord = Record<string, unknown>;

const SortFieldSchema = z.enum([
  "asset_growth",
  "asset_growth_pct",
  "dep_growth",
  "dep_growth_pct",
  "netinc_change",
  "netinc_change_pct",
  "roa_change",
  "roe_change",
  "offices_change",
  "assets_per_office_change",
  "deposits_per_office_change",
  "deposits_to_assets_change",
]);

const AnalysisModeSchema = z.enum(["snapshot", "timeseries"]);

const SnapshotAnalysisSchema = z.object({
    state: z
      .string()
      .optional()
      .describe(
        'State name for the institution roster filter. Example: "North Carolina"',
      ),
    certs: z
      .array(z.number().int().positive())
      .max(100)
      .optional()
      .describe(
        "Optional list of FDIC certificate numbers to compare directly. Max 100.",
      ),
    institution_filters: z
      .string()
      .optional()
      .describe(
        'Additional institution-level filter used when building the comparison set. Example: BKCLASS:N or CITY:"Charlotte"',
      ),
    active_only: z
      .boolean()
      .default(true)
      .describe("Limit the comparison set to currently active institutions."),
    start_repdte: z
      .string()
      .regex(/^\d{8}$/)
      .optional()
      .describe(
        "Starting Report Date (REPDTE) in YYYYMMDD format. Must be a quarter-end date: March 31 (0331), June 30 (0630), September 30 (0930), or December 31 (1231). Example: 20210331 for Q1 2021. If omitted, defaults to the same quarter one year before end_repdte.",
      ),
    end_repdte: z
      .string()
      .regex(/^\d{8}$/)
      .optional()
      .describe(
        "Ending Report Date (REPDTE) in YYYYMMDD format. Must be a quarter-end date: March 31 (0331), June 30 (0630), September 30 (0930), or December 31 (1231). Must be later than start_repdte. Example: 20251231 for Q4 2025. If omitted, defaults to the most recent quarter-end date with published data (~90-day lag).",
      ),
    analysis_mode: AnalysisModeSchema.default("snapshot").describe(
      "Use snapshot for two-point comparison or timeseries for quarterly trend analysis across the date range.",
    ),
    include_demographics: z
      .boolean()
      .default(true)
      .describe(
        "Include office-count changes from the demographics dataset when available.",
      ),
    limit: z
      .number()
      .int()
      .min(1)
      .max(100)
      .default(10)
      .describe("Maximum number of ranked comparisons to return."),
    sort_by: SortFieldSchema.default("asset_growth").describe(
      "Comparison field used to rank institutions. Valid options: asset_growth, asset_growth_pct, dep_growth, dep_growth_pct, netinc_change, netinc_change_pct, roa_change, roe_change, offices_change, assets_per_office_change, deposits_per_office_change, deposits_to_assets_change.",
    ),
    sort_order: z
      .enum(["ASC", "DESC"])
      .default("DESC")
      .describe("Sort direction for the ranked comparisons."),
  });

type SnapshotAnalysisParams = z.infer<typeof SnapshotAnalysisSchema>;

/** Params after defaults have been applied (dates are always present). */
type ResolvedSnapshotParams = SnapshotAnalysisParams & {
  start_repdte: string;
  end_repdte: string;
};

export function resolveSnapshotDefaults(
  params: SnapshotAnalysisParams,
): ResolvedSnapshotParams {
  const end_repdte = params.end_repdte ?? getDefaultReportDate();
  const start_repdte = params.start_repdte ?? getReportDateOneYearPrior(end_repdte);
  return { ...params, start_repdte, end_repdte };
}

function validateSnapshotAnalysisParams(
  value: ResolvedSnapshotParams,
): string | null {
  if (!value.state && (!value.certs || value.certs.length === 0)) {
    return "Provide either state or certs.";
  }

  const startDateError = validateQuarterEndDate(value.start_repdte, "start_repdte");
  if (startDateError) return startDateError;

  const endDateError = validateQuarterEndDate(value.end_repdte, "end_repdte");
  if (endDateError) return endDateError;

  if (value.start_repdte >= value.end_repdte) {
    return "start_repdte must be earlier than end_repdte.";
  }

  return null;
}

export function maxOrNull(values: Array<number | null>): number | null {
  const nonNullValues = values.filter((value): value is number => value !== null);
  return nonNullValues.length > 0 ? Math.max(...nonNullValues) : null;
}

function ratio(numerator: number | null, denominator: number | null): number | null {
  if (
    numerator === null ||
    denominator === null ||
    denominator === 0
  ) {
    return null;
  }

  return numerator / denominator;
}

function pctChange(start: number | null, end: number | null): number | null {
  if (start === null || end === null || start === 0) return null;
  return ((end - start) / start) * 100;
}

function change(start: number | null, end: number | null): number | null {
  if (start === null || end === null) return null;
  return end - start;
}

export function getQuarterIndex(repdte: string): number | null {
  const year = Number.parseInt(repdte.slice(0, 4), 10);
  const month = Number.parseInt(repdte.slice(4, 6), 10);
  if (!Number.isInteger(year) || !Number.isInteger(month)) {
    return null;
  }

  if (month < 1 || month > 12) {
    return null;
  }

  const quarter = Math.ceil(month / 3);

  return year * 4 + quarter;
}

function compareComparisonTieBreakers(
  left: ComparisonRecord,
  right: ComparisonRecord,
): number {
  const leftCert = asNumber(left.cert);
  const rightCert = asNumber(right.cert);

  if (leftCert !== null && rightCert !== null && leftCert !== rightCert) {
    return leftCert - rightCert;
  }

  const leftName = String(left.name ?? "");
  const rightName = String(right.name ?? "");
  return leftName.localeCompare(rightName);
}

export function yearsBetween(startRepdte: string, endRepdte: string): number {
  const start = parseRepdteDate(startRepdte);
  const end = parseRepdteDate(endRepdte);

  if (!start || !end) {
    return 0;
  }

  const startQuarterIndex = getQuarterIndex(startRepdte);
  const endQuarterIndex = getQuarterIndex(endRepdte);

  if (startQuarterIndex !== null && endQuarterIndex !== null) {
    return Math.max((endQuarterIndex - startQuarterIndex) / 4, 0);
  }

  return Math.max(
    (end.getTime() - start.getTime()) / (365.25 * 24 * 60 * 60 * 1000),
    0,
  );
}

function parseRepdteDate(repdte: string): Date | null {
  const year = Number.parseInt(repdte.slice(0, 4), 10);
  const month = Number.parseInt(repdte.slice(4, 6), 10);
  const day = Number.parseInt(repdte.slice(6, 8), 10);

  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day)
  ) {
    return null;
  }

  const date = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(date.getTime())) {
    return null;
  }

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  return date;
}

export function cagr(
  start: number | null,
  end: number | null,
  years: number,
): number | null {
  if (
    start === null ||
    end === null ||
    start <= 0 ||
    end <= 0 ||
    !Number.isFinite(years) ||
    years <= 0
  ) {
    return null;
  }
  return (Math.pow(end / start, 1 / years) - 1) * 100;
}

function formatPercent(value: number | null): string {
  return value === null ? "n/a" : `${value.toFixed(1)}%`;
}

function formatChange(value: number | null, digits = 4): string {
  if (value === null) return "n/a";
  return value.toFixed(digits);
}

function formatInteger(value: number | null): string {
  return value === null ? "n/a" : `${Math.round(value).toLocaleString()}`;
}

function sortComparisons(
  comparisons: ComparisonRecord[],
  sortBy: z.infer<typeof SortFieldSchema>,
  sortOrder: "ASC" | "DESC",
): ComparisonRecord[] {
  const direction = sortOrder === "ASC" ? 1 : -1;

  // Tie-break by CERT/name so repeated runs keep the same ranked order.
  return [...comparisons].sort((left, right) => {
    const leftValue = asNumber(left[sortBy]);
    const rightValue = asNumber(right[sortBy]);
    // Missing values go last in either direction.
    const primary = leftValue === null || rightValue === null
      ? Number(leftValue === null) - Number(rightValue === null)
      : (leftValue - rightValue) * direction;
    return primary !== 0
      ? primary
      : compareComparisonTieBreakers(left, right);
  });
}

function classifyInsights(comparison: ComparisonRecord): string[] {
  const insights: string[] = [];
  const assetGrowthPct = asNumber(comparison.asset_growth_pct);
  const depGrowthPct = asNumber(comparison.dep_growth_pct);
  const roaChange = asNumber(comparison.roa_change);
  const roeChange = asNumber(comparison.roe_change);
  const officesChange = asNumber(comparison.offices_change);
  const depositsToAssetsChange = asNumber(comparison.deposits_to_assets_change);

  if (
    assetGrowthPct !== null &&
    assetGrowthPct >= 25 &&
    depGrowthPct !== null &&
    depGrowthPct >= 15 &&
    roaChange !== null &&
    roaChange > 0
  ) {
    insights.push("growth_with_better_profitability");
  }

  if (
    assetGrowthPct !== null &&
    assetGrowthPct >= 25 &&
    depGrowthPct !== null &&
    depGrowthPct >= 15 &&
    officesChange !== null &&
    officesChange > 0
  ) {
    insights.push("growth_with_branch_expansion");
  }

  if (
    assetGrowthPct !== null &&
    assetGrowthPct >= 20 &&
    (roaChange !== null || roeChange !== null) &&
    (roaChange ?? 0) <= 0 &&
    (roeChange ?? 0) <= 0
  ) {
    insights.push("balance_sheet_growth_without_profitability");
  }

  if (
    assetGrowthPct !== null &&
    assetGrowthPct > 0 &&
    officesChange !== null &&
    officesChange < 0
  ) {
    insights.push("growth_with_branch_consolidation");
  }

  if (
    depositsToAssetsChange !== null &&
    depositsToAssetsChange < 0 &&
    depGrowthPct !== null &&
    depGrowthPct < 0
  ) {
    insights.push("deposit_mix_softening");
  }

  return insights;
}

function buildTopLevelInsights(comparisons: ComparisonRecord[]): Record<string, string[]> {
  return {
    growth_with_better_profitability: comparisons
      .filter((comparison) =>
        (comparison.insights as string[] | undefined)?.includes(
          "growth_with_better_profitability",
        ),
      )
      .slice(0, 5)
      .map((comparison) => String(comparison.name)),
    growth_with_branch_expansion: comparisons
      .filter((comparison) =>
        (comparison.insights as string[] | undefined)?.includes(
          "growth_with_branch_expansion",
        ),
      )
      .slice(0, 5)
      .map((comparison) => String(comparison.name)),
    balance_sheet_growth_without_profitability: comparisons
      .filter((comparison) =>
        (comparison.insights as string[] | undefined)?.includes(
          "balance_sheet_growth_without_profitability",
        ),
      )
      .slice(0, 5)
      .map((comparison) => String(comparison.name)),
    growth_with_branch_consolidation: comparisons
      .filter((comparison) =>
        (comparison.insights as string[] | undefined)?.includes(
          "growth_with_branch_consolidation",
        ),
      )
      .slice(0, 5)
      .map((comparison) => String(comparison.name)),
    deposit_mix_softening: comparisons
      .filter((comparison) =>
        (comparison.insights as string[] | undefined)?.includes(
          "deposit_mix_softening",
        ),
      )
      .slice(0, 5)
      .map((comparison) => String(comparison.name)),
    sustained_asset_growth: comparisons
      .filter((comparison) =>
        (comparison.insights as string[] | undefined)?.includes(
          "sustained_asset_growth",
        ),
      )
      .slice(0, 5)
      .map((comparison) => String(comparison.name)),
    multi_quarter_roa_decline: comparisons
      .filter((comparison) =>
        (comparison.insights as string[] | undefined)?.includes(
          "multi_quarter_roa_decline",
        ),
      )
      .slice(0, 5)
      .map((comparison) => String(comparison.name)),
  };
}

function hasValue(values: Array<number | null>): boolean {
  return values.some((value) => value !== null);
}

function longestMonotonicStreak(
  values: Array<number | null>,
  direction: "up" | "down",
): number {
  let longest = 0;
  let current = 0;

  for (let i = 1; i < values.length; i += 1) {
    const previous = values[i - 1];
    const next = values[i];
    if (previous === null || next === null) {
      current = 0;
      continue;
    }

    const matches = direction === "up" ? next > previous : next < previous;
    if (matches) {
      current += 1;
      longest = Math.max(longest, current);
    } else {
      current = 0;
    }
  }

  return longest;
}

function summarizeTimeSeries(
  records: InstitutionRecord[],
  demographicsByDate: Map<string, InstitutionRecord>,
  institution: InstitutionRecord,
): ComparisonRecord | null {
  if (records.length < 2) return null;

  const sorted = records.map(withoutPlaceholderRatios).sort((left, right) =>
    String(left.REPDTE).localeCompare(String(right.REPDTE)) ||
    String(left.NAME ?? institution.NAME ?? "").localeCompare(
      String(right.NAME ?? institution.NAME ?? ""),
    ),
  );
  const start = sorted[0];
  const end = sorted[sorted.length - 1];
  const startRepdte = String(start.REPDTE);
  const endRepdte = String(end.REPDTE);
  const years = yearsBetween(startRepdte, endRepdte);
  const assetSeries = sorted.map((record) => asNumber(record.ASSET));
  const roaSeries = sorted.map((record) => asNumber(record.ROA));
  const roeSeries = sorted.map((record) => asNumber(record.ROE));
  const officesSeries = sorted.map(
    (record) => asNumber(demographicsByDate.get(String(record.REPDTE))?.OFFTOT),
  );
  const assetStart = asNumber(start.ASSET);
  const assetEnd = asNumber(end.ASSET);
  const depStart = asNumber(start.DEP);
  const depEnd = asNumber(end.DEP);
  const roaStart = asNumber(start.ROA);
  const roaEnd = asNumber(end.ROA);
  const roeStart = asNumber(start.ROE);
  const roeEnd = asNumber(end.ROE);
  const netIncStart = asNumber(start.NETINC);
  const netIncEnd = asNumber(end.NETINC);
  const officesStart = officesSeries[0] ?? null;
  const officesEnd = officesSeries[officesSeries.length - 1] ?? null;
  const assetsPerOfficeStart = ratio(assetStart, officesStart);
  const assetsPerOfficeEnd = ratio(assetEnd, officesEnd);
  const depositsPerOfficeStart = ratio(depStart, officesStart);
  const depositsPerOfficeEnd = ratio(depEnd, officesEnd);
  const depositsToAssetsStart = ratio(depStart, assetStart);
  const depositsToAssetsEnd = ratio(depEnd, assetEnd);
  const peakAsset = maxOrNull(assetSeries);
  const troughRoaValues = roaSeries.filter((value): value is number => value !== null);
  const troughRoa = troughRoaValues.length > 0 ? Math.min(...troughRoaValues) : null;
  const comparison: ComparisonRecord = {
    cert: asNumber(start.CERT),
    name: end.NAME ?? start.NAME ?? institution.NAME,
    city: institution.CITY,
    stalp: institution.STALP,
    analysis_mode: "timeseries",
    start_repdte: startRepdte,
    end_repdte: endRepdte,
    periods_analyzed: sorted.length,
    asset_start: assetStart,
    asset_end: assetEnd,
    asset_growth: change(assetStart, assetEnd),
    asset_growth_pct: pctChange(assetStart, assetEnd),
    asset_cagr: cagr(assetStart, assetEnd, years),
    dep_start: depStart,
    dep_end: depEnd,
    dep_growth: change(depStart, depEnd),
    dep_growth_pct: pctChange(depStart, depEnd),
    netinc_start: netIncStart,
    netinc_end: netIncEnd,
    netinc_change: change(netIncStart, netIncEnd),
    netinc_change_pct: pctChange(netIncStart, netIncEnd),
    roa_start: roaStart,
    roa_end: roaEnd,
    roa_change: change(roaStart, roaEnd),
    roe_start: roeStart,
    roe_end: roeEnd,
    roe_change: change(roeStart, roeEnd),
    offices_start: officesStart,
    offices_end: officesEnd,
    offices_change: change(officesStart, officesEnd),
    assets_per_office_start: assetsPerOfficeStart,
    assets_per_office_end: assetsPerOfficeEnd,
    assets_per_office_change: change(assetsPerOfficeStart, assetsPerOfficeEnd),
    deposits_per_office_start: depositsPerOfficeStart,
    deposits_per_office_end: depositsPerOfficeEnd,
    deposits_per_office_change: change(
      depositsPerOfficeStart,
      depositsPerOfficeEnd,
    ),
    deposits_to_assets_start: depositsToAssetsStart,
    deposits_to_assets_end: depositsToAssetsEnd,
    deposits_to_assets_change: change(
      depositsToAssetsStart,
      depositsToAssetsEnd,
    ),
    asset_peak: peakAsset,
    roa_trough: troughRoa,
    asset_growth_streak: longestMonotonicStreak(assetSeries, "up"),
    roa_decline_streak: hasValue(roaSeries) ? longestMonotonicStreak(roaSeries, "down") : null,
    roe_decline_streak: hasValue(roeSeries) ? longestMonotonicStreak(roeSeries, "down") : null,
    time_series: sorted.map((record) => {
      const repdte = String(record.REPDTE);
      const demo = demographicsByDate.get(repdte);
      return {
        repdte,
        asset: asNumber(record.ASSET),
        dep: asNumber(record.DEP),
        netinc: asNumber(record.NETINC),
        roa: asNumber(record.ROA),
        roe: asNumber(record.ROE),
        offices: asNumber(demo?.OFFTOT),
      };
    }),
  };

  comparison.insights = classifyInsights(comparison);
  if ((comparison.asset_growth_streak as number) >= 3) {
    (comparison.insights as string[]).push("sustained_asset_growth");
  }
  if ((comparison.roa_decline_streak as number) >= 2) {
    (comparison.insights as string[]).push("multi_quarter_roa_decline");
  }

  return comparison;
}

function formatComparisonText(output: {
  analyzed_count: number;
  total_candidates: number;
  start_repdte: string;
  end_repdte: string;
  sort_by: string;
  analysis_mode: "snapshot" | "timeseries";
  comparisons: ComparisonRecord[];
  insights?: Record<string, string[]>;
}): string {
  const ranking = output.comparisons.some((c) => asNumber(c[output.sort_by]) !== null)
    ? `ranked by ${output.sort_by}`
    : `not ranked (no ${output.sort_by} values)`;
  const header =
    `Compared ${output.analyzed_count} institutions from ${output.start_repdte} ` +
    `to ${output.end_repdte} (from ${output.total_candidates} candidates), ` +
    `${ranking} using ${output.analysis_mode} analysis.`;

  if (output.comparisons.length === 0) {
    return header;
  }

  const rows = output.comparisons.map((comparison, index) => {
    const name = String(comparison.name ?? comparison.cert);
    const city = comparison.city ? `, ${comparison.city}` : "";
    const base =
      `${asNumber(comparison[output.sort_by]) === null ? "–" : index + 1}. ${name}${city} | ` +
      `Asset growth: ${formatInteger(asNumber(comparison.asset_growth))} ` +
      `(${formatPercent(asNumber(comparison.asset_growth_pct))}) | ` +
      `Deposit growth: ${formatPercent(asNumber(comparison.dep_growth_pct))} | ` +
      `Offices: ${formatInteger(asNumber(comparison.offices_change))} | ` +
      `ROA: ${formatChange(asNumber(comparison.roa_change))} | ` +
      `ROE: ${formatChange(asNumber(comparison.roe_change))}`;

    if (output.analysis_mode === "timeseries") {
      return (
        `${base} | ` +
        `Asset CAGR: ${formatPercent(asNumber(comparison.asset_cagr))} | ` +
        `Streaks: asset ${formatInteger(asNumber(comparison.asset_growth_streak))}, ` +
        `ROA decline ${formatInteger(asNumber(comparison.roa_decline_streak))}`
      );
    }

    return base;
  });

  const insights = output.insights
    ? Object.entries(output.insights)
        .filter(([, names]) => names.length > 0)
        .map(([label, names]) => `${label}: ${names.join(", ")}`)
        .join("\n")
    : "";

  return insights ? `${header}\n${rows.join("\n")}\nInsights\n${insights}` : `${header}\n${rows.join("\n")}`;
}

function buildAnalysisOutput(params: {
  totalCandidates: number;
  analyzedCount: number;
  startRepdte: string;
  endRepdte: string;
  analysisMode: "snapshot" | "timeseries";
  sortBy: z.infer<typeof SortFieldSchema>;
  sortOrder: "ASC" | "DESC";
  warnings: string[];
  comparisons: ComparisonRecord[];
  insightComparisons?: ComparisonRecord[];
  offset?: number;
  limitCount?: number;
}) {
  const offset = params.offset ?? 0;
  const count = params.limitCount ?? params.comparisons.length;

  return {
    total_candidates: params.totalCandidates,
    analyzed_count: params.analyzedCount,
    start_repdte: params.startRepdte,
    end_repdte: params.endRepdte,
    analysis_mode: params.analysisMode,
    sort_by: params.sortBy,
    sort_order: params.sortOrder,
    warnings: params.warnings,
    insights: buildTopLevelInsights(
      params.insightComparisons ?? params.comparisons,
    ),
    ...buildPaginationInfo(params.analyzedCount, offset, count),
    comparisons: params.comparisons,
  };
}

async function fetchInstitutionRoster(
  state: string | undefined,
  institutionFilters: string | undefined,
  activeOnly: boolean,
  signal?: AbortSignal,
): Promise<{
  records: InstitutionRecord[];
  warning?: string;
}> {
  const filterParts: string[] = [];
  if (state) filterParts.push(`STNAME:"${state}"`);
  if (activeOnly) filterParts.push("ACTIVE:1");
  if (institutionFilters) filterParts.push(`(${institutionFilters})`);

  const response = await queryEndpoint(ENDPOINTS.INSTITUTIONS, {
    filters: filterParts.join(" AND "),
    fields: "CERT,NAME,CITY,STALP,ACTIVE",
    limit: 10_000,
    offset: 0,
    sort_by: "CERT",
    sort_order: "ASC",
  }, { signal });

  const records = extractRecords(response);
  const warning =
    response.meta.total > records.length
      ? `Institution roster truncated to ${records.length.toLocaleString()} records out of ${response.meta.total.toLocaleString()} matched institutions. Narrow the comparison set with institution_filters or certs for complete analysis.`
      : undefined;

  return { records, warning };
}

async function fetchBatchedRecordsForDates(
  endpoint: string,
  certs: number[],
  repdteFilters: string[],
  fields: string,
  signal?: AbortSignal,
): Promise<{
  byDate: Map<string, Map<number, InstitutionRecord>>;
  warnings: string[];
}> {
  const certFilters = buildCertFilters(certs);
  const tasks = repdteFilters.flatMap((repdteFilter) =>
    certFilters.map((certFilter) => ({
      repdteFilter,
      certFilter,
    })),
  );

  const responses = await mapWithConcurrency(
    tasks,
    MAX_CONCURRENCY,
    async (task) => {
      const response = await queryEndpoint(
        endpoint,
        {
          filters: `(${task.certFilter}) AND ${task.repdteFilter}`,
          fields,
          limit: 10_000,
          offset: 0,
          sort_by: "CERT",
          sort_order: "ASC",
        },
        { signal },
      );

      return { repdteFilter: task.repdteFilter, response };
    },
  );

  const byDate = new Map<string, Map<number, InstitutionRecord>>();
  const warnings = new Set<string>();
  for (const { repdteFilter, response } of responses) {
    if (!byDate.has(repdteFilter)) {
      byDate.set(repdteFilter, new Map<number, InstitutionRecord>());
    }
    const records = extractRecords(response);
    const warning = buildTruncationWarning(
      `${endpoint} batch for ${repdteFilter}`,
      response.meta.total,
      records.length,
      "Narrow the comparison set with institution_filters or certs for complete analysis.",
    );
    if (warning) warnings.add(warning);
    const target = byDate.get(repdteFilter)!;
    for (const record of records) {
      const cert = asNumber(record.CERT);
      if (cert !== null) target.set(cert, record);
    }
  }

  return { byDate, warnings: [...warnings] };
}

async function fetchSeriesRecords(
  endpoint: string,
  certs: number[],
  startRepdte: string,
  endRepdte: string,
  fields: string,
  signal?: AbortSignal,
): Promise<{ grouped: Map<number, InstitutionRecord[]>; warnings: string[] }> {
  const certFilters = buildCertFilters(certs);
  const responses = await mapWithConcurrency(
    certFilters,
    MAX_CONCURRENCY,
    async (certFilter) =>
      queryEndpoint(endpoint, {
        filters: `(${certFilter}) AND REPDTE:[${startRepdte} TO ${endRepdte}]`,
        fields,
        limit: 10_000,
        offset: 0,
        sort_by: "REPDTE",
        sort_order: "ASC",
      }, { signal }),
  );

  const grouped = new Map<number, InstitutionRecord[]>();
  const warnings = new Set<string>();
  for (const response of responses) {
    const records = extractRecords(response);
    const warning = buildTruncationWarning(
      `${endpoint} batch for REPDTE:[${startRepdte} TO ${endRepdte}]`,
      response.meta.total,
      records.length,
      "Narrow the comparison set with certs or a shorter date range for complete analysis.",
    );
    if (warning) warnings.add(warning);
    for (const record of records) {
      const cert = asNumber(record.CERT);
      if (cert === null) continue;
      if (!grouped.has(cert)) grouped.set(cert, []);
      grouped.get(cert)!.push(record);
    }
  }

  return { grouped, warnings: [...warnings] };
}

function buildSnapshotComparison(
  cert: number,
  institution: InstitutionRecord,
  startFinancial: InstitutionRecord,
  endFinancial: InstitutionRecord,
  startDemo: InstitutionRecord | undefined,
  endDemo: InstitutionRecord | undefined,
  startRepdte: string,
  endRepdte: string,
): ComparisonRecord {
  const assetStart = asNumber(startFinancial.ASSET);
  const assetEnd = asNumber(endFinancial.ASSET);
  const depStart = asNumber(startFinancial.DEP);
  const depEnd = asNumber(endFinancial.DEP);
  const netIncStart = asNumber(startFinancial.NETINC);
  const netIncEnd = asNumber(endFinancial.NETINC);
  const roaStart = asNumber(withoutPlaceholderRatios(startFinancial).ROA);
  const roaEnd = asNumber(withoutPlaceholderRatios(endFinancial).ROA);
  const roeStart = asNumber(startFinancial.ROE);
  const roeEnd = asNumber(endFinancial.ROE);
  const officesStart = asNumber(startDemo?.OFFTOT);
  const officesEnd = asNumber(endDemo?.OFFTOT);
  const assetsPerOfficeStart = ratio(assetStart, officesStart);
  const assetsPerOfficeEnd = ratio(assetEnd, officesEnd);
  const depositsPerOfficeStart = ratio(depStart, officesStart);
  const depositsPerOfficeEnd = ratio(depEnd, officesEnd);
  const depositsToAssetsStart = ratio(depStart, assetStart);
  const depositsToAssetsEnd = ratio(depEnd, assetEnd);

  const comparison: ComparisonRecord = {
    cert,
    name: endFinancial.NAME ?? startFinancial.NAME ?? institution.NAME,
    city: institution.CITY,
    stalp: institution.STALP,
    analysis_mode: "snapshot",
    start_repdte: startRepdte,
    end_repdte: endRepdte,
    asset_start: assetStart,
    asset_end: assetEnd,
    asset_growth: change(assetStart, assetEnd),
    asset_growth_pct: pctChange(assetStart, assetEnd),
    dep_start: depStart,
    dep_end: depEnd,
    dep_growth: change(depStart, depEnd),
    dep_growth_pct: pctChange(depStart, depEnd),
    netinc_start: netIncStart,
    netinc_end: netIncEnd,
    netinc_change: change(netIncStart, netIncEnd),
    netinc_change_pct: pctChange(netIncStart, netIncEnd),
    roa_start: roaStart,
    roa_end: roaEnd,
    roa_change: change(roaStart, roaEnd),
    roe_start: roeStart,
    roe_end: roeEnd,
    roe_change: change(roeStart, roeEnd),
    offices_start: officesStart,
    offices_end: officesEnd,
    offices_change: change(officesStart, officesEnd),
    assets_per_office_start: assetsPerOfficeStart,
    assets_per_office_end: assetsPerOfficeEnd,
    assets_per_office_change: change(assetsPerOfficeStart, assetsPerOfficeEnd),
    deposits_per_office_start: depositsPerOfficeStart,
    deposits_per_office_end: depositsPerOfficeEnd,
    deposits_per_office_change: change(
      depositsPerOfficeStart,
      depositsPerOfficeEnd,
    ),
    deposits_to_assets_start: depositsToAssetsStart,
    deposits_to_assets_end: depositsToAssetsEnd,
    deposits_to_assets_change: change(
      depositsToAssetsStart,
      depositsToAssetsEnd,
    ),
    cbsa_start: startDemo?.CBSANAME,
    cbsa_end: endDemo?.CBSANAME,
  };

  comparison.insights = classifyInsights(comparison);
  return comparison;
}

export function registerAnalysisTools(server: McpServer): void {

  server.registerTool(
    "fdic_compare_bank_snapshots",
    {
      title: "Compare Bank Snapshot Trends",
      description: `Compare FDIC reporting snapshots across a set of institutions and rank the results by growth, profitability, or efficiency changes.

This tool is designed for heavier analytical prompts that would otherwise require many separate MCP calls. It batches institution roster lookup, financial snapshots, optional office-count snapshots, and can also fetch a quarterly time series inside the server.

Good uses:
  - Identify North Carolina banks with the strongest asset growth from 2021 to 2025
  - Compare whether deposit growth came with branch expansion or profitability improvement
  - Rank a specific cert list by ROA, ROE, asset-per-office, or deposit-to-asset changes
  - Pull a quarterly trend series and highlight inflection points, streaks, and structural shifts

Inputs:
  - state or certs: choose a geographic roster or provide a direct comparison set
  - start_repdte, end_repdte: Report Dates (REPDTE) in YYYYMMDD format — must be quarter-end dates (0331, 0630, 0930, 1231)
  - analysis_mode: snapshot or timeseries
  - institution_filters: optional extra institution filter when building the roster
  - active_only: default true
  - include_demographics: default true, adds office-count comparisons when available
  - sort_by: ranking field (default: asset_growth). All options: asset_growth, asset_growth_pct, dep_growth, dep_growth_pct, netinc_change, netinc_change_pct, roa_change, roe_change, offices_change, assets_per_office_change, deposits_per_office_change, deposits_to_assets_change
  - sort_order: ASC or DESC
  - limit: maximum ranked results to return

Returns concise comparison text plus structured deltas, derived metrics, and insight tags for each institution.`,
      inputSchema: SnapshotAnalysisSchema.meta({ additionalProperties: false }),
      outputSchema: FdicAnalysisOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (rawParams, ctx) => {
      const {
        state,
        certs,
        institution_filters,
        active_only,
        start_repdte,
        end_repdte,
        analysis_mode,
        include_demographics,
        limit,
        sort_by,
        sort_order,
      } = resolveSnapshotDefaults(rawParams);
      const progressToken = ctx.mcpReq._meta?.progressToken;

      try {
        return await withRequestAbortScope(
          {
            requestSignal: ctx.mcpReq.signal,
            timeoutMs: ANALYSIS_TIMEOUT_MS,
            timeoutLabel: "Analysis",
            timeoutGuidance:
              "Try reducing the comparison set: use certs (max 100) instead of a state-wide roster, add institution_filters (e.g., BKCLASS:N), or shorten the date range for timeseries mode.",
          },
          async (controller) => {
            const validationError = validateSnapshotAnalysisParams({
              state,
              certs,
              institution_filters,
              active_only,
              start_repdte,
              end_repdte,
              analysis_mode,
              include_demographics,
              limit,
              sort_by,
              sort_order,
            });
            if (validationError) {
              return formatToolError(new Error(validationError));
            }

            await sendProgressNotification(
              ctx.mcpReq,
              progressToken,
              0.1,
              "Fetching institution roster",
            );

            const rosterResult =
              certs && certs.length > 0
                ? {
                    records: certs.map((cert) => ({ CERT: cert })),
                    warning: undefined,
                  }
                : await fetchInstitutionRoster(
                    state,
                    institution_filters,
                    active_only,
                    controller.signal,
                  );
            const roster = rosterResult.records;
            const warnings = rosterResult.warning ? [rosterResult.warning] : [];

            const candidateCerts = roster
              .map((record) => asNumber(record.CERT))
              .filter((cert): cert is number => cert !== null);

            if (candidateCerts.length === 0) {
              const output = buildAnalysisOutput({
                totalCandidates: 0,
                analyzedCount: 0,
                startRepdte: start_repdte,
                endRepdte: end_repdte,
                analysisMode: analysis_mode,
                sortBy: sort_by,
                sortOrder: sort_order,
                warnings,
                comparisons: [],
                limitCount: 0,
              });

              return {
                content: [
                  { type: "text", text: "No institutions matched the comparison set." },
                ],
                structuredContent: output,
              };
            }

            const rosterByCert = new Map(
              roster
                .map((record) => [asNumber(record.CERT), record] as const)
                .filter(
                  (entry): entry is readonly [number, InstitutionRecord] =>
                    entry[0] !== null,
                ),
            );

            let comparisons: ComparisonRecord[] = [];

            if (analysis_mode === "timeseries") {
              await sendProgressNotification(
                ctx.mcpReq,
                progressToken,
                0.3,
                include_demographics
                  ? "Fetching financial and demographic time series"
                  : "Fetching financial time series",
              );

              const [financialSeriesResult, demographicsSeriesResult] = await Promise.all([
                fetchSeriesRecords(
                  ENDPOINTS.FINANCIALS,
                  candidateCerts,
                  start_repdte,
                  end_repdte,
                  "CERT,NAME,REPDTE,ASSET,DEP,NETINC,ROA,ROE",
                  controller.signal,
                ),
                include_demographics
                  ? fetchSeriesRecords(
                      ENDPOINTS.DEMOGRAPHICS,
                      candidateCerts,
                      start_repdte,
                      end_repdte,
                      "CERT,REPDTE,OFFTOT,OFFSTATE,CBSANAME",
                      controller.signal,
                    )
                  : Promise.resolve({
                      grouped: new Map<number, InstitutionRecord[]>(),
                      warnings: [],
                    }),
              ]);
              warnings.push(
                ...financialSeriesResult.warnings,
                ...demographicsSeriesResult.warnings,
              );

              await sendProgressNotification(
                ctx.mcpReq,
                progressToken,
                0.9,
                "Computing metrics and insights",
              );

              const financialSeries = financialSeriesResult.grouped;
              const demographicsSeries = demographicsSeriesResult.grouped;

              comparisons = candidateCerts
                .map((cert) =>
                  summarizeTimeSeries(
                    financialSeries.get(cert) ?? [],
                    new Map(
                      (demographicsSeries.get(cert) ?? []).map((record) => [
                        String(record.REPDTE),
                        record,
                      ]),
                    ),
                    rosterByCert.get(cert) ?? {},
                  ),
                )
                .filter((comparison): comparison is ComparisonRecord => comparison !== null);
            } else {
              await sendProgressNotification(
                ctx.mcpReq,
                progressToken,
                0.3,
                include_demographics
                  ? "Fetching financial and demographic snapshots"
                  : "Fetching financial snapshots",
              );

              const [financialSnapshotsResult, demographicSnapshotsResult] = await Promise.all([
                fetchBatchedRecordsForDates(
                  ENDPOINTS.FINANCIALS,
                  candidateCerts,
                  [`REPDTE:${start_repdte}`, `REPDTE:${end_repdte}`],
                  "CERT,NAME,REPDTE,ASSET,DEP,NETINC,ROA,ROE",
                  controller.signal,
                ),
                include_demographics
                  ? fetchBatchedRecordsForDates(
                      ENDPOINTS.DEMOGRAPHICS,
                      candidateCerts,
                      [`REPDTE:${start_repdte}`, `REPDTE:${end_repdte}`],
                      "CERT,REPDTE,OFFTOT,OFFSTATE,CBSANAME",
                      controller.signal,
                    )
                  : Promise.resolve({
                      byDate: new Map<string, Map<number, InstitutionRecord>>(),
                      warnings: [],
                    }),
              ]);
              warnings.push(
                ...financialSnapshotsResult.warnings,
                ...demographicSnapshotsResult.warnings,
              );

              await sendProgressNotification(
                ctx.mcpReq,
                progressToken,
                0.9,
                "Computing metrics and insights",
              );

              const financialSnapshots = financialSnapshotsResult.byDate;
              const demographicSnapshots = demographicSnapshotsResult.byDate;

              const startFinancials =
                financialSnapshots.get(`REPDTE:${start_repdte}`) ??
                new Map<number, InstitutionRecord>();
              const endFinancials =
                financialSnapshots.get(`REPDTE:${end_repdte}`) ??
                new Map<number, InstitutionRecord>();
              const startDemographics =
                demographicSnapshots.get(`REPDTE:${start_repdte}`) ??
                new Map<number, InstitutionRecord>();
              const endDemographics =
                demographicSnapshots.get(`REPDTE:${end_repdte}`) ??
                new Map<number, InstitutionRecord>();

              comparisons = candidateCerts
                .map((cert) => {
                  const startFinancial = startFinancials.get(cert);
                  const endFinancial = endFinancials.get(cert);
                  if (!startFinancial || !endFinancial) return null;
                  return buildSnapshotComparison(
                    cert,
                    rosterByCert.get(cert) ?? {},
                    startFinancial,
                    endFinancial,
                    startDemographics.get(cert),
                    endDemographics.get(cert),
                    start_repdte,
                    end_repdte,
                  );
                })
                .filter((comparison): comparison is ComparisonRecord => comparison !== null);
            }

            const sortedComparisons = sortComparisons(
              comparisons,
              sort_by,
              sort_order,
            );
            const ranked = sortedComparisons.slice(0, limit);
            const unrankedCount = comparisons.filter(
              (comparison) => asNumber(comparison[sort_by]) === null,
            ).length;
            if (unrankedCount > 0) {
              warnings.push(
                `${unrankedCount} of ${comparisons.length} institutions have no ${sort_by} value, so they come last and are not ranked.`,
              );
            }
            const output = buildAnalysisOutput({
              totalCandidates: candidateCerts.length,
              analyzedCount: comparisons.length,
              startRepdte: start_repdte,
              endRepdte: end_repdte,
              analysisMode: analysis_mode,
              sortBy: sort_by,
              sortOrder: sort_order,
              warnings,
              comparisons: ranked,
              insightComparisons: sortedComparisons,
              limitCount: ranked.length,
            });
            const textOutput = {
              ...output,
              insights: buildTopLevelInsights(ranked),
            };

            const text = truncateIfNeeded(
              [
                ...warnings.map((warning) => `Warning: ${warning}`),
                formatComparisonText(textOutput),
              ]
                .filter((value): value is string => value !== null)
                .join("\n\n"),
              CHARACTER_LIMIT,
              "Reduce the number of certs, narrow institution_filters, request fewer fields, or shorten the date range.",
            );

            await sendProgressNotification(
              ctx.mcpReq,
              progressToken,
              1,
              "Analysis complete",
            );

            return {
              content: [{ type: "text", text }],
              structuredContent: output,
            };
          },
        );
      } catch (err) {
        return formatToolError(err);
      }
    },
  );
}
