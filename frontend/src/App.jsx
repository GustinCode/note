import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api/client.js';
import { AddonsModal } from './components/AddonsModal.jsx';
import { ConfirmDeleteModal } from './components/ConfirmDeleteModal.jsx';
import { DiagnosticsModal } from './components/DiagnosticsModal.jsx';
import { EditorPanel } from './components/EditorPanel.jsx';
import { ItemList } from './components/ItemList.jsx';
import { MobileTopbar } from './components/MobileTopbar.jsx';
import { Sidebar } from './components/Sidebar.jsx';
import { ToastStack } from './components/Toast.jsx';
import { useViewport } from './utils/viewport.js';

const DEFAULT_VIEW = { kind: 'all_notes' };

export default function App() {
  const { isMobile, isCompactMobile } = useViewport();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const mobileMenuBtnRef = useRef(null);

  const [workspaces, setWorkspaces] = useState([]);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState(null);
  const [showArchivedWorkspaces, setShowArchivedWorkspaces] = useState(false);

  const [noteLists, setNoteLists] = useState([]);
  const [taskLists, setTaskLists] = useState([]);
  const [selectedView, setSelectedView] = useState(DEFAULT_VIEW); // { kind: 'all_notes'|'uncategorized_notes'|'archived_all'|'note'|'task', _id? }
  const [showArchivedLists, setShowArchivedLists] = useState(false);

  const [records, setRecords] = useState([]);
  const [statusFilter, setStatusFilter] = useState('active');
  const [selectedRecordId, setSelectedRecordId] = useState(null);
  const [selectedRecordDetail, setSelectedRecordDetail] = useState(null);

  const [deleteModal, setDeleteModal] = useState(null);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [addonsOpen, setAddonsOpen] = useState(false);
  const [diagnosticsHealthy, setDiagnosticsHealthy] = useState(null);
  const [toasts, setToasts] = useState([]);

  const notify = useCallback((message, variant = 'info', { pending = false } = {}) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, message, variant, pending }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5500);
  }, []);

  const loadDiagnosticsBadge = useCallback(async () => {
    try {
      const report = await api.getDiagnostics();
      setDiagnosticsHealthy(report.healthy);
    } catch {
      // ignore badge polling error
    }
  }, []);

  const handleApiError = useCallback(
    (err) => {
      notify(err.message || 'Erro inesperado.', err.pending ? 'warning' : 'error', {
        pending: Boolean(err.pending)
      });
      if (err?.pending || err?.status === 503) {
        loadDiagnosticsBadge();
      }
    },
    [notify, loadDiagnosticsBadge]
  );

  const loadWorkspaces = useCallback(async () => {
    try {
      const list = await api.listWorkspaces();
      setWorkspaces(list);
      setSelectedWorkspaceId((current) => {
        if (current && list.some((w) => w._id === current)) return current;
        const firstActive = list.find((w) => w.status === 'active') || list[0];
        return firstActive?._id || null;
      });
    } catch (err) {
      handleApiError(err);
    }
  }, [handleApiError]);

  const loadListsForWorkspace = useCallback(
    async (wsId) => {
      if (!wsId) {
        setNoteLists([]);
        setTaskLists([]);
        setSelectedView(DEFAULT_VIEW);
        return;
      }
      try {
        const [nLists, tLists] = await Promise.all([
          api.listLists('note', wsId),
          api.listLists('task', wsId)
        ]);
        setNoteLists(nLists);
        setTaskLists(tLists);
        setSelectedView((current) => {
          if (
            !current ||
            current.kind === 'all_notes' ||
            current.kind === 'uncategorized_notes' ||
            current.kind === 'archived_all'
          ) {
            return current || DEFAULT_VIEW;
          }
          const exists =
            current.kind === 'note'
              ? nLists.some((l) => l._id === current._id)
              : tLists.some((l) => l._id === current._id);
          if (exists) return current;
          return DEFAULT_VIEW;
        });
      } catch (err) {
        handleApiError(err);
      }
    },
    [handleApiError]
  );

  const loadRecordsForView = useCallback(
    async (wsId, view) => {
      if (!wsId || !view) {
        setRecords([]);
        setSelectedRecordId(null);
        setSelectedRecordDetail(null);
        return;
      }
      try {
        let queryParams;
        if (view.kind === 'all_notes') {
          queryParams = { workspace_id: wsId, type: 'note' };
        } else if (view.kind === 'uncategorized_notes') {
          queryParams = { workspace_id: wsId, type: 'note', list_id: 'none' };
        } else if (view.kind === 'archived_all') {
          queryParams = { workspace_id: wsId, status: 'archived' };
        } else {
          queryParams = { workspace_id: wsId, list_id: view._id };
        }

        const items = await api.listRecords(queryParams);
        setRecords(items);
        setSelectedRecordId((current) => {
          if (current && items.some((i) => i._id === current)) return current;
          return null;
        });
      } catch (err) {
        handleApiError(err);
      }
    },
    [handleApiError]
  );

  const loadRecordDetail = useCallback(
    async (recId) => {
      if (!recId) {
        setSelectedRecordDetail(null);
        return;
      }
      try {
        const detail = await api.getRecord(recId);
        if (detail !== undefined) {
          setSelectedRecordDetail(detail);
        }
      } catch (err) {
        setSelectedRecordDetail(null);
        handleApiError(err);
      }
    },
    [handleApiError]
  );

  useEffect(() => {
    loadWorkspaces();
    loadDiagnosticsBadge();
  }, [loadWorkspaces, loadDiagnosticsBadge]);

  useEffect(() => {
    loadListsForWorkspace(selectedWorkspaceId);
  }, [selectedWorkspaceId, loadListsForWorkspace]);

  useEffect(() => {
    loadRecordsForView(selectedWorkspaceId, selectedView);
  }, [selectedWorkspaceId, selectedView, loadRecordsForView]);

  useEffect(() => {
    loadRecordDetail(selectedRecordId);
  }, [selectedRecordId, loadRecordDetail]);

  useEffect(() => {
    if (!isMobile) {
      setMobileNavOpen(false);
    }
  }, [isMobile]);

  useEffect(() => {
    if (!isMobile || !mobileNavOpen) return undefined;
    function handleEscapeDrawer(e) {
      if (
        e.key === 'Escape' &&
        !e.defaultPrevented &&
        !deleteModal &&
        !diagnosticsOpen &&
        !addonsOpen &&
        !createModalOpen &&
        !selectedRecordDetail
      ) {
        e.stopPropagation();
        setMobileNavOpen(false);
        mobileMenuBtnRef.current?.focus();
      }
    }
    window.addEventListener('keydown', handleEscapeDrawer);
    return () => window.removeEventListener('keydown', handleEscapeDrawer);
  }, [
    isMobile,
    mobileNavOpen,
    deleteModal,
    diagnosticsOpen,
    addonsOpen,
    createModalOpen,
    selectedRecordDetail
  ]);

  const currentWorkspace = workspaces.find((w) => w._id === selectedWorkspaceId) || null;
  const currentListObj =
    selectedView?.kind === 'note' || selectedView?.kind === 'task'
      ? (selectedView.kind === 'task' ? taskLists : noteLists).find(
          (l) => l._id === selectedView._id
        ) || null
      : null;

  const currentViewKind = selectedView?.kind || 'all_notes';
  const isArchivedAllView = currentViewKind === 'archived_all';
  const isWorkspaceNotesView =
    currentViewKind === 'all_notes' ||
    currentViewKind === 'uncategorized_notes' ||
    isArchivedAllView;
  const canCreateInCurrentView =
    !isArchivedAllView &&
    Boolean(currentWorkspace) &&
    currentWorkspace.status === 'active' &&
    (isWorkspaceNotesView || currentListObj?.status === 'active');

  function handleSelectWorkspace(nextWsId) {
    setMobileNavOpen(false);
    setCreateModalOpen(false);
    if (nextWsId === selectedWorkspaceId) return;
    setSelectedWorkspaceId(nextWsId);
    setSelectedView(DEFAULT_VIEW);
    setRecords([]);
    setSelectedRecordId(null);
    setSelectedRecordDetail(null);
  }

  function handleSelectView(nextView) {
    setMobileNavOpen(false);
    setCreateModalOpen(false);
    setSelectedView(nextView);
    setSelectedRecordId(null);
    setSelectedRecordDetail(null);
  }

  function handleCloseEditor() {
    setSelectedRecordId(null);
    setSelectedRecordDetail(null);
  }

  // Workspace actions
  async function handleCreateWorkspace(name) {
    try {
      const ws = await api.createWorkspace(name);
      setMobileNavOpen(false);
      setSelectedView(DEFAULT_VIEW);
      setRecords([]);
      setSelectedRecordId(null);
      setSelectedRecordDetail(null);
      await loadWorkspaces();
      setSelectedWorkspaceId(ws._id);
      notify(`Workspace "${ws.name}" criado.`, 'success');
      return true;
    } catch (err) {
      handleApiError(err);
      return false;
    }
  }

  async function handleRenameWorkspace(id, name) {
    try {
      await api.updateWorkspace(id, name);
      await loadWorkspaces();
      notify('Workspace renomeado.', 'success');
      return true;
    } catch (err) {
      handleApiError(err);
      return false;
    }
  }

  async function handleArchiveWorkspace(id) {
    try {
      await api.archiveWorkspace(id);
      await loadWorkspaces();
      notify('Workspace arquivado (dados preservados).', 'success');
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleRestoreWorkspace(id) {
    try {
      await api.restoreWorkspace(id);
      await loadWorkspaces();
      notify('Workspace restaurado.', 'success');
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleRequestDeleteWorkspace(ws) {
    try {
      const impact = await api.getWorkspaceDeleteImpact(ws._id);
      setMobileNavOpen(false);
      setDeleteModal({ entityType: 'workspace', target: ws, impact });
    } catch (err) {
      handleApiError(err);
    }
  }

  // List actions
  async function handleCreateList(kind, name) {
    try {
      const list = await api.createList(kind, { workspace_id: selectedWorkspaceId, name });
      await loadListsForWorkspace(selectedWorkspaceId);
      setSelectedView({ kind, _id: list._id });
      setMobileNavOpen(false);
      notify(`Lista "${list.name}" criada.`, 'success');
      return true;
    } catch (err) {
      handleApiError(err);
      return false;
    }
  }

  async function handleRenameList(kind, id, name) {
    try {
      await api.updateList(kind, id, { name });
      await loadListsForWorkspace(selectedWorkspaceId);
      notify('Lista renomeada.', 'success');
      return true;
    } catch (err) {
      handleApiError(err);
      return false;
    }
  }

  async function handleReorderList(kind, visibleItems, allListsOfKind, id, delta) {
    const visIdx = visibleItems.findIndex((l) => l._id === id);
    const targetVisIdx = visIdx + delta;
    if (visIdx < 0 || targetVisIdx < 0 || targetVisIdx >= visibleItems.length) return;

    const neighborId = visibleItems[targetVisIdx]._id;
    const allIdxA = allListsOfKind.findIndex((l) => l._id === id);
    const allIdxB = allListsOfKind.findIndex((l) => l._id === neighborId);
    if (allIdxA < 0 || allIdxB < 0) return;

    const copy = [...allListsOfKind];
    [copy[allIdxA], copy[allIdxB]] = [copy[allIdxB], copy[allIdxA]];
    try {
      await api.reorderLists(
        kind,
        selectedWorkspaceId,
        copy.map((l) => l._id)
      );
      await loadListsForWorkspace(selectedWorkspaceId);
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleArchiveList(kind, id) {
    try {
      await api.archiveList(kind, id);
      await loadListsForWorkspace(selectedWorkspaceId);
      notify('Lista arquivada.', 'success');
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleRestoreList(kind, id) {
    try {
      await api.restoreList(kind, id);
      await loadListsForWorkspace(selectedWorkspaceId);
      notify('Lista restaurada.', 'success');
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleReopenTaskList(id) {
    try {
      await api.reopenTaskList(id);
      await loadListsForWorkspace(selectedWorkspaceId);
      notify('Lista de tarefas reaberta.', 'success');
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleRequestDeleteList(kind, list) {
    try {
      const impact = await api.getListDeleteImpact(kind, list._id);
      setMobileNavOpen(false);
      setDeleteModal({ entityType: 'list', kind, target: list, impact });
    } catch (err) {
      handleApiError(err);
    }
  }

  // Record actions
  async function handleCreateRecord(payload) {
    try {
      const created = await api.createRecord(payload);
      if (statusFilter === 'archived') {
        setStatusFilter('active');
      }
      await loadRecordsForView(selectedWorkspaceId, selectedView);
      await loadListsForWorkspace(selectedWorkspaceId);
      if (isMobile && created?._id) {
        setSelectedRecordDetail(created);
        setSelectedRecordId(created._id);
      }
      notify(`${created.type === 'task' ? 'Tarefa' : 'Nota'} criada com sucesso.`, 'success');
      return true;
    } catch (err) {
      handleApiError(err);
      return false;
    }
  }

  async function handleSaveRecord(id, payload) {
    try {
      const updated = await api.updateRecord(id, payload);
      setSelectedRecordDetail(updated);
      await loadRecordsForView(selectedWorkspaceId, selectedView);
      notify('Conteúdo salvo e verificado no disco.', 'success');
      return true;
    } catch (err) {
      handleApiError(err);
      return false;
    }
  }

  async function handleToggleTaskStatus(id, nextStatus) {
    try {
      const updated = await api.updateRecord(id, { status: nextStatus });
      if (selectedRecordId === id) setSelectedRecordDetail(updated);
      await loadRecordsForView(selectedWorkspaceId, selectedView);
      await loadListsForWorkspace(selectedWorkspaceId);
      notify(nextStatus === 'completed' ? 'Tarefa concluída.' : 'Tarefa reativada.', 'success');
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleArchiveRecord(id) {
    try {
      await api.archiveRecord(id);
      await loadRecordsForView(selectedWorkspaceId, selectedView);
      await loadListsForWorkspace(selectedWorkspaceId);
      if (selectedRecordId === id) await loadRecordDetail(id);
      notify('Registro arquivado.', 'success');
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleRestoreRecord(id) {
    try {
      await api.restoreRecord(id);
      await loadRecordsForView(selectedWorkspaceId, selectedView);
      await loadListsForWorkspace(selectedWorkspaceId);
      if (selectedRecordId === id) await loadRecordDetail(id);
      notify('Registro restaurado.', 'success');
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleConvertRecord(id, payload) {
    try {
      const converted = await api.convertRecord(id, payload);
      await loadListsForWorkspace(selectedWorkspaceId);
      const nextView =
        converted.type === 'task'
          ? { kind: 'task', _id: converted.list_id }
          : converted.list_id
            ? { kind: 'note', _id: converted.list_id }
            : DEFAULT_VIEW;
      setSelectedView(nextView);
      setSelectedRecordId(converted._id);
      setSelectedRecordDetail(converted);
      notify('Conversão realizada preservando ID e arquivo Markdown.', 'success');
      return true;
    } catch (err) {
      handleApiError(err);
      return false;
    }
  }

  async function handleMoveRecord(id, payload) {
    try {
      const moved = await api.moveRecord(id, payload);
      const sameWorkspace = moved.workspace_id === selectedWorkspaceId;

      if (sameWorkspace) {
        if (moved.type === 'note' && selectedView.kind === 'all_notes') {
          await loadRecordsForView(moved.workspace_id, selectedView);
        } else {
          const nextView = moved.list_id
            ? { kind: moved.type === 'task' ? 'task' : 'note', _id: moved.list_id }
            : selectedView.kind === 'uncategorized_notes'
              ? { kind: 'uncategorized_notes' }
              : DEFAULT_VIEW;
          setSelectedView(nextView);
        }
        await loadListsForWorkspace(moved.workspace_id);
      } else {
        const nextView = moved.list_id
          ? { kind: moved.type === 'task' ? 'task' : 'note', _id: moved.list_id }
          : DEFAULT_VIEW;
        setSelectedWorkspaceId(moved.workspace_id);
        setSelectedView(nextView);
      }

      setSelectedRecordId(moved._id);
      setSelectedRecordDetail(moved);
      notify('Registro atualizado preservando identidade e histórico.', 'success');
      return true;
    } catch (err) {
      handleApiError(err);
      return false;
    }
  }

  async function handleConfirmDelete(payload) {
    if (!deleteModal) return;
    try {
      if (deleteModal.entityType === 'workspace') {
        const deletedWsId = deleteModal.target._id;
        await api.deleteWorkspace(deletedWsId, payload);
        setDeleteModal(null);
        if (deletedWsId === selectedWorkspaceId) {
          setSelectedView(DEFAULT_VIEW);
          setRecords([]);
          setSelectedRecordId(null);
          setSelectedRecordDetail(null);
        }
        await loadWorkspaces();
        if (deletedWsId !== selectedWorkspaceId && selectedWorkspaceId) {
          await loadListsForWorkspace(selectedWorkspaceId);
        }
        notify('Workspace excluído permanentemente.', 'success');
      } else if (deleteModal.entityType === 'list') {
        const deletedListId = deleteModal.target._id;
        await api.deleteList(deleteModal.kind, deletedListId, payload);
        setDeleteModal(null);
        const wasSelectedList =
          (selectedView?.kind === 'note' || selectedView?.kind === 'task') &&
          selectedView?._id === deletedListId;
        if (wasSelectedList) {
          setSelectedView(DEFAULT_VIEW);
          setRecords([]);
          setSelectedRecordId(null);
          setSelectedRecordDetail(null);
        }
        await loadListsForWorkspace(selectedWorkspaceId);
        if (!wasSelectedList) {
          await loadRecordsForView(selectedWorkspaceId, selectedView);
        }
        notify('Lista excluída permanentemente.', 'success');
      } else if (deleteModal.entityType === 'record') {
        await api.deleteRecord(deleteModal.target._id, true);
        setDeleteModal(null);
        setSelectedRecordId(null);
        setSelectedRecordDetail(null);
        await loadRecordsForView(selectedWorkspaceId, selectedView);
        await loadListsForWorkspace(selectedWorkspaceId);
        notify('Registro e arquivo Markdown excluídos permanentemente.', 'success');
      }
      loadDiagnosticsBadge();
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleArchiveInsteadOfDelete(recordId) {
    setDeleteModal(null);
    await handleArchiveRecord(recordId);
  }

  async function handleImportMarkdown(payload) {
    try {
      const result = await api.importMarkdownFile(payload);
      if (statusFilter === 'archived') {
        setStatusFilter('active');
      }
      await loadListsForWorkspace(selectedWorkspaceId);

      let nextView = selectedView;
      if (result?.main_note) {
        nextView = result.main_note.list_id
          ? { kind: 'note', _id: result.main_note.list_id }
          : DEFAULT_VIEW;
      } else if (result?.task_list) {
        nextView = { kind: 'task', _id: result.task_list._id };
      }

      setSelectedView(nextView);
      await loadRecordsForView(selectedWorkspaceId, nextView);

      const parts = [];
      if (result?.summary?.note_created) {
        parts.push('1 nota principal');
      }
      if (result?.summary?.tasks_created_count > 0) {
        const count = result.summary.tasks_created_count;
        parts.push(
          `${count} ${count === 1 ? 'tarefa' : 'tarefas'} na lista "${result.base_name}"`
        );
      }
      notify(
        `Arquivo "${result?.source_file_name || payload.file_name}" transcrito: ${parts.join(' e ')}.`,
        'success'
      );
      return true;
    } catch (err) {
      handleApiError(err);
      return false;
    }
  }

  return (
    <>
      <div
        className={`app-shell ${isMobile ? 'is-mobile' : ''} ${
          isCompactMobile ? 'is-compact-mobile' : ''
        }`.trim()}
        data-layout-mode={isMobile ? 'mobile' : 'desktop'}
        data-has-selection={Boolean(selectedRecordId)}
        data-mobile-nav-open={isMobile ? String(mobileNavOpen) : undefined}
        data-view-kind={selectedView?.kind || 'all_notes'}
        data-workspace-status={currentWorkspace?.status || 'none'}
      >
        {isMobile && mobileNavOpen && (
          <div
            className="sidebar-backdrop"
            data-testid="sidebar-backdrop"
            aria-hidden="true"
            onClick={() => setMobileNavOpen(false)}
          />
        )}

        <Sidebar
          id="app-sidebar"
          isMobile={isMobile}
          mobileOpen={mobileNavOpen}
          onCloseMobile={() => setMobileNavOpen(false)}
          workspaces={workspaces}
          selectedWorkspaceId={selectedWorkspaceId}
          showArchivedWorkspaces={showArchivedWorkspaces}
          onToggleShowArchivedWorkspaces={setShowArchivedWorkspaces}
          onSelectWorkspace={handleSelectWorkspace}
          onCreateWorkspace={handleCreateWorkspace}
          onRenameWorkspace={handleRenameWorkspace}
          onArchiveWorkspace={handleArchiveWorkspace}
          onRestoreWorkspace={handleRestoreWorkspace}
          onRequestDeleteWorkspace={handleRequestDeleteWorkspace}
          noteLists={noteLists}
          taskLists={taskLists}
          selectedView={selectedView}
          showArchivedLists={showArchivedLists}
          onToggleShowArchivedLists={setShowArchivedLists}
          onSelectView={handleSelectView}
          onCreateList={handleCreateList}
          onRenameList={handleRenameList}
          onReorderList={handleReorderList}
          onArchiveList={handleArchiveList}
          onRestoreList={handleRestoreList}
          onReopenTaskList={handleReopenTaskList}
          onRequestDeleteList={handleRequestDeleteList}
          diagnosticsHealthy={diagnosticsHealthy}
          onOpenDiagnostics={() => {
            setMobileNavOpen(false);
            setDiagnosticsOpen(true);
          }}
          onOpenAddons={() => {
            setMobileNavOpen(false);
            setAddonsOpen(true);
          }}
        />

        <div className="app-main">
          {isMobile && (
            <MobileTopbar
              menuButtonRef={mobileMenuBtnRef}
              mobileNavOpen={mobileNavOpen}
              onToggleMobileNav={() => setMobileNavOpen((v) => !v)}
              workspace={currentWorkspace}
              view={selectedView}
              list={currentListObj}
              canCreate={canCreateInCurrentView}
              onQuickCreate={() => {
                setMobileNavOpen(false);
                setCreateModalOpen(true);
              }}
              onOpenAddons={() => {
                setMobileNavOpen(false);
                setAddonsOpen(true);
              }}
              diagnosticsHealthy={diagnosticsHealthy}
              onOpenDiagnostics={() => {
                setMobileNavOpen(false);
                setDiagnosticsOpen(true);
              }}
            />
          )}

          <ItemList
            isMobile={isMobile}
            createOpen={createModalOpen}
            onCreateOpenChange={setCreateModalOpen}
            workspace={currentWorkspace}
            view={selectedView}
            list={currentListObj}
            noteLists={noteLists}
            taskLists={taskLists}
            records={records}
            selectedRecordId={selectedRecordId}
            statusFilter={statusFilter}
            onStatusFilterChange={setStatusFilter}
            onSelectRecord={setSelectedRecordId}
            onCreateRecord={handleCreateRecord}
            onToggleTaskStatus={handleToggleTaskStatus}
            onRestoreRecord={handleRestoreRecord}
            onReopenTaskList={handleReopenTaskList}
            onArchiveList={handleArchiveList}
            onRestoreList={handleRestoreList}
            onRequestDeleteList={handleRequestDeleteList}
            onRestoreWorkspace={handleRestoreWorkspace}
            onOpenAddons={() => setAddonsOpen(true)}
          />
        </div>
      </div>

      <EditorPanel
        isMobile={isMobile}
        record={selectedRecordDetail}
        workspaces={workspaces}
        noteLists={noteLists}
        taskLists={taskLists}
        disableEscapeClose={Boolean(deleteModal || diagnosticsOpen || addonsOpen)}
        onClose={handleCloseEditor}
        onSave={handleSaveRecord}
        onToggleTaskStatus={handleToggleTaskStatus}
        onArchive={handleArchiveRecord}
        onRestore={handleRestoreRecord}
        onRestoreWorkspace={handleRestoreWorkspace}
        onConvert={handleConvertRecord}
        onMove={handleMoveRecord}
        onRequestDelete={(rec) => setDeleteModal({ entityType: 'record', target: rec })}
        onRefreshRecord={loadRecordDetail}
        onNotify={notify}
      />

      <ConfirmDeleteModal
        modal={deleteModal}
        workspaces={workspaces}
        allListsOfKind={deleteModal?.kind === 'task' ? taskLists : noteLists}
        onClose={() => setDeleteModal(null)}
        onConfirm={handleConfirmDelete}
        onArchiveInstead={handleArchiveInsteadOfDelete}
      />

      <DiagnosticsModal
        open={diagnosticsOpen}
        onClose={() => setDiagnosticsOpen(false)}
        onNotify={notify}
        onRefreshParent={() => {
          loadWorkspaces();
          loadListsForWorkspace(selectedWorkspaceId);
          loadRecordsForView(selectedWorkspaceId, selectedView);
          loadDiagnosticsBadge();
        }}
      />

      <AddonsModal
        open={addonsOpen}
        workspace={currentWorkspace}
        noteLists={noteLists}
        defaultNoteListId={
          selectedView?.kind === 'note' && currentListObj?.status === 'active'
            ? currentListObj._id
            : ''
        }
        onClose={() => setAddonsOpen(false)}
        onImport={handleImportMarkdown}
        onNotify={notify}
        onRestoreWorkspace={handleRestoreWorkspace}
      />

      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        onOpenDiagnostics={() => setDiagnosticsOpen(true)}
      />
    </>
  );
}
