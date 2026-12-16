import { useRef, useState } from 'react';
import type { ComponentProps, FormEvent, ReactNode } from 'react';
import { DocumentExport } from '../components/DocumentExport';
import { ConfirmDialog, Dialog, DialogBody } from '../components/Dialog';
import { useDialogBehavior } from '../components/Drawer';
import { CheckCircleIcon } from '../components/icons';
import { Badge, Button, Field, Select } from '../components/ui';
import { paymentApi } from '../features/payments/api';
import {
  paymentActorLabel,
  type Payment,
  type PaymentMethod,
  type PaymentReceipt,
} from '../features/payments/types';
import { formatDashboardAmount, formatDashboardDate } from '../lib/dashboard';
import { canManage, useCondominiumRoles } from '../lib/roles';
import {
  PaymentsDrawerHost as CorePaymentsDrawerHost,
  type PaymentsDrawerMode,
} from './PaymentsDrawersCore';

export type { PaymentsDrawerMode } from './PaymentsDrawersCore';

type ManualMethodType =
  | 'bank_transfer'
  | 'pago_movil'
  | 'zelle'
  | 'cash'
  | 'international_transfer'
  | 'paypal_manual'
  | 'other';

const methodFields: Record<ManualMethodType, string[]> = {
  bank_transfer: ['holder', 'bank', 'account', 'instructions'],
  pago_movil: ['holder', 'bank', 'phone', 'instructions'],
  zelle: ['holder', 'email', 'phone', 'instructions'],
  cash: ['instructions'],
  international_transfer: ['holder', 'bank', 'account', 'instructions'],
  paypal_manual: ['holder', 'email', 'instructions'],
  other: ['instructions'],
};

type Props = ComponentProps<typeof CorePaymentsDrawerHost>;

