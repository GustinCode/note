import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App.jsx';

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

import { api } from '../api/client.js';

const originalInnerWidth = window.innerWidth;
const originalInnerHeight = window.innerHeight;
const originalMatchMedia = window.matchMedia;

function setViewport(width, height = 812) {
  Object.defineProperty(window, 'innerWidth', {
    writable: true,
    configurable: true,
    value: width
  });
  Object.defineProperty(window, 'innerHeight', {
    writable: true,
    configurable: true,
    value: height
  });
  window.matchMedia = vi.fn().mockImplementation((query) => {
    const maxMatch = /max-width:\s*(\d+)px/.exec(query);
    const minMatch = /min-width:\s*(\d+)px/.exec(query);
    let matches = false;
    if (maxMatch) matches = window.innerWidth <= Number(maxMatch[1]);
    else if (minMatch) matches = window.innerWidth >= Number(minMatch[1]);
    return {
      matches,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn()
    };
  });
  act(() => {
    window.dispatchEvent(new Event('resize'));
  });
}

describe('Mobile & Responsive Functional Flows (Phone + Desktop)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    setViewport(390, 844);
    api.releaseLock.mockResolvedValue({ editing_lock: null });
    api.acquireLock.mockResolvedValue({
      editing_lock: {
        session_id: 'tab-mobile',
        expires_at: new Date(Date.now() + 60000).toISOString()
      }
    });
    api.getDiagnostics.mockResolvedValue({ healthy: true, counts: {} });
  });

  afterEach(() => {
    cleanup();
    Object.defineProperty(window, 'innerWidth', {
      writable: true,
      configurable: true,
      value: originalInnerWidth || 1024
    });
    Object.defineProperty(window, 'innerHeight', {
      writable: true,
      configurable: true,
      value: originalInnerHeight || 768
    });
    window.matchMedia = originalMatchMedia;
  });

  it('opens and closes the mobile navigation drawer via hamburger button, close button, backdrop, and Escape key', async () => {
    const ws1 = { _id: 'ws1', name: 'Workspace Pessoal', status: 'active' };
    const ws2 = { _id: 'ws2', name: 'Trabalho', status: 'active' };
    api.listWorkspaces.mockResolvedValue([ws1, ws2]);
    api.listLists.mockResolvedValue([]);
    api.listRecords.mockResolvedValue([]);

    const { container } = render(<App />);

    const topbar = await screen.findByTestId('mobile-topbar');
    expect(await within(topbar).findByText('Workspace Pessoal')).toBeInTheDocument();
    expect(within(topbar).getByText('Todas as notas')).toBeInTheDocument();
    expect(container.querySelector('.app-shell')).toHaveAttribute('data-layout-mode', 'mobile');
    await waitFor(() => {
      expect(api.listRecords).toHaveBeenCalledWith({ workspace_id: 'ws1', type: 'note' });
    });

    // Off-canvas drawer starts hidden from screen readers when closed on mobile
    expect(screen.queryByRole('complementary', { name: 'Navegação' })).not.toBeInTheDocument();

    // 1) Open via hamburger button -> aria-expanded=true, drawer & backdrop appear
    const menuBtn = screen.getByRole('button', { name: 'Abrir menu de navegação' });
    expect(menuBtn).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(menuBtn);

    const drawer = await screen.findByRole('complementary', { name: 'Navegação' });
    expect(drawer).toHaveClass('is-mobile-open');
    expect(screen.getByTestId('sidebar-backdrop')).toBeInTheDocument();

    // 2) Close via explicit close button inside drawer header
    const drawerCloseBtn = within(drawer).getByRole('button', { name: 'Fechar menu de navegação' });
    fireEvent.click(drawerCloseBtn);
    expect(screen.queryByRole('complementary', { name: 'Navegação' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('sidebar-backdrop')).not.toBeInTheDocument();

    // 3) Reopen and close by tapping the dark backdrop
    fireEvent.click(screen.getByRole('button', { name: 'Abrir menu de navegação' }));
    await screen.findByRole('complementary', { name: 'Navegação' });
    fireEvent.click(screen.getByTestId('sidebar-backdrop'));
    expect(screen.queryByRole('complementary', { name: 'Navegação' })).not.toBeInTheDocument();

    // 4) Reopen, open WorkspaceSwitcher popover: first Escape closes popover, second Escape closes drawer
    fireEvent.click(screen.getByRole('button', { name: 'Abrir menu de navegação' }));
    const reopenedDrawer = await screen.findByRole('complementary', { name: 'Navegação' });
    fireEvent.click(within(reopenedDrawer).getByRole('button', { name: /Trocar workspace/i }));
    expect(within(reopenedDrawer).getByRole('listbox', { name: 'Workspaces' })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(
      within(reopenedDrawer).queryByRole('listbox', { name: 'Workspaces' })
    ).not.toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Navegação' })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('complementary', { name: 'Navegação' })).not.toBeInTheDocument();
  });

  it('auto-closes the mobile drawer when selecting a list, creating a list, or switching workspaces', async () => {
    const ws1 = { _id: 'ws1', name: 'Pessoal', status: 'active' };
    const ws2 = { _id: 'ws2', name: 'Empresa', status: 'active' };
    let noteListsWs1 = [
      { _id: 'nl1', workspace_id: 'ws1', kind: 'note', name: 'Estudos', status: 'active', position: 0 }
    ];
    const taskListsWs1 = [
      { _id: 'tl1', workspace_id: 'ws1', kind: 'task', name: 'Sprint Mobile', status: 'active', position: 0 }
    ];

    api.listWorkspaces.mockResolvedValue([ws1, ws2]);
    api.listLists.mockImplementation(async (kind, wsId) => {
      if (wsId === 'ws1' && kind === 'note') return [...noteListsWs1];
      if (wsId === 'ws1' && kind === 'task') return taskListsWs1;
      return [];
    });
    api.createList.mockImplementation(async (kind, { workspace_id, name }) => {
      const created = { _id: 'nl2', workspace_id, kind, name, status: 'active', position: 1 };
      noteListsWs1 = [...noteListsWs1, created];
      return created;
    });
    api.listRecords.mockResolvedValue([]);

    render(<App />);
    const topbar = await screen.findByTestId('mobile-topbar');
    await waitFor(() => {
      expect(api.listRecords).toHaveBeenCalledWith({ workspace_id: 'ws1', type: 'note' });
    });

    // Open drawer and tap "Sprint Mobile" -> drawer closes and topbar updates context
    fireEvent.click(screen.getByRole('button', { name: 'Abrir menu de navegação' }));
    const drawer1 = await screen.findByRole('complementary', { name: 'Navegação' });
    fireEvent.click(await within(drawer1).findByRole('button', { name: 'Sprint Mobile' }));

    expect(screen.queryByRole('complementary', { name: 'Navegação' })).not.toBeInTheDocument();
    expect(within(topbar).getByText('Sprint Mobile')).toBeInTheDocument();
    await waitFor(() => {
      expect(api.listRecords).toHaveBeenCalledWith({ workspace_id: 'ws1', list_id: 'tl1' });
    });

    // Open drawer and create a new note list -> drawer closes and switches to new list
    fireEvent.click(screen.getByRole('button', { name: 'Abrir menu de navegação' }));
    const drawer2 = await screen.findByRole('complementary', { name: 'Navegação' });
    fireEvent.click(within(drawer2).getByRole('button', { name: 'Nova lista de notas' }));
    const listInput = within(drawer2).getByPlaceholderText('Nome da lista...');
    fireEvent.change(listInput, { target: { value: 'Ideias Mobile' } });
    fireEvent.submit(listInput.closest('form'));

    await waitFor(() => {
      expect(screen.queryByRole('complementary', { name: 'Navegação' })).not.toBeInTheDocument();
    });
    expect(within(topbar).getByText('Ideias Mobile')).toBeInTheDocument();
    await waitFor(() => {
      expect(api.listRecords).toHaveBeenCalledWith({ workspace_id: 'ws1', list_id: 'nl2' });
    });

    // Open drawer and switch workspace to "Empresa" -> drawer closes and resets to Todas as notas
    fireEvent.click(screen.getByRole('button', { name: 'Abrir menu de navegação' }));
    const drawer3 = await screen.findByRole('complementary', { name: 'Navegação' });
    fireEvent.click(within(drawer3).getByRole('button', { name: /Trocar workspace/i }));
    fireEvent.click(await within(drawer3).findByRole('option', { name: /Empresa/i }));

    expect(screen.queryByRole('complementary', { name: 'Navegação' })).not.toBeInTheDocument();
    expect(within(topbar).getByText('Empresa')).toBeInTheDocument();
    expect(within(topbar).getByText('Todas as notas')).toBeInTheDocument();
    await waitFor(() => {
      expect(api.listRecords).toHaveBeenCalledWith({ workspace_id: 'ws2', type: 'note' });
    });
  });

  it('creates both a note and a task on mobile, opens full-screen EditorPanel with "Voltar para a lista", saves edits, and returns without losing data', async () => {
    const ws1 = { _id: 'ws1', name: 'Workspace Mobile', status: 'active' };
    const tl1 = {
      _id: 'tl1',
      workspace_id: 'ws1',
      kind: 'task',
      name: 'Checklist Diário',
      status: 'active',
      position: 0
    };

    const recordsDb = new Map();

    api.listWorkspaces.mockResolvedValue([ws1]);
    api.listLists.mockImplementation(async (kind) => (kind === 'task' ? [tl1] : []));
    api.listRecords.mockImplementation(async ({ list_id, type }) => {
      const all = Array.from(recordsDb.values());
      if (list_id) return all.filter((r) => r.list_id === list_id);
      if (type) return all.filter((r) => r.type === type);
      return all;
    });
    api.getRecord.mockImplementation(async (id) => recordsDb.get(id));
    api.createRecord.mockImplementation(async (payload) => {
      const id = payload.type === 'task' ? 'task_mob_1' : 'note_mob_1';
      const rec = {
        _id: id,
        workspace_id: payload.workspace_id,
        list_id: payload.list_id ?? null,
        type: payload.type,
        title: payload.title,
        content: payload.content || '',
        status: 'active',
        created_by: 'user_1',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        content_file: { filename: `${id}.md`, storage_key: `notes/${id}.md`, size: 24 }
      };
      recordsDb.set(id, rec);
      return rec;
    });
    api.updateRecord.mockImplementation(async (id, patch) => {
      const existing = recordsDb.get(id);
      const updated = { ...existing, ...patch, updated_at: new Date().toISOString() };
      recordsDb.set(id, updated);
      return updated;
    });

    render(<App />);
    const topbar = await screen.findByTestId('mobile-topbar');

    // Create a Note via MobileTopbar quick action (wait for workspace load to enable button)
    const quickNoteBtn = await within(topbar).findByRole('button', { name: 'Nova nota' });
    fireEvent.click(quickNoteBtn);
    const createDialog = await screen.findByRole('dialog', { name: 'Nova nota' });
    fireEvent.change(within(createDialog).getByLabelText('Título'), {
      target: { value: 'Rascunho no Celular' }
    });
    fireEvent.change(within(createDialog).getByPlaceholderText(/Comece a escrever/i), {
      target: { value: 'Conteúdo inicial mobile' }
    });
    fireEvent.click(within(createDialog).getByRole('button', { name: 'Criar nota' }));

    // On mobile, EditorPanel opens automatically in full-screen sheet with "Voltar para a lista"
    const editorDialog = await screen.findByRole('dialog', { name: 'Editor de nota' });
    expect(editorDialog).toHaveClass('is-mobile-sheet');
    const backBtn = within(editorDialog).getByRole('button', { name: 'Voltar para a lista' });
    expect(backBtn).toBeInTheDocument();

    // Edit title & markdown, save, then tap "Voltar para a lista"
    fireEvent.change(within(editorDialog).getByLabelText('Título'), {
      target: { value: 'Nota Salva no Celular' }
    });
    fireEvent.click(within(editorDialog).getByRole('button', { name: 'Salvar' }));
    await waitFor(() => {
      expect(api.updateRecord).toHaveBeenCalledWith('note_mob_1', {
        title: 'Nota Salva no Celular',
        content: 'Conteúdo inicial mobile'
      });
    });

    fireEvent.click(backBtn);
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Editor de nota' })).not.toBeInTheDocument();
    });
    expect(api.releaseLock).toHaveBeenCalledWith('note_mob_1');
    expect(await screen.findByText('Nota Salva no Celular')).toBeInTheDocument();

    // Switch to Task List via mobile drawer and create a Task via MobileTopbar quick action
    fireEvent.click(screen.getByRole('button', { name: 'Abrir menu de navegação' }));
    const drawer = await screen.findByRole('complementary', { name: 'Navegação' });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Checklist Diário' }));

    const quickTaskBtn = await within(topbar).findByRole('button', { name: 'Nova tarefa' });
    fireEvent.click(quickTaskBtn);
    const taskDialog = await screen.findByRole('dialog', { name: 'Nova tarefa' });
    fireEvent.change(within(taskDialog).getByLabelText('Título'), {
      target: { value: 'Revisar layout responsivo' }
    });
    fireEvent.click(within(taskDialog).getByRole('button', { name: 'Criar tarefa' }));

    const taskEditor = await screen.findByRole('dialog', { name: 'Editor de tarefa' });
    fireEvent.click(within(taskEditor).getByRole('button', { name: 'Voltar para a lista' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Editor de tarefa' })).not.toBeInTheDocument();
    });
    expect(await screen.findByText('Revisar layout responsivo')).toBeInTheDocument();
  });

  it('adapts split mode to Escrever / Visualizar tabs on narrow screens and guards unsaved edits on "Voltar para a lista"', async () => {
    setViewport(360, 740);
    window.localStorage.setItem('note_editor_view_mode', 'split');

    const ws1 = { _id: 'ws1', name: 'Pessoal', status: 'active' };
    let note = {
      _id: 'n_tabs',
      workspace_id: 'ws1',
      list_id: null,
      type: 'note',
      title: 'Guia Markdown',
      content: 'Texto com **destaque forte**.',
      status: 'active',
      created_by: 'user_1',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      content_file: { filename: 'n_tabs.md', storage_key: 'notes/n_tabs.md', size: 29 }
    };

    api.listWorkspaces.mockResolvedValue([ws1]);
    api.listLists.mockResolvedValue([]);
    api.listRecords.mockImplementation(async () => [note]);
    api.getRecord.mockImplementation(async () => note);
    api.updateRecord.mockImplementation(async (_id, patch) => {
      note = { ...note, ...patch, updated_at: new Date().toISOString() };
      return note;
    });

    render(<App />);
    fireEvent.click(await screen.findByText('Guia Markdown'));

    const editor = await screen.findByRole('dialog', { name: 'Editor de nota' });
    const modeGroup = within(editor).getByRole('group', { name: 'Modo de visualização' });

    // On narrow mobile screens, "Dividido" is omitted and replaced by 2 clear tabs: Escrever / Visualizar
    expect(within(modeGroup).queryByRole('button', { name: /Dividido/i })).not.toBeInTheDocument();
    const editTab = within(modeGroup).getByRole('button', { name: /Escrever/i });
    const previewTab = within(modeGroup).getByRole('button', { name: /Visualizar/i });
    expect(editTab).toHaveAttribute('aria-pressed', 'true');
    expect(previewTab).toHaveAttribute('aria-pressed', 'false');
    expect(within(editor).getByLabelText('Conteúdo em Markdown')).toBeInTheDocument();
    expect(editor.querySelector('.preview-pane')).not.toBeInTheDocument();

    // Switch to Visualizar tab -> renders Markdown preview cleanly without textarea
    fireEvent.click(previewTab);
    expect(previewTab).toHaveAttribute('aria-pressed', 'true');
    expect(within(editor).queryByLabelText('Conteúdo em Markdown')).not.toBeInTheDocument();
    expect(within(editor).getByText('destaque forte').tagName).toBe('STRONG');

    // Switch back to Escrever, make unsaved change, and tap "Voltar para a lista"
    fireEvent.click(editTab);
    fireEvent.change(within(editor).getByLabelText('Conteúdo em Markdown'), {
      target: { value: 'Conteúdo atualizado antes de voltar' }
    });

    fireEvent.click(within(editor).getByRole('button', { name: 'Voltar para a lista' }));
    const unsavedPrompt = await within(editor).findByRole('alertdialog', {
      name: 'Alterações não salvas'
    });
    expect(unsavedPrompt).toBeInTheDocument();

    // Choose "Salvar e fechar" -> saves to backend and returns to list without losing changes
    fireEvent.click(within(unsavedPrompt).getByRole('button', { name: 'Salvar e fechar' }));
    await waitFor(() => {
      expect(api.updateRecord).toHaveBeenCalledWith('n_tabs', {
        title: 'Guia Markdown',
        content: 'Conteúdo atualizado antes de voltar'
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Editor de nota' })).not.toBeInTheDocument();
    });
    // Desktop preference in localStorage remained untouched
    expect(window.localStorage.getItem('note_editor_view_mode')).toBe('split');
  });

  it('toggles task completion and reactivation from both the mobile card touch hit-area and the mobile editor', async () => {
    const ws1 = { _id: 'ws1', name: 'Projetos', status: 'active' };
    let tl1 = {
      _id: 'tl1',
      workspace_id: 'ws1',
      kind: 'task',
      name: 'Backlog Mobile',
      status: 'active',
      position: 0
    };
    let task = {
      _id: 't_toggle',
      workspace_id: 'ws1',
      list_id: 'tl1',
      type: 'task',
      title: 'Validar alvos de 44px',
      content: 'Detalhes da tarefa',
      status: 'active',
      created_by: 'user_1',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      completed_at: null,
      content_file: { filename: 't_toggle.md', storage_key: 'notes/t_toggle.md', size: 18 }
    };

    api.listWorkspaces.mockResolvedValue([ws1]);
    api.listLists.mockImplementation(async (kind) => (kind === 'task' ? [tl1] : []));
    api.listRecords.mockImplementation(async ({ list_id }) => (list_id === 'tl1' ? [task] : []));
    api.getRecord.mockImplementation(async () => task);
    api.updateRecord.mockImplementation(async (_id, patch) => {
      task = {
        ...task,
        ...patch,
        completed_at: patch.status === 'completed' ? new Date().toISOString() : null,
        updated_at: new Date().toISOString()
      };
      tl1 = { ...tl1, status: patch.status === 'completed' ? 'completed' : 'active' };
      return task;
    });

    const { container } = render(<App />);
    await screen.findByTestId('mobile-topbar');
    await waitFor(() => {
      expect(api.listLists).toHaveBeenCalledWith('task', 'ws1');
    });

    // Navigate to task list via mobile drawer
    fireEvent.click(screen.getByRole('button', { name: 'Abrir menu de navegação' }));
    const drawer = await screen.findByRole('complementary', { name: 'Navegação' });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Backlog Mobile' }));

    await screen.findByText('Validar alvos de 44px');

    // Tap the expanded .task-check-hit touch cushion -> completes task without opening editor
    const hitArea = container.querySelector('.task-check-hit');
    fireEvent.click(hitArea);

    await waitFor(() => {
      expect(api.updateRecord).toHaveBeenCalledWith('t_toggle', { status: 'completed' });
    });
    expect(screen.queryByRole('dialog', { name: 'Editor de tarefa' })).not.toBeInTheDocument();

    // Open task in mobile editor and reactivate it via task-toggle button
    fireEvent.click(screen.getByText('Validar alvos de 44px'));
    const editor = await screen.findByRole('dialog', { name: 'Editor de tarefa' });
    const reactivateBtn = within(editor).getByRole('button', { name: 'Reativar tarefa' });
    fireEvent.click(reactivateBtn);

    await waitFor(() => {
      expect(api.updateRecord).toHaveBeenCalledWith('t_toggle', { status: 'active' });
    });
    expect(await within(editor).findByRole('button', { name: 'Marcar como concluída' })).toBeInTheDocument();
  });

  it('converts note <-> task preserving _id and .md file, and moves record across workspaces on mobile', async () => {
    const ws1 = { _id: 'ws1', name: 'Origem', status: 'active' };
    const ws2 = { _id: 'ws2', name: 'Destino', status: 'active' };
    const tlWs1 = {
      _id: 'tl_ws1',
      workspace_id: 'ws1',
      kind: 'task',
      name: 'Tarefas Origem',
      status: 'active',
      position: 0
    };
    const nlWs2 = {
      _id: 'nl_ws2',
      workspace_id: 'ws2',
      kind: 'note',
      name: 'Notas Destino',
      status: 'active',
      position: 0
    };

    const originalCreatedAt = '2026-11-20T10:00:00.000Z';
    let currentRec = {
      _id: '65a1f2c8b93e4d7a12345678',
      workspace_id: 'ws1',
      list_id: null,
      type: 'note',
      title: 'Item Mutável',
      content: 'Mesmo arquivo markdown',
      status: 'active',
      created_by: 'user_1',
      created_at: originalCreatedAt,
      updated_at: originalCreatedAt,
      content_file: {
        filename: '65a1f2c8b93e4d7a12345678.md',
        storage_key: 'notes/65a1f2c8b93e4d7a12345678.md',
        size: 22
      }
    };

    api.listWorkspaces.mockResolvedValue([ws1, ws2]);
    api.listLists.mockImplementation(async (kind, wsId) => {
      if (wsId === 'ws1' && kind === 'task') return [tlWs1];
      if (wsId === 'ws2' && kind === 'note') return [nlWs2];
      return [];
    });
    api.listRecords.mockImplementation(async ({ workspace_id, list_id, type }) => {
      if (currentRec.workspace_id !== workspace_id) return [];
      if (list_id && currentRec.list_id !== list_id) return [];
      if (type && currentRec.type !== type) return [];
      return [currentRec];
    });
    api.getRecord.mockImplementation(async () => currentRec);
    api.convertRecord.mockImplementation(async (_id, { target_type, target_list_id }) => {
      currentRec = {
        ...currentRec,
        type: target_type,
        list_id: target_list_id,
        updated_at: new Date().toISOString()
      };
      return currentRec;
    });
    api.moveRecord.mockImplementation(async (_id, { target_workspace_id, target_list_id }) => {
      currentRec = {
        ...currentRec,
        workspace_id: target_workspace_id,
        list_id: target_list_id,
        updated_at: new Date().toISOString()
      };
      return currentRec;
    });

    render(<App />);
    const topbar = await screen.findByTestId('mobile-topbar');
    fireEvent.click(await screen.findByText('Item Mutável'));

    // 1) Convert Note -> Task on mobile
    const noteEditor = await screen.findByRole('dialog', { name: 'Editor de nota' });
    fireEvent.click(within(noteEditor).getByRole('button', { name: /Virar tarefa/i }));
    fireEvent.click(within(noteEditor).getByRole('button', { name: 'Confirmar conversão' }));

    const taskEditor = await screen.findByRole('dialog', { name: 'Editor de tarefa' });
    expect(api.convertRecord).toHaveBeenCalledWith('65a1f2c8b93e4d7a12345678', {
      target_type: 'task',
      target_list_id: 'tl_ws1'
    });
    expect(within(taskEditor).getByText('65a1f2c8b93e4d7a12345678')).toBeInTheDocument();
    expect(within(taskEditor).getByText('notes/65a1f2c8b93e4d7a12345678.md')).toBeInTheDocument();

    // 2) Convert Task -> Note back in ws1
    fireEvent.click(within(taskEditor).getByRole('button', { name: /Virar nota/i }));
    fireEvent.click(within(taskEditor).getByRole('button', { name: 'Confirmar conversão' }));

    const reconvertedEditor = await screen.findByRole('dialog', { name: 'Editor de nota' });
    expect(api.convertRecord).toHaveBeenLastCalledWith('65a1f2c8b93e4d7a12345678', {
      target_type: 'note',
      target_list_id: null
    });

    // 3) Move Note from ws1 to ws2 / nl_ws2 preserving _id, created_by, created_at and .md file
    fireEvent.click(within(reconvertedEditor).getByRole('button', { name: 'Mais ações' }));
    fireEvent.click(
      await screen.findByRole('menuitem', { name: /Mover para Lista \/ Workspace/i })
    );
    const wsSelect = await within(reconvertedEditor).findByLabelText('Workspace de destino');
    fireEvent.change(wsSelect, { target: { value: 'ws2' } });
    await waitFor(() => {
      expect(within(reconvertedEditor).getByLabelText('Lista de destino')).toHaveValue('nl_ws2');
    });
    fireEvent.click(within(reconvertedEditor).getByRole('button', { name: 'Confirmar movimentação' }));

    await waitFor(() => {
      expect(api.moveRecord).toHaveBeenCalledWith('65a1f2c8b93e4d7a12345678', {
        target_workspace_id: 'ws2',
        target_list_id: 'nl_ws2'
      });
    });

    // Tap "Voltar para a lista" -> lands on Destino / Notas Destino
    fireEvent.click(within(reconvertedEditor).getByRole('button', { name: 'Voltar para a lista' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Editor de nota' })).not.toBeInTheDocument();
    });
    expect(within(topbar).getByText('Destino')).toBeInTheDocument();
    expect(within(topbar).getByText('Notas Destino')).toBeInTheDocument();
  });

  it('archives/restores records and confirms permanent deletion on a compact 360px mobile screen', async () => {
    setViewport(360, 740);
    const ws1 = { _id: 'ws1', name: 'Cofre', status: 'active' };
    let rec = {
      _id: 'rec_del',
      workspace_id: 'ws1',
      list_id: null,
      type: 'note',
      title: 'Nota Sensível',
      content: 'Dados importantes',
      status: 'active',
      created_by: 'user_1',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      archived_at: null,
      content_file: { filename: 'rec_del.md', storage_key: 'notes/rec_del.md', size: 17 }
    };
    let deleted = false;

    api.listWorkspaces.mockResolvedValue([ws1]);
    api.listLists.mockResolvedValue([]);
    api.listRecords.mockImplementation(async () => (deleted ? [] : [rec]));
    api.getRecord.mockImplementation(async () => rec);
    api.archiveRecord.mockImplementation(async () => {
      rec = { ...rec, status: 'archived', archived_at: new Date().toISOString() };
      return rec;
    });
    api.restoreRecord.mockImplementation(async () => {
      rec = { ...rec, status: 'active', archived_at: null };
      return rec;
    });
    api.deleteRecord.mockImplementation(async (_id, confirm) => {
      expect(confirm).toBe(true);
      deleted = true;
      return { deleted: true, id: 'rec_del' };
    });

    render(<App />);
    fireEvent.click(await screen.findByText('Nota Sensível'));

    const editor = await screen.findByRole('dialog', { name: 'Editor de nota' });

    // Open delete confirmation -> choose safe "Arquivar em vez disso" first
    fireEvent.click(within(editor).getByRole('button', { name: 'Mais ações' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Excluir permanentemente' }));

    const confirmModal1 = await screen.findByRole('dialog', {
      name: /Confirmar exclusão permanente/i
    });
    fireEvent.click(
      within(confirmModal1).getByRole('button', { name: /Arquivar em vez disso/i })
    );

    await waitFor(() => {
      expect(api.archiveRecord).toHaveBeenCalledWith('rec_del');
    });
    expect(
      await within(editor).findByText(/Este registro está arquivado/i)
    ).toBeInTheDocument();

    // Restore directly from archived banner inside mobile editor
    fireEvent.click(within(editor).getByRole('button', { name: /Restaurar/i }));
    await waitFor(() => {
      expect(api.restoreRecord).toHaveBeenCalledWith('rec_del');
    });
    await waitFor(() => {
      expect(within(editor).getByLabelText('Título')).not.toBeDisabled();
    });

    // Now confirm permanent deletion with explicit checkbox
    fireEvent.click(within(editor).getByRole('button', { name: 'Mais ações' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Excluir permanentemente' }));

    const confirmModal2 = await screen.findByRole('dialog', {
      name: /Confirmar exclusão permanente/i
    });
    const deleteBtn = within(confirmModal2).getByRole('button', {
      name: 'Excluir permanentemente'
    });
    expect(deleteBtn).toBeDisabled();

    fireEvent.click(
      within(confirmModal2).getByRole('checkbox', {
        name: /Compreendo que esta exclusão é permanente/i
      })
    );
    expect(deleteBtn).not.toBeDisabled();
    fireEvent.click(deleteBtn);

    await waitFor(() => {
      expect(api.deleteRecord).toHaveBeenCalledWith('rec_del', true);
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(screen.queryByText('Nota Sensível')).not.toBeInTheDocument();
  });

  it('surfaces Diagnostics alert in MobileTopbar and renders operations table & toasts cleanly at 360px', async () => {
    setViewport(360, 640);
    const ws1 = { _id: 'ws1', name: 'Operações', status: 'active' };
    api.listWorkspaces.mockResolvedValue([ws1]);
    api.listLists.mockResolvedValue([]);
    api.listRecords.mockResolvedValue([]);
    api.getDiagnostics.mockResolvedValue({
      healthy: false,
      counts: {
        orphan_files: 1,
        missing_files: 0,
        abandoned_temp_files: 0,
        stale_or_failed_operations: 1,
        pending_deletion_records: 0
      },
      orphan_files: ['notes/orphan_1.md'],
      missing_files: [],
      abandoned_temp_files: []
    });
    api.listOperations.mockResolvedValue([
      {
        _id: 'op1',
        type: 'delete',
        status: 'failed',
        attempts: 2,
        max_attempts: 5,
        last_error: 'EACCES: falha temporária ao remover arquivo',
        updated_at: new Date().toISOString()
      }
    ]);
    api.retryOperation.mockResolvedValue({ retried: true });
    api.runRecovery.mockResolvedValue({ processed: 1 });

    render(<App />);

    const topbar = await screen.findByTestId('mobile-topbar');
    const diagBtn = await within(topbar).findByRole('button', {
      name: 'Abrir diagnóstico e recuperação'
    });
    fireEvent.click(diagBtn);

    const diagDialog = await screen.findByRole('dialog', {
      name: /Diagnóstico de Consistência/i
    });
    expect(within(diagDialog).getByText(/notes\/orphan_1\.md/)).toBeInTheDocument();

    // Verify adaptive data-label cells exist for 360px layout and retry works
    const errorCell = within(diagDialog).getByText(/EACCES: falha temporária/i);
    expect(errorCell.closest('td')).toHaveAttribute('data-label', 'Último erro');

    fireEvent.click(within(diagDialog).getByRole('button', { name: /Retentar/i }));
    await waitFor(() => {
      expect(api.retryOperation).toHaveBeenCalledWith('op1');
    });
    expect(await screen.findByText(/Reprocessamento da operação disparado/i)).toBeInTheDocument();
  });

  it('preserves 100% of desktop side-by-side layout and split Markdown studio at 1280px, adapting live across resize', async () => {
    setViewport(1280, 860);
    window.localStorage.setItem('note_editor_view_mode', 'split');

    const ws1 = { _id: 'ws1', name: 'Estúdio Desktop', status: 'active' };
    const rec = {
      _id: 'desk_1',
      workspace_id: 'ws1',
      list_id: null,
      type: 'note',
      title: 'Arquitetura Desktop',
      content: '## Seção Lado a Lado\n\nTexto renderizado simultaneamente.',
      status: 'active',
      created_by: 'user_1',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      content_file: { filename: 'desk_1.md', storage_key: 'notes/desk_1.md', size: 56 }
    };

    api.listWorkspaces.mockResolvedValue([ws1]);
    api.listLists.mockResolvedValue([]);
    api.listRecords.mockResolvedValue([rec]);
    api.getRecord.mockResolvedValue(rec);

    const { container } = render(<App />);

    // Desktop side-by-side shell: sidebar permanently visible, no mobile topbar or backdrop
    await screen.findByText('Arquitetura Desktop');
    expect(container.querySelector('.app-shell')).toHaveAttribute('data-layout-mode', 'desktop');
    expect(screen.queryByTestId('mobile-topbar')).not.toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Navegação' })).toBeInTheDocument();

    // Open record on desktop -> split view renders BOTH textarea and preview simultaneously
    fireEvent.click(screen.getByText('Arquitetura Desktop'));
    const editor = await screen.findByRole('dialog', { name: 'Editor de nota' });
    expect(editor).not.toHaveClass('is-mobile-sheet');
    expect(within(editor).queryByRole('button', { name: 'Voltar para a lista' })).not.toBeInTheDocument();
    expect(within(editor).getByRole('button', { name: 'Fechar editor' })).toBeInTheDocument();
    expect(within(editor).getByRole('button', { name: /Dividido/i })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(within(editor).getByLabelText('Conteúdo em Markdown')).toBeInTheDocument();
    expect(within(editor).getByRole('heading', { name: 'Seção Lado a Lado' })).toBeInTheDocument();

    // Resize live to mobile (375px) -> automatically adapts to mobile Master-Detail + Escrever/Visualizar tabs
    setViewport(375, 812);
    expect(container.querySelector('.app-shell')).toHaveAttribute('data-layout-mode', 'mobile');
    expect(within(editor).getByRole('button', { name: 'Voltar para a lista' })).toBeInTheDocument();
    expect(within(editor).queryByRole('button', { name: /Dividido/i })).not.toBeInTheDocument();
    expect(editor.querySelector('.preview-pane')).not.toBeInTheDocument();

    // Resize back to desktop (1280px) -> restores side-by-side split view seamlessly
    setViewport(1280, 860);
    expect(container.querySelector('.app-shell')).toHaveAttribute('data-layout-mode', 'desktop');
    expect(within(editor).getByRole('button', { name: /Dividido/i })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(within(editor).getByLabelText('Conteúdo em Markdown')).toBeInTheDocument();
    expect(within(editor).getByRole('heading', { name: 'Seção Lado a Lado' })).toBeInTheDocument();
  });

  it('archives and restores lists and workspaces directly from the mobile navigation drawer', async () => {
    const ws1 = { _id: 'ws1', name: 'Principal', status: 'active' };
    let ws2 = { _id: 'ws2', name: 'Projeto Sazonal', status: 'active' };
    let nl1 = {
      _id: 'nl1',
      workspace_id: 'ws1',
      kind: 'note',
      name: 'Referências',
      status: 'active',
      position: 0
    };

    api.listWorkspaces.mockImplementation(async () => [ws1, ws2]);
    api.listLists.mockImplementation(async (kind, wsId) =>
      wsId === 'ws1' && kind === 'note' ? [nl1] : []
    );
    api.listRecords.mockResolvedValue([]);
    api.archiveList.mockImplementation(async () => {
      nl1 = { ...nl1, status: 'archived' };
      return nl1;
    });
    api.restoreList.mockImplementation(async () => {
      nl1 = { ...nl1, status: 'active' };
      return nl1;
    });
    api.archiveWorkspace.mockImplementation(async () => {
      ws2 = { ...ws2, status: 'archived' };
      return ws2;
    });
    api.restoreWorkspace.mockImplementation(async () => {
      ws2 = { ...ws2, status: 'active' };
      return ws2;
    });

    render(<App />);
    await screen.findByTestId('mobile-topbar');
    await waitFor(() => {
      expect(api.listRecords).toHaveBeenCalledWith({ workspace_id: 'ws1', type: 'note' });
    });

    // Open mobile drawer -> archive list "Referências", reveal archived lists, and restore it
    fireEvent.click(screen.getByRole('button', { name: 'Abrir menu de navegação' }));
    const drawer = await screen.findByRole('complementary', { name: 'Navegação' });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Ações da lista Referências' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Arquivar' }));

    await waitFor(() => {
      expect(api.archiveList).toHaveBeenCalledWith('note', 'nl1');
    });
    fireEvent.click(await within(drawer).findByRole('button', { name: /1 lista arquivada/i }));
    fireEvent.click(within(drawer).getByRole('button', { name: 'Ações da lista Referências' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Restaurar' }));

    await waitFor(() => {
      expect(api.restoreList).toHaveBeenCalledWith('note', 'nl1');
    });

    // Archive and restore non-last workspace "Projeto Sazonal" inside mobile drawer switcher
    fireEvent.click(within(drawer).getByRole('button', { name: /Trocar workspace/i }));
    fireEvent.click(
      within(drawer).getByRole('button', { name: 'Ações do workspace Projeto Sazonal' })
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Arquivar' }));
    await waitFor(() => {
      expect(api.archiveWorkspace).toHaveBeenCalledWith('ws2');
    });

    fireEvent.click(within(drawer).getByLabelText(/Mostrar workspaces arquivados/i));
    fireEvent.click(
      await within(drawer).findByRole('button', { name: 'Ações do workspace Projeto Sazonal' })
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Restaurar' }));
    await waitFor(() => {
      expect(api.restoreWorkspace).toHaveBeenCalledWith('ws2');
    });
  });
});
