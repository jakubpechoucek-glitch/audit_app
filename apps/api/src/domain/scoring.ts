import Decimal from 'decimal.js';

/**
 * Pure, side-effect-free scoring domain. NOTHING about the mapping inherent × control → residual or the composite
 * thresholds is hard-coded here: everything comes from a versioned rule set loaded from the database.
 * The production formula is NEEDS_BUSINESS_CONFIRMATION.
 */
export type ScaleCode = 'INHERENT' | 'CONTROL' | 'RESIDUAL' | 'COMPOSITE';
export const NA = 'NA';

export interface RatingValue {
  scaleCode: ScaleCode;
  code: string;
  label: string;
  ordinal: number;
  weight: string;
  isNotApplicable: boolean;
}
export interface RuleSetConfig {
  id: string;
  name: string;
  version: number;
  isDemo: boolean;
  calculationRuleVersion: string;
  compositeStrategy: 'WEIGHTED_AVERAGE' | 'WORST_CASE';
  values: RatingValue[];
  matrix: Array<{ inherentCode: string; controlCode: string; residualCode: string; provenance?: string }>;
  thresholds: Array<{ ratingCode: string; minScore: string }>;
}

export class ScoringError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const key = (i: string, c: string) => `${i}|${c}`;

export function matrixIndex(cfg: RuleSetConfig): Map<string, string> {
  return new Map(cfg.matrix.map((m) => [key(m.inherentCode, m.controlCode), m.residualCode]));
}
export const valuesOf = (cfg: RuleSetConfig, scale: ScaleCode) =>
  cfg.values.filter((v) => v.scaleCode === scale).sort((a, b) => a.ordinal - b.ordinal);

/** Residual rating for an (inherent, control) pair, or null while either is still unanswered. */
export function calculateResidual(
  cfg: RuleSetConfig,
  inherent: string | null | undefined,
  control: string | null | undefined,
): string | null {
  if (!inherent || !control) return null;
  const r = matrixIndex(cfg).get(key(inherent, control));
  if (!r)
    throw new ScoringError(
      'UNMAPPED_COMBINATION',
      `Scoring rule set "${cfg.name}" v${cfg.version} has no residual rating for ${inherent} × ${control}`,
    );
  return r;
}

export interface CompositeResult {
  countHigh: number;
  countModerateHigh: number;
  countModerate: number;
  countLow: number;
  applicable: number;
  score: string | null; // decimal string, 4 dp
  rating: string | null; // composite rating code (null = nothing applicable / not yet calculable)
  strategy: string;
  ruleSetId: string;
}

export interface CompositeStrategy {
  readonly id: RuleSetConfig['compositeStrategy'];
  calculate(cfg: RuleSetConfig, residualCodes: Array<string | null>): CompositeResult;
}

const FOUR = {
  HIGH: 'countHigh',
  MOD_HIGH: 'countModerateHigh',
  MODERATE: 'countModerate',
  LOW: 'countLow',
} as const;

function tally(cfg: RuleSetConfig, residualCodes: Array<string | null>) {
  const residual = new Map(valuesOf(cfg, 'RESIDUAL').map((v) => [v.code, v]));
  const counts: Record<string, number> = {};
  let applicable = 0;
  for (const c of residualCodes) {
    if (!c) continue;
    const v = residual.get(c);
    if (!v) throw new ScoringError('UNKNOWN_RESIDUAL', `Unknown residual rating "${c}"`);
    if (v.isNotApplicable) continue;
    applicable++;
    counts[c] = (counts[c] ?? 0) + 1;
  }
  return { counts, applicable, residual };
}
function base(cfg: RuleSetConfig, counts: Record<string, number>, applicable: number) {
  return {
    countHigh: counts.HIGH ?? 0,
    countModerateHigh: counts.MOD_HIGH ?? 0,
    countModerate: counts.MODERATE ?? 0,
    countLow: counts.LOW ?? 0,
    applicable,
    strategy: cfg.compositeStrategy,
    ruleSetId: cfg.id,
  };
}
const ratingForScore = (cfg: RuleSetConfig, score: Decimal) => {
  const sorted = [...cfg.thresholds].sort((a, b) => new Decimal(b.minScore).comparedTo(a.minScore));
  // Compare the UNROUNDED score with the thresholds (rounding only applies to the stored / displayed value).
  return sorted.find((t) => score.greaterThanOrEqualTo(t.minScore))?.ratingCode ?? null;
};

