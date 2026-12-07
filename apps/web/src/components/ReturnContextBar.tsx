import { ChevronLeftIcon } from './icons';
import { Button } from './ui';
import './return-context-bar.css';

/** Epic #515 points 1 and 29: return from a cross-module jump to the exact place it started. */
export function ReturnContextBar({ label, onReturn }: { label: string; onReturn: () => void }) {
  return (
    <nav aria-label="Volver al contexto anterior" className="return-context-bar">
      <Button onClick={onReturn} size="sm" type="button" variant="ghost">
        <ChevronLeftIcon size={16} />
        Volver a {label}
      </Button>
    </nav>
  );
}
