import { describe, expect, it } from 'vitest';
import {
  boardMemberState,
  communityRelationshipChoices,
  grantState,
  participationWarning,
  representativeLabel,
} from './roles-model';
import {
  allowedUnitTypes,
  defaultUnitType,
  supportsBuildingStructure,
} from '../../lib/unit-domain';
import {
  buildingNamesFromInput,
  createEmptyAdminOnboardingInput,
  validateAdminOnboarding,
} from '../../lib/adminOnboarding';

describe('Release C3 roles model (Epic #515)', () => {
  it('D5/D6: offers a board everywhere except in a single home, which gets household responsibles', () => {
    expect(communityRelationshipChoices('multi_building_complex')).toContain('board_member');
    expect(communityRelationshipChoices('multi_building_complex')).not.toContain(
      'household_responsible',
    );
    expect(communityRelationshipChoices('single_home')[0]).toBe('household_responsible');
    expect(communityRelationshipChoices('single_home')).not.toContain('board_member');
  });

  it('D5: names the building a representative speaks for', () => {
    expect(representativeLabel('Torre 2')).toBe('Representante de Torre 2');
    expect(representativeLabel(null)).toBe('Representante legal');
  });

  it('D4/D1: a capability is scheduled, active or ended by its period and revocation', () => {
    const now = new Date('2026-12-09T12:00:00Z');
    expect(
      grantState({ starts_at: '2026-12-10T00:00:00Z', ends_at: null, revoked_at: null }, now),
    ).toBe('scheduled');
    expect(
      grantState({ starts_at: '2026-12-01T00:00:00Z', ends_at: null, revoked_at: null }, now),
    ).toBe('active');
    expect(
      grantState(
        { starts_at: '2026-12-01T00:00:00Z', ends_at: null, revoked_at: '2026-12-09T11:00:00Z' },
        now,
      ),
    ).toBe('ended');
    expect(
      grantState(
        { starts_at: '2026-12-01T00:00:00Z', ends_at: '2026-12-09T11:59:00Z', revoked_at: null },
        now,
      ),
    ).toBe('ended');
  });

  it('D1/P21: a revoked seat is over at once; a passed planned end only warns', () => {
    expect(
      boardMemberState(
        { ends_at: '2026-12-09', revoked_at: '2026-12-09T10:00:00Z', term_ends_on: null },
        '2026-12-09',
      ),
    ).toBe('ended');
    expect(
      boardMemberState(
        { ends_at: null, revoked_at: null, term_ends_on: '2026-12-01' },
        '2026-12-09',
      ),
    ).toBe('overdue');
    expect(
      boardMemberState(
        { ends_at: null, revoked_at: null, term_ends_on: '2027-12-01' },
        '2026-12-09',
      ),
    ).toBe('current');
  });

  it('D3: incomplete participation warns and complete participation does not', () => {
    expect(participationWarning({ owners: 2, known_percentage: 60, unknown_owners: 1 })).toContain(
      '60% conocido',
    );
    expect(
      participationWarning({ owners: 2, known_percentage: '75', unknown_owners: 0 }),
    ).toContain('suma 75%');
    expect(
      participationWarning({ owners: 2, known_percentage: 100, unknown_owners: 0 }),
    ).toBeNull();
    expect(participationWarning({ owners: 0, known_percentage: 0, unknown_owners: 0 })).toBeNull();
  });
});

describe('Release C3 topology (P15, P16, D6)', () => {
  it('a single home has only a house and no building structure', () => {
    expect(allowedUnitTypes('single_home')).toEqual(['house']);
    expect(defaultUnitType('single_home')).toBe('house');
    expect(supportsBuildingStructure('single_home')).toBe(false);
  });

  it('a single home needs no counts in the onboarding', () => {
    const input = {
      ...createEmptyAdminOnboardingInput('org'),
      condominiumName: 'Casa Rivas',
      addressLine1: 'Calle 1',
      city: 'Caracas',
      propertyTopology: 'single_home' as const,
    };
    expect(validateAdminOnboarding(input, true)).toEqual({});
  });

  it('whole-building billing needs one distinct name per declared building', () => {
    const base = {
      ...createEmptyAdminOnboardingInput('org'),
      condominiumName: 'Residencias',
      addressLine1: 'Av. 1',
      city: 'Caracas',
      propertyTopology: 'multi_building_complex' as const,
      declaredBuildingCount: '3',
      chargeScope: 'building' as const,
    };
    expect(
      validateAdminOnboarding({ ...base, buildingNames: 'Edificio 1\nEdificio 2' }, true)
        .buildingNames,
    ).toBeTruthy();
    expect(
      validateAdminOnboarding(
        { ...base, buildingNames: 'Edificio 1\nedificio 1\nEdificio 3' },
        true,
      ).buildingNames,
    ).toBe('Cada edificio necesita un nombre distinto.');
    expect(
      validateAdminOnboarding(
        { ...base, buildingNames: 'Edificio 1\n\n Edificio 2 \nEdificio 3' },
        true,
      ),
    ).toEqual({});
    expect(buildingNamesFromInput({ buildingNames: ' A \n\nB\n' })).toEqual(['A', 'B']);
    expect(
      validateAdminOnboarding({ ...base, chargeScope: 'unit', buildingNames: '' }, true),
    ).toEqual({});
  });
});
