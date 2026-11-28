import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, getTabSessionId } from '../api/client.js';
import {
  colorFromString,
  formatBytes,
  formatDateTime,
  formatRelative,
  formatTime,
  pluralize
} from '../utils/format.js';
import { renderSafeMarkdown } from '../utils/markdown.js';
import { Icon } from './Icon.jsx';
import { Menu } from './Menu.jsx';

const VIEW_MODE_STORAGE_KEY = 'note_editor_view_mode';
const VIEW_MODES = [
  ['edit', 'Escrever', 'pencil'],
  ['split', 'Dividido', 'columns'],
  ['preview', 'Visualizar', 'eye']
];
const MOBILE_VIEW_MODES = [
  ['edit', 'Escrever', 'pencil'],
  ['preview', 'Visualizar', 'eye']
];

function readStoredViewMode() {
  try {
    const stored = window.localStorage?.getItem(VIEW_MODE_STORAGE_KEY);
    return VIEW_MODES.some(([v]) => v === stored) ? stored : 'split';
  } catch {
    return 'split';
  }
}

export function EditorPanel({
  isMobile = false,
  record,
  workspaces,
  noteLists,
  taskLists,
  disableEscapeClose = false,
  onClose,
  onSave,
  onToggleTaskStatus,
  onArchive,
  onRestore,
  onRestoreWorkspace,
  onConvert,
  onMove,
  onRequestDelete,
  onRefreshRecord,
  onNotify
}) {
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [viewMode, setViewModeState] = useState(readStoredViewMode);
  const [mobileTab, setMobileTab] = useState('edit');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [lockState, setLockState] = useState({ status: 'idle', conflict: null });
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [prevRecordId, setPrevRecordId] = useState(null);
  const [prevRecordStamp, setPrevRecordStamp] = useState(null);

  // Convert controls
  const [showConvert, setShowConvert] = useState(false);
  const [convertTargetListId, setConvertTargetListId] = useState('');

  // Move controls
  const [showMove, setShowMove] = useState(false);
  const [moveTargetWsId, setMoveTargetWsId] = useState('');
  const [moveTargetLists, setMoveTargetLists] = useState([]);
  const [moveTargetListId, setMoveTargetListId] = useState('');

  const mySessionId = getTabSessionId();
  const ownedLockRef = useRef(false);
  const saveRef = useRef(null);
  const requestCloseRef = useRef(null);
  const textareaRef = useRef(null);
  const recordId = record?._id || null;
  const recordIsArchived = record?.status === 'archived';
  const currentWorkspace = (workspaces || []).find((w) => w._id === record?.workspace_id) || null;
  const isWorkspaceArchived = currentWorkspace?.status === 'archived';

  function setViewMode(mode) {
    setViewModeState(mode);
    try {
      window.localStorage?.setItem(VIEW_MODE_STORAGE_KEY, mode);
    } catch {
      // ignore storage errors
    }
  }

  function handleSelectViewMode(mode) {
    if (isMobile && viewMode === 'split') {
      setMobileTab(mode);
      return;
    }
    setViewMode(mode);
  }

  const effectiveViewMode = isMobile ? (viewMode === 'split' ? mobileTab : viewMode) : viewMode;
  const visibleViewModes = isMobile ? MOBILE_VIEW_MODES : VIEW_MODES;

  const currentRecordStamp = record ? `${record._id}:${record.updated_at ?? ''}` : null;
  if ((record?._id || null) !== prevRecordId) {
    setPrevRecordId(record?._id || null);
    setMobileTab('edit');
  }
  if (currentRecordStamp !== prevRecordStamp) {
    setPrevRecordStamp(currentRecordStamp);
    if (record) {
      setTitle(record.title || '');
      setContent(record.content ?? '');
      setDirty(false);
      setConfirmDiscard(false);
      setShowConvert(false);
      setShowMove(false);
    }
  }

  // Warn before closing browser tab if there are unsaved changes
  useEffect(() => {
    if (
      !record ||
      !dirty ||
      recordIsArchived ||
      isWorkspaceArchived ||
      lockState.status === 'locked_by_other'
    ) {
      return undefined;
    }
    function handleBeforeUnload(e) {
      e.preventDefault();
      e.returnValue = '';
    }
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [record, dirty, recordIsArchived, isWorkspaceArchived, lockState.status]);

  // Keyboard: Esc closes (asks before discarding), Ctrl/Cmd+S saves
  useEffect(() => {
    if (!record) return undefined;
    function handleKeyDown(e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        saveRef.current?.();
        return;
      }
      if (e.key === 'Escape' && !disableEscapeClose && onClose) {
        requestCloseRef.current?.();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [record, onClose, disableEscapeClose]);

  const attemptAcquireLock = useCallback(
    async (targetId, { refreshOnAcquire = false } = {}) => {
      try {
        const res = await api.acquireLock(targetId);
        ownedLockRef.current = true;
        setLockState({ status: 'owned', lock: res.editing_lock, conflict: null });
        if (refreshOnAcquire && onRefreshRecord) {
          await onRefreshRecord(targetId);
        }
        return true;
      } catch (err) {
        ownedLockRef.current = false;
        if (err.code === 'EDITING_LOCK_CONFLICT') {
          setLockState({ status: 'locked_by_other', conflict: err.details || {} });
        } else {
          setLockState({ status: 'idle', conflict: null });
        }
        return false;
      }
    },
    [onRefreshRecord]
  );

  // Editing lock lifecycle: acquire on open, renew ONLY while owned, release on close/unmount/pagehide
  useEffect(() => {
    if (!recordId || recordIsArchived || isWorkspaceArchived) {
      ownedLockRef.current = false;
      setLockState({ status: 'readonly', conflict: null });
      return undefined;
    }

    let cancelled = false;
    let renewTimer = null;

    async function initLock() {
      try {
        const res = await api.acquireLock(recordId);
        if (!cancelled) {
          ownedLockRef.current = true;
          setLockState({ status: 'owned', lock: res.editing_lock, conflict: null });
        }
      } catch (err) {
        if (!cancelled) {
          ownedLockRef.current = false;
          if (err.code === 'EDITING_LOCK_CONFLICT') {
            setLockState({ status: 'locked_by_other', conflict: err.details || {} });
          } else {
            setLockState({ status: 'idle', conflict: null });
          }
        }
      }
    }

    initLock();

    renewTimer = setInterval(() => {
      if (!ownedLockRef.current) return;
      api
        .acquireLock(recordId)
        .then((res) => {
          if (!cancelled) {
            setLockState({ status: 'owned', lock: res.editing_lock, conflict: null });
          }
        })
        .catch((err) => {
          if (!cancelled && err.code === 'EDITING_LOCK_CONFLICT') {
            ownedLockRef.current = false;
            setLockState({ status: 'locked_by_other', conflict: err.details || {} });
          }
        });
    }, 25000);

    function handlePageHide() {
      if (ownedLockRef.current) {
        api.releaseLockKeepalive(recordId);
      }
    }
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      cancelled = true;
      window.removeEventListener('pagehide', handlePageHide);
      if (renewTimer) clearInterval(renewTimer);
      if (ownedLockRef.current) {
        ownedLockRef.current = false;
        api.releaseLock(recordId).catch(() => {});
      }
    };
  }, [recordId, recordIsArchived, isWorkspaceArchived]);

  // Load lists of target workspace when Move dialog is opened or target workspace changes
  useEffect(() => {
    if (!showMove || !record || !moveTargetWsId) return;
    const kind = record.type === 'task' ? 'task' : 'note';
    api
      .listLists(kind, moveTargetWsId)
      .then((lists) => {
        const active = lists.filter((l) => l.status === 'active');
        setMoveTargetLists(active);
        if (record.type === 'note') {
          const sameWsCurrent =
            moveTargetWsId === record.workspace_id &&
            record.list_id &&
            active.some((l) => l._id === record.list_id)
              ? record.list_id
              : active[0]?._id || '';
          setMoveTargetListId(sameWsCurrent);
        } else {
          setMoveTargetListId(active[0]?._id || '');
        }
      })
      .catch((err) => onNotify(err.message, 'error'));
  }, [showMove, moveTargetWsId, record?.type]);

  const previewHtml = useMemo(() => renderSafeMarkdown(content), [content]);
  const wordCount = useMemo(() => {
    const trimmed = content.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [content]);

  if (!record) {
    return null;
  }

  const isArchived = record.status === 'archived';
  const isLockedByOther = lockState.status === 'locked_by_other';
  const readOnly = isArchived || isWorkspaceArchived || isLockedByOther;
  const isTask = record.type === 'task';

  const activeNoteLists = (noteLists || []).filter((l) => l.status === 'active');
  const currentNoteList = !isTask && record.list_id
    ? (noteLists || []).find((l) => l._id === record.list_id) || null
    : null;
  const currentArchivedNoteList =
    currentNoteList && currentNoteList.status !== 'active' ? currentNoteList : null;
  const currentTaskList = isTask ? (taskLists || []).find((l) => l._id === record.list_id) : null;

  const targetConvertLists = !isTask
    ? (taskLists || []).filter((l) => l.status === 'active')
    : activeNoteLists;

  const activeWorkspaces = (workspaces || []).filter((w) => w.status === 'active');
  const canMoveRecord = !isLockedByOther && activeWorkspaces.length > 0;
  const canSave = !readOnly && dirty && !saving && Boolean(title.trim());

  async function handleSave() {
    if (!canSave) return false;
    setSaving(true);
    try {
      const ok = await onSave(record._id, { title: title.trim(), content });
      if (ok) setDirty(false);
      return ok;
    } finally {
      setSaving(false);
    }
  }
  saveRef.current = handleSave;

  async function ensureSavedBeforeStructuralAction() {
    if (!dirty || readOnly) return true;
    if (!title.trim()) return false;
    return handleSave();
  }

  function requestClose() {
    if (dirty && !readOnly) {
      setConfirmDiscard(true);
      return;
    }
    onClose?.();
  }
  requestCloseRef.current = requestClose;

  async function handleSaveAndClose() {
    const ok = await handleSave();
    if (ok) onClose?.();
  }

  function openConvertBox() {
    if (isWorkspaceArchived || isArchived || isLockedByOther) return;
    setShowConvert((prev) => {
      const next = !prev;
      if (next) {
        setShowMove(false);
        setConvertTargetListId(!isTask ? targetConvertLists[0]?._id || '' : '');
      }
      return next;
    });
  }

  function openMoveBox() {
    if (!canMoveRecord) return;
    const defaultWs = isWorkspaceArchived
      ? activeWorkspaces[0]?._id || ''
      : record.workspace_id;
    setShowMove((prev) => {
      const next = !prev;
      if (next) {
        setShowConvert(false);
        setMoveTargetWsId(defaultWs);
      }
      return next;
    });
  }

  async function handleConvertSubmit(e) {
    e.preventDefault();
    const targetType = isTask ? 'note' : 'task';
    if (targetType === 'task' && !convertTargetListId) return;
    const savedOk = await ensureSavedBeforeStructuralAction();
    if (!savedOk) return;
    const ok = await onConvert(record._id, {
      target_type: targetType,
      target_list_id: targetType === 'note' ? convertTargetListId || null : convertTargetListId
    });
    if (ok) setShowConvert(false);
  }

  async function handleMoveSubmit(e) {
    e.preventDefault();
    if (!moveTargetWsId) return;
    if (isTask && !moveTargetListId) return;
    const savedOk = await ensureSavedBeforeStructuralAction();
    if (!savedOk) return;
    const ok = await onMove(record._id, {
      target_workspace_id: moveTargetWsId,
      target_list_id: !isTask ? moveTargetListId || null : moveTargetListId
    });
    if (ok) setShowMove(false);
  }

  async function handleQuickCategoryChange(nextListId) {
    if (isWorkspaceArchived) return;
    const normalized = nextListId || null;
    if ((record.list_id || null) === normalized) return;
    const savedOk = await ensureSavedBeforeStructuralAction();
    if (!savedOk) return;
    await onMove(record._id, {
      target_workspace_id: record.workspace_id,
      target_list_id: normalized
    });
  }

  function applyMarkdownSnippet({ prefix = '', suffix = '', placeholder = '', blockPrefix = '' }) {
    const el = textareaRef.current;
    if (!el || readOnly) return;
    const start = el.selectionStart ?? content.length;
    const end = el.selectionEnd ?? content.length;
    const selected = content.slice(start, end);

    let nextText;
    let nextSelStart;
    let nextSelEnd;

    if (blockPrefix) {
      const before = content.slice(0, start);
      const needsLeadingNewline = before.length > 0 && !before.endsWith('\n');
      const lead = needsLeadingNewline ? '\n' : '';
      const body = selected || placeholder;
      nextText = before + lead + blockPrefix + body + content.slice(end);
      nextSelStart = start + lead.length + blockPrefix.length;
      nextSelEnd = nextSelStart + body.length;
    } else {
      const body = selected || placeholder;
      nextText = content.slice(0, start) + prefix + body + suffix + content.slice(end);
      nextSelStart = start + prefix.length;
      nextSelEnd = nextSelStart + body.length;
    }

    setContent(nextText);
    setDirty(true);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(nextSelStart, nextSelEnd);
    });
  }

  function handleCodeSnippet() {
    const el = textareaRef.current;
    const selected =
      el && el.selectionStart !== el.selectionEnd
        ? content.slice(el.selectionStart, el.selectionEnd)
        : '';
    if (selected.includes('\n')) {
      applyMarkdownSnippet({ prefix: '```\n', suffix: '\n```', placeholder: 'código' });
    } else {
      applyMarkdownSnippet({ prefix: '`', suffix: '`', placeholder: 'código' });
    }
  }

  const saveStateKind = readOnly
    ? 'readonly'
    : saving
      ? 'saving'
      : dirty
        ? 'dirty'
        : 'saved';

  const saveStateLabel = readOnly
    ? 'Somente leitura'
    : saving
      ? 'Salvando…'
      : dirty
        ? 'Alterações não salvas'
        : 'Tudo salvo';

  const lockExpiryFormatted = formatTime(lockState.conflict?.expires_at);

  const moreActions = [
    !isArchived && {
      label: isTask ? 'Converter em nota' : 'Converter em tarefa',
      icon: 'convert',
      disabled: isLockedByOther || isWorkspaceArchived,
      title: isWorkspaceArchived
        ? 'Restaure o Workspace antes de converter este item'
        : undefined,
      onClick: () => {
        setShowConvert(true);
        setShowMove(false);
        setConvertTargetListId(!isTask ? targetConvertLists[0]?._id || '' : '');
      }
    },
    {
      label: 'Mover para Lista / Workspace',
      icon: 'move',
      disabled: !canMoveRecord,
      onClick: () => {
        const defaultWs = isWorkspaceArchived
          ? activeWorkspaces[0]?._id || ''
          : record.workspace_id;
        setShowMove(true);
        setShowConvert(false);
        setMoveTargetWsId(defaultWs);
      }
    },
    !isArchived
      ? {
          label: 'Arquivar',
          icon: 'archive',
          disabled: isLockedByOther || isWorkspaceArchived,
          title: isWorkspaceArchived
            ? 'Workspace já está arquivado'
            : undefined,
          onClick: () => onArchive(record._id)
        }
      : {
          label: 'Restaurar',
          icon: 'restore',
          disabled: isWorkspaceArchived,
          title: isWorkspaceArchived
            ? 'Restaure o Workspace primeiro'
            : undefined,
          onClick: () => onRestore(record._id)
        },
    { separator: true },
    {
      label: 'Excluir permanentemente',
      icon: 'trash',
      danger: true,
      disabled: isLockedByOther,
      onClick: () => onRequestDelete(record)
    }
  ];

  return (
    <div
      className={`modal-backdrop editor-backdrop ${isMobile ? 'is-mobile-editor' : ''}`.trim()}
      data-modal="editor"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      <div
        className={`modal editor-modal ${isMobile ? 'is-mobile-sheet' : ''}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-label={`Editor de ${isTask ? 'tarefa' : 'nota'}`}
        data-record-id={record._id}
        data-record-type={record.type}
        data-record-status={record.status}
        data-view-mode={effectiveViewMode}
        data-lock-status={lockState.status}
      >
        {isMobile && (
          <div className="editor-mobile-bar" data-testid="editor-mobile-bar">
            {onClose && (
              <button
                type="button"
                className="ghost-btn editor-back-btn"
                aria-label="Voltar para a lista"
                onClick={requestClose}
              >
                <Icon name="arrowLeft" size={18} />
                <span>Voltar para a lista</span>
              </button>
            )}

            <div className="editor-mobile-actions">
              <span
                className={`save-state ${dirty && !readOnly ? 'is-dirty' : ''} is-${saveStateKind}`.trim()}
                data-save-state={saveStateKind}
                aria-live="polite"
              >
                <span className="save-state-dot" aria-hidden="true" />
                <span className="save-state-text">{saveStateLabel}</span>
              </span>

              {!readOnly && (
                <button
                  type="button"
                  className="primary editor-mobile-save"
                  disabled={!canSave}
                  title="Salvar alterações no arquivo .md"
                  onClick={handleSave}
                >
                  {saving ? 'Salvando…' : 'Salvar'}
                </button>
              )}

              <Menu label="Mais ações" items={moreActions} />
            </div>
          </div>
        )}

        <header className="editor-header">
          <div className="editor-header-left">
            <span className={`type-pill ${record.type}`}>
              <Icon name={isTask ? 'checkSquare' : 'note'} size={13} />
              {isTask ? 'Tarefa' : 'Nota'}
            </span>

            {currentWorkspace && (
              <span className="chip ws-context-chip" title={`Workspace: ${currentWorkspace.name}`}>
                <span
                  className="chip-dot"
                  style={{ background: colorFromString(currentWorkspace.name) }}
                  aria-hidden="true"
                />
                {currentWorkspace.name}
              </span>
            )}

            {!isTask && !isArchived && !isWorkspaceArchived && (
              <label className="list-select" title="Lista (opcional)">
                <Icon name="tag" size={13} />
                <select
                  aria-label="Lista opcional da nota"
                  disabled={isLockedByOther || (dirty && !title.trim())}
                  value={record.list_id || ''}
                  onChange={(e) => handleQuickCategoryChange(e.target.value)}
                >
                  <option value="">Sem lista</option>
                  {currentArchivedNoteList && (
                    <option value={currentArchivedNoteList._id} disabled>
                      {currentArchivedNoteList.name} (Arquivada)
                    </option>
                  )}
                  {activeNoteLists.map((nl) => (
                    <option key={nl._id} value={nl._id}>
                      {nl.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {!isTask && (isArchived || isWorkspaceArchived) && (
              <span className={`chip ${currentNoteList ? '' : 'muted'}`.trim()}>
                <Icon name="tag" size={12} />
                {currentNoteList ? currentNoteList.name : 'Sem lista'}
              </span>
            )}

            {isTask && currentTaskList && (
              <span className="chip">
                <Icon name="checkSquare" size={12} /> {currentTaskList.name}
              </span>
            )}

            {record.status !== 'active' && (
              <span className={`pill ${record.status}`}>
                {record.status === 'completed' ? 'Concluída' : 'Arquivado'}
              </span>
            )}

            {lockState.status === 'owned' && (
              <span
                className="lock-indicator"
                title={`Bloqueio temporário de edição ativo nesta aba (${mySessionId})`}
              >
                <Icon name="lock" size={12} /> Editando
              </span>
            )}

            {isLockedByOther && (
              <span className="lock-indicator is-conflict" title="Bloqueado por outra sessão">
                <Icon name="lock" size={12} /> Bloqueado
              </span>
            )}
          </div>

          <div className="editor-header-right">
            {!isMobile && (
              <span
                className={`save-state ${dirty && !readOnly ? 'is-dirty' : ''} is-${saveStateKind}`.trim()}
                data-save-state={saveStateKind}
                aria-live="polite"
              >
                <span className="save-state-dot" aria-hidden="true" />
                {saveStateLabel}
              </span>
            )}

            <div
              className={`segmented compact ${isMobile ? 'mobile-editor-tabs' : ''}`.trim()}
              role="group"
              aria-label="Modo de visualização"
            >
              {visibleViewModes.map(([value, label, icon]) => (
                <button
                  key={value}
                  type="button"
                  className={effectiveViewMode === value ? 'is-active' : ''}
                  aria-pressed={effectiveViewMode === value}
                  title={label}
                  onClick={() => handleSelectViewMode(value)}
                >
                  <Icon name={icon} size={14} />
                  <span className="segmented-label">{label}</span>
                </button>
              ))}
            </div>

            {!isMobile && !readOnly && (
              <button
                type="button"
                className="primary"
                disabled={!canSave}
                title="Salvar alterações no arquivo .md (Ctrl+S)"
                onClick={handleSave}
              >
                {saving ? 'Salvando…' : 'Salvar'}
              </button>
            )}

            {!isMobile && <Menu label="Mais ações" items={moreActions} />}

            {!isMobile && onClose && (
              <button
                className="icon-btn"
                type="button"
                aria-label="Fechar editor"
                title="Fechar (Esc)"
                onClick={requestClose}
              >
                <Icon name="x" size={18} />
              </button>
            )}
          </div>
        </header>

        {(confirmDiscard ||
          isLockedByOther ||
          isWorkspaceArchived ||
          isArchived ||
          showConvert ||
          showMove) && (
          <div className="editor-notices">
            {confirmDiscard && (
              <div
                className="banner warning banner-actions"
                role="alertdialog"
                aria-label="Alterações não salvas"
              >
                <span className="banner-text">
                  <Icon name="alert" size={16} />
                  <span>
                    <strong>Você tem alterações não salvas.</strong> O que deseja fazer?
                  </span>
                </span>
                <span className="banner-buttons">
                  <button type="button" className="small" onClick={() => setConfirmDiscard(false)}>
                    Continuar editando
                  </button>
                  <button
                    type="button"
                    className="small danger-outline"
                    onClick={() => onClose?.()}
                  >
                    Descartar
                  </button>
                  <button
                    type="button"
                    className="small primary"
                    disabled={!title.trim()}
                    onClick={handleSaveAndClose}
                  >
                    Salvar e fechar
                  </button>
                </span>
              </div>
            )}

            {isLockedByOther && (
              <div className="banner danger banner-actions">
                <span className="banner-text">
                  <Icon name="lock" size={16} />
                  <span>
                    <strong>Bloqueio de edição ativo:</strong> este conteúdo está sendo editado em
                    outra sessão (
                    <code>{lockState.conflict?.locked_by_session || 'outra aba'}</code>
                    {lockExpiryFormatted ? `, expira às ${lockExpiryFormatted}` : ''}). A edição
                    está bloqueada até a liberação ou expiração do bloqueio.
                  </span>
                </span>
                <button
                  className="small"
                  type="button"
                  onClick={() => attemptAcquireLock(record._id, { refreshOnAcquire: true })}
                >
                  Tentar editar novamente
                </button>
              </div>
            )}

            {isWorkspaceArchived && (
              <div className="banner warning banner-actions">
                <span className="banner-text">
                  <Icon name="archive" size={15} />
                  <span>
                    Workspace arquivado (somente leitura): restaure o Workspace ou mova este item
                    para um Workspace ativo para editar.
                  </span>
                </span>
                <span className="banner-buttons">
                  {canMoveRecord && (
                    <button type="button" className="small" onClick={openMoveBox}>
                      <Icon name="move" size={13} /> Mover para ativo
                    </button>
                  )}
                  {onRestoreWorkspace && currentWorkspace && (
                    <button
                      type="button"
                      className="small primary"
                      onClick={() => onRestoreWorkspace(currentWorkspace._id)}
                    >
                      <Icon name="restore" size={13} /> Restaurar workspace
                    </button>
                  )}
                </span>
              </div>
            )}

            {isArchived && !isWorkspaceArchived && (
              <div className="banner warning banner-actions">
                <span className="banner-text">
                  <Icon name="archive" size={15} />
                  <span>Este registro está arquivado. Restaure-o para editar ou converter.</span>
                </span>
                <button type="button" className="small" onClick={() => onRestore(record._id)}>
                  <Icon name="restore" size={13} /> Restaurar
                </button>
              </div>
            )}

            {showConvert && (
              <form className="action-box" onSubmit={handleConvertSubmit}>
                <div className="action-box-head">
                  <strong>
                    <Icon name="convert" size={14} /> Converter{' '}
                    {!isTask ? 'nota em tarefa' : 'tarefa em nota'}
                  </strong>
                  <span className="muted">Preserva ID, data de criação e arquivo .md</span>
                </div>
                {dirty && !readOnly && (
                  <div className="muted">
                    Suas alterações não salvas serão gravadas automaticamente antes da conversão.
                  </div>
                )}
                {!isTask && targetConvertLists.length === 0 ? (
                  <div className="muted">
                    Crie uma lista de tarefas ativa neste Workspace antes de converter.
                  </div>
                ) : (
                  <div className="action-row">
                    <select
                      aria-label="Lista para conversão"
                      value={convertTargetListId}
                      onChange={(e) => setConvertTargetListId(e.target.value)}
                    >
                      {isTask && <option value="">Sem lista (direto no Workspace)</option>}
                      {targetConvertLists.map((l) => (
                        <option key={l._id} value={l._id}>
                          {l.name}
                        </option>
                      ))}
                    </select>
                    <button type="button" onClick={() => setShowConvert(false)}>
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      className="primary"
                      disabled={dirty && !readOnly && !title.trim()}
                    >
                      Confirmar conversão
                    </button>
                  </div>
                )}
              </form>
            )}

            {showMove && (
              <form className="action-box" onSubmit={handleMoveSubmit}>
                <div className="action-box-head">
                  <strong>
                    <Icon name="move" size={14} /> Mover registro
                  </strong>
                  <span className="muted">Preserva ID, criador, data original e arquivo .md</span>
                </div>
                {dirty && !readOnly && (
                  <div className="muted">
                    Suas alterações não salvas serão gravadas automaticamente antes da movimentação.
                  </div>
                )}
                <div className="action-row">
                  <select
                    aria-label="Workspace de destino"
                    value={moveTargetWsId}
                    onChange={(e) => setMoveTargetWsId(e.target.value)}
                  >
                    {activeWorkspaces.map((w) => (
                      <option key={w._id} value={w._id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Lista de destino"
                    value={moveTargetListId}
                    onChange={(e) => setMoveTargetListId(e.target.value)}
                  >
                    {!isTask ? (
                      <option value="">Sem lista (direto no Workspace)</option>
                    ) : (
                      moveTargetLists.length === 0 && (
                        <option value="">Sem listas compatíveis ativas</option>
                      )
                    )}
                    {moveTargetLists.map((l) => (
                      <option key={l._id} value={l._id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                  <button type="button" onClick={() => setShowMove(false)}>
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="primary"
                    disabled={
                      !moveTargetWsId ||
                      (isTask && !moveTargetListId) ||
                      (dirty && !readOnly && !title.trim())
                    }
                  >
                    Confirmar movimentação
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        <div className="editor-body">
          <div className="editor-title-row">
            {isTask && !isArchived && (
              <button
                type="button"
                className={`task-toggle ${record.status === 'completed' ? 'is-done' : ''}`.trim()}
                disabled={readOnly}
                aria-label={
                  record.status === 'completed' ? 'Reativar tarefa' : 'Marcar como concluída'
                }
                title={
                  isWorkspaceArchived
                    ? 'Workspace arquivado (somente leitura)'
                    : record.status === 'completed'
                      ? 'Reativar tarefa'
                      : 'Marcar como concluída'
                }
                onClick={() =>
                  onToggleTaskStatus(
                    record._id,
                    record.status === 'completed' ? 'active' : 'completed'
                  )
                }
              >
                <Icon name="check" size={16} strokeWidth={3} />
              </button>
            )}
            <input
              type="text"
              className={`editor-title ${record.status === 'completed' ? 'done' : ''}`.trim()}
              placeholder="Sem título"
              aria-label="Título"
              value={title}
              disabled={readOnly}
              onChange={(e) => {
                setTitle(e.target.value);
                setDirty(true);
              }}
            />
          </div>

          <div className="editor-subbar">
            <div className="editor-meta-line">
              <Icon name="clock" size={12} />
              <span>
                Editado {formatRelative(record.updated_at)} · criado em{' '}
                {formatDateTime(record.created_at)}
              </span>
              <span className="meta-sep" aria-hidden="true">
                ·
              </span>
              <span className="tabular-nums">{pluralize(wordCount, 'palavra', 'palavras')}</span>
            </div>

            {!isLockedByOther && (
              <div className="editor-quick-actions">
                {!isArchived && !isWorkspaceArchived && (
                  <button
                    type="button"
                    className={`ghost-btn xs-btn ${showConvert ? 'is-active' : ''}`.trim()}
                    onClick={openConvertBox}
                  >
                    <Icon name="convert" size={13} />
                    <span>{isTask ? 'Virar nota' : 'Virar tarefa'}</span>
                  </button>
                )}
                {canMoveRecord && (
                  <button
                    type="button"
                    className={`ghost-btn xs-btn ${showMove ? 'is-active' : ''}`.trim()}
                    onClick={openMoveBox}
                  >
                    <Icon name="move" size={13} />
                    <span>Mover destino</span>
                  </button>
                )}
              </div>
            )}
          </div>

          <div className={`markdown-area mode-${effectiveViewMode}`} data-view-mode={effectiveViewMode}>
            {(effectiveViewMode === 'edit' || effectiveViewMode === 'split') && (
              <div className="markdown-pane edit-pane">
                <div className="md-pane-bar">
                  <span className="pane-label">Markdown</span>
                  {!readOnly && (
                    <div className="md-toolbar" role="toolbar" aria-label="Formatação Markdown">
                      <button
                        type="button"
                        className="icon-btn xs"
                        aria-label="Inserir subtítulo"
                        title="Subtítulo (##)"
                        onClick={() =>
                          applyMarkdownSnippet({ blockPrefix: '## ', placeholder: 'Subtítulo' })
                        }
                      >
                        <Icon name="heading" size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn xs"
                        aria-label="Negrito"
                        title="Negrito (Ctrl+B)"
                        onClick={() =>
                          applyMarkdownSnippet({
                            prefix: '**',
                            suffix: '**',
                            placeholder: 'texto em negrito'
                          })
                        }
                      >
                        <Icon name="bold" size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn xs"
                        aria-label="Itálico"
                        title="Itálico (Ctrl+I)"
                        onClick={() =>
                          applyMarkdownSnippet({
                            prefix: '*',
                            suffix: '*',
                            placeholder: 'texto em itálico'
                          })
                        }
                      >
                        <Icon name="italic" size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn xs"
                        aria-label="Lista com marcadores"
                        title="Lista (- item)"
                        onClick={() =>
                          applyMarkdownSnippet({ blockPrefix: '- ', placeholder: 'Item da lista' })
                        }
                      >
                        <Icon name="list" size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn xs"
                        aria-label="Checklist"
                        title="Checklist (- [ ] item)"
                        onClick={() =>
                          applyMarkdownSnippet({
                            blockPrefix: '- [ ] ',
                            placeholder: 'Etapa a concluir'
                          })
                        }
                      >
                        <Icon name="checkSquare" size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn xs"
                        aria-label="Citação"
                        title="Citação (> texto)"
                        onClick={() =>
                          applyMarkdownSnippet({ blockPrefix: '> ', placeholder: 'Citação' })
                        }
                      >
                        <Icon name="quote" size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn xs"
                        aria-label="Código"
                        title="Código inline ou bloco"
                        onClick={handleCodeSnippet}
                      >
                        <Icon name="code" size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn xs"
                        aria-label="Inserir link"
                        title="Link ([texto](https://))"
                        onClick={() =>
                          applyMarkdownSnippet({
                            prefix: '[',
                            suffix: '](https://)',
                            placeholder: 'texto do link'
                          })
                        }
                      >
                        <Icon name="link" size={14} />
                      </button>
                    </div>
                  )}
                </div>
                <textarea
                  ref={textareaRef}
                  className="markdown-textarea"
                  value={content}
                  disabled={readOnly}
                  aria-label="Conteúdo em Markdown"
                  placeholder="Escreva em Markdown…  # Título, **negrito**, - listas, - [ ] etapas, `código`"
                  onChange={(e) => {
                    setContent(e.target.value);
                    setDirty(true);
                  }}
                  onKeyDown={(e) => {
                    if (readOnly) return;
                    if ((e.ctrlKey || e.metaKey) && (e.key === 'b' || e.key === 'B')) {
                      e.preventDefault();
                      applyMarkdownSnippet({
                        prefix: '**',
                        suffix: '**',
                        placeholder: 'texto em negrito'
                      });
                    } else if ((e.ctrlKey || e.metaKey) && (e.key === 'i' || e.key === 'I')) {
                      e.preventDefault();
                      applyMarkdownSnippet({
                        prefix: '*',
                        suffix: '*',
                        placeholder: 'texto em itálico'
                      });
                    }
                  }}
                />
              </div>
            )}
            {(effectiveViewMode === 'preview' || effectiveViewMode === 'split') && (
              <div className="markdown-pane preview-pane">
                <div className="md-pane-bar">
                  <span className="pane-label">Pré-visualização</span>
                </div>
                <div className="markdown-preview">
                  {content.trim() ? (
                    <div dangerouslySetInnerHTML={{ __html: previewHtml }} />
                  ) : (
                    <p className="preview-empty">A prévia renderizada aparecerá aqui.</p>
                  )}
                </div>
              </div>
            )}
          </div>

          <details className="editor-details">
            <summary>Detalhes técnicos e persistência</summary>
            <dl className="meta-grid">
              <div>
                <dt>ID do registro</dt>
                <dd>
                  <code>{record._id}</code>
                </dd>
              </div>
              <div>
                <dt>Arquivo Markdown</dt>
                <dd>
                  <code>{record.content_file?.storage_key}</code>
                </dd>
              </div>
              <div>
                <dt>Tamanho em disco</dt>
                <dd className="tabular-nums">
                  {formatBytes(record.content_file?.size ?? 0)} ({record.content_file?.size ?? 0}{' '}
                  bytes)
                </dd>
              </div>
              <div>
                <dt>Criado por</dt>
                <dd>{record.created_by}</dd>
              </div>
              <div>
                <dt>Criado em</dt>
                <dd className="tabular-nums">{formatDateTime(record.created_at)}</dd>
              </div>
              {record.completed_at && (
                <div>
                  <dt>Concluída em</dt>
                  <dd className="tabular-nums">{formatDateTime(record.completed_at)}</dd>
                </div>
              )}
              {record.archived_at && (
                <div>
                  <dt>Arquivado em</dt>
                  <dd className="tabular-nums">{formatDateTime(record.archived_at)}</dd>
                </div>
              )}
            </dl>
          </details>
        </div>
      </div>
    </div>
  );
}
