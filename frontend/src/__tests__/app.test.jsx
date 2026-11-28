import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App.jsx';
import { ConfirmDeleteModal } from '../components/ConfirmDeleteModal.jsx';
import { EditorPanel } from '../components/EditorPanel.jsx';

vi.mock('../api/client.js', async () => {
  const actual = await vi.importActual('../api/client.js');
  return {
    ...actual,
    api: {
      listWorkspaces: vi.fn(),
      createWorkspace: vi.fn(),
      updateWorkspace: vi.fn(),
      archiveWorkspace: vi.fn(),
      restoreWorkspace: vi.fn(),
      getWorkspaceDeleteImpact: vi.fn(),
      deleteWorkspace: vi.fn(),
      listLists: vi.fn(),
      createList: vi.fn(),
      updateList: vi.fn(),
      reorderLists: vi.fn(),
      archiveList: vi.fn(),
      restoreList: vi.fn(),
      reopenTaskList: vi.fn(),
      getListDeleteImpact: vi.fn(),
      deleteList: vi.fn(),
      listRecords: vi.fn(),
      getRecord: vi.fn(),
      createRecord: vi.fn(),
      updateRecord: vi.fn(),
      archiveRecord: vi.fn(),
      restoreRecord: vi.fn(),
      convertRecord: vi.fn(),
      moveRecord: vi.fn(),
      deleteRecord: vi.fn(),
      acquireLock: vi.fn(),
      releaseLock: vi.fn(),
      releaseLockKeepalive: vi.fn(),
      getDiagnostics: vi.fn(),
      listOperations: vi.fn(),
      runRecovery: vi.fn(),
      retryOperation: vi.fn()
    }
  };
});

import { ApiError, api } from '../api/client.js';

