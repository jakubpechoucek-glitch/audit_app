import { Inject, Injectable } from '@nestjs/common';
import type { Env } from '@audit/config';
import { AccessService } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { AppError, notFound, unprocessable } from '../common/errors';
import { ENV } from '../common/env';
import { SettingsService } from '../common/settings.service';
import { DbService } from '../db/db.service';

export interface AiProvider {
  name: string;
  model: string;
  modelVersion: string;
  suggest(input: { purpose: string; text: string }): Promise<{ text: string }>;
}
/** Deterministic stand-in; used only in development/test. */
export class MockAiProvider implements AiProvider {
  name = 'mock';
  model = 'mock-model';
  modelVersion = '0';
  async suggest(i: { purpose: string; text: string }) {
    return {
      text: `[MOCK SUGGESTION – not real AI output] Consider documenting evidence for: ${i.text.slice(0, 120)}`,
    };
  }
}
const TEMPLATE_VERSION = 'rationale-draft/1';

/**
 * AI governance: disabled unless BOTH the AI_PROVIDER env var and the `ai.enabled` setting allow it. Suggestions are stored with
 * provenance, are advisory only, require an explicit human decision, and can never approve or transition anything.
 */
@Injectable()
export class AiService {
  private readonly provider: AiProvider | null;
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(ENV) env: Env,
  ) {
    this.provider = env.AI_PROVIDER === 'mock' ? new MockAiProvider() : null;
  }

  async status() {
    return {
      providerConfigured: !!this.provider,
      settingEnabled: !!(await this.settings.get('ai.enabled')),
      active: !!this.provider && !!(await this.settings.get('ai.enabled')),
      policy: 'AI output is advisory only and can never approve, submit or change a rating.',
    };
  }

  async suggestRationale(user: AuthUser, assessmentId: string, itemId: string) {
    const st = await this.status();
    if (!st.active) throw new AppError(409, 'AI_DISABLED', 'AI assistance is not enabled');
    const a = await this.access.assertAssessmentVisible(user, assessmentId);
    const it = await this.db.maybeOne(
      'SELECT id, inherent_rationale FROM risk_assessment_items WHERE id=$1 AND assessment_id=$2',
      [itemId, a.id],
    );
    if (!it) throw notFound('Assessment item');
    // Only the auditor-written rationale (no entity names, no attachments) is passed on.
    const out = await this.provider!.suggest({
      purpose: 'RATIONALE_DRAFT',
      text: it.inherent_rationale ?? '',
    });
    const row = await this.db.one(
      `INSERT INTO ai_suggestions (purpose, subject_type, subject_id, requested_by, provider, model, model_version, prompt_template_version, generated_at, source_references, original_suggestion) VALUES ('RATIONALE_DRAFT','ASSESSMENT_ITEM',$1,$2,$3,$4,$5,$6,now(),$7,$8) RETURNING *`,
      [
        itemId,
        user.id,
        this.provider!.name,
        this.provider!.model,
        this.provider!.modelVersion,
        TEMPLATE_VERSION,
        JSON.stringify([{ type: 'assessment_item', id: itemId }]),
        out.text,
      ],
    );
    await this.audit.record({
      action: 'AI_SUGGESTION_CREATED',
      entityType: 'ai_suggestion',
      entityId: row.id,
      metadata: { provider: row.provider, model: row.model, template: TEMPLATE_VERSION, itemId },
    });
    return row;
  }

  async decide(
    user: AuthUser,
    id: string,
    d: { decision: 'ACCEPTED' | 'EDITED' | 'REJECTED'; finalValue?: string },
  ) {
    return this.db.tx(async () => {
      const s = /^[0-9a-f-]{36}$/i.test(id)
        ? await this.db.maybeOne('SELECT * FROM ai_suggestions WHERE id=$1 FOR UPDATE', [id])
        : null;
      if (!s || s.requested_by !== user.id) throw notFound('AI suggestion');
      if (s.status !== 'PENDING')
        throw new AppError(409, 'ALREADY_DECIDED', 'This suggestion has already been decided');
      if (d.decision === 'EDITED' && !d.finalValue?.trim())
        throw unprocessable('FINAL_VALUE_REQUIRED', 'Provide the edited text');
      const final =
        d.decision === 'ACCEPTED' ? s.original_suggestion : d.decision === 'EDITED' ? d.finalValue : null;
      const upd = await this.db.one(
        'UPDATE ai_suggestions SET status=$2, final_value=$3, decided_by=$4, decided_at=now() WHERE id=$1 RETURNING *',
        [id, d.decision, final, user.id],
      );
      // The text is returned to the human, who must still save it through the normal (audited) assessment endpoint.
      await this.audit.record({
        action: 'AI_SUGGESTION_DECIDED',
        entityType: 'ai_suggestion',
        entityId: id,
        before: { status: 'PENDING' },
        after: { status: d.decision },
      });
      return upd;
    });
  }
}
