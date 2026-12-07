import type { RuleSetConfig, RatingValue } from './scoring';

export const DEMO_RULE_SET_NAME = 'DEMO – NOT APPROVED FOR PRODUCTION';

const v = (
  scaleCode: RatingValue['scaleCode'],
  code: string,
  label: string,
  ordinal: number,
  weight: string,
  isNotApplicable = false,
): RatingValue => ({ scaleCode, code, label, ordinal, weight, isNotApplicable });

/**
 * DEMO scoring configuration for development and tests ONLY. It is derived from observations in the reference
 * workbook: 9 of the 12 inherent × control combinations were visible there (provenance REFERENCE_OBSERVED); the
 * remaining 3 are ASSUMED. Composite weights (4/3/2/1) and thresholds (1.5/2.5/3.5) mirror the workbook's composite
 * formulas. All of it is NEEDS_BUSINESS_CONFIRMATION – the UI flags it and production approval is blocked while active.
 */
export const demoRuleSet = (): Omit<RuleSetConfig, 'id'> => {
  const OBS = 'REFERENCE_OBSERVED';
  const ASM = 'ASSUMED';
  const rows: Array<[string, string, string, string]> = [
    ['H', 'EFFECTIVE', 'MOD_HIGH', OBS],
    ['H', 'PARTIAL', 'HIGH', OBS],
    ['H', 'INEFFECTIVE', 'HIGH', ASM],
    ['MH', 'EFFECTIVE', 'MODERATE', OBS],
    ['MH', 'PARTIAL', 'MOD_HIGH', OBS],
    ['MH', 'INEFFECTIVE', 'MOD_HIGH', OBS],
    ['M', 'EFFECTIVE', 'LOW', OBS],
    ['M', 'PARTIAL', 'MODERATE', OBS],
    ['M', 'INEFFECTIVE', 'MODERATE', OBS],
    ['L', 'EFFECTIVE', 'LOW', OBS],
    ['L', 'PARTIAL', 'LOW', ASM],
    ['L', 'INEFFECTIVE', 'LOW', ASM],
  ];
  const matrix = rows.map(([inherentCode, controlCode, residualCode, provenance]) => ({
    inherentCode,
    controlCode,
    residualCode,
    provenance,
  }));
  for (const i of ['H', 'MH', 'M', 'L', 'NA'])
    matrix.push({ inherentCode: i, controlCode: 'NA', residualCode: 'NA', provenance: 'NA_RULE' });
  for (const c of ['EFFECTIVE', 'PARTIAL', 'INEFFECTIVE'])
    matrix.push({ inherentCode: 'NA', controlCode: c, residualCode: 'NA', provenance: 'NA_RULE' });
  const residual = (scale: 'RESIDUAL' | 'COMPOSITE') => [
    v(scale, 'NA', 'N/A', 0, '0', true),
    v(scale, 'LOW', 'Low', 1, '1'),
    v(scale, 'MODERATE', 'Moderate', 2, '2'),
    v(scale, 'MOD_HIGH', 'Moderate-High', 3, '3'),
    v(scale, 'HIGH', 'High', 4, '4'),
  ];
  return {
    name: DEMO_RULE_SET_NAME,
    version: 1,
    isDemo: true,
    calculationRuleVersion: 'demo-1',
    compositeStrategy: 'WEIGHTED_AVERAGE',
    values: [
      v('INHERENT', 'NA', 'N/A', 0, '0', true),
      v('INHERENT', 'L', 'L', 1, '1'),
      v('INHERENT', 'M', 'M', 2, '2'),
      v('INHERENT', 'MH', 'MH', 3, '3'),
      v('INHERENT', 'H', 'H', 4, '4'),
      v('CONTROL', 'NA', 'N/A', 0, '0', true),
      v('CONTROL', 'EFFECTIVE', 'Effective', 1, '1'),
      v('CONTROL', 'PARTIAL', 'Partially Effective', 2, '2'),
      v('CONTROL', 'INEFFECTIVE', 'Ineffective', 3, '3'),
      ...residual('RESIDUAL'),
      ...residual('COMPOSITE'),
    ],
    matrix,
    thresholds: [
      { ratingCode: 'LOW', minScore: '0' },
      { ratingCode: 'MODERATE', minScore: '1.5' },
      { ratingCode: 'MOD_HIGH', minScore: '2.5' },
      { ratingCode: 'HIGH', minScore: '3.5' },
    ],
  };
};