describe('Frontend MVP UI & State Flows', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.releaseLock.mockResolvedValue({ editing_lock: null });
    api.getDiagnostics.mockResolvedValue({ healthy: true, counts: {} });
  });

  afterEach(() => {
    cleanup();
  });

  it('hides Diagnostics button when healthy, allows creating a note via modal in an empty first workspace without a list, and opens the editor as a pop-up modal on card click', async () => {
    const ws1 = { _id: 'ws1', name: 'Workspace Inicial', status: 'active' };
    const createdNote = {
      _id: 'note1',
      workspace_id: 'ws1',
      list_id: null,
      type: 'note',
      title: 'Minha Primeira Nota',
      content: 'Corpo inicial',
      status: 'active',
      created_by: 'user_1',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      content_file: { filename: 'note1.md', storage_key: 'notes/note1.md', size: 13 }
    };

    let serverNotes = [];
    api.listWorkspaces.mockResolvedValue([ws1]);
    api.listLists.mockResolvedValue([]);
    api.listRecords.mockImplementation(async () => [...serverNotes]);
    api.createRecord.mockImplementation(async (payload) => {
      expect(payload.workspace_id).toBe('ws1');
      expect(payload.list_id).toBeNull();
      expect(payload.type).toBe('note');
      expect(payload.content).toBe('Corpo inicial');
      serverNotes = [createdNote];
      return createdNote;
    });
    api.getRecord.mockResolvedValue(createdNote);
    api.acquireLock.mockResolvedValue({
      record_id: 'note1',
      editing_lock: { session_id: 'tab-me', expires_at: new Date(Date.now() + 60000).toISOString() }
    });

    render(<App />);

    // Diagnostics alert is hidden when system is healthy
    const newNoteButtons = await screen.findAllByRole('button', { name: /Nova nota/i });
    expect(screen.queryByRole('button', { name: /Diagnóstico e Recuperação/i })).not.toBeInTheDocument();

    // Open CreateRecordModal and create a note directly without creating any list first
    fireEvent.click(newNoteButtons[0]);
    const titleInput = await screen.findByLabelText('Título');
    fireEvent.change(titleInput, { target: { value: 'Minha Primeira Nota' } });
    fireEvent.change(screen.getByPlaceholderText(/Comece a escrever/i), {
      target: { value: 'Corpo inicial' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Criar nota' }));

    // Card appears on the grid; editor modal does NOT auto-pop until clicked
    const cardTitle = await screen.findByText('Minha Primeira Nota');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    // Click the card -> opens the editor pop-up modal
    fireEvent.click(cardTitle);
    const dialog = await screen.findByRole('dialog', { name: /Editor de nota/i });
    expect(dialog).toBeInTheDocument();
    await screen.findByDisplayValue('Minha Primeira Nota');

    // Close the editor pop-up -> dialog disappears and editing lock is released
    fireEvent.click(screen.getByRole('button', { name: /Fechar editor/i }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(api.releaseLock).toHaveBeenCalledWith('note1');
  });

  it('shows Diagnostics button in sidebar only when an inconsistency is detected', async () => {
    const ws1 = { _id: 'ws1', name: 'Workspace Inicial', status: 'active' };
    api.listWorkspaces.mockResolvedValue([ws1]);
    api.listLists.mockResolvedValue([]);
    api.listRecords.mockResolvedValue([]);
    api.getDiagnostics.mockResolvedValue({
      healthy: false,
      counts: {
        orphan_files: 1,
        missing_files: 0,
        abandoned_temp_files: 0,
        stale_or_failed_operations: 0,
        pending_deletion_records: 0
      },
      orphan_files: ['notes/orphan.md'],
      missing_files: [],
      abandoned_temp_files: [],
      pending_deletion_records: [],
      stale_or_failed_operations: []
    });

    render(<App />);

    const diagButton = await screen.findByRole('button', { name: /Diagnóstico e Recuperação/i });
    expect(diagButton).toBeInTheDocument();
  });

  it('reorders visible lists via list menu skipping hidden archived lists, and avoids stale cross-workspace record fetches on workspace switch', async () => {
    const ws1 = { _id: 'ws1', name: 'Workspace Inicial', status: 'active' };
    const ws2 = { _id: 'ws2', name: 'Segundo WS', status: 'active' };
    const noteListsWs1 = [
      { _id: 'nl1', workspace_id: 'ws1', kind: 'note', name: 'Lista A', status: 'active', position: 0 },
      { _id: 'nl2', workspace_id: 'ws1', kind: 'note', name: 'Lista Arquivada', status: 'archived', position: 1 },
      { _id: 'nl3', workspace_id: 'ws1', kind: 'note', name: 'Lista C', status: 'active', position: 2 }
    ];

    api.listWorkspaces.mockResolvedValue([ws1, ws2]);
    api.listLists.mockImplementation(async (kind, wsId) => {
      if (kind === 'note' && wsId === 'ws1') return noteListsWs1;
      if (kind === 'task' && wsId === 'ws1') return [];
      if (kind === 'note' && wsId === 'ws2') {
        return [{ _id: 'nl_ws2', workspace_id: 'ws2', kind: 'note', name: 'WS2 List', status: 'active', position: 0 }];
      }
      return [];
    });
    api.listRecords.mockResolvedValue([]);
    api.reorderLists.mockResolvedValue([]);

    render(<App />);

    await screen.findByText('Lista C');

    // Open menu for Lista C and click "Mover para cima" -> must swap with Lista A (skipping hidden Lista Arquivada)
    fireEvent.click(screen.getByRole('button', { name: 'Ações da lista Lista C' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Mover para cima' }));

    await waitFor(() => {
      expect(api.reorderLists).toHaveBeenCalledWith('note', 'ws1', ['nl3', 'nl2', 'nl1']);
    });

    // Select nl1, then switch to ws2 via Workspace Switcher -> must NOT call listRecords with ws2 + nl1
    fireEvent.click(screen.getByText('Lista A'));
    await waitFor(() => {
      expect(api.listRecords).toHaveBeenCalledWith({ workspace_id: 'ws1', list_id: 'nl1' });
    });

    api.listRecords.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Trocar workspace/i }));
    fireEvent.click(await screen.findByRole('option', { name: /Segundo WS/i }));

    await screen.findByText('WS2 List');
    for (const [params] of api.listRecords.mock.calls) {
      expect(!(params.workspace_id === 'ws2' && params.list_id === 'nl1')).toBe(true);
    }
  });

  it('handles editing lock conflicts cleanly, asks before discarding unsaved edits, and keeps lock when toggling task status', async () => {
    const baseTask = {
      _id: 'rec1',
      workspace_id: 'ws1',
      list_id: 'tl1',
      type: 'task',
      title: 'Minha Tarefa',
      content: 'Conteúdo inicial',
      status: 'active',
      created_by: 'user_1',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      content_file: { storage_key: 'notes/000000000000000000000001.md', size: 16 }
    };

    // First open: locked by another tab
    api.acquireLock.mockRejectedValueOnce(
      new ApiError({
        code: 'EDITING_LOCK_CONFLICT',
        status: 409,
        message: 'Locked',
        details: { locked_by_session: 'tab-other' }
      })
    );

    const onClose = vi.fn();
    const onRefreshRecord = vi.fn().mockResolvedValue(undefined);
    const onToggleTaskStatus = vi.fn();

    const { rerender } = render(
      <EditorPanel
        record={baseTask}
        workspaces={[{ _id: 'ws1', name: 'WS1', status: 'active' }]}
        noteLists={[]}
        taskLists={[{ _id: 'tl1', name: 'TL1', status: 'active' }]}
        onClose={onClose}
        onSave={vi.fn()}
        onToggleTaskStatus={onToggleTaskStatus}
        onArchive={vi.fn()}
        onRestore={vi.fn()}
        onConvert={vi.fn()}
        onMove={vi.fn()}
        onRequestDelete={vi.fn()}
        onRefreshRecord={onRefreshRecord}
        onNotify={vi.fn()}
      />
    );

    await screen.findByText(/Bloqueio de edição ativo/i);
    expect(screen.getByDisplayValue('Minha Tarefa')).toBeDisabled();

    // Now other tab releases -> user clicks "Tentar editar novamente"
    api.acquireLock.mockResolvedValueOnce({
      record_id: 'rec1',
      editing_lock: { session_id: 'tab-me', expires_at: new Date(Date.now() + 60000).toISOString() }
    });

    fireEvent.click(screen.getByRole('button', { name: /Tentar editar novamente/i }));

    await waitFor(() => {
      expect(screen.getByDisplayValue('Minha Tarefa')).not.toBeDisabled();
    });
    expect(onRefreshRecord).toHaveBeenCalledWith('rec1');

    // Editing makes it dirty -> closing asks before discarding instead of silently losing edits
    fireEvent.change(screen.getByDisplayValue('Minha Tarefa'), {
      target: { value: 'Minha Tarefa Editada' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Fechar editor/i }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText(/Você tem alterações não salvas/i)).toBeInTheDocument();

    // Toggle task status from active -> completed must NOT release the editing lock!
    api.releaseLock.mockClear();
    rerender(
      <EditorPanel
        record={{ ...baseTask, status: 'completed', updated_at: new Date(Date.now() + 1000).toISOString() }}
        workspaces={[{ _id: 'ws1', name: 'WS1', status: 'active' }]}
        noteLists={[]}
        taskLists={[{ _id: 'tl1', name: 'TL1', status: 'active' }]}
        onClose={onClose}
        onSave={vi.fn()}
        onToggleTaskStatus={onToggleTaskStatus}
        onArchive={vi.fn()}
        onRestore={vi.fn()}
        onConvert={vi.fn()}
        onMove={vi.fn()}
        onRequestDelete={vi.fn()}
        onRefreshRecord={onRefreshRecord}
        onNotify={vi.fn()}
      />
    );

    expect(api.releaseLock).not.toHaveBeenCalled();
  });

  it('shows last-active warning, offers workspace transfer for empty lists, and offers detach_items for note list deletion in ConfirmDeleteModal', async () => {
    const onConfirm = vi.fn();
    const { rerender } = render(
      <ConfirmDeleteModal
        modal={{
          entityType: 'workspace',
          target: { _id: 'ws1', name: 'Último WS' },
          impact: {
            is_last_active: true,
            has_pending_operations: false,
            affected: { note_lists: 1, task_lists: 0, notes: 0, tasks: 0, total_records: 0 }
          }
        }}
        workspaces={[{ _id: 'ws1', name: 'Último WS', status: 'active' }]}
        allListsOfKind={[]}
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />
    );

    expect(screen.getByText(/pelo menos um Workspace ativo/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Excluir permanentemente/i })).toBeDisabled();

    // Non-last-active workspace with 2 empty lists (total_records: 0) MUST still offer transfer dropdown
    rerender(
      <ConfirmDeleteModal
        modal={{
          entityType: 'workspace',
          target: { _id: 'ws2', name: 'WS Com Listas Vazias' },
          impact: {
            is_last_active: false,
            has_pending_operations: false,
            affected: { note_lists: 2, task_lists: 0, notes: 0, tasks: 0, total_records: 0 }
          }
        }}
        workspaces={[
          { _id: 'ws1', name: 'WS Destino', status: 'active' },
          { _id: 'ws2', name: 'WS Com Listas Vazias', status: 'active' }
        ]}
        allListsOfKind={[]}
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />
    );

    expect(screen.getByText(/Transferir listas e itens para "WS Destino"/i)).toBeInTheDocument();

    // Deleting a note list with 0 other lists MUST still offer keeping notes uncategorized in workspace
    rerender(
      <ConfirmDeleteModal
        modal={{
          entityType: 'list',
          kind: 'note',
          target: { _id: 'nl1', name: 'Categoria Única' },
          impact: {
            affected_items_count: 3,
            has_pending_operations: false
          }
        }}
        workspaces={[{ _id: 'ws1', name: 'WS1', status: 'active' }]}
        allListsOfKind={[{ _id: 'nl1', name: 'Categoria Única', status: 'active' }]}
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />
    );

    const select = screen.getByRole('combobox');
    fireEvent.change(select, { target: { value: '__detach__' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /Excluir permanentemente/i }));
    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledWith({ confirm: true, detach_items: true });
    });
  });

  it('clears list/record selection before switching workspaces on create and workspace deletion to avoid stale listRecords fetches', async () => {
    const ws1 = { _id: 'ws1', name: 'Workspace Inicial', status: 'active' };
    const ws2 = { _id: 'ws2', name: 'Segundo WS', status: 'active' };
    const ws3 = { _id: 'ws3', name: 'Novo WS', status: 'active' };

    let currentWorkspaces = [ws1, ws2];
    api.listWorkspaces.mockImplementation(async () => currentWorkspaces);
    api.createWorkspace.mockImplementation(async () => {
      currentWorkspaces = [ws1, ws2, ws3];
      return ws3;
    });
    api.getWorkspaceDeleteImpact.mockResolvedValue({
      workspace: ws3,
      is_last_active: false,
      has_pending_operations: false,
      affected: { note_lists: 1, task_lists: 0, notes: 0, tasks: 0, total_records: 0 }
    });
    api.deleteWorkspace.mockImplementation(async () => {
      currentWorkspaces = [ws1, ws2];
      return { deleted: true, id: 'ws3' };
    });
    api.listLists.mockImplementation(async (kind, wsId) => {
      if (kind === 'note' && wsId === 'ws1') {
        return [{ _id: 'nl_ws1', workspace_id: 'ws1', kind: 'note', name: 'Lista WS1', status: 'active', position: 0 }];
      }
      if (kind === 'note' && wsId === 'ws3') {
        return [{ _id: 'nl_ws3', workspace_id: 'ws3', kind: 'note', name: 'Lista WS3', status: 'active', position: 0 }];
      }
      return [];
    });
    api.listRecords.mockResolvedValue([]);

    render(<App />);
    await screen.findByText('Lista WS1');

    // Select nl_ws1, then create ws3 via Workspace Switcher -> must NEVER call listRecords({ workspace_id: 'ws3', list_id: 'nl_ws1' })
    fireEvent.click(screen.getByText('Lista WS1'));
    api.listRecords.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Trocar workspace/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Novo workspace/i }));
    const wsInput = await screen.findByPlaceholderText('Novo workspace...');
    fireEvent.change(wsInput, { target: { value: 'Novo WS' } });
    fireEvent.submit(wsInput.closest('form'));

    await screen.findByText('Lista WS3');
    for (const [params] of api.listRecords.mock.calls) {
      expect(!(params.workspace_id === 'ws3' && params.list_id === 'nl_ws1')).toBe(true);
    }

    // Select nl_ws3, then delete ws3 via Workspace Switcher -> must NEVER call listRecords({ workspace_id: 'ws1', list_id: 'nl_ws3' })
    fireEvent.click(screen.getByText('Lista WS3'));
    api.listRecords.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Trocar workspace/i }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ações do workspace Novo WS' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Excluir permanentemente' }));

    const confirmCheckbox = await screen.findByRole('checkbox', {
      name: /Compreendo que esta exclusão é permanente/i
    });
    fireEvent.click(confirmCheckbox);
    fireEvent.click(screen.getByRole('button', { name: /Excluir permanentemente/i }));

    await screen.findByText('Lista WS1');
    for (const [params] of api.listRecords.mock.calls) {
      expect(params.list_id).not.toBe('nl_ws3');
    }
  });

  it('closes editor pop-up cleanly after deleting a record via overflow menu and preserves archived filter on the board', async () => {
    const ws1 = { _id: 'ws1', name: 'Workspace Inicial', status: 'active' };
    const makeRec = (id, title, status) => ({
      _id: id,
      workspace_id: 'ws1',
      list_id: null,
      type: 'note',
      title,
      content: `Conteúdo ${title}`,
      status,
      created_by: 'user_1',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      archived_at: status === 'archived' ? new Date().toISOString() : null,
      content_file: {
        filename: `${id}.md`,
        storage_key: `notes/${id}.md`,
        size: 12
      }
    });

    const act1 = makeRec('act1', 'Nota Ativa', 'active');
    const arch1 = makeRec('arch1', 'Nota Arquivada 1', 'archived');
    const arch2 = makeRec('arch2', 'Nota Arquivada 2', 'archived');

    let serverRecords = [act1, arch1, arch2];
    const recordMap = { act1, arch1, arch2 };

    api.listWorkspaces.mockResolvedValue([ws1]);
    api.listLists.mockResolvedValue([]);
    api.listRecords.mockImplementation(async () => [...serverRecords]);
    api.getRecord.mockImplementation(async (id) => recordMap[id]);
    api.acquireLock.mockResolvedValue({
      editing_lock: { session_id: 'tab-me', expires_at: new Date(Date.now() + 60000).toISOString() }
    });
    api.deleteRecord.mockImplementation(async (id) => {
      serverRecords = serverRecords.filter((r) => r._id !== id);
      return { deleted: true, id };
    });

    render(<App />);
    await screen.findByText('Nota Ativa');

    // Switch filter to "Arquivados" and click arch1 to open pop-up
    fireEvent.click(screen.getByRole('button', { name: /Arquivados 2/i }));
    const arch1Card = await screen.findByText('Nota Arquivada 1');
    fireEvent.click(arch1Card);
    await screen.findByDisplayValue('Nota Arquivada 1');

    // Delete arch1 from overflow menu inside the pop-up -> pop-up closes and board remains on "Arquivados" showing arch2
    fireEvent.click(screen.getByRole('button', { name: 'Mais ações' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Excluir permanentemente' }));

    const checkbox = await screen.findByRole('checkbox', {
      name: /Compreendo que esta exclusão é permanente/i
    });
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: 'Excluir permanentemente' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(screen.getByText('Nota Arquivada 2')).toBeInTheDocument();
    expect(screen.queryByText('Nota Ativa')).not.toBeInTheDocument();
  });

  it('supports moving a note across workspaces from the editor overflow menu without stale fetches and filters board by title search', async () => {
    const ws1 = { _id: 'ws1', name: 'WS Origem', status: 'active' };
    const ws2 = { _id: 'ws2', name: 'WS Destino', status: 'active' };
    const nl2 = { _id: 'nl_ws2', workspace_id: 'ws2', kind: 'note', name: 'Lista WS2', status: 'active', position: 0 };
    const rec = {
      _id: 'rec_move',
      workspace_id: 'ws1',
      list_id: null,
      type: 'note',
      title: 'Nota para Mover',
      content: 'Conteúdo',
      status: 'active',
      created_by: 'user_1',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      content_file: { filename: 'rec_move.md', storage_key: 'notes/rec_move.md', size: 8 }
    };
    const otherRec = { ...rec, _id: 'rec_other', title: 'Ideia Secreta' };

    api.listWorkspaces.mockResolvedValue([ws1, ws2]);
    api.listLists.mockImplementation(async (kind, wsId) => {
      if (kind === 'note' && wsId === 'ws2') return [nl2];
      return [];
    });
    api.listRecords.mockImplementation(async ({ workspace_id, list_id }) => {
      if (workspace_id === 'ws1' && !list_id) return [rec, otherRec];
      if (workspace_id === 'ws2' && list_id === 'nl_ws2') return [{ ...rec, workspace_id: 'ws2', list_id: 'nl_ws2' }];
      return [];
    });
    api.getRecord.mockResolvedValue(rec);
    api.acquireLock.mockResolvedValue({
      editing_lock: { session_id: 'tab-me', expires_at: new Date(Date.now() + 60000).toISOString() }
    });
    api.moveRecord.mockResolvedValue({ ...rec, workspace_id: 'ws2', list_id: 'nl_ws2' });

    render(<App />);
    await screen.findByText('Nota para Mover');
    expect(screen.getByText('Ideia Secreta')).toBeInTheDocument();

    // Instant title search filters cards
    const searchInput = screen.getByLabelText('Buscar por título');
    fireEvent.change(searchInput, { target: { value: 'Mover' } });
    expect(screen.getByText('Nota para Mover')).toBeInTheDocument();
    expect(screen.queryByText('Ideia Secreta')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Nota para Mover'));
    await screen.findByDisplayValue('Nota para Mover');

    // Move record from ws1 (uncategorized) to ws2 / nl_ws2 via overflow menu
    fireEvent.click(screen.getByRole('button', { name: 'Mais ações' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Mover para Lista \/ Workspace/i }));
    const wsSelect = await screen.findByLabelText('Workspace de destino');
    const listSelect = screen.getByLabelText('Lista de destino');
    fireEvent.change(wsSelect, { target: { value: 'ws2' } });
    await waitFor(() => {
      expect(listSelect).toHaveValue('nl_ws2');
    });

    api.listRecords.mockClear();
    api.listLists.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Confirmar movimentação/i }));

    await screen.findByText('Lista WS2');
    await waitFor(() => {
      expect(api.listRecords).toHaveBeenCalledWith({ workspace_id: 'ws2', list_id: 'nl_ws2' });
    });
    const ws2NoteListCalls = api.listLists.mock.calls.filter(
      ([kind, wsId]) => kind === 'note' && wsId === 'ws2'
    );
    expect(ws2NoteListCalls).toHaveLength(1);
  });

  it('surfaces archived task lists with a 1-click reveal button and provides a dedicated Arquivados view in the sidebar', async () => {
    const ws1 = { _id: 'ws1', name: 'Workspace Inicial', status: 'active' };
    const archivedTaskList = {
      _id: 'tl_arch',
      workspace_id: 'ws1',
      kind: 'task',
      name: 'Tarefas Antigas',
      status: 'archived',
      position: 0
    };
    const archivedNote = {
      _id: 'n_arch',
      workspace_id: 'ws1',
      list_id: null,
      type: 'note',
      title: 'Nota Arquivada Global',
      status: 'archived',
      created_by: 'user_1',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      content_file: { filename: 'n_arch.md', storage_key: 'notes/n_arch.md', size: 10 }
    };

    api.listWorkspaces.mockResolvedValue([ws1]);
    api.listLists.mockImplementation(async (kind) => (kind === 'task' ? [archivedTaskList] : []));
    api.listRecords.mockImplementation(async (params) => {
      if (params.status === 'archived') return [archivedNote];
      return [];
    });
    api.restoreRecord.mockResolvedValue({ ...archivedNote, status: 'active' });

    render(<App />);

    // Hidden archived task list shows an explicit 1-click reveal button right in the task lists section
    const revealBtn = await screen.findByRole('button', { name: /1 lista arquivada/i });
    fireEvent.click(revealBtn);
    expect(await screen.findByText('Tarefas Antigas')).toBeInTheDocument();

    // Clicking "Arquivados" in the sidebar loads all archived notes & tasks in the workspace
    const sidebar = screen.getByRole('complementary', { name: 'Navegação' });
    const sidebarArchivedNav = within(sidebar).getByRole('button', { name: 'Arquivados' });
    fireEvent.click(sidebarArchivedNav);

    expect(await screen.findByText('Nota Arquivada Global')).toBeInTheDocument();
    expect(api.listRecords).toHaveBeenCalledWith({ workspace_id: 'ws1', status: 'archived' });
  });

  it('offers direct Reabrir lista and Arquivar lista actions in completed task list banner and exposes accessible progressbar', async () => {
    const ws1 = { _id: 'ws1', name: 'Workspace Inicial', status: 'active' };
    let tl = {
      _id: 'tl_done',
      workspace_id: 'ws1',
      kind: 'task',
      name: 'Sprint Finalizada',
      status: 'completed',
      position: 0
    };
    const taskDone = {
      _id: 't1',
      workspace_id: 'ws1',
      list_id: 'tl_done',
      type: 'task',
      title: 'Entregar release',
      status: 'completed',
      created_by: 'user_1',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      completed_at: new Date().toISOString(),
      content_file: { filename: 't1.md', storage_key: 'notes/t1.md', size: 20 }
    };

    api.listWorkspaces.mockResolvedValue([ws1]);
    api.listLists.mockImplementation(async (kind) => (kind === 'task' ? [tl] : []));
    api.listRecords.mockImplementation(async (params) =>
      params.list_id === 'tl_done' ? [taskDone] : []
    );
    api.reopenTaskList.mockImplementation(async () => {
      tl = { ...tl, status: 'active', completed_at: null };
      return tl;
    });

    render(<App />);
    fireEvent.click(await screen.findByText('Sprint Finalizada'));

    const progressbar = await screen.findByRole('progressbar', {
      name: /Progresso de conclusão das tarefas/i
    });
    expect(progressbar).toHaveAttribute('aria-valuenow', '100');

    const reopenBtn = await screen.findByRole('button', { name: /Reabrir lista/i });
    expect(screen.getByRole('button', { name: /Arquivar lista/i })).toBeInTheDocument();

    fireEvent.click(reopenBtn);
    await waitFor(() => {
      expect(api.reopenTaskList).toHaveBeenCalledWith('tl_done');
    });
    expect(await screen.findAllByRole('button', { name: /Nova tarefa/i })).not.toHaveLength(0);
  });

  it('enforces read-only consistency in archived workspaces and coordinates Escape across stacked modals', async () => {
    const wsActive = { _id: 'ws1', name: 'WS Ativo', status: 'active' };
    const wsArchived = { _id: 'ws_arch', name: 'WS Arquivado', status: 'archived' };
    const tlArchWs = {
      _id: 'tl_arch_ws',
      workspace_id: 'ws_arch',
      kind: 'task',
      name: 'Tarefas Congeladas',
      status: 'active',
      position: 0
    };
    const taskInArchWs = {
      _id: 't_arch_ws',
      workspace_id: 'ws_arch',
      list_id: 'tl_arch_ws',
      type: 'task',
      title: 'Tarefa Somente Leitura',
      content: 'Conteúdo congelado',
      status: 'active',
      created_by: 'user_1',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      content_file: { filename: 't_arch_ws.md', storage_key: 'notes/t_arch_ws.md', size: 18 }
    };

    api.listWorkspaces.mockResolvedValue([wsActive, wsArchived]);
    api.listLists.mockImplementation(async (kind, wsId) => {
      if (kind === 'task' && wsId === 'ws_arch') return [tlArchWs];
      return [];
    });
    api.listRecords.mockImplementation(async ({ workspace_id, list_id }) => {
      if (workspace_id === 'ws_arch' && list_id === 'tl_arch_ws') return [taskInArchWs];
      return [];
    });
    api.getRecord.mockResolvedValue(taskInArchWs);

    render(<App />);
    const wsSwitcher = await screen.findByRole('button', {
      name: /Trocar workspace \(atual: WS Ativo\)/i
    });

    // Reveal archived workspaces and switch to ws_arch
    fireEvent.click(wsSwitcher);
    fireEvent.click(await screen.findByLabelText(/Mostrar workspaces arquivados/i));
    fireEvent.click(await screen.findByRole('option', { name: /WS Arquivado/i }));

    fireEvent.click(await screen.findByText('Tarefas Congeladas'));
    const cardCheckbox = await screen.findByRole('checkbox', { name: /Concluir tarefa/i });
    expect(cardCheckbox).toBeDisabled();

    // Open editor inside archived workspace -> read-only, no lock acquired, conversion disabled
    fireEvent.click(screen.getByText('Tarefa Somente Leitura'));
    const editorDialog = await screen.findByRole('dialog', { name: /Editor de tarefa/i });
    expect(editorDialog).toBeInTheDocument();
    expect(api.acquireLock).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('Tarefa Somente Leitura')).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Virar nota/i })).not.toBeInTheDocument();

    // Open ConfirmDeleteModal on top of EditorPanel -> Escape closes ConfirmDeleteModal ONLY
    fireEvent.click(screen.getByRole('button', { name: 'Mais ações' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Excluir permanentemente' }));

    const confirmDialog = await screen.findByRole('dialog', {
      name: /Confirmar exclusão permanente/i
    });
    expect(confirmDialog).toHaveAttribute('aria-modal', 'true');

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', { name: /Confirmar exclusão permanente/i })
      ).not.toBeInTheDocument();
    });
    expect(screen.getByRole('dialog', { name: /Editor de tarefa/i })).toBeInTheDocument();
  });
});
