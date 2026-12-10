import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Badge, Button, Field, Surface } from '../../components/ui';
import { useCondominiumRoles } from '../../lib/roles';
import { supabase } from '../../supabase';

/*
 * CR-C: customer administrators write to Habitta support from the app. The database allows only
 * the organization owner and condominium staff; residents never see this panel.
 */
type SupportRequest = {
  id: string;
  reference: string;
  category: string;
  status: string;
  subject: string;
  updated_at: string;
};
type Message = {
  id: string;
  author_kind: 'customer' | 'platform';
  body: string;
  created_at: string;
};

const STATUS: Record<string, { label: string; tone: 'neutral' | 'success' | 'info' | 'warning' }> =
  {
    open: { label: 'Recibida', tone: 'info' },
    in_progress: { label: 'En curso', tone: 'info' },
    waiting_customer: { label: 'Esperando tu respuesta', tone: 'warning' },
    resolved: { label: 'Resuelta', tone: 'success' },
    closed: { label: 'Cerrada', tone: 'neutral' },
  };
const CATEGORIES: [string, string][] = [
  ['technical', 'Problema técnico'],
  ['billing', 'Facturación de Habitta'],
  ['account', 'Cuenta y accesos'],
  ['onboarding', 'Puesta en marcha'],
  ['feature_request', 'Sugerencia'],
  ['other', 'Otro'],
];
const STAFF = ['condominium_admin', 'accountant', 'assistant', 'payment_reviewer', 'board_member'];

export function SupportRequestsPanel({ condominiumId }: { condominiumId: string }) {
  const roles = useCondominiumRoles();
  const isStaff = roles.some((role) => STAFF.includes(role));
  const [requests, setRequests] = useState<SupportRequest[]>([]);
  const [open, setOpen] = useState<SupportRequest | null>(null);
  const [thread, setThread] = useState<Message[]>([]);
  const [category, setCategory] = useState('technical');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [reply, setReply] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    if (typeof supabase?.rpc !== 'function') return;
    const { data } = await supabase.rpc('list_my_support_requests');
    setRequests(Array.isArray(data) ? (data as SupportRequest[]) : []);
  }, []);

  // The topbar "Soporte" link lands here: bring the panel into view.
  useEffect(() => {
    if (window.location.hash === '#soporte') {
      document.getElementById('soporte')?.scrollIntoView?.({ block: 'start' });
    }
  }, []);

  useEffect(() => {
    if (isStaff) void load();
  }, [isStaff, load]);

  if (!isStaff || typeof supabase?.rpc !== 'function') return null;

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const { error } = await supabase!.rpc('create_support_request', {
      p_condominium: condominiumId,
      p_category: category,
      p_subject: subject,
      p_description: description,
    });
    if (error) {
      setMessage('No se pudo enviar la solicitud. Revisa los datos e inténtalo de nuevo.');
      return;
    }
    setSubject('');
    setDescription('');
    setMessage('Recibimos tu solicitud. Te responderemos aquí mismo.');
    await load();
  };

  const showThread = async (request: SupportRequest) => {
    setOpen(request);
    const { data } = await supabase!.rpc('get_support_request_thread', { p_request: request.id });
    setThread(Array.isArray(data) ? (data as Message[]) : []);
  };

  const sendReply = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!open) return;
    const { error } = await supabase!.rpc('add_support_request_message', {
      p_request: open.id,
      p_body: reply,
      p_internal: false,
    });
    if (!error) {
      setReply('');
      await showThread(open);
      await load();
    }
  };

  return (
    <Surface className="settings-panel support-requests-panel" id="soporte">
      <header>
        <h2>Soporte de Habitta</h2>
        <p>¿Necesitas ayuda con Habitta? Escríbenos y sigue la respuesta desde aquí.</p>
      </header>
      {message ? <p role="status">{message}</p> : null}
      <form className="ux-form" onSubmit={(event) => void create(event)}>
        <Field label="Tema">
          <select onChange={(event) => setCategory(event.target.value)} value={category}>
            {CATEGORIES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Asunto">
          <input
            maxLength={160}
            minLength={3}
            onChange={(event) => setSubject(event.target.value)}
            required
            value={subject}
          />
        </Field>
        <Field label="Cuéntanos qué pasa">
          <textarea
            maxLength={5000}
            minLength={3}
            onChange={(event) => setDescription(event.target.value)}
            required
            value={description}
          />
        </Field>
        <Button type="submit">Enviar solicitud</Button>
      </form>
      {requests.length ? (
        <ul className="support-request-list">
          {requests.map((request) => (
            <li key={request.id}>
              <button
                className="link-button"
                onClick={() => void showThread(request)}
                type="button"
              >
                {request.reference} · {request.subject}
              </button>{' '}
              <Badge tone={STATUS[request.status]?.tone ?? 'neutral'}>
                {STATUS[request.status]?.label ?? request.status}
              </Badge>
            </li>
          ))}
        </ul>
      ) : null}
      {open ? (
        <section aria-label={`Conversación ${open.reference}`}>
          <h3>{open.subject}</h3>
          <ul>
            {thread.map((item) => (
              <li key={item.id}>
                <strong>{item.author_kind === 'platform' ? 'Habitta' : 'Tú'}</strong> ·{' '}
                {new Date(item.created_at).toLocaleString('es-VE')}
                <p>{item.body}</p>
              </li>
            ))}
          </ul>
          {open.status !== 'closed' ? (
            <form className="ux-form" onSubmit={(event) => void sendReply(event)}>
              <Field label="Tu respuesta">
                <textarea
                  maxLength={5000}
                  onChange={(event) => setReply(event.target.value)}
                  required
                  value={reply}
                />
              </Field>
              <Button type="submit" variant="secondary">
                Responder
              </Button>
            </form>
          ) : null}
        </section>
      ) : null}
    </Surface>
  );
}
