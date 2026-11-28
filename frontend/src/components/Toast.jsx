import React from 'react';
import { Icon } from './Icon.jsx';

const VARIANT_ICON = {
  success: 'check',
  warning: 'alert',
  error: 'alert',
  info: 'info'
};

export function ToastStack({ toasts, onDismiss, onOpenDiagnostics }) {
  if (!toasts.length) return null;
  return (
    <div className="toast-stack" role="status" aria-live="polite" data-toast-count={toasts.length}>
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`toast ${t.variant || 'info'} ${t.pending ? 'is-pending' : ''}`.trim()}
          data-variant={t.variant || 'info'}
        >
          <Icon name={VARIANT_ICON[t.variant] || 'info'} size={16} className="toast-icon" />
          <div className="toast-body">
            <div className="toast-message">{t.message}</div>
            {t.pending && (
              <div className="toast-sub">
                <span>Operação pendente de recuperação — não confirmada ainda.</span>
                {onOpenDiagnostics && (
                  <button
                    type="button"
                    className="toast-action-btn"
                    onClick={() => {
                      onDismiss(t.id);
                      onOpenDiagnostics();
                    }}
                  >
                    Ver diagnóstico
                  </button>
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            className="icon-btn sm toast-close"
            aria-label="Dispensar notificação"
            onClick={() => onDismiss(t.id)}
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
