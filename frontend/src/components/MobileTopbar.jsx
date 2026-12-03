import React from 'react';
import { colorFromString } from '../utils/format.js';
import { Icon } from './Icon.jsx';

export function MobileTopbar({
  menuButtonRef,
  mobileNavOpen,
  onToggleMobileNav,
  workspace,
  view,
  list,
  canCreate,
  onQuickCreate,
  onOpenAddons,
  diagnosticsHealthy,
  onOpenDiagnostics
}) {
  const viewKind = view?.kind || 'all_notes';
  const isTaskView = viewKind === 'task';

  const contextTitle = !workspace
    ? 'Notas & Tarefas'
    : viewKind === 'all_notes'
      ? 'Todas as notas'
      : viewKind === 'uncategorized_notes'
        ? 'Notas sem lista'
        : viewKind === 'archived_all'
          ? 'Arquivados'
          : list?.name || 'Lista';

  const createLabel = isTaskView ? 'Nova tarefa' : 'Nova nota';

  return (
    <header className="mobile-topbar" data-testid="mobile-topbar">
      <button
        ref={menuButtonRef}
        type="button"
        className={`icon-btn mobile-menu-btn ${mobileNavOpen ? 'is-open' : ''}`.trim()}
        aria-label={mobileNavOpen ? 'Fechar menu de navegação' : 'Abrir menu de navegação'}
        aria-expanded={mobileNavOpen}
        aria-controls="app-sidebar"
        onClick={onToggleMobileNav}
      >
        <Icon name={mobileNavOpen ? 'x' : 'menu'} size={20} />
      </button>

      <div className="mobile-topbar-context">
        {workspace && (
          <span className="mobile-topbar-ws">
            <span
              className="eyebrow-dot"
              style={{ background: colorFromString(workspace.name) }}
              aria-hidden="true"
            />
            <span className="mobile-topbar-ws-name">{workspace.name}</span>
            {workspace.status === 'archived' && <span className="pill archived">Arquivado</span>}
          </span>
        )}
        <span className="mobile-topbar-title">{contextTitle}</span>
      </div>

      <div className="mobile-topbar-actions">
        {diagnosticsHealthy === false && (
          <button
            type="button"
            className="icon-btn mobile-diag-btn"
            aria-label="Abrir diagnóstico e recuperação"
            title="Atenção necessária — Diagnóstico e Recuperação"
            onClick={onOpenDiagnostics}
          >
            <Icon name="alert" size={18} />
          </button>
        )}

        {workspace && workspace.status === 'active' && onOpenAddons && (
          <button
            type="button"
            className="icon-btn mobile-addon-btn"
            aria-label="Importar arquivo .md"
            title="Add-ons · Importar .md"
            onClick={onOpenAddons}
          >
            <Icon name="upload" size={18} />
          </button>
        )}

        {canCreate && (
          <button
            type="button"
            className="primary mobile-create-btn"
            aria-label={createLabel}
            onClick={onQuickCreate}
          >
            <Icon name="plus" size={16} />
            <span className="mobile-create-label">{isTaskView ? 'Tarefa' : 'Nota'}</span>
          </button>
        )}
      </div>
    </header>
  );
}
