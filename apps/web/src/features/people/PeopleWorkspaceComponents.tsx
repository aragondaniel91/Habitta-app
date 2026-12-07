import { useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { Badge, Button, EmptyState, Field, Select, Surface } from '../../components/ui';
import {
  BellIcon,
  CheckCircleIcon,
  HomeIcon,
  PaymentsIcon,
  PeopleIcon,
  UnitsIcon,
} from '../../components/icons';
import { InlineNotice, WorkspaceTab, WorkspaceTabs } from '../../components/WorkspaceUi';
import { residentRoleLabel } from '../../lib/residentAccess';
import type { ResidentInvitation } from '../../lib/residentAccess';
import type { PersonUnitRelationshipSummary } from './person-unit-relationships';
import { occupancyLabels, residentInvitationStatusLabels } from './relationship-model';
import type { Person } from './types';
import {
  orderPeopleDirectory,
  paginatePeopleDirectory,
  PEOPLE_DIRECTORY_PAGE_SIZES,
  type PeopleDirectoryPageSize,
  type PeopleDirectorySort,
} from './people-directory-view';

export type PeopleProfileTab =
  'summary' | 'units' | 'community-roles' | 'private-notes' | 'digital-access';

export type DirectorySelectionInteraction = 'keyboard' | 'pointer';

export function personDisplayName(person: Person) {
  return `${person.first_name} ${person.last_name}`.trim();
}

export function personDisplayInitials(person: Person) {
  return (
    `${person.first_name.trim().charAt(0)}${person.last_name.trim().charAt(0)}`.toUpperCase() || '—'
  );
}

function personDocumentLabel(person: Person) {
  return person.document_number
    ? `${person.document_type ?? 'Documento'} ${person.document_number}`
    : 'Documento no registrado';
}

export function PeopleDirectoryView({
  people,
  totalPeople,
  countsUnavailable = false,
  selectedId,
  query,
  statusFilter,
  emptyState,
  onQueryChange,
  onStatusFilterChange,
  onSelect,
  onClearFilters,
}: {
  people: Person[];
  totalPeople: number;
  countsUnavailable?: boolean;
  selectedId?: string | null | undefined;
  query: string;
  statusFilter: string;
  emptyState: {
    title: string;
    description: string;
    actionLabel?: string;
    tone?: 'error';
  };
  onQueryChange: (value: string) => void;
  onStatusFilterChange: (value: string) => void;
  onSelect: (person: Person, interaction: DirectorySelectionInteraction) => void;
  onClearFilters: () => void;
}) {
  const keyboardSelectionRef = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);
  const [sort, setSort] = useState<PeopleDirectorySort>('name-asc');
  const [pageSize, setPageSize] = useState<PeopleDirectoryPageSize>(10);
  const [requestedPage, setRequestedPage] = useState(1);
  const ordered = useMemo(() => orderPeopleDirectory(people, sort), [people, sort]);
  const lastRevealedSelectionRef = useRef<string | null>(null);

  // Auto-selected deep links must reveal the selected person in the paged list.
  // A normal click is already on the visible page; never snap its scroll position.
  useEffect(() => {
    if (!selectedId) {
      lastRevealedSelectionRef.current = null;
      return;
    }
    if (lastRevealedSelectionRef.current === selectedId) return;
    const selectedIndex = ordered.findIndex((person) => person.id === selectedId);
    if (selectedIndex < 0) return; // The directory may still be loading.
    lastRevealedSelectionRef.current = selectedId;
    const selectedPage = Math.floor(selectedIndex / pageSize) + 1;
    const currentPage = paginatePeopleDirectory(ordered, requestedPage, pageSize).page;
    if (selectedPage !== currentPage) {
      setRequestedPage(selectedPage);
      if (listRef.current) listRef.current.scrollTop = 0;
    }
  }, [selectedId, ordered, pageSize, requestedPage]);

  const directoryPage = paginatePeopleDirectory(ordered, requestedPage, pageSize);
  const changePage = (page: number) => {
    setRequestedPage(page);
    if (listRef.current) listRef.current.scrollTop = 0;
  };

  return (
    <Surface className="people-v3-directory">
      <div className="people-v3-directory__heading">
        <div>
          <span>Directorio</span>
          <h2>Personas registradas</h2>
        </div>
        <Badge
          aria-label={
            countsUnavailable
              ? 'Personas mostradas: Sin datos'
              : `Personas mostradas: ${people.length} de ${totalPeople}`
          }
          tone="info"
        >
          {countsUnavailable ? '—' : people.length}
        </Badge>
      </div>

      <div className="people-v3-directory__filters ux-form">
        <Field label="Buscar">
          <input
            className="input"
            onChange={(event) => {
              changePage(1);
              onQueryChange(event.target.value);
            }}
            placeholder="Nombre, documento, correo o teléfono"
            type="search"
            value={query}
          />
        </Field>
        <Field label="Estado">
          <Select
            aria-label="Filtrar personas por estado"
            onChange={(event) => {
              changePage(1);
              onStatusFilterChange(event.target.value);
            }}
            value={statusFilter}
          >
            <option value="">Todos</option>
            <option value="active">Activas</option>
            <option value="inactive">Inactivas</option>
          </Select>
        </Field>
      </div>

      {people.length ? (
        <>
          <div className="people-v3-directory__toolbar">
            <span>
              {directoryPage.total} {directoryPage.total === 1 ? 'resultado' : 'resultados'}
            </span>
            <label>
              <span>Ordenar</span>
              <Select
                aria-label="Ordenar personas"
                onChange={(event) => {
                  setSort(event.target.value as PeopleDirectorySort);
                  changePage(1);
                }}
                value={sort}
              >
                <option value="name-asc">Nombre A–Z</option>
                <option value="name-desc">Nombre Z–A</option>
              </Select>
            </label>
          </div>
          <div className="people-v3-directory__list" ref={listRef}>
            {directoryPage.people.map((person) => (
              <button
                aria-current={selectedId === person.id ? 'true' : undefined}
                className="people-v3-directory__item"
                data-selected={selectedId === person.id || undefined}
                key={person.id}
                onClick={() => {
                  const interaction = keyboardSelectionRef.current ? 'keyboard' : 'pointer';
                  keyboardSelectionRef.current = false;
                  onSelect(person, interaction);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    keyboardSelectionRef.current = true;
                  }
                }}
                type="button"
              >
                <span className="people-v3-avatar">{personDisplayInitials(person)}</span>
                <span className="people-v3-directory__identity">
                  <strong>{personDisplayName(person)}</strong>
                  <small>{personDocumentLabel(person)}</small>
                </span>
                <Badge tone={person.status === 'inactive' ? 'neutral' : 'success'}>
                  {person.status === 'inactive' ? 'Inactiva' : 'Activa'}
                </Badge>
              </button>
            ))}
          </div>
        </>
      ) : emptyState.tone === 'error' ? (
        <InlineNotice tone="error" title={emptyState.title}>
          {emptyState.description}
          {emptyState.actionLabel ? (
            <Button
              onClick={() => {
                changePage(1);
                onClearFilters();
              }}
              size="sm"
              type="button"
              variant="ghost"
            >
              {emptyState.actionLabel}
            </Button>
          ) : null}
        </InlineNotice>
      ) : (
        <EmptyState
          actionLabel={emptyState.actionLabel}
          description={emptyState.description}
          icon={<PeopleIcon size={26} />}
          onAction={
            emptyState.actionLabel
              ? () => {
                  changePage(1);
                  onClearFilters();
                }
              : undefined
          }
          title={emptyState.title}
        />
      )}

      <footer className="people-v3-directory__footer">
        <div className="people-v3-directory__range">
          <span aria-live="polite">
            {countsUnavailable
              ? 'Conteo no disponible'
              : totalPeople <= 10
                ? `Mostrando ${people.length} de ${totalPeople} ${totalPeople === 1 ? 'persona registrada' : 'personas registradas'}`
                : `${directoryPage.first}–${directoryPage.last} de ${directoryPage.total} ${directoryPage.total === 1 ? 'persona' : 'personas'}`}
          </span>
          {!countsUnavailable && totalPeople > 10 ? (
            <label>
              <span>Mostrar</span>
              <Select
                aria-label="Personas por página"
                onChange={(event) => {
                  setPageSize(Number(event.target.value) as PeopleDirectoryPageSize);
                  changePage(1);
                }}
                value={String(pageSize)}
              >
                {PEOPLE_DIRECTORY_PAGE_SIZES.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </Select>
            </label>
          ) : null}
        </div>
        {!countsUnavailable && directoryPage.totalPages > 1 ? (
          <nav
            aria-label="Paginación del directorio de personas"
            className="people-v3-directory__pagination"
          >
            <Button
              disabled={directoryPage.page === 1}
              onClick={() => changePage(directoryPage.page - 1)}
              size="sm"
              type="button"
              variant="secondary"
            >
              Anterior
            </Button>
            <span aria-live="polite">
              {directoryPage.page} / {directoryPage.totalPages}
            </span>
            <Button
              disabled={directoryPage.page === directoryPage.totalPages}
              onClick={() => changePage(directoryPage.page + 1)}
              size="sm"
              type="button"
              variant="secondary"
            >
              Siguiente
            </Button>
          </nav>
        ) : null}
      </footer>
    </Surface>
  );
}

