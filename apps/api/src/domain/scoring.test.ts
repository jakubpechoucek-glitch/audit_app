import { describe, expect, it } from 'vitest';
import { demoRuleSet } from './demo-rules';
import {
  ScoringError,
  calculateComposite,
  calculateResidual,
  validateRuleSet,
  worstCase,
  type RuleSetConfig,
} from './scoring';

const cfg: RuleSetConfig = { id: 'rs1', ...demoRuleSet() };

describe('calculateResidual (matrix lookup)', () => {
  it('maps pairs through the configured matrix', () => {
    expect(calculateResidual(cfg, 'H', 'PARTIAL')).toBe('HIGH');
    expect(calculateResidual(cfg, 'MH', 'EFFECTIVE')).toBe('MODERATE');
    expect(calculateResidual(cfg, 'M', 'EFFECTIVE')).toBe('LOW');
  });
  it('returns N/A when either side is not applicable', () => {
    expect(calculateResidual(cfg, 'NA', 'NA')).toBe('NA');
    expect(calculateResidual(cfg, 'H', 'NA')).toBe('NA');
  });
  it('is null while an answer is missing', () => {
    expect(calculateResidual(cfg, null, 'EFFECTIVE')).toBeNull();
    expect(calculateResidual(cfg, 'H', undefined)).toBeNull();
  });
  it('is driven by data: changing the matrix changes the result', () => {
    const changed = {
      ...cfg,
      matrix: cfg.matrix.map((m) =>
        m.inherentCode === 'H' && m.controlCode === 'PARTIAL' ? { ...m, residualCode: 'MODERATE' } : m,
      ),
    };
    expect(calculateResidual(changed, 'H', 'PARTIAL')).toBe('MODERATE');
  });
  it('fails loudly for an unmapped combination', () => {
    const broken = {
      ...cfg,
      matrix: cfg.matrix.filter((m) => !(m.inherentCode === 'L' && m.controlCode === 'PARTIAL')),
    };
    expect(() => calculateResidual(broken, 'L', 'PARTIAL')).toThrow(ScoringError);
  });
});

describe('weighted-average composite (reference-workbook shape)', () => {
  const comp = (h: number, mh: number, m: number, l: number, na = 0) =>
    calculateComposite(cfg, [
      ...Array(h).fill('HIGH'),
      ...Array(mh).fill('MOD_HIGH'),
      ...Array(m).fill('MODERATE'),
      ...Array(l).fill('LOW'),
      ...Array(na).fill('NA'),
    ]);

  it('reproduces workbook rows: counts, total, applicable, score, rating', () => {
    const a = comp(2, 4, 5, 0, 3); // total 8+12+10 = 30 over 11 applicable categories
    expect(a).toMatchObject({
      countHigh: 2,
      countModerateHigh: 4,
      countModerate: 5,
      countLow: 0,
      applicable: 11,
      score: '2.7273',
      rating: 'MOD_HIGH',
    });
    expect(comp(1, 3, 5, 2, 3)).toMatchObject({ applicable: 11, score: '2.2727', rating: 'MODERATE' });
    expect(comp(4, 3, 3, 1)).toMatchObject({ score: '2.9091', rating: 'MOD_HIGH' });
  });
  it('N/A categories never count', () => {
    expect(comp(0, 0, 0, 0, 14)).toMatchObject({ applicable: 0, score: null, rating: null });
  });
  it('threshold boundaries are inclusive and use the unrounded score', () => {
    expect(comp(1, 0, 0, 1).rating).toBe('MOD_HIGH'); // (4+1)/2 = 2.5 exactly
    expect(comp(1, 1, 0, 0).rating).toBe('HIGH'); // 3.5 exactly
    expect(comp(0, 0, 1, 1).rating).toBe('MODERATE'); // 1.5 exactly
    expect(comp(0, 0, 0, 3).rating).toBe('LOW');
    const q = calculateComposite(cfg, [
      ...Array(34).fill('HIGH'),
      ...Array(35).fill('MOD_HIGH'),
      ...Array(31).fill('MODERATE'),
    ]); // 136+105+62=303/100=3.03
    expect(q.rating).toBe('MOD_HIGH');
    const edge = calculateComposite(cfg, [...Array(69999).fill('HIGH'), ...Array(30001).fill('MOD_HIGH')]); // (279996+90003)/100000 = 3.69999
    expect(edge.rating).toBe('HIGH');
    const edge2 = calculateComposite(
      {
        ...cfg,
        thresholds: cfg.thresholds.map((t) => (t.ratingCode === 'HIGH' ? { ...t, minScore: '3.70000' } : t)),
      },
      [...Array(69999).fill('HIGH'), ...Array(30001).fill('MOD_HIGH')],
    );
    expect(edge2.score).toBe('3.7000');
    expect(edge2.rating).toBe('MOD_HIGH'); // 3.69999 < 3.7 although displayed score rounds to 3.7000
  });
  it('thresholds are configurable', () => {
    const stricter = {
      ...cfg,
      thresholds: cfg.thresholds.map((t) => (t.ratingCode === 'HIGH' ? { ...t, minScore: '3.0' } : t)),
    };
    expect(calculateComposite(stricter, ['HIGH', 'MOD_HIGH']).rating).toBe('HIGH');
  });
  it('rejects unknown residual codes', () => {
    expect(() => calculateComposite(cfg, ['BOGUS'])).toThrow(/Unknown residual/);
  });
  it('never uses floating point for scores', () => {
    expect(calculateComposite(cfg, ['HIGH', 'HIGH', 'MODERATE']).score).toBe('3.3333');
    expect(
      calculateComposite(cfg, ['LOW', 'LOW', 'MODERATE', 'MODERATE', 'MODERATE', 'MODERATE', 'MODERATE'])
        .score,
    ).toBe('1.7143');
  });
});

describe('alternative strategy via the strategy interface', () => {
  it('worst-case picks the highest applicable residual', () => {
    const r = worstCase.calculate({ ...cfg, compositeStrategy: 'WORST_CASE' }, ['LOW', 'MOD_HIGH', 'NA']);
    expect(r).toMatchObject({ rating: 'MOD_HIGH', applicable: 2, score: '3.0000' });
  });
});

describe('validateRuleSet', () => {
  it('accepts the demo rule set', () => expect(validateRuleSet(cfg)).toEqual([]));
  it('flags missing matrix cells, unknown codes and missing zero threshold', () => {
    const p = validateRuleSet({
      ...cfg,
      matrix: cfg.matrix.slice(1),
      thresholds: [
        { ratingCode: 'HIGH', minScore: '3' },
        { ratingCode: 'NOPE', minScore: '0' },
      ],
    });
    expect(p.some((x) => x.startsWith('Matrix is missing'))).toBe(true);
    expect(p.some((x) => x.includes('unknown composite code NOPE'))).toBe(true);
    const q = validateRuleSet({ ...cfg, thresholds: [{ ratingCode: 'HIGH', minScore: '3' }] });
    expect(q.some((x) => x.includes('start at 0'))).toBe(true);
  });
});