/** Σ(count × weight) ÷ applicable categories → threshold lookup (mirrors the structure of the reference workbook). */
export const weightedAverage: CompositeStrategy = {
  id: 'WEIGHTED_AVERAGE',
  calculate(cfg, residualCodes) {
    const { counts, applicable, residual } = tally(cfg, residualCodes);
    if (applicable === 0) return { ...base(cfg, counts, 0), score: null, rating: null };
    const total = Object.entries(counts).reduce(
      (s, [code, n]) => s.plus(new Decimal(residual.get(code)!.weight).times(n)),
      new Decimal(0),
    );
    const avg = total.div(applicable);
    return {
      ...base(cfg, counts, applicable),
      score: avg.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4),
      rating: ratingForScore(cfg, avg),
    };
  },
};

/** Alternative strategy (demonstrates the extension point): the worst applicable residual rating wins. */
export const worstCase: CompositeStrategy = {
  id: 'WORST_CASE',
  calculate(cfg, residualCodes) {
    const { counts, applicable, residual } = tally(cfg, residualCodes);
    if (applicable === 0) return { ...base(cfg, counts, 0), score: null, rating: null };
    const worst = Object.keys(counts)
      .map((c) => residual.get(c)!)
      .sort((a, b) => b.ordinal - a.ordinal)[0]!;
    const composite = valuesOf(cfg, 'COMPOSITE').find((v) => v.code === worst.code);
    return {
      ...base(cfg, counts, applicable),
      score: new Decimal(worst.weight).toFixed(4),
      rating: composite?.code ?? worst.code,
    };
  },
};

const STRATEGIES: Record<string, CompositeStrategy> = {
  WEIGHTED_AVERAGE: weightedAverage,
  WORST_CASE: worstCase,
};
export function strategyFor(cfg: RuleSetConfig): CompositeStrategy {
  const s = STRATEGIES[cfg.compositeStrategy];
  if (!s) throw new ScoringError('UNKNOWN_STRATEGY', `Unknown composite strategy ${cfg.compositeStrategy}`);
  return s;
}
export function calculateComposite(cfg: RuleSetConfig, residualCodes: Array<string | null>): CompositeResult {
  return strategyFor(cfg).calculate(cfg, residualCodes);
}

/** Structural validation before a rule set may be activated. Returns human-readable problems. */
export function validateRuleSet(cfg: RuleSetConfig): string[] {
  const problems: string[] = [];
  const codes = (s: ScaleCode) => new Set(valuesOf(cfg, s).map((v) => v.code));
  for (const s of ['INHERENT', 'CONTROL', 'RESIDUAL', 'COMPOSITE'] as ScaleCode[])
    if (!codes(s).size) problems.push(`Scale ${s} has no rating values`);
  if (problems.length) return problems;
  const idx = matrixIndex(cfg);
  for (const i of codes('INHERENT'))
    for (const c of codes('CONTROL')) if (!idx.has(key(i, c))) problems.push(`Matrix is missing ${i} × ${c}`);
  for (const m of cfg.matrix) {
    if (!codes('INHERENT').has(m.inherentCode))
      problems.push(`Matrix references unknown inherent code ${m.inherentCode}`);
    if (!codes('CONTROL').has(m.controlCode))
      problems.push(`Matrix references unknown control code ${m.controlCode}`);
    if (!codes('RESIDUAL').has(m.residualCode))
      problems.push(`Matrix references unknown residual code ${m.residualCode}`);
  }
  for (const t of cfg.thresholds)
    if (!codes('COMPOSITE').has(t.ratingCode))
      problems.push(`Threshold references unknown composite code ${t.ratingCode}`);
  if (cfg.compositeStrategy === 'WEIGHTED_AVERAGE') {
    if (!cfg.thresholds.length) problems.push('Composite thresholds are required for WEIGHTED_AVERAGE');
    else if (!cfg.thresholds.some((t) => new Decimal(t.minScore).isZero()))
      problems.push('One composite threshold must start at 0 so every score maps to a rating');
  }
  for (const v of cfg.values)
    if (!/^\d+(\.\d+)?$/.test(v.weight))
      problems.push(`Weight for ${v.scaleCode}/${v.code} is not a decimal`);
  return problems;
}
