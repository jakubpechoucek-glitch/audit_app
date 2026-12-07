import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { AppError, notFound, unprocessable } from '../common/errors';
import { DbService, asQueryable } from '../db/db.service';
import { RuleSetConfig, validateRuleSet } from '../domain/scoring';
import { insertRuleSet } from './rule-set.repo';

@Injectable()
export class RuleSetService {
  private cache = new Map<string, RuleSetConfig>(); // only ACTIVE/RETIRED (immutable) sets are cached
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async load(id: string): Promise<RuleSetConfig> {
    const hit = this.cache.get(id);
    if (hit) return hit;
    const rs = await this.db.maybeOne('SELECT * FROM scoring_rule_sets WHERE id = $1', [id]);
    if (!rs) throw notFound('Scoring rule set');
    const values = await this.db.query(
      'SELECT scale_code, code, label, ordinal, weight::text AS weight, is_not_applicable FROM rating_values WHERE rule_set_id = $1 ORDER BY scale_code, ordinal',
      [id],
    );
    const matrix = await this.db.query(
      'SELECT inherent_code, control_code, residual_code, provenance FROM scoring_matrix_entries WHERE rule_set_id = $1 ORDER BY inherent_code, control_code',
      [id],
    );
    const thresholds = await this.db.query(
      'SELECT rating_code, min_score::text AS min_score FROM composite_risk_rules WHERE rule_set_id = $1 ORDER BY min_score',
      [id],
    );
    const cfg: RuleSetConfig = {
      id,
      name: rs.name,
      version: rs.version,
      isDemo: rs.is_demo,
      calculationRuleVersion: rs.calculation_rule_version,
      compositeStrategy: rs.composite_strategy,
      values: values.map((v) => ({
        scaleCode: v.scale_code,
        code: v.code,
        label: v.label,
        ordinal: v.ordinal,
        weight: v.weight,
        isNotApplicable: v.is_not_applicable,
      })),
      matrix: matrix.map((m) => ({
        inherentCode: m.inherent_code,
        controlCode: m.control_code,
        residualCode: m.residual_code,
        provenance: m.provenance,
      })),
      thresholds: thresholds.map((t) => ({ ratingCode: t.rating_code, minScore: t.min_score })),
    };
    if (rs.status !== 'DRAFT') this.cache.set(id, cfg);
    return cfg;
  }

  list() {
    return this.db
      .query(`SELECT id, name, version, status, is_demo, calculation_rule_version, composite_strategy, effective_from, activated_at, created_at,
        (SELECT count(*)::int FROM audit_cycles c WHERE c.scoring_rule_set_id = scoring_rule_sets.id) AS cycles_using
      FROM scoring_rule_sets ORDER BY name, version DESC`);
  }

  async detail(id: string) {
    const rs = await this.db.maybeOne(
      'SELECT id, name, version, status, is_demo, calculation_rule_version, composite_strategy, description, effective_from, activated_at FROM scoring_rule_sets WHERE id=$1',
      [id],
    );
    if (!rs) throw notFound('Scoring rule set');
    const cfg = await this.load(id);
    return {
      ...rs,
      values: cfg.values,
      matrix: cfg.matrix,
      thresholds: cfg.thresholds,
      problems: validateRuleSet(cfg),
      warning: rs.is_demo ? 'DEMO – NOT APPROVED FOR PRODUCTION' : null,
    };
  }

  async create(user: AuthUser, input: any, cloneOf?: string) {
    return this.db.tx(async () => {
      const max = await this.db.one(
        'SELECT COALESCE(max(version),0)::int AS v FROM scoring_rule_sets WHERE name = $1',
        [input.name],
      );
      const id = await insertRuleSet(
        asQueryable(this.db),
        { ...input, version: max.v + 1, isDemo: false },
        { status: 'DRAFT', createdBy: user.id },
      );
      await this.audit.record({
        action: 'RULE_SET_CREATED',
        entityType: 'scoring_rule_set',
        entityId: id,
        entityVersion: max.v + 1,
        after: {
          name: input.name,
          cloneOf: cloneOf ?? null,
          values: input.values.length,
          matrix: input.matrix.length,
        },
      });
      return this.detail(id);
    });
  }

