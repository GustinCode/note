import React, { useEffect, useRef, useState } from 'react';
import { colorFromString, initials } from '../utils/format.js';
import { Icon } from './Icon.jsx';
import { Menu } from './Menu.jsx';

function InlineNameForm({
  initialValue = '',
  placeholder,
  submitLabel = 'Salvar',
  onSubmit,
  onCancel
}) {
  const [value, setValue] = useState(initialValue);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      await onSubmit(trimmed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="inline-name-form"
      onSubmit={handleSubmit}
      onClick={(e) => e.stopPropagation()}
    >
      <input
        type="text"
        autoFocus
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onCancel?.();
          }
        }}
      />
      <button type="submit" className="small primary" disabled={!value.trim() || busy}>
        {submitLabel}
      </button>
      <button
        type="button"
        className="icon-btn sm"
        aria-label="Cancelar"
        title="Cancelar (Esc)"
        onClick={onCancel}
      >
        <Icon name="x" size={14} />
      </button>
    </form>
  );
}

function WorkspaceAvatar({ name, size = 'md' }) {
  return (
    <span
      className={`ws-avatar ${size}`}
      style={{ background: colorFromString(name || '') }}
      aria-hidden="true"
    >
      {initials(name || '')}
    </span>
  );
}

function WorkspaceSwitcher({
  workspaces,
  current,
  showArchived,
  onToggleShowArchived,
  onSelect,
  onCreate,
  onRename,
  onArchive,
  onRestore,
  onRequestDelete
}) {
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [renamingId, setRenamingId] = useState(null);
  const rootRef = useRef(null);
  const optionsRef = useRef(null);

  useEffect(() => {
    if (!open) {
      setCreating(false);
      setRenamingId(null);
      return undefined;
    }
    function handlePointer(e) {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    }
    function handleKey(e) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handlePointer);
    document.addEventListener('touchstart', handlePointer, { passive: true });
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointer);
      document.removeEventListener('touchstart', handlePointer);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const activeWorkspaces = workspaces.filter((w) => w.status === 'active');
  const archivedCount = workspaces.length - activeWorkspaces.length;
  const visibleWorkspaces = showArchived ? workspaces : activeWorkspaces;

  function moveOptionFocus(currentEl, delta) {
    if (!optionsRef.current) return;
    const opts = Array.from(optionsRef.current.querySelectorAll('[role="option"]'));
    if (!opts.length) return;
    const idx = opts.indexOf(currentEl);
    const nextIdx = (idx + delta + opts.length) % opts.length;
    opts[nextIdx]?.focus();
  }

  return (
    <div className="ws-switcher" ref={rootRef} data-section="workspaces">
      <button
        type="button"
        className={`ws-trigger ${open ? 'is-open' : ''}`.trim()}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Trocar workspace (atual: ${current?.name || 'nenhum'})`}
        onClick={() => setOpen((v) => !v)}
      >
        <WorkspaceAvatar name={current?.name} />
        <span className="ws-trigger-text">
          <span className="ws-trigger-label">Workspace</span>
          <span className="ws-trigger-name">{current?.name || 'Selecione'}</span>
        </span>
        {current?.status === 'archived' && <span className="pill archived">Arquivado</span>}
        <Icon name="chevronsUpDown" size={16} className="ws-trigger-chevron" />
      </button>

      {open && (
        <div className="ws-popover">
          <div className="popover-header">
            <span className="popover-label">Seus workspaces</span>
            <span className="popover-count">
              {activeWorkspaces.length} {activeWorkspaces.length === 1 ? 'ativo' : 'ativos'}
            </span>
          </div>
          <div className="ws-options" ref={optionsRef} role="listbox" aria-label="Workspaces">
            {visibleWorkspaces.map((ws) => {
              const isSelected = ws._id === current?._id;
              const isLastActive = ws.status === 'active' && activeWorkspaces.length <= 1;

              if (renamingId === ws._id) {
                return (
                  <div key={ws._id} className="ws-option editing">
                    <InlineNameForm
                      initialValue={ws.name}
                      placeholder="Nome do workspace"
                      onSubmit={async (name) => {
                        const ok = await onRename(ws._id, name);
                        if (ok) setRenamingId(null);
                      }}
                      onCancel={() => setRenamingId(null)}
                    />
                  </div>
                );
              }

              return (
                <div
                  key={ws._id}
                  className={`ws-option ${isSelected ? 'selected' : ''} ${
                    ws.status === 'archived' ? 'archived' : ''
                  }`.trim()}
                  role="option"
                  aria-selected={isSelected}
                  tabIndex={0}
                  onClick={() => {
                    onSelect(ws._id);
                    setOpen(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelect(ws._id);
                      setOpen(false);
                    } else if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      moveOptionFocus(e.currentTarget, 1);
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      moveOptionFocus(e.currentTarget, -1);
                    }
                  }}
                >
                  <WorkspaceAvatar name={ws.name} size="sm" />
                  <span className="ws-option-name">{ws.name}</span>
                  {ws.status === 'archived' && <span className="pill archived">Arquivado</span>}
                  {isSelected && <Icon name="check" size={15} className="ws-option-check" />}
                  <Menu
                    label={`Ações do workspace ${ws.name}`}
                    items={[
                      { label: 'Renomear', icon: 'pencil', onClick: () => setRenamingId(ws._id) },
                      ws.status === 'active'
                        ? {
                            label: 'Arquivar',
                            icon: 'archive',
                            disabled: isLastActive,
                            title: isLastActive
                              ? 'Deve existir pelo menos um Workspace ativo'
                              : undefined,
                            onClick: () => onArchive(ws._id)
                          }
                        : { label: 'Restaurar', icon: 'restore', onClick: () => onRestore(ws._id) },
                      { separator: true },
                      {
                        label: 'Excluir permanentemente',
                        icon: 'trash',
                        danger: true,
                        disabled: isLastActive,
                        title: isLastActive
                          ? 'Não é possível excluir o último Workspace ativo'
                          : undefined,
                        onClick: () => {
                          setOpen(false);
                          onRequestDelete(ws);
                        }
                      }
                    ]}
                  />
                </div>
              );
            })}
          </div>

          <div className="ws-popover-footer">
            {creating ? (
              <InlineNameForm
                placeholder="Novo workspace..."
                submitLabel="Criar"
                onSubmit={async (name) => {
                  const ok = await onCreate(name);
                  if (ok) setOpen(false);
                }}
                onCancel={() => setCreating(false)}
              />
            ) : (
              <button type="button" className="ghost-btn full" onClick={() => setCreating(true)}>
                <Icon name="plus" size={15} /> Novo workspace
              </button>
            )}
            <label className="toggle-row">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => onToggleShowArchived(e.target.checked)}
              />
              <span>
                Mostrar workspaces arquivados
                {archivedCount > 0 && ` (${archivedCount})`}
              </span>
            </label>
          </div>
        </div>
      )}
    </div>
  );
}

function QuickNavItem({ icon, label, active, onClick }) {
  return (
    <button
      type="button"
      className={`nav-item ${active ? 'active' : ''}`.trim()}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
    >
      <Icon name={icon} size={16} className="nav-icon" />
      <span className="nav-label">{label}</span>
    </button>
  );
}

function ListSection({
  kind,
  title,
  items,
  allItemsOfKind,
  canCreate,
  showArchivedLists,
  onShowArchivedLists,
  selectedView,
  onSelectView,
  onCreateList,
  onRenameList,
  onReorderList,
  onArchiveList,
  onRestoreList,
  onReopenTaskList,
  onRequestDeleteList
}) {
  const [creating, setCreating] = useState(false);
  const [renamingId, setRenamingId] = useState(null);
  const kindLabel = kind === 'task' ? 'tarefas' : 'notas';
  const hiddenArchivedCount = showArchivedLists
    ? 0
    : allItemsOfKind.filter((l) => l.status === 'archived').length;

  return (
    <div
      className="nav-section"
      data-section={kind === 'task' ? 'task-lists' : 'note-lists'}
      data-list-kind={kind}
    >
      <div className="nav-section-header">
        <span className="nav-section-title-wrap">
          <span>{title}</span>
          {items.length > 0 && <span className="nav-section-count">{items.length}</span>}
        </span>
        {canCreate && (
          <button
            type="button"
            className="icon-btn sm"
            aria-label={`Nova lista de ${kindLabel}`}
            title={`Nova lista de ${kindLabel}`}
            onClick={() => setCreating(true)}
          >
            <Icon name="plus" size={15} />
          </button>
        )}
      </div>

      {creating && (
        <InlineNameForm
          placeholder="Nome da lista..."
          submitLabel="Criar"
          onSubmit={async (name) => {
            const ok = await onCreateList(kind, name);
            if (ok) setCreating(false);
          }}
          onCancel={() => setCreating(false)}
        />
      )}

      {items.length === 0 && !creating && hiddenArchivedCount === 0 && (
        <div className="nav-empty">
          <span>
            {kind === 'task'
              ? 'Tarefas precisam de uma lista.'
              : 'Listas são opcionais para notas.'}
          </span>
          {canCreate && (
            <button type="button" className="link-btn" onClick={() => setCreating(true)}>
              Criar lista
            </button>
          )}
        </div>
      )}

      {items.map((list, idx) => {
        const isActive = selectedView?.kind === kind && selectedView?._id === list._id;

        if (renamingId === list._id) {
          return (
            <InlineNameForm
              key={list._id}
              initialValue={list.name}
              placeholder="Nome da lista"
              onSubmit={async (name) => {
                const ok = await onRenameList(kind, list._id, name);
                if (ok) setRenamingId(null);
              }}
              onCancel={() => setRenamingId(null)}
            />
          );
        }

        const accent = kind === 'note' ? colorFromString(list._id) : undefined;
        const canMoveUp = idx > 0;
        const canMoveDown = idx < items.length - 1;

        return (
          <div
            key={list._id}
            className={`nav-item-row ${isActive ? 'active' : ''} ${
              list.status !== 'active' ? `is-${list.status}` : ''
            }`.trim()}
            data-list-id={list._id}
            data-list-status={list.status}
          >
            <button
              type="button"
              className="nav-item-main"
              aria-current={isActive ? 'page' : undefined}
              title={
                items.length > 1
                  ? `${list.name} (Alt+↑/↓ para reordenar)`
                  : list.name
              }
              onClick={() => onSelectView({ kind, _id: list._id })}
              onKeyDown={(e) => {
                if (e.altKey && e.key === 'ArrowUp' && canMoveUp) {
                  e.preventDefault();
                  onReorderList(kind, items, allItemsOfKind, list._id, -1);
                } else if (e.altKey && e.key === 'ArrowDown' && canMoveDown) {
                  e.preventDefault();
                  onReorderList(kind, items, allItemsOfKind, list._id, 1);
                }
              }}
            >
              {accent ? (
                <span className="nav-dot" style={{ background: accent }} aria-hidden="true" />
              ) : (
                <Icon
                  name={list.status === 'completed' ? 'check' : 'checkSquare'}
                  size={16}
                  className={`nav-icon ${list.status === 'completed' ? 'is-completed' : ''}`.trim()}
                />
              )}
              <span className="nav-label">{list.name}</span>
              {list.status !== 'active' && (
                <span className={`pill ${list.status}`}>
                  {list.status === 'completed' ? 'Concluída' : 'Arquivada'}
                </span>
              )}
            </button>

            <div className="nav-item-actions">
              {items.length > 1 && (
                <span className="nav-reorder-group">
                  <button
                    type="button"
                    className="icon-btn xs nav-reorder-btn"
                    aria-label={`Subir lista ${list.name}`}
                    title="Subir posição (Alt+↑)"
                    disabled={!canMoveUp}
                    onClick={() => onReorderList(kind, items, allItemsOfKind, list._id, -1)}
                  >
                    <Icon name="arrowUp" size={13} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn xs nav-reorder-btn"
                    aria-label={`Descer lista ${list.name}`}
                    title="Descer posição (Alt+↓)"
                    disabled={!canMoveDown}
                    onClick={() => onReorderList(kind, items, allItemsOfKind, list._id, 1)}
                  >
                    <Icon name="arrowDown" size={13} />
                  </button>
                </span>
              )}
              <Menu
                label={`Ações da lista ${list.name}`}
                triggerClassName="nav-menu-trigger"
                items={[
                  { label: 'Renomear', icon: 'pencil', onClick: () => setRenamingId(list._id) },
                  {
                    label: 'Mover para cima',
                    icon: 'arrowUp',
                    disabled: !canMoveUp,
                    onClick: () => onReorderList(kind, items, allItemsOfKind, list._id, -1)
                  },
                  {
                    label: 'Mover para baixo',
                    icon: 'arrowDown',
                    disabled: !canMoveDown,
                    onClick: () => onReorderList(kind, items, allItemsOfKind, list._id, 1)
                  },
                  kind === 'task' &&
                    list.status === 'completed' && {
                      label: 'Reabrir lista',
                      icon: 'restore',
                      onClick: () => onReopenTaskList(list._id)
                    },
                  list.status !== 'archived'
                    ? {
                        label: 'Arquivar',
                        icon: 'archive',
                        onClick: () => onArchiveList(kind, list._id)
                      }
                    : {
                        label: 'Restaurar',
                        icon: 'restore',
                        onClick: () => onRestoreList(kind, list._id)
                      },
                  { separator: true },
                  {
                    label: 'Excluir lista',
                    icon: 'trash',
                    danger: true,
                    onClick: () => onRequestDeleteList(kind, list)
                  }
                ]}
              />
            </div>
          </div>
        );
      })}

      {hiddenArchivedCount > 0 && (
        <button
          type="button"
          className="nav-archived-hint"
          onClick={() => onShowArchivedLists(true)}
        >
          <Icon name="archive" size={14} />
          <span>
            {hiddenArchivedCount === 1
              ? '1 lista arquivada · Mostrar'
              : `${hiddenArchivedCount} listas arquivadas · Mostrar`}
          </span>
        </button>
      )}
    </div>
  );
}

export function Sidebar({
  id = 'app-sidebar',
  isMobile = false,
  mobileOpen = false,
  onCloseMobile,
  workspaces,
  selectedWorkspaceId,
  showArchivedWorkspaces,
  onToggleShowArchivedWorkspaces,
  onSelectWorkspace,
  onCreateWorkspace,
  onRenameWorkspace,
  onArchiveWorkspace,
  onRestoreWorkspace,
  onRequestDeleteWorkspace,
  noteLists,
  taskLists,
  selectedView,
  showArchivedLists,
  onToggleShowArchivedLists,
  onSelectView,
  onCreateList,
  onRenameList,
  onReorderList,
  onArchiveList,
  onRestoreList,
  onReopenTaskList,
  onRequestDeleteList,
  diagnosticsHealthy,
  onOpenDiagnostics,
  onOpenAddons
}) {
  const currentWorkspace = workspaces.find((w) => w._id === selectedWorkspaceId) || null;
  const canCreateLists = currentWorkspace?.status === 'active';

  const filterVisible = (arr) =>
    showArchivedLists ? arr : arr.filter((item) => item.status !== 'archived');

  const totalArchivedLists =
    noteLists.filter((l) => l.status === 'archived').length +
    taskLists.filter((l) => l.status === 'archived').length;

  const listHandlers = {
    selectedView,
    onSelectView,
    onCreateList,
    onRenameList,
    onReorderList,
    onArchiveList,
    onRestoreList,
    onReopenTaskList,
    onRequestDeleteList,
    showArchivedLists,
    onShowArchivedLists: onToggleShowArchivedLists,
    canCreate: canCreateLists
  };

  return (
    <aside
      id={id}
      className={`sidebar ${isMobile ? 'is-mobile-drawer' : ''} ${
        isMobile && mobileOpen ? 'is-mobile-open' : ''
      }`.trim()}
      aria-label="Navegação"
      aria-hidden={isMobile && !mobileOpen ? 'true' : undefined}
      data-mobile-open={isMobile ? String(Boolean(mobileOpen)) : undefined}
      data-workspace-status={currentWorkspace?.status || 'none'}
    >
      <div className="sidebar-brand">
        <span className="brand-mark" aria-hidden="true">
          <Icon name="note" size={16} strokeWidth={2.2} />
        </span>
        <div className="brand-copy">
          <span className="brand-name">Notas &amp; Tarefas</span>
          <span className="brand-tag">Workspaces · Markdown</span>
        </div>
        {isMobile && onCloseMobile && (
          <button
            type="button"
            className="icon-btn sidebar-close-btn"
            aria-label="Fechar menu de navegação"
            onClick={onCloseMobile}
          >
            <Icon name="x" size={18} />
          </button>
        )}
      </div>

      <WorkspaceSwitcher
        workspaces={workspaces}
        current={currentWorkspace}
        showArchived={showArchivedWorkspaces}
        onToggleShowArchived={onToggleShowArchivedWorkspaces}
        onSelect={onSelectWorkspace}
        onCreate={onCreateWorkspace}
        onRename={onRenameWorkspace}
        onArchive={onArchiveWorkspace}
        onRestore={onRestoreWorkspace}
        onRequestDelete={onRequestDeleteWorkspace}
      />

      {currentWorkspace?.status === 'archived' && (
        <div className="sidebar-notice">
          <Icon name="archive" size={14} />
          <span>Somente leitura</span>
          <button
            type="button"
            className="link-btn sidebar-notice-action"
            onClick={() => onRestoreWorkspace(currentWorkspace._id)}
          >
            Restaurar
          </button>
        </div>
      )}

      <nav className="sidebar-nav" aria-label="Listas e visões do workspace">
        {currentWorkspace && (
          <>
            <div className="nav-section" data-section="quick-views">
              <div className="nav-section-header">
                <span>Visões rápidas</span>
              </div>
              <QuickNavItem
                icon="layers"
                label="Todas as notas"
                active={selectedView?.kind === 'all_notes'}
                onClick={() => onSelectView({ kind: 'all_notes' })}
              />
              <QuickNavItem
                icon="inbox"
                label="Notas sem lista"
                active={selectedView?.kind === 'uncategorized_notes'}
                onClick={() => onSelectView({ kind: 'uncategorized_notes' })}
              />
              <QuickNavItem
                icon="archive"
                label="Arquivados"
                active={selectedView?.kind === 'archived_all'}
                onClick={() => onSelectView({ kind: 'archived_all' })}
              />
              {onOpenAddons && (
                <QuickNavItem
                  icon="puzzle"
                  label="Add-ons · Importar .md"
                  active={false}
                  onClick={() => {
                    onCloseMobile?.();
                    onOpenAddons();
                  }}
                />
              )}
            </div>

            <ListSection
              kind="note"
              title="Listas de notas"
              items={filterVisible(noteLists)}
              allItemsOfKind={noteLists}
              {...listHandlers}
            />
            <ListSection
              kind="task"
              title="Listas de tarefas"
              items={filterVisible(taskLists)}
              allItemsOfKind={taskLists}
              {...listHandlers}
            />
          </>
        )}
      </nav>

      <div className="sidebar-footer">
        {diagnosticsHealthy === false && (
          <button
            type="button"
            className="diag-alert"
            onClick={() => {
              onCloseMobile?.();
              onOpenDiagnostics?.();
            }}
          >
            <Icon name="alert" size={16} />
            <span className="diag-alert-text">
              <strong>Atenção necessária</strong>
              <small>Diagnóstico e Recuperação</small>
            </span>
          </button>
        )}
        <label className="toggle-row">
          <input
            type="checkbox"
            checked={showArchivedLists}
            onChange={(e) => onToggleShowArchivedLists(e.target.checked)}
          />
          <span>
            Mostrar listas arquivadas
            {totalArchivedLists > 0 && ` (${totalArchivedLists})`}
          </span>
        </label>
        <div
          className="sidebar-identity"
          title="Identidade lógica compartilhada no MVP (sem autenticação)"
        >
          <span className="identity-avatar" aria-hidden="true">
            U
          </span>
          <span className="identity-text">
            <span>user_1</span>
            <small>Modo local · sem login</small>
          </span>
        </div>
      </div>
    </aside>
  );
}
