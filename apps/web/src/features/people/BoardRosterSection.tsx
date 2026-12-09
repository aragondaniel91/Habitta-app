import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { InlineNotice, WorkspaceSection } from '../../components/WorkspaceUi';
import { Badge } from '../../components/ui';
import { peopleApi } from './api';
import { boardMemberState, representativeLabel } from './roles-model';
import type { BoardMember } from './roles-model';
import type { PropertyTopology } from '../../lib/unit-domain';
import './people-v3.css';

/*
 * Epic #515 Release C3 (P21, D5, D6): who governs the condominium today. One board per
 * condominium, representatives per building where there are buildings, and household responsibles
 * in a single home. Read-only here: seats are appointed and closed from Personas, where the server
 * checks who may do it.
 */
type Props = { condominiumId: string; session: Session; propertyTopology: PropertyTopology };

function localToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function formatDate(value: string) {
  return new Date(`${value}T00:00:00`).toLocaleDateString('es-VE', { dateStyle: 'medium' });
}

function personName(member: BoardMember) {
  return member.people
    ? `${member.people.first_name} ${member.people.last_name}`.trim()
    : 'Persona';
}

export function BoardRosterSection({ condominiumId, session, propertyTopology }: Props) {
  const [members, setMembers] = useState<BoardMember[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setMembers(null);
    peopleApi<{ members: BoardMember[] }>(`/v1/condominiums/${condominiumId}/board`, session)
      .then((result) => {
        if (!cancelled) setMembers(result.members);
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : 'No disponible.');
      });
    return () => {
      cancelled = true;
    };
  }, [condominiumId, session]);

  const singleHome = propertyTopology === 'single_home';
  const today = localToday();
  const current = (members ?? []).filter((member) => boardMemberState(member, today) !== 'ended');
  const board = current.filter((member) => member.relationship_type === 'board_member');
  const representatives = current.filter((member) => member.relationship_type === 'representative');
  const household = current.filter(
    (member) => member.relationship_type === 'household_responsible',
  );
  const past = (members ?? []).length - current.length;

  const renderList = (items: BoardMember[], empty: string) =>
    items.length ? (
      <div className="people-v3-history__list">
        {items.map((member) => {
          const overdue = boardMemberState(member, today) === 'overdue';
          return (
            <article key={member.id}>
              <div>
                <strong>{personName(member)}</strong>
                <span>
                  {member.relationship_type === 'representative'
                    ? representativeLabel(member.buildings?.name)
                    : member.title || 'Sin cargo adicional'}
                </span>
                <small>
                  Desde {formatDate(member.starts_at)}
                  {member.term_ends_on ? ` · fin previsto ${formatDate(member.term_ends_on)}` : ''}
                </small>
              </div>
              <Badge tone={overdue ? 'warning' : 'success'}>
                {overdue ? 'Periodo vencido: renueva o cierra' : 'Vigente'}
              </Badge>
            </article>
          );
        })}
      </div>
    ) : (
      <p className="people-v3-muted">{empty}</p>
    );

  return (
    <WorkspaceSection
      description={
        singleHome
          ? 'La casa no tiene Junta. Quien la administra puede designar responsables del hogar con permisos limitados.'
          : 'Una Junta por condominio. Los representantes de edificio no tienen acceso financiero por serlo. Se designan y cierran desde Personas.'
      }
      eyebrow="Gobierno"
      title={singleHome ? 'Responsables del hogar' : 'Junta de condominio'}
    >
      {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
      {members === null && !error ? <p className="people-v3-muted">Cargando…</p> : null}
      {members !== null ? (
        singleHome ? (
          renderList(household, 'Sin responsables del hogar designados.')
        ) : (
          <>
            {renderList(board, 'Sin miembros de Junta vigentes.')}
            {representatives.length ? (
              <>
                <h4 className="people-v3-subheading">Representantes</h4>
                {renderList(representatives, '')}
              </>
            ) : null}
          </>
        )
      ) : null}
      {past > 0 ? (
        <p className="people-v3-muted">
          {past} periodo(s) cerrados se conservan en el historial de cada persona.
        </p>
      ) : null}
    </WorkspaceSection>
  );
}
