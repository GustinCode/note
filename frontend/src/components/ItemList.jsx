import React, { useEffect, useMemo, useRef, useState } from 'react';
import { colorFromString, formatBytes, formatRelative, pluralize } from '../utils/format.js';
import { CreateRecordModal } from './CreateRecordModal.jsx';
import { Icon } from './Icon.jsx';
import { Menu } from './Menu.jsx';

const STATUS_LABEL = { active: 'Ativo', completed: 'Concluída', archived: 'Arquivado' };

export function ItemList({
  isMobile = false,
  createOpen: controlledCreateOpen,
  onCreateOpenChange,
  workspace,
  view,
  list,
  noteLists = [],
  taskLists = [],
  records,
  selectedRecordId,
  statusFilter,
  onStatusFilterChange,
  onSelectRecord,
  onCreateRecord,
  onToggleTaskStatus,
  onRestoreRecord,
  onReopenTaskList,
  onArchiveList,
  onRestoreList,
  onRequestDeleteList,
  onRestoreWorkspace,
  onOpenAddons
}) {
  const [query, setQuery] = useState('');
  const [sortOrder, setSortOrder] = useState('updated_desc');
  const [internalCreateOpen, setInternalCreateOpen] = useState(false);
  const searchRef = useRef(null);

  const isControlledCreate = typeof controlledCreateOpen === 'boolean';
  const createOpen = isControlledCreate ? controlledCreateOpen : internalCreateOpen;
  function setCreateOpen(next) {
    if (!isControlledCreate) setInternalCreateOpen(next);
    onCreateOpenChange?.(next);
  }

  const viewKind = view?.kind || 'all_notes';
  const isTaskView = viewKind === 'task';
  const isArchivedAllView = viewKind === 'archived_all';
  const isWorkspaceNotesView =
    viewKind === 'all_notes' || viewKind === 'uncategorized_notes' || isArchivedAllView;
  const canCreate =
    !isArchivedAllView &&
    Boolean(workspace) &&
    workspace.status === 'active' &&
    (isWorkspaceNotesView || list?.status === 'active');

  useEffect(() => {
    setQuery('');
    if (!isControlledCreate) {
      setInternalCreateOpen(false);
    }
    if (view?.kind !== 'task' && sortOrder === 'pending_first') {
      setSortOrder('updated_desc');
    }
  }, [view?.kind, view?._id, workspace?._id, isControlledCreate]);

  // Keyboard shortcuts: "/" focuses search, "n" opens the create dialog
  useEffect(() => {
    function handleKey(e) {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      const typing =
        t &&
        (t.tagName === 'INPUT' ||
          t.tagName === 'TEXTAREA' ||
          t.tagName === 'SELECT' ||
          t.isContentEditable);
      if (typing || document.querySelector('.modal-backdrop')) return;
      if (e.key === '/') {
        e.preventDefault();
        searchRef.current?.focus();
      } else if ((e.key === 'n' || e.key === 'N') && canCreate) {
        e.preventDefault();
        setCreateOpen(true);
      }
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [canCreate]);

  const noteListById = useMemo(() => {
    const map = new Map();
    for (const nl of noteLists) map.set(nl._id, nl);
    return map;
  }, [noteLists]);

  const taskListById = useMemo(() => {
    const map = new Map();
    for (const tl of taskLists) map.set(tl._id, tl);
    return map;
  }, [taskLists]);

  const activeCount = useMemo(
    () => records.filter((rec) => rec.status !== 'archived').length,
    [records]
  );
  const archivedCount = useMemo(
    () => records.filter((rec) => rec.status === 'archived').length,
    [records]
  );

  const statusFiltered = useMemo(() => {
    if (isArchivedAllView) return records.filter((rec) => rec.status === 'archived');
    return records.filter((rec) => {
      if (statusFilter === 'active') return rec.status !== 'archived';
      if (statusFilter === 'archived') return rec.status === 'archived';
      return true;
    });
  }, [records, statusFilter, isArchivedAllView]);

  const normalizedQuery = query.trim().toLowerCase();
  const visible = useMemo(() => {
    const queried = normalizedQuery
      ? statusFiltered.filter((rec) => rec.title.toLowerCase().includes(normalizedQuery))
      : statusFiltered;

    if (sortOrder === 'updated_desc') return queried;

    const sorted = [...queried];
    if (sortOrder === 'title_asc') {
      sorted.sort((a, b) => a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base' }));
    } else if (sortOrder === 'created_desc') {
      sorted.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    } else if (sortOrder === 'pending_first') {
      const rank = (s) => (s === 'active' ? 0 : s === 'completed' ? 1 : 2);
      sorted.sort((a, b) => {
        const diff = rank(a.status) - rank(b.status);
        if (diff !== 0) return diff;
        return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
      });
    }
    return sorted;
  }, [statusFiltered, normalizedQuery, sortOrder]);

  if (!workspace) {
    return (
      <main className="board" data-view-kind="empty">
        <div className="empty-state">
          <div className="empty-icon">
            <Icon name="layers" size={26} />
          </div>
          <h3>Nenhum workspace selecionado</h3>
          <p>Escolha ou crie um workspace no menu lateral.</p>
        </div>
      </main>
    );
  }

  if (!isWorkspaceNotesView && !list) {
    return (
      <main className="board" data-view-kind={viewKind}>
        <div className="empty-state">
          <div className="empty-icon">
            <Icon name="folder" size={26} />
          </div>
          <h3>Lista não encontrada</h3>
          <p>Selecione “Todas as notas” ou outra lista no menu lateral.</p>
        </div>
      </main>
    );
  }

  const headerTitle =
    viewKind === 'all_notes'
      ? 'Todas as notas'
      : viewKind === 'uncategorized_notes'
        ? 'Notas sem lista'
        : isArchivedAllView
          ? 'Arquivados'
          : list.name;

  const headerIcon = isTaskView
    ? 'checkSquare'
    : isArchivedAllView
      ? 'archive'
      : viewKind === 'uncategorized_notes'
        ? 'inbox'
        : 'layers';
  const itemSingular = isArchivedAllView ? 'item arquivado' : isTaskView ? 'tarefa' : 'nota';
  const itemPlural = isArchivedAllView ? 'itens arquivados' : isTaskView ? 'tarefas' : 'notas';

  const nonArchivedTasks = isTaskView ? records.filter((r) => r.status !== 'archived') : [];
  const completedTasks = nonArchivedTasks.filter((r) => r.status === 'completed').length;
  const pendingTasks = nonArchivedTasks.length - completedTasks;
  const progress = nonArchivedTasks.length
    ? Math.round((completedTasks / nonArchivedTasks.length) * 100)
    : 0;

  const isWorkspaceArchived = workspace.status === 'archived';
  const showCreateTile = canCreate && statusFilter !== 'archived' && !normalizedQuery;
  const defaultCreateListId = viewKind === 'note' ? list._id : '';

  const listHeaderActions = list
    ? [
        isTaskView &&
          list.status === 'completed' &&
          onReopenTaskList && {
            label: 'Reabrir lista',
            icon: 'restore',
            onClick: () => onReopenTaskList(list._id)
          },
        list.status !== 'archived' && onArchiveList
          ? {
              label: 'Arquivar lista',
              icon: 'archive',
              onClick: () => onArchiveList(viewKind, list._id)
            }
          : list.status === 'archived' &&
            onRestoreList && {
              label: 'Restaurar lista',
              icon: 'restore',
              onClick: () => onRestoreList(viewKind, list._id)
            },
        onRequestDeleteList && { separator: true },
        onRequestDeleteList && {
          label: 'Excluir lista',
          icon: 'trash',
          danger: true,
          onClick: () => onRequestDeleteList(viewKind, list)
        }
      ].filter(Boolean)
    : [];

  return (
    <main className="board" data-view-kind={viewKind} data-list-status={list?.status || 'none'}>
      <header className="board-header">
        <div className="board-top-row">
          <div className="board-heading">
            <div className="board-eyebrow">
              <span
                className="eyebrow-dot"
                style={{ background: colorFromString(workspace.name) }}
                aria-hidden="true"
              />
              <span>{workspace.name}</span>
              {workspace.status === 'archived' && <span className="pill archived">Arquivado</span>}
            </div>
            <div className="board-title-row">
              <h1 className="board-title">
                {viewKind === 'note' ? (
                  <span
                    className="title-dot"
                    style={{ background: colorFromString(list._id) }}
                    aria-hidden="true"
                  />
                ) : (
                  <Icon name={headerIcon} size={22} className="board-title-icon" />
                )}
                <span>{headerTitle}</span>
              </h1>
              {list && list.status !== 'active' && (
                <span className={`pill ${list.status}`}>
                  {list.status === 'completed' ? 'Concluída' : 'Arquivada'}
                </span>
              )}
              {listHeaderActions.length > 0 && (
                <Menu label="Opções desta lista" items={listHeaderActions} />
              )}
            </div>
            <div className="board-subtitle">
              <span className="tabular-nums">
                {pluralize(visible.length, itemSingular, itemPlural)}
                {normalizedQuery && ` para “${query.trim()}”`}
              </span>
              {canCreate && (
                <span className="board-shortcuts-hint" aria-hidden="true">
                  <kbd>/</kbd> buscar · <kbd>N</kbd> criar
                </span>
              )}
            </div>
          </div>

          {!isMobile && (canCreate || (!isWorkspaceArchived && onOpenAddons)) && (
            <div className="board-primary-cta">
              {!isWorkspaceArchived && onOpenAddons && (
                <button
                  type="button"
                  title="Importar e transcrever arquivo Markdown (.md)"
                  onClick={onOpenAddons}
                >
                  <Icon name="upload" size={15} /> Importar .md
                </button>
              )}
              {canCreate && (
                <button
                  type="button"
                  className="primary"
                  title={`Nova ${itemSingular} (N)`}
                  onClick={() => setCreateOpen(true)}
                >
                  <Icon name="plus" size={16} /> {isTaskView ? 'Nova tarefa' : 'Nova nota'}
                </button>
              )}
            </div>
          )}
        </div>

        <div className="board-toolbar">
          <div className="search-box">
            <Icon name="search" size={15} className="search-icon" />
            <input
              ref={searchRef}
              type="search"
              placeholder="Buscar por título…"
              aria-label="Buscar por título"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setQuery('');
                  e.currentTarget.blur();
                }
              }}
            />
            {query ? (
              <button
                type="button"
                className="icon-btn xs search-clear"
                aria-label="Limpar busca"
                title="Limpar busca (Esc)"
                onClick={() => {
                  setQuery('');
                  searchRef.current?.focus();
                }}
              >
                <Icon name="x" size={13} />
              </button>
            ) : (
              <kbd className="search-kbd" aria-hidden="true">
                /
              </kbd>
            )}
          </div>

          {!isArchivedAllView && (
            <div className="segmented" role="group" aria-label="Filtrar por status">
              {[
                ['active', 'Ativos', activeCount],
                ['archived', 'Arquivados', archivedCount],
                ['all', 'Todos', records.length]
              ].map(([value, label, count]) => (
                <button
                  key={value}
                  type="button"
                  className={statusFilter === value ? 'is-active' : ''}
                  aria-pressed={statusFilter === value}
                  onClick={() => onStatusFilterChange(value)}
                >
                  {label}
                  {count > 0 && (
                    <>
                      {' '}
                      <span className="seg-count tabular-nums">{count}</span>
                    </>
                  )}
                </button>
              ))}
            </div>
          )}

          {records.length > 1 && (
            <label className="sort-select" title="Ordenar itens">
              <Icon name="sort" size={14} />
              <select
                aria-label="Ordenar itens"
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value)}
              >
                <option value="updated_desc">Mais recentes</option>
                {isTaskView && <option value="pending_first">Pendentes primeiro</option>}
                <option value="created_desc">Data de criação</option>
                <option value="title_asc">Título (A–Z)</option>
              </select>
            </label>
          )}
        </div>

        {isTaskView && nonArchivedTasks.length > 0 && (
          <div className="progress-row" aria-label="Progresso da lista">
            <div
              className="progress-track"
              role="progressbar"
              aria-label="Progresso de conclusão das tarefas"
              aria-valuenow={progress}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className={`progress-bar ${progress === 100 ? 'is-complete' : ''}`.trim()}
                style={{ width: `${progress}%` }}
              />
            </div>
            <span className="progress-stats tabular-nums">
              <strong>{progress}%</strong> · {completedTasks} de {nonArchivedTasks.length} concluídas
              {pendingTasks > 0 && ` (${pendingTasks} ${pendingTasks === 1 ? 'pendente' : 'pendentes'})`}
            </span>
          </div>
        )}

        {!canCreate && !isArchivedAllView && (
          <>
            {list?.status === 'completed' ? (
              <div className="banner success banner-actions">
                <span className="banner-text">
                  <Icon name="check" size={16} />
                  <span>
                    <strong>Lista concluída!</strong> Todas as tarefas ativas foram finalizadas.
                    Reabra para adicionar novas tarefas ou arquive quando desejar.
                  </span>
                </span>
                <span className="banner-buttons">
                  {onReopenTaskList && (
                    <button
                      type="button"
                      className="small"
                      onClick={() => onReopenTaskList(list._id)}
                    >
                      <Icon name="restore" size={13} /> Reabrir lista
                    </button>
                  )}
                  {onArchiveList && (
                    <button
                      type="button"
                      className="small"
                      onClick={() => onArchiveList('task', list._id)}
                    >
                      <Icon name="archive" size={13} /> Arquivar lista
                    </button>
                  )}
                </span>
              </div>
            ) : list?.status === 'archived' ? (
              <div className="banner warning banner-actions">
                <span className="banner-text">
                  <Icon name="archive" size={15} />
                  <span>
                    Lista arquivada não recebe novos itens. Restaure-a para voltar a editar ou criar
                    registros aqui.
                  </span>
                </span>
                {onRestoreList && (
                  <button
                    type="button"
                    className="small"
                    onClick={() => onRestoreList(viewKind, list._id)}
                  >
                    <Icon name="restore" size={13} /> Restaurar lista
                  </button>
                )}
              </div>
            ) : (
              <div className="banner warning banner-actions">
                <span className="banner-text">
                  <Icon name="archive" size={15} />
                  <span>
                    Workspace arquivado (somente leitura): seus conteúdos estão preservados.
                  </span>
                </span>
                {onRestoreWorkspace && (
                  <button
                    type="button"
                    className="small"
                    onClick={() => onRestoreWorkspace(workspace._id)}
                  >
                    <Icon name="restore" size={13} /> Restaurar workspace
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </header>

      <section className="board-body">
        {visible.length === 0 && !showCreateTile ? (
          <div className="empty-state">
            <div className="empty-icon">
              <Icon name={normalizedQuery ? 'search' : headerIcon} size={26} />
            </div>
            <h3>
              {normalizedQuery
                ? 'Nenhum resultado encontrado'
                : statusFilter === 'archived'
                  ? `Nenhuma ${itemSingular} arquivada`
                  : `Nenhuma ${itemSingular} por aqui`}
            </h3>
            <p>
              {normalizedQuery
                ? `Não encontramos itens correspondentes a “${query.trim()}”.`
                : statusFilter === 'archived'
                  ? 'Itens arquivados aparecerão aqui para consulta ou restauração.'
                  : 'Nada para mostrar nesta visualização no momento.'}
            </p>
            {normalizedQuery && (
              <button type="button" className="small" onClick={() => setQuery('')}>
                Limpar busca
              </button>
            )}
            {!normalizedQuery && statusFilter === 'archived' && activeCount > 0 && (
              <button
                type="button"
                className="small"
                onClick={() => onStatusFilterChange('active')}
              >
                Ver itens ativos ({activeCount})
              </button>
            )}
          </div>
        ) : (
          <div className="cards-grid">
            {showCreateTile && (
              <button
                type="button"
                className="card card-create"
                onClick={() => setCreateOpen(true)}
              >
                <span className="card-create-icon">
                  <Icon name="plus" size={22} />
                </span>
                <span className="card-create-label">
                  {isTaskView ? 'Nova tarefa' : 'Nova nota'}
                </span>
                <span className="card-create-hint">
                  ou pressione <kbd>N</kbd>
                </span>
              </button>
            )}

            {visible.map((rec) => {
              const isSelected = rec._id === selectedRecordId;
              const categoryList =
                rec.type === 'note' && rec.list_id
                  ? noteListById.get(rec.list_id)
                  : rec.type === 'task' && rec.list_id
                    ? taskListById.get(rec.list_id)
                    : null;
              const accent =
                rec.type === 'task'
                  ? rec.status === 'completed'
                    ? '#15803d'
                    : '#4f46e5'
                  : categoryList
                    ? colorFromString(categoryList._id)
                    : '#94a3b8';

              return (
                <article
                  key={rec._id}
                  className={`card record-card ${isSelected ? 'selected' : ''} ${
                    rec.status === 'archived' ? 'is-archived' : ''
                  } ${rec.status === 'completed' ? 'is-completed' : ''}`.trim()}
                  style={{ '--card-accent': accent }}
                  data-record-id={rec._id}
                  data-record-type={rec.type}
                  data-record-status={rec.status}
                  role="button"
                  tabIndex={0}
                  aria-label={`Abrir ${rec.type === 'task' ? 'tarefa' : 'nota'} ${rec.title}`}
                  onClick={() => onSelectRecord(rec._id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectRecord(rec._id);
                    }
                  }}
                >
                  <div className="card-head">
                    {rec.type === 'task' && rec.status !== 'archived' && (
                      <span
                        className="task-check-hit"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (e.target !== e.currentTarget || isWorkspaceArchived) return;
                          onToggleTaskStatus(
                            rec._id,
                            rec.status === 'completed' ? 'active' : 'completed'
                          );
                        }}
                        onKeyDown={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          className="task-check"
                          disabled={isWorkspaceArchived}
                          title={
                            isWorkspaceArchived
                              ? 'Workspace arquivado (somente leitura)'
                              : undefined
                          }
                          aria-label={
                            rec.status === 'completed' ? 'Reabrir tarefa' : 'Concluir tarefa'
                          }
                          checked={rec.status === 'completed'}
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => e.stopPropagation()}
                          onChange={() => {
                            if (isWorkspaceArchived) return;
                            onToggleTaskStatus(
                              rec._id,
                              rec.status === 'completed' ? 'active' : 'completed'
                            );
                          }}
                        />
                      </span>
                    )}
                    <h3 className={`card-title ${rec.status === 'completed' ? 'done' : ''}`.trim()}>
                      {rec.title}
                    </h3>
                  </div>

                  <div className="card-chips">
                    {isArchivedAllView && (
                      <span className={`type-pill ${rec.type}`}>
                        <Icon name={rec.type === 'task' ? 'checkSquare' : 'note'} size={11} />
                        {rec.type === 'task' ? 'Tarefa' : 'Nota'}
                      </span>
                    )}
                    {((rec.type === 'note' && viewKind !== 'note') ||
                      (isArchivedAllView && categoryList)) && (
                      <span className={`chip ${categoryList ? '' : 'muted'}`.trim()}>
                        {categoryList ? (
                          <span
                            className="chip-dot"
                            style={{ background: colorFromString(categoryList._id) }}
                            aria-hidden="true"
                          />
                        ) : (
                          <Icon name="inbox" size={12} />
                        )}
                        {categoryList ? categoryList.name : 'Sem lista'}
                      </span>
                    )}
                    {rec.status !== 'active' && !isArchivedAllView && (
                      <span className={`pill ${rec.status}`}>{STATUS_LABEL[rec.status]}</span>
                    )}
                  </div>

                  <div className="card-foot">
                    <Icon name="clock" size={12} />
                    <span title={new Date(rec.updated_at).toLocaleString('pt-BR')}>
                      Editado {formatRelative(rec.updated_at)}
                    </span>
                    {rec.content_file?.size > 0 && rec.status !== 'archived' && (
                      <span className="card-size tabular-nums">
                        · {formatBytes(rec.content_file.size)}
                      </span>
                    )}
                    {rec.status === 'archived' && onRestoreRecord && (
                      <button
                        type="button"
                        className="small card-restore-btn"
                        disabled={isWorkspaceArchived}
                        title={
                          isWorkspaceArchived
                            ? 'Restaure o Workspace primeiro para restaurar itens'
                            : undefined
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isWorkspaceArchived) return;
                          onRestoreRecord(rec._id);
                        }}
                      >
                        <Icon name="restore" size={12} /> Restaurar
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <CreateRecordModal
        open={createOpen}
        type={isTaskView ? 'task' : 'note'}
        workspaceName={workspace.name}
        defaultListId={defaultCreateListId}
        lockedListName={isTaskView ? list?.name : undefined}
        noteLists={noteLists}
        onClose={() => setCreateOpen(false)}
        onCreate={({ title, content, list_id }) =>
          onCreateRecord({
            workspace_id: workspace._id,
            list_id: isTaskView ? list._id : list_id,
            type: isTaskView ? 'task' : 'note',
            title,
            content
          })
        }
      />
    </main>
  );
}
