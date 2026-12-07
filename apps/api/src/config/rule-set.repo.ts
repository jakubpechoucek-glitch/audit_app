import type { Queryable } from '../db/seed-reference';
import type { RuleSetConfig } from '../domain/scoring';

export async function insertRuleSet(
  q: Queryable,
  cfg: Omit<RuleSetConfig, 'id'> & { description?: string | null; effectiveFrom?: string | null },
  meta: { status: 'DRAFT' | 'ACTIVE'; createdBy: string | null },
): Promise<string> {
  const rs = await q.query(
    `INSERT INTO scoring_rule_sets (name, version, status, is_demo, calculation_rule_version, composite_strategy, description, effective_from, created_by, activated_at, activated_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, CASE WHEN $3 = 'ACTIVE' THEN now() END, CASE WHEN $3 = 'ACTIVE' THEN $9::uuid END) RETURNING id`,
    [
      cfg.name,
      cfg.version,
      meta.status,
      cfg.isDemo,
      cfg.calculationRuleVersion,
      cfg.compositeStrategy,
      cfg.description ?? null,
      cfg.effectiveFrom ?? null,
      meta.createdBy,
    ],
  );
  const id = rs.rows[0].id as string;
  for (const v of cfg.values)
    await q.query(
      'INSERT INTO rating_values (rule_set_id, scale_code, code, label, ordinal, weight, is_not_applicable) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [id, v.scaleCode, v.code, v.label, v.ordinal, v.weight, v.isNotApplicable],
    );
  for (const m of cfg.matrix)
    await q.query(
      'INSERT INTO scoring_matrix_entries (rule_set_id, inherent_code, control_code, residual_code, provenance) VALUES ($1,$2,$3,$4,$5)',
      [id, m.inherentCode, m.controlCode, m.residualCode, m.provenance ?? 'CONFIGURED'],
    );
  for (const t of cfg.thresholds)
    await q.query(
      'INSERT INTO composite_risk_rules (rule_set_id, rating_code, min_score) VALUES ($1,$2,$3)',
      [id, t.ratingCode, t.minScore],
    );
  return id;
}
