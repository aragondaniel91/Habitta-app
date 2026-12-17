import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Button } from './ui';
import { useUiChrome } from './ui-language';

const FOCUSABLE =
  'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';
const BUSY_DESCENDANT = '[data-busy="true"],[aria-busy="true"]';

/**
 * Tracks mount order separately from the DOM, because every overlay listens on `document`.
 * The last mounted overlay is the only one allowed to consume Escape; this prevents a close
 * request from reaching an overlay underneath it.
 */
export function createOverlayStack() {
  const overlays: symbol[] = [];
  const isTopmost = (overlay: symbol) => overlays.at(-1) === overlay;

  return {
    mount() {
      const overlay = Symbol('overlay');
      overlays.push(overlay);
      return overlay;
    },
    unmount(overlay: symbol) {
      const index = overlays.lastIndexOf(overlay);
      if (index !== -1) overlays.splice(index, 1);
    },
    isTopmost(overlay: symbol) {
      return isTopmost(overlay);
    },
    handleEscape(
      overlay: symbol,
      event: Pick<KeyboardEvent, 'stopPropagation'>,
      onClose: () => void,
      closeDisabled: boolean,
    ) {
      if (!isTopmost(overlay)) return false;
      event.stopPropagation();
      if (!closeDisabled) onClose();
      return true;
    },
  };
}

const overlayStack = createOverlayStack();

type Props = {
  /**
   * CSS prefix of the owning module, so each drawer keeps the styles it already had:
   * "payments" produces payments-drawer-layer, payments-drawer, payments-drawer__header…
   */
  prefix: string;
  title: string;
  eyebrow?: string;
  description?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  /** Prevent Escape, backdrop and close-button dismissal while a mutation is in flight. */
  closeDisabled?: boolean;
  /** Opt-in to the shared Habitta workspace visual contract without changing legacy drawers. */
  presentation?: 'legacy' | 'workspace';
  /** Rendered next to the close button, for actions that belong to the panel itself. */
  headerActions?: ReactNode;
  /** Center all dialog-like drawers. Disable only for true navigation sidebars. */
  centered?: boolean;
};

/**
 * Escape to close, Tab kept inside, focus returned on unmount. Exported so panels with their own
 * markup — the help drawer, for one — get the same behaviour without copying it. Explicit
 * autofocus targets win over the panel itself so forms and safe confirmation actions can choose
 * their initial focus deliberately.
 */
export function useDialogBehavior(
  panel: { current: HTMLElement | null },
  onClose: () => void,
  closeDisabled = false,
): void {
  const onCloseRef = useRef(onClose);
  const closeDisabledRef = useRef(closeDisabled);
  const previouslyFocusedRef = useRef<HTMLElement | null>(
    typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null),
  );
  const focusRestoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    closeDisabledRef.current = closeDisabled;
  }, [closeDisabled]);

  useEffect(() => {
    if (focusRestoreTimerRef.current !== null) {
      clearTimeout(focusRestoreTimerRef.current);
      focusRestoreTimerRef.current = null;
    }

    const activeElement = document.activeElement as HTMLElement | null;
    const autoFocusTarget = panel.current?.querySelector<HTMLElement>('[autofocus]');
    if (autoFocusTarget) {
      autoFocusTarget.focus();
    } else if (!activeElement || !panel.current?.contains(activeElement)) {
      panel.current?.focus();
    }

    const overlay = overlayStack.mount();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        overlayStack.handleEscape(overlay, event, onCloseRef.current, closeDisabledRef.current);
        return;
      }
      if (event.key !== 'Tab' || !panel.current) return;

      const focusable = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (element) => element.offsetParent !== null,
      );
      if (!focusable.length) {
        event.preventDefault();
        panel.current.focus();
        return;
      }

      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement;
      if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && (active === first || active === panel.current)) {
        event.preventDefault();
        last.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      overlayStack.unmount(overlay);
      focusRestoreTimerRef.current = setTimeout(() => {
        previouslyFocusedRef.current?.focus?.();
        focusRestoreTimerRef.current = null;
      }, 0);
    };
  }, [panel]);
}

export function Drawer({
  prefix,
  title,
  eyebrow,
  description,
  onClose,
  children,
  wide = false,
  closeDisabled = false,
  presentation = 'legacy',
  headerActions,
  centered = true,
}: Props) {
  const panel = useRef<HTMLElement>(null);
  const chrome = useUiChrome();
  const [descendantBusy, setDescendantBusy] = useState(false);
  const workspace = presentation === 'workspace';
  const effectiveCloseDisabled = closeDisabled || descendantBusy;

  useEffect(() => {
    const element = panel.current;
    if (!element) return undefined;
    const updateBusy = () => setDescendantBusy(Boolean(element.querySelector(BUSY_DESCENDANT)));
    updateBusy();
    const observer = new MutationObserver(updateBusy);
    observer.observe(element, {
      attributes: true,
      attributeFilter: ['aria-busy', 'data-busy'],
      childList: true,
      subtree: true,
    });
    return () => observer.disconnect();
  }, []);

  useDialogBehavior(panel, onClose, effectiveCloseDisabled);

  return (
    <div
      className={[
        `${prefix}-drawer-layer`,
        workspace ? 'ux-drawer-layer' : '',
        centered ? 'habitta-drawer-centered-layer' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-presentation={presentation}
      role="presentation"
    >
      <button
        aria-label={chrome('closePanel')}
        className={[
          `${prefix}-drawer-backdrop`,
          workspace ? 'ux-drawer-backdrop' : '',
          centered ? 'habitta-drawer-centered-backdrop' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        disabled={effectiveCloseDisabled}
        onClick={onClose}
        tabIndex={-1}
        type="button"
      />
      <aside
        aria-label={title}
        aria-modal="true"
        className={[
          `${prefix}-drawer`,
          workspace ? 'ux-drawer-panel' : '',
          centered ? 'habitta-drawer-centered-panel' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        data-presentation={presentation}
        data-wide={wide || undefined}
        ref={panel}
        role="dialog"
        tabIndex={-1}
      >
        <header
          className={[`${prefix}-drawer__header`, workspace ? 'ux-drawer-panel__header' : '']
            .filter(Boolean)
            .join(' ')}
        >
          <div className={workspace ? 'ux-drawer-panel__heading' : undefined}>
            {eyebrow ? <span>{eyebrow}</span> : null}
            <h2>{title}</h2>
            {description ? <p className="ux-drawer-panel__description">{description}</p> : null}
          </div>
          <div className="drawer-header-actions">
            {headerActions}
            <Button
              aria-label={chrome('close')}
              disabled={effectiveCloseDisabled}
              onClick={onClose}
              size="sm"
              variant="ghost"
            >
              ×
            </Button>
          </div>
        </header>
        <div
          className={[
            `${prefix}-drawer__body`,
            workspace ? 'ux-drawer-panel__body' : '',
            centered ? 'habitta-drawer-centered-body' : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {children}
        </div>
      </aside>
    </div>
  );
}
