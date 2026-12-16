import { useEffect, useState } from 'react';
import { supabase } from '../supabase';
import { Button } from './ui';

type Announcement = {
  id: string;
  title: string;
  body: string;
  kind: string;
  published_at: string;
  read: boolean;
};

/*
 * CR-C: notices from Habitta to customer administrators. The database returns rows only to
 * organization owners and condominium staff; residents always get an empty list.
 */
export function PlatformAnnouncements() {
  const [items, setItems] = useState<Announcement[]>([]);

  useEffect(() => {
    let cancelled = false;
    if (typeof supabase?.rpc !== 'function') return undefined;
    void supabase.rpc('get_my_platform_announcements').then(({ data }) => {
      if (!cancelled && Array.isArray(data))
        setItems((data as Announcement[]).filter((item) => !item.read));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!items.length) return null;
  const dismiss = async (id: string) => {
    setItems((current) => current.filter((item) => item.id !== id));
    if (typeof supabase?.rpc === 'function')
      await supabase.rpc('mark_platform_announcement_read', { p_id: id });
  };

  return (
    <section aria-label="Avisos de Habitta" className="platform-announcements">
      {items.map((item) => (
        <div
          className="alert"
          data-tone={item.kind === 'maintenance' ? 'warning' : 'info'}
          key={item.id}
          role="status"
        >
          <strong>{item.title}</strong>
          <p>{item.body}</p>
          <Button onClick={() => void dismiss(item.id)} size="sm" type="button" variant="ghost">
            Entendido
          </Button>
        </div>
      ))}
    </section>
  );
}
