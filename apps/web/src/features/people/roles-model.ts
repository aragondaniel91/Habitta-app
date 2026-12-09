import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { peopleApi } from './api';
import type { Building, CondominiumRelationshipType } from './types';
import type { PropertyTopology } from '../../lib/unit-domain';

/*
 * Epic #515 Release C3: what the roles screens adapt to, and the closed capability catalog.
 * The server decides every permission; these helpers only shape choices and wording.
 */

export type RolesContext = {
  propertyTopology: PropertyTopology;
  chargeScope: 'unit' | 'building';
  buildings: Building[];
};

export type CapabilityCode =
  | 'unit.finance_read'
  | 'unit.payments_submit'
  | 'community.announcements_manage'
  | 'community.requests_manage'
  | 'board.reports_read';

export type CapabilityCatalogEntry = {
  code: CapabilityCode;
  scope_kind: 'unit' | 'condominium';
  label: string;
  description: string;
};

export type CapabilityGrant = {
  id: string;
  capability_code: CapabilityCode;
  unit_id: string | null;
  starts_at: string;
  ends_at: string | null;
  note: string | null;
  created_at: string;
  revoked_at: string | null;
  revocation_reason: string | null;
  units?: { id: string; code: string; buildings?: { id: string; name: string } | null } | null;
};

export type BoardMember = {
  id: string;
  person_id: string;
  relationship_type: 'board_member' | 'representative' | 'household_responsible';
  title: string | null;
  starts_at: string;
  ends_at: string | null;
  term_ends_on: string | null;
  revoked_at: string | null;
  building_id: string | null;
  people?: { id: string; first_name: string; last_name: string; email?: string | null } | null;
  buildings?: { id: string; name: string } | null;
};

/** D5/D6: a single home has household responsibles and no board; everyone else the reverse. */
export function communityRelationshipChoices(
  topology: PropertyTopology | undefined,
): CondominiumRelationshipType[] {
  const common: CondominiumRelationshipType[] = [
    'administrator_contact',
    'representative',
    'emergency_contact',
    'other',
  ];
  return topology === 'single_home'
    ? ['household_responsible', ...common]
    : ['board_member', ...common];
}

export function representativeLabel(buildingName?: string | null) {
  return buildingName ? `Representante de ${buildingName}` : 'Representante legal';
}

/** "Vigente", "Programada" or "Finalizada" from the period and the revocation, evaluated now. */
export function grantState(
  grant: Pick<CapabilityGrant, 'starts_at' | 'ends_at' | 'revoked_at'>,
  now = new Date(),
): 'active' | 'scheduled' | 'ended' {
  if (grant.revoked_at) return 'ended';
  if (grant.ends_at && new Date(grant.ends_at).getTime() <= now.getTime()) return 'ended';
  if (new Date(grant.starts_at).getTime() > now.getTime()) return 'scheduled';
  return 'active';
}

export function boardMemberState(
  member: Pick<BoardMember, 'ends_at' | 'revoked_at' | 'term_ends_on'>,
  today: string,
): 'current' | 'overdue' | 'ended' {
  if (member.revoked_at || (member.ends_at && member.ends_at < today)) return 'ended';
  if (member.term_ends_on && member.term_ends_on < today) return 'overdue';
  return 'current';
}

/** D3: the warning shown for a unit's participation; never blocks anything. */
export function participationWarning(status: {
  owners: number;
  known_percentage: number | string;
  unknown_owners: number;
}) {
  if (status.owners === 0) return null;
  const known = Number(status.known_percentage);
  if (status.unknown_owners > 0)
    return `Participación incompleta: ${known.toLocaleString('es-VE')}% conocido y ${status.unknown_owners} propietario(s) sin porcentaje.`;
  if (known < 100) return `Participación incompleta: suma ${known.toLocaleString('es-VE')}%.`;
  return null;
}

export function useRolesContext(condominiumId: string, session: Session) {
  const [context, setContext] = useState<RolesContext | null>(null);
  useEffect(() => {
    let cancelled = false;
    setContext(null);
    peopleApi<RolesContext>(`/v1/condominiums/${condominiumId}/roles/context`, session)
      .then((value) => {
        if (cancelled) return;
        setContext(
          value && typeof value.propertyTopology === 'string'
            ? { ...value, buildings: Array.isArray(value.buildings) ? value.buildings : [] }
            : null,
        );
      })
      .catch(() => {
        if (!cancelled) setContext(null);
      });
    return () => {
      cancelled = true;
    };
  }, [condominiumId, session]);
  return context;
}
