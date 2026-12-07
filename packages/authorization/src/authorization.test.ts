import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ROLES,
  PERMISSIONS,
  decideEntityAccess,
  entityVisibilityRule,
  hasPermission,
  violatesSegregation,
  type Principal,
} from './index';

const mk = (perms: string[], id = 'u1', dept: string | null = null): Principal => ({
  id,
  departmentId: dept,
  permissions: new Set(perms),
});
const facts = (o: Partial<Parameters<typeof decideEntityAccess>[1]> = {}) => ({
  entityId: 'e1',
  classification: 'INTERNAL' as const,
  ownerUserId: null,
  departmentIds: [],
  hasGrant: false,
  ...o,
});

describe('role catalogue', () => {
  it('only references known permissions', () => {
    for (const r of DEFAULT_ROLES) for (const p of r.permissions) expect(PERMISSIONS).toHaveProperty(p);
  });
  it('System Administrator cannot read audit content', () => {
    const admin = DEFAULT_ROLES.find((r) => r.code === 'SYSTEM_ADMIN')!;
    expect(admin.permissions.some((p) => p.startsWith('universe.view') || p.startsWith('assessment.'))).toBe(
      false,
    );
  });
  it('defines the ten required roles', () => expect(DEFAULT_ROLES).toHaveLength(10));
});

describe('decideEntityAccess', () => {
  it('denies without any universe permission', () => {
    expect(decideEntityAccess(mk([]), facts()).allowed).toBe(false);
  });
  it('allows INTERNAL for view.all', () => {
    expect(decideEntityAccess(mk(['universe.view.all']), facts()).allowed).toBe(true);
  });
  it('hides CONFIDENTIAL/RESTRICTED from plain view.all', () => {
    const p = mk(['universe.view.all']);
    expect(decideEntityAccess(p, facts({ classification: 'CONFIDENTIAL' })).allowed).toBe(false);
    expect(decideEntityAccess(p, facts({ classification: 'RESTRICTED' })).allowed).toBe(false);
  });
  it('classification permissions open exactly their level', () => {
    const p = mk(['universe.view.all', 'universe.view.confidential']);
    expect(decideEntityAccess(p, facts({ classification: 'CONFIDENTIAL' })).allowed).toBe(true);
    expect(decideEntityAccess(p, facts({ classification: 'RESTRICTED' })).allowed).toBe(false);
  });
  it('explicit grant, owner and department open restricted records', () => {
    const p = mk(['universe.view.all'], 'u1', 'd1');
    expect(decideEntityAccess(p, facts({ classification: 'RESTRICTED', hasGrant: true })).allowed).toBe(true);
    expect(decideEntityAccess(p, facts({ classification: 'RESTRICTED', ownerUserId: 'u1' })).allowed).toBe(
      true,
    );
    expect(
      decideEntityAccess(p, facts({ classification: 'RESTRICTED', departmentIds: ['d1'] })).allowed,
    ).toBe(true);
  });
  it('view.own never sees INTERNAL records it does not own', () => {
    const p = mk(['universe.view.own'], 'u1', 'd1');
    expect(decideEntityAccess(p, facts()).allowed).toBe(false);
    expect(decideEntityAccess(p, facts({ ownerUserId: 'u1' })).allowed).toBe(true);
  });
});

describe('entityVisibilityRule', () => {
  it('maps permissions to modes', () => {
    expect(entityVisibilityRule(mk([])).mode).toBe('none');
    expect(entityVisibilityRule(mk(['universe.view.own'])).mode).toBe('own');
    const r = entityVisibilityRule(mk(['universe.view.all', 'universe.view.restricted']));
    expect(r.classifications).toEqual(['INTERNAL', 'RESTRICTED']);
  });
});

describe('misc', () => {
  it('hasPermission works with arrays and sets', () => {
    expect(hasPermission({ permissions: ['plan.view'] }, 'plan.view')).toBe(true);
    expect(hasPermission({ permissions: new Set<string>() }, 'plan.view')).toBe(false);
  });
  it('detects segregation-of-duties violations', () => {
    expect(violatesSegregation('a', ['b', null, 'a'])).toBe(true);
    expect(violatesSegregation('a', ['b', undefined])).toBe(false);
  });
});