  async replaceDraft(user: AuthUser, id: string, input: any) {
    return this.db.tx(async () => {
      const rs = await this.db.maybeOne('SELECT * FROM scoring_rule_sets WHERE id=$1 FOR UPDATE', [id]);
      if (!rs) throw notFound('Scoring rule set');
      if (rs.status !== 'DRAFT')
        throw new AppError(
          409,
          'RULE_SET_IMMUTABLE',
          'Only DRAFT rule sets can be edited; clone to create a new version',
        );
      const before = await this.detail(id);
      for (const t of ['rating_values', 'scoring_matrix_entries', 'composite_risk_rules'])
        await this.db.query(`DELETE FROM ${t} WHERE rule_set_id=$1`, [id]);
      await this.db.query(
        'UPDATE scoring_rule_sets SET name=$2, description=$3, effective_from=$4, calculation_rule_version=$5, composite_strategy=$6 WHERE id=$1',
        [
          id,
          input.name,
          input.description ?? null,
          input.effectiveFrom ?? null,
          input.calculationRuleVersion,
          input.compositeStrategy,
        ],
      );
      for (const v of input.values)
        await this.db.query(
          'INSERT INTO rating_values (rule_set_id, scale_code, code, label, ordinal, weight, is_not_applicable) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [id, v.scaleCode, v.code, v.label, v.ordinal, v.weight, v.isNotApplicable],
        );
      for (const m of input.matrix)
        await this.db.query(
          'INSERT INTO scoring_matrix_entries (rule_set_id, inherent_code, control_code, residual_code, provenance) VALUES ($1,$2,$3,$4,$5)',
          [id, m.inherentCode, m.controlCode, m.residualCode, m.provenance],
        );
      for (const t of input.thresholds)
        await this.db.query(
          'INSERT INTO composite_risk_rules (rule_set_id, rating_code, min_score) VALUES ($1,$2,$3)',
          [id, t.ratingCode, t.minScore],
        );
      const after = await this.detail(id);
      await this.audit.record({
        action: 'RULE_SET_UPDATED',
        entityType: 'scoring_rule_set',
        entityId: id,
        entityVersion: rs.version,
        before,
        after,
      });
      return after;
    });
  }

  async activate(user: AuthUser, id: string, reason: string) {
    return this.db.tx(async () => {
      const rs = await this.db.maybeOne('SELECT * FROM scoring_rule_sets WHERE id=$1 FOR UPDATE', [id]);
      if (!rs) throw notFound('Scoring rule set');
      if (rs.status !== 'DRAFT')
        throw new AppError(409, 'RULE_SET_NOT_DRAFT', 'Only DRAFT rule sets can be activated');
      const problems = validateRuleSet(await this.load(id));
      if (problems.length)
        throw unprocessable('RULE_SET_INVALID', 'Rule set is incomplete or inconsistent', problems);
      await this.db.query(
        `UPDATE scoring_rule_sets SET status='RETIRED', effective_to = current_date WHERE name=$1 AND status='ACTIVE' AND id <> $2`,
        [rs.name, id],
      );
      await this.db.query(
        `UPDATE scoring_rule_sets SET status='ACTIVE', activated_at=now(), activated_by=$2, effective_from=COALESCE(effective_from, current_date) WHERE id=$1`,
        [id, user.id],
      );
      this.cache.delete(id);
      await this.audit.record({
        action: 'RULE_SET_ACTIVATED',
        entityType: 'scoring_rule_set',
        entityId: id,
        entityVersion: rs.version,
        reason,
        after: { name: rs.name, version: rs.version, isDemo: rs.is_demo },
      });
      return this.detail(id);
    });
  }

  /** Whether a production approval must be refused because demo rules are in force for this rule set. */
  async isDemo(id: string): Promise<boolean> {
    return (await this.load(id)).isDemo;
  }
}