export function PersonProfileHeader({
  person,
  tab,
  onEdit,
  onTabChange,
  actions,
  headingRef,
}: {
  person: Person;
  tab: PeopleProfileTab;
  onEdit: () => void;
  onTabChange: (tab: PeopleProfileTab) => void;
  actions?: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  return (
    <header className="people-v3-profile-header">
      <div className="people-v3-profile-header__identity">
        <span className="people-v3-avatar people-v3-avatar--large">
          {personDisplayInitials(person)}
        </span>
        <div>
          <div className="people-v3-profile-header__name">
            <h2 ref={headingRef} tabIndex={-1}>
              {personDisplayName(person)}
            </h2>
            <Badge tone={person.status === 'inactive' ? 'neutral' : 'success'}>
              {person.status === 'inactive' ? 'Inactiva' : 'Activa'}
            </Badge>
          </div>
          <div className="people-v3-profile-header__meta">
            <span>{personDocumentLabel(person)}</span>
            {person.email ? <span>{person.email}</span> : null}
            {person.phone ? <span>{person.phone}</span> : null}
          </div>
        </div>
      </div>
      <div className="people-v3-profile-header__actions">
        <Button onClick={onEdit} size="sm" variant="secondary">
          Editar persona
        </Button>
        {actions}
      </div>
      <WorkspaceTabs className="people-v3-profile-tabs">
        {[
          ['summary', 'Resumen'],
          ['units', 'Relaciones con unidades'],
          ['community-roles', 'Roles en la comunidad'],
          ['private-notes', 'Notas internas'],
          ['digital-access', 'Invitaciones'],
        ].map(([value, label]) => (
          <WorkspaceTab
            active={tab === value}
            key={value}
            onClick={() => onTabChange(value as PeopleProfileTab)}
          >
            {label}
          </WorkspaceTab>
        ))}
      </WorkspaceTabs>
    </header>
  );
}

function invitationLabel(status: ResidentInvitation['status'] | null) {
  return status ? residentInvitationStatusLabels[status] : null;
}

function financialRoleLabel(role: PersonUnitRelationshipSummary['currentCommunication']) {
  if (!role?.financial_role) return 'No recibe información financiera';
  return role.financial_role === 'primary'
    ? 'Responsable financiero principal'
    : 'Destinatario financiero adicional';
}

export function PersonUnitRelationshipCard({
  relationship,
  onManage,
  onViewUnit,
  onViewReceivables,
  onViewPayments,
  onInvite,
  onHistory,
  onClose,
}: {
  relationship: PersonUnitRelationshipSummary;
  onManage: () => void;
  onViewUnit?: (() => void) | undefined;
  onViewReceivables?: (() => void) | undefined;
  onViewPayments?: (() => void) | undefined;
  onInvite?: (() => void) | undefined;
  onHistory?: () => void;
  onClose?: () => void;
}) {
  const ownership = relationship.currentOwnership;
  const occupancy = relationship.currentOccupancy;
  const communication = relationship.currentCommunication;
  const accessEligible = relationship.accessRoles.length > 0;
  const invitationStatus = invitationLabel(relationship.latestInvitationStatus);

  return (
    <article className="people-v3-unit-card" data-active={relationship.active || undefined}>
      <header className="people-v3-unit-card__header">
        <div className="people-v3-unit-card__identity">
          <span className="people-v3-unit-card__icon">
            <UnitsIcon size={18} />
          </span>
          <div>
            <div className="people-v3-unit-card__title">
              <h4>{relationship.unitLabel}</h4>
              <Badge tone={relationship.active ? 'success' : 'neutral'}>
                {relationship.active ? 'Actual' : 'Histórica'}
              </Badge>
            </div>
            <small>
              {relationship.activeSince
                ? `Relación activa desde ${new Intl.DateTimeFormat('es', { dateStyle: 'medium' }).format(new Date(relationship.activeSince))}`
                : 'Sin relación activa'}
            </small>
          </div>
        </div>
        {ownership?.ownership_percentage != null ? (
          <div className="people-v3-unit-card__participation">
            <span>Porcentaje de propiedad</span>
            <strong>{Number(ownership.ownership_percentage).toLocaleString('es')}%</strong>
          </div>
        ) : null}
      </header>

      <div className="people-v3-unit-card__facts">
        <div>
          <span className="people-v3-unit-card__fact-icon">
            <PeopleIcon size={17} />
          </span>
          <div>
            <strong>Propiedad</strong>
            <span>{ownership ? 'Propietario' : 'Sin propiedad activa'}</span>
            {ownership ? (
              <small>
                {ownership.ownership_percentage != null
                  ? `Porcentaje de propiedad ${ownership.ownership_percentage}%`
                  : 'Porcentaje de propiedad no indicado'}
              </small>
            ) : null}
          </div>
        </div>

        <div>
          <span className="people-v3-unit-card__fact-icon">
            <PaymentsIcon size={17} />
          </span>
          <div>
            <strong>Comunicaciones financieras</strong>
            <span>{financialRoleLabel(communication)}</span>
          </div>
        </div>

        <div>
          <span className="people-v3-unit-card__fact-icon">
            <BellIcon size={17} />
          </span>
          <div>
            <strong>Comunicaciones generales</strong>
            <span>{communication?.general_recipient ? 'Recibe comunicaciones' : 'No recibe'}</span>
          </div>
        </div>

        <div>
          <span className="people-v3-unit-card__fact-icon">
            <HomeIcon size={17} />
          </span>
          <div>
            <strong>Ocupación</strong>
            <span>
              {occupancy ? occupancyLabels[occupancy.occupancy_type] : 'No reside en la unidad'}
            </span>
          </div>
        </div>

        <div>
          <span className="people-v3-unit-card__fact-icon">
            <CheckCircleIcon size={17} />
          </span>
          <div>
            <strong>Invitaciones</strong>
            <span>{invitationStatus ?? (accessEligible ? 'Elegible' : 'No elegible')}</span>
            {relationship.latestInvitation ? (
              <small>{residentRoleLabel(relationship.latestInvitation.intended_role)}</small>
            ) : null}
          </div>
        </div>
      </div>

      <footer className="people-v3-unit-card__actions">
        <div>
          {onViewUnit ? (
            <Button onClick={onViewUnit} size="sm" variant="ghost">
              Abrir unidad
            </Button>
          ) : null}
          {onViewReceivables ? (
            <Button onClick={onViewReceivables} size="sm" variant="ghost">
              Cuentas por cobrar
            </Button>
          ) : null}
          {onViewPayments ? (
            <Button onClick={onViewPayments} size="sm" variant="ghost">
              Pagos
            </Button>
          ) : null}
          {onHistory ? (
            <Button onClick={onHistory} size="sm" variant="ghost">
              Ver historial
            </Button>
          ) : null}
        </div>
        <div>
          <Button onClick={onManage} size="sm" variant="secondary">
            Editar
          </Button>
          {onInvite && accessEligible ? (
            <Button onClick={onInvite} size="sm" variant="secondary">
              Invitar
            </Button>
          ) : null}
          {onClose && relationship.active ? (
            <Button onClick={onClose} size="sm" variant="danger">
              Cerrar relación
            </Button>
          ) : null}
        </div>
      </footer>
    </article>
  );
}

export function PeopleProfileEmpty({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="people-v3-profile-empty">
      <EmptyState
        actionLabel="Crear persona"
        description="Selecciona una persona para ver sus unidades, roles, notas e invitaciones."
        icon={<PeopleIcon size={30} />}
        onAction={onCreate}
        title="Selecciona un perfil"
      />
    </div>
  );
}