function ReceiptDrawerFrame({
  title,
  description,
  onClose,
  children,
}: {
  title: string;
  description: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLElement>(null);
  useDialogBehavior(panel, onClose);

  return (
    <div className="payments-drawer-layer payments-drawer-layer--centered" role="presentation">
      <button
        aria-label="Cerrar panel"
        className="payments-drawer-backdrop"
        onClick={onClose}
        tabIndex={-1}
        type="button"
      />
      <aside
        aria-label={title}
        aria-modal="true"
        className="payments-drawer payments-drawer--centered"
        ref={panel}
        role="dialog"
        tabIndex={-1}
      >
        <header className="payments-drawer__header">
          <div className="payments-drawer__icon">
            <CheckCircleIcon size={22} />
          </div>
          <div>
            <span>Trazabilidad</span>
            <h2>{title}</h2>
            <p>{description}</p>
          </div>
          <button
            aria-label="Cerrar"
            className="payments-drawer__close"
            onClick={onClose}
            type="button"
          >
            ×
          </button>
        </header>
        <div className="payments-drawer__body">{children}</div>
      </aside>
    </div>
  );
}

function MethodActionIcon({ action }: { action: 'edit' | 'toggle' | 'delete' }) {
  const shared = {
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  return (
    <svg aria-hidden="true" height="17" viewBox="0 0 24 24" width="17" {...shared}>
      {action === 'edit' ? (
        <>
          <path d="m15 5 4 4M4 20l4.5-1 10.8-10.8a2 2 0 0 0 0-2.8l-.7-.7a2 2 0 0 0-2.8 0L5 15.5 4 20Z" />
        </>
      ) : action === 'toggle' ? (
        <>
          <path d="M12 3v9" />
          <path d="M7 5.6a9 9 0 1 0 10 0" />
        </>
      ) : (
        <>
          <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" />
        </>
      )}
    </svg>
  );
}

export function PaymentMethodsView({
  condominiumId,
  session,
  methods,
  onChanged,
}: {
  condominiumId: string;
  session: Props['session'];
  methods: PaymentMethod[];
  onChanged: Props['onChanged'];
}) {
  const roles = useCondominiumRoles();
  const manage = canManage(roles);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [editing, setEditing] = useState<PaymentMethod | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [toggling, setToggling] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<PaymentMethod | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [methodType, setMethodType] = useState<ManualMethodType>('bank_transfer');
  const methodPath = (id?: string) =>
    `/v1/condominiums/${condominiumId}/payment-methods${id ? `/${id}` : ''}`;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    setSaving(true);
    setMessage('');
    try {
      await paymentApi(methodPath(editing?.id), session, {
        method: editing ? 'PATCH' : 'POST',
        body: JSON.stringify({
          methodType: String(values.methodType),
          displayName: String(values.displayName),
          currencyCode: String(values.currencyCode),
          accountHolder: String(values.accountHolder ?? ''),
          bankName: String(values.bankName ?? ''),
          accountIdentifierMasked: String(values.accountIdentifierMasked ?? ''),
          phoneMasked: String(values.phoneMasked ?? ''),
          emailMasked: String(values.emailMasked ?? ''),
          instructions: String(values.instructions ?? ''),
          requiresReference: values.requiresReference === 'on',
          requiresProof: values.requiresProof === 'on',
          isActive: editing ? editing.is_active : true,
        }),
      });
      form.reset();
      const wasEditing = Boolean(editing);
      setEditing(null);
      setMethodType('bank_transfer');
      setFormOpen(false);
      await onChanged(wasEditing ? 'Método de pago actualizado.' : 'Método de pago creado.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No se pudo guardar el método.');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (method: PaymentMethod) => {
    if (toggling) return;
    setToggling(method.id);
    setMessage('');
    try {
      await paymentApi(methodPath(method.id), session, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !method.is_active }),
      });
      await onChanged(
        method.is_active
          ? 'Método desactivado. Ya no se ofrecerá en pagos nuevos; los pagos existentes lo conservan.'
          : 'Método reactivado.',
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No se pudo cambiar el estado.');
    } finally {
      setToggling(null);
    }
  };

  const deleteMethod = async () => {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError('');
    try {
      await paymentApi(methodPath(deleting.id), session, { method: 'DELETE' });
      setDeleting(null);
      if (editing?.id === deleting.id) setEditing(null);
      await onChanged('Método de pago eliminado.');
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'No se pudo eliminar el método.');
    } finally {
      setDeleteBusy(false);
    }
  };

  const openNew = () => {
    setEditing(null);
    setMethodType('bank_transfer');
    setMessage('');
    setFormOpen(true);
  };
  const openEdit = (method: PaymentMethod) => {
    setEditing(method);
    setMethodType(method.method_type as ManualMethodType);
    setMessage('');
    setFormOpen(true);
  };
  const closeForm = () => {
    if (saving) return;
    setFormOpen(false);
    setEditing(null);
    setMessage('');
  };

  return (
    <div className="payments-methods-workspace">
      <div className="payments-methods-toolbar">
        <div>
          <strong>Métodos configurados</strong>
          <span>
            {methods.length} en total · {methods.filter((method) => method.is_active).length}{' '}
            activos
          </span>
        </div>
        {manage ? (
          <Button onClick={openNew} size="sm" type="button">
            Configurar métodos
          </Button>
        ) : null}
      </div>
      {message && !formOpen ? (
        <div className="payments-form__message" role="status">
          {message}
        </div>
      ) : null}
      {methods.length ? (
        <div className="payments-methods-table-scroll">
          <table className="payments-methods-table">
            <thead>
              <tr>
                <th scope="col">Método</th>
                <th scope="col">Moneda</th>
                <th scope="col">Requisitos</th>
                <th scope="col">Estado</th>
                {manage ? <th scope="col">Acciones</th> : null}
              </tr>
            </thead>
            <tbody>
              {methods.map((method) => (
                <tr key={method.id}>
                  <td data-label="Método">
                    <strong>{method.display_name}</strong>
                    <small>{method.method_type.replaceAll('_', ' ')}</small>
                  </td>
                  <td data-label="Moneda">{method.currency_code}</td>
                  <td data-label="Requisitos">
                    <div className="payments-methods-table__badges">
                      {method.requires_reference ? <Badge tone="info">Referencia</Badge> : null}
                      {method.requires_proof ? <Badge tone="warning">Comprobante</Badge> : null}
                      {!method.requires_reference && !method.requires_proof ? (
                        <span>No requeridos</span>
                      ) : null}
                    </div>
                  </td>
                  <td data-label="Estado">
                    <Badge tone={method.is_active ? 'success' : 'neutral'}>
                      {method.is_active ? 'Activo' : 'Inactivo'}
                    </Badge>
                  </td>
                  {manage ? (
                    <td data-label="Acciones">
                      <div className="payments-methods-table__actions">
                        <button
                          aria-label={`Editar ${method.display_name}`}
                          className="payments-methods-table__action"
                          disabled={saving || toggling !== null || deleteBusy}
                          onClick={() => openEdit(method)}
                          title="Editar"
                          type="button"
                        >
                          <MethodActionIcon action="edit" />
                        </button>
                        <button
                          aria-label={`${method.is_active ? 'Desactivar' : 'Activar'} ${method.display_name}`}
                          className="payments-methods-table__action"
                          data-tone={method.is_active ? 'neutral' : 'success'}
                          disabled={saving || toggling !== null || deleteBusy}
                          onClick={() => void toggleActive(method)}
                          title={method.is_active ? 'Desactivar' : 'Activar'}
                          type="button"
                        >
                          <MethodActionIcon action="toggle" />
                        </button>
                        <button
                          aria-label={`Eliminar ${method.display_name}`}
                          className="payments-methods-table__action"
                          data-tone="danger"
                          disabled={saving || toggling !== null || deleteBusy}
                          onClick={() => {
                            setDeleteError('');
                            setDeleting(method);
                          }}
                          title="Eliminar"
                          type="button"
                        >
                          <MethodActionIcon action="delete" />
                        </button>
                      </div>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="payments-methods-empty">
          <strong>No hay métodos configurados.</strong>
          <p>Agrega el primero para habilitar opciones de pago.</p>
        </div>
      )}
      {manage && formOpen ? (
        <Dialog
          closeDisabled={saving}
          description={
            editing
              ? 'Edita la configuración del método; los pagos históricos conservan sus datos registrados.'
              : 'Configura un método disponible para nuevas operaciones.'
          }
          eyebrow="Configuración financiera"
          onClose={closeForm}
          size="lg"
          title={editing ? 'Editar método de pago' : 'Configurar método de pago'}
        >
          <DialogBody>
            <form
              className="payments-form payments-method-form ux-form"
              key={editing?.id ?? 'new'}
              onSubmit={(event) => void submit(event)}
            >
              <div className="payments-form__section-heading">
                <strong>{editing ? `Editar «${editing.display_name}»` : 'Agregar método'}</strong>
                <span>
                  {editing
                    ? 'Los cambios aplican a pagos nuevos. Los recibos emitidos conservan los datos con los que se aprobaron.'
                    : 'Publica instrucciones claras para residentes y administradores.'}
                </span>
              </div>
              {message ? <div className="payments-form__message">{message}</div> : null}
              <div className="payments-form__grid">
                <Field label="Tipo">
                  <Select
                    name="methodType"
                    onChange={(event) => setMethodType(event.target.value as ManualMethodType)}
                    value={methodType}
                  >
                    <option value="bank_transfer">Transferencia bancaria</option>
                    <option value="pago_movil">Pago Móvil</option>
                    <option value="zelle">Zelle</option>
                    <option value="cash">Efectivo</option>
                    <option value="international_transfer">Transferencia internacional</option>
                    <option value="paypal_manual">PayPal (manual)</option>
                    <option value="other">Otro</option>
                  </Select>
                </Field>
                <Field
                  hint={
                    editing
                      ? 'Cambiarla no afecta pagos ya registrados con este método.'
                      : undefined
                  }
                  label="Moneda"
                >
                  <Select defaultValue={editing?.currency_code ?? 'USD'} name="currencyCode">
                    <option>USD</option>
                    <option>VES</option>
                  </Select>
                </Field>
              </div>
              <Field label="Nombre visible">
                <input
                  className="input"
                  defaultValue={editing?.display_name}
                  name="displayName"
                  required
                />
              </Field>
              {methodFields[methodType].some((field) => field === 'holder' || field === 'bank') ? (
                <div className="payments-form__grid">
                  {methodFields[methodType].includes('holder') ? (
                    <Field
                      label={
                        methodType === 'international_transfer'
                          ? 'Beneficiario / Titular'
                          : methodType === 'zelle'
                            ? 'Nombre / Titular'
                            : 'Titular'
                      }
                    >
                      <input
                        className="input"
                        defaultValue={editing?.account_holder ?? ''}
                        name="accountHolder"
                        required={[
                          'bank_transfer',
                          'pago_movil',
                          'zelle',
                          'international_transfer',
                        ].includes(methodType)}
                      />
                    </Field>
                  ) : null}
                  {methodFields[methodType].includes('bank') ? (
                    <Field label="Banco">
                      <input
                        className="input"
                        defaultValue={editing?.bank_name ?? ''}
                        name="bankName"
                        required
                      />
                    </Field>
                  ) : null}
                </div>
              ) : null}
              {methodFields[methodType].some(
                (field) => field === 'account' || field === 'phone',
              ) ? (
                <div className="payments-form__grid">
                  {methodFields[methodType].includes('account') ? (
                    <Field label="Número de cuenta">
                      <input
                        className="input"
                        defaultValue={editing?.account_identifier_masked ?? ''}
                        name="accountIdentifierMasked"
                        required
                      />
                    </Field>
                  ) : null}
                  {methodFields[methodType].includes('phone') ? (
                    <Field label="Teléfono">
                      <input
                        className="input"
                        defaultValue={editing?.phone_masked ?? ''}
                        name="phoneMasked"
                      />
                    </Field>
                  ) : null}
                </div>
              ) : null}
              {methodFields[methodType].includes('email') ? (
                <Field label="Correo">
                  <input
                    className="input"
                    defaultValue={editing?.email_masked ?? ''}
                    name="emailMasked"
                    required={methodType === 'paypal_manual'}
                    type="email"
                  />
                </Field>
              ) : null}
              {methodFields[methodType].includes('instructions') ? (
                <Field
                  hint={
                    methodType === 'international_transfer'
                      ? 'Incluye SWIFT/BIC e IBAN si aplican; por ahora se registran como instrucciones.'
                      : undefined
                  }
                  label={
                    methodType === 'cash'
                      ? 'Lugar e instrucciones para entregar efectivo'
                      : 'Instrucciones'
                  }
                >
                  <textarea
                    className="payments-textarea"
                    defaultValue={editing?.instructions ?? ''}
                    name="instructions"
                    required={methodType === 'cash' || methodType === 'other'}
                  />
                </Field>
              ) : null}
              <div className="payments-checkbox-row">
                <label>
                  <input
                    defaultChecked={editing?.requires_reference ?? false}
                    name="requiresReference"
                    type="checkbox"
                  />{' '}
                  Exigir referencia
                </label>
                <label>
                  <input
                    defaultChecked={editing?.requires_proof ?? false}
                    name="requiresProof"
                    type="checkbox"
                  />{' '}
                  Exigir comprobante
                </label>
              </div>
              <div className="payments-review__actions">
                <Button disabled={saving} onClick={closeForm} type="button" variant="secondary">
                  Cancelar
                </Button>
                <Button disabled={saving} type="submit">
                  {saving ? 'Guardando…' : editing ? 'Guardar cambios' : 'Crear método'}
                </Button>
              </div>
            </form>
          </DialogBody>
        </Dialog>
      ) : null}

      {deleting ? (
        <ConfirmDialog
          busy={deleteBusy}
          busyLabel="Eliminando método…"
          confirmLabel="Eliminar método"
          description="Solo se puede eliminar un método que ningún pago ha usado. Si ya tiene pagos, desactívalo: dejará de ofrecerse y el historial queda intacto."
          destructive
          onCancel={() => {
            if (deleteBusy) return;
            setDeleting(null);
            setDeleteError('');
          }}
          onConfirm={() => void deleteMethod()}
          title={`Eliminar «${deleting.display_name}»`}
        >
          {deleteError ? (
            <div className="payments-form__message" role="alert">
              {deleteError}
            </div>
          ) : null}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

function ReceiptView({
  condominiumId,
  session,
  payment,
  receipt,
  onChanged,
}: {
  condominiumId: string;
  session: Props['session'];
  payment: Payment;
  receipt: PaymentReceipt;
  onChanged: Props['onChanged'];
}) {
  const roles = useCondominiumRoles();
  const manage = canManage(roles);
  const [reverseOpen, setReverseOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [reversing, setReversing] = useState(false);
  const [message, setMessage] = useState('');

  const closeReverse = () => {
    if (reversing) return;
    setReverseOpen(false);
    setReason('');
    setMessage('');
  };

  const reversePayment = async () => {
    if (!reason.trim() || reversing) return;
    setReversing(true);
    setMessage('');
    try {
      await paymentApi(
        `/v1/condominiums/${condominiumId}/payments/${payment.id}/reverse`,
        session,
        {
          method: 'POST',
          body: JSON.stringify({ reason: reason.trim() }),
        },
      );
      setReverseOpen(false);
      setReason('');
      await onChanged('Pago reversado.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No se pudo reversar el pago.');
    } finally {
      setReversing(false);
    }
  };

  return (
    <>
      <article className="payments-receipt-card">
        {payment.status === 'reversed' ? (
          <div className="payments-receipt-card__reversed">PAGO REVERSADO</div>
        ) : null}
        <div className="payments-receipt-card__brand">
          <span>
            <CheckCircleIcon size={22} />
          </span>
          <div>
            <strong>Habitta</strong>
            <small>Recibo de pago</small>
          </div>
        </div>
        <div className="payments-receipt-card__number">
          <span>Número de recibo</span>
          <strong>{receipt.receipt_number}</strong>
        </div>
        <div className="payments-receipt-card__amount">
          <span>Monto confirmado</span>
          <strong>
            {formatDashboardAmount(
              receipt.snapshot.payment.amount,
              receipt.snapshot.payment.currency_code,
            )}
          </strong>
        </div>
        <div className="payments-receipt-card__details">
          <div>
            <span>Condominio</span>
            <strong>{receipt.snapshot.condominium.name}</strong>
          </div>
          <div>
            <span>Unidad</span>
            <strong>{receipt.snapshot.unit.code}</strong>
          </div>
          <div>
            <span>Pagador</span>
            <strong>{receipt.snapshot.payment.payer}</strong>
          </div>
          <div>
            <span>Registrado por</span>
            <strong>
              {paymentActorLabel(payment.submitted_by_user_id, payment, session.user)}
            </strong>
          </div>
          {payment.approved_by ? (
            <div>
              <span>Aprobado por</span>
              <strong>{paymentActorLabel(payment.approved_by, payment, session.user)}</strong>
            </div>
          ) : null}
          <div>
            <span>Fecha</span>
            <strong>{formatDashboardDate(receipt.snapshot.payment.date)}</strong>
          </div>
          <div>
            <span>Método</span>
            <strong>{receipt.snapshot.method.display_name}</strong>
          </div>
          <div>
            <span>Emitido</span>
            <strong>{formatDashboardDate(receipt.issued_at)}</strong>
          </div>
        </div>
        {message ? <div className="payments-form__message">{message}</div> : null}
        <div className="payments-review__actions">
          <DocumentExport
            fallbackName={`recibo-${receipt.receipt_number}`}
            formats={['pdf', 'xlsx', 'csv']}
            label="Descargar recibo"
            path={(format) =>
              `/v1/condominiums/${condominiumId}/payments/${payment.id}/receipt/export?format=${format}`
            }
            session={session}
            size="md"
          />
          {payment.status === 'approved' && manage ? (
            <Button
              onClick={() => {
                setMessage('');
                setReason('');
                setReverseOpen(true);
              }}
              variant="danger"
            >
              Reversar pago aprobado
            </Button>
          ) : null}
        </div>
      </article>

      {reverseOpen ? (
        <ConfirmDialog
          busy={reversing}
          busyLabel="Reversando pago…"
          confirmLabel="Reversar pago"
          description="Habitta registrará un reverso trazable del pago aprobado y conservará su historial. Indica el motivo antes de confirmar."
          destructive
          onCancel={closeReverse}
          onConfirm={() => void reversePayment()}
          title="Reversar pago aprobado"
        >
          <Field
            hint="El motivo quedará asociado permanentemente al historial del pago."
            label="Motivo del reverso"
          >
            <textarea
              autoFocus
              className="payments-textarea"
              maxLength={500}
              onChange={(event) => setReason(event.target.value)}
              required
              rows={4}
              value={reason}
            />
          </Field>
          {!reason.trim() ? (
            <small>Escribe un motivo antes de confirmar la reversión.</small>
          ) : null}
        </ConfirmDialog>
      ) : null}
    </>
  );
}

export function PaymentsDrawerHost(props: Props) {
  const drawer: PaymentsDrawerMode = props.drawer;
  if (!drawer) return <CorePaymentsDrawerHost {...props} />;

  if (drawer.type === 'methods') {
    return (
      <Dialog
        description="Consulta y administra métodos de pago del condominio."
        eyebrow="Configuración financiera"
        onClose={props.onClose}
        size="lg"
        title="Métodos de pago"
      >
        <DialogBody>
          <PaymentMethodsView
            condominiumId={props.condominiumId}
            methods={props.methods}
            onChanged={props.onChanged}
            session={props.session}
          />
        </DialogBody>
      </Dialog>
    );
  }

  // Residents use `details` for submitted and under-review payments. It must reach the core
  // drawer, where ReviewPayment renders the read-only method, proof and saved proposal view.
  // Keep this branch explicit: receipt is the only mode this wrapper owns.
  if (drawer.type === 'details') return <CorePaymentsDrawerHost {...props} />;

  if (drawer.type !== 'receipt') return <CorePaymentsDrawerHost {...props} />;

  return (
    <ReceiptDrawerFrame
      description="Documento generado a partir del pago aprobado y sus aplicaciones."
      onClose={props.onClose}
      title="Recibo de pago"
    >
      <ReceiptView
        condominiumId={props.condominiumId}
        onChanged={props.onChanged}
        payment={drawer.payment}
        receipt={drawer.receipt}
        session={props.session}
      />
    </ReceiptDrawerFrame>
  );
}
