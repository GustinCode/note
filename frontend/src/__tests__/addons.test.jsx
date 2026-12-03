import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
      retryOperation: vi.fn(),
      listModules: vi.fn(),
      getModule: vi.fn(),
      updateModuleStatus: vi.fn(),
      previewMarkdownImport: vi.fn(),
      importMarkdownFile: vi.fn()
    }
  };
});

import { api } from '../api/client.js';

describe('Add-ons & Markdown Transcriber Modal Flows', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getDiagnostics.mockResolvedValue({ healthy: true, counts: {} });
    api.releaseLock.mockResolvedValue({ editing_lock: null });
  });

  afterEach(() => {
    cleanup();
  });

  it('opens Add-ons modal, uploads a .md file, renders live note & task preview, and imports into workspace', async () => {
    const ws1 = { _id: 'ws1', name: 'Workspace Inicial', status: 'active' };
    const nl1 = {
      _id: 'nl1',
      workspace_id: 'ws1',
      kind: 'note',
      name: 'Reuniões',
      status: 'active',
      position: 0
    };

    let currentTaskLists = [];
    let currentRecords = [];

    api.listWorkspaces.mockResolvedValue([ws1]);
    api.listLists.mockImplementation(async (kind) =>
      kind === 'note' ? [nl1] : [...currentTaskLists]
    );
    api.listRecords.mockImplementation(async () => [...currentRecords]);
    api.listModules.mockResolvedValue([
      {
        _id: 'mod1',
        slug: 'markdown-transcriber',
        name: 'Transcritor de Arquivo Markdown (.md)',
        description: 'Transcreve arquivos .md em notas e tarefas.',
        version: '1.0.0',
        status: 'enabled',
        stats: { imports_count: 2, notes_created: 2, tasks_created: 5, task_lists_created: 2 }
      }
    ]);

    const importedNote = {
      _id: 'note_imp_1',
      workspace_id: 'ws1',
      list_id: 'nl1',
      type: 'note',
      title: 'sprint-backlog',
      content: '- isso é uma nota',
      status: 'active',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    const importedTaskList = {
      _id: 'tl_imp_1',
      workspace_id: 'ws1',
      kind: 'task',
      name: 'sprint-backlog',
      status: 'active',
      position: 0
    };

    api.importMarkdownFile.mockImplementation(async (payload) => {
      expect(payload).toEqual({
        workspace_id: 'ws1',
        note_list_id: 'nl1',
        file_name: 'sprint-backlog.md',
        content: '- isso é uma nota\n[ ] reconhecer como atividade\n[x] item pronto'
      });
      currentTaskLists = [importedTaskList];
      currentRecords = [importedNote];
      return {
        module: 'markdown-transcriber',
        source_file_name: 'sprint-backlog.md',
        base_name: 'sprint-backlog',
        main_note: importedNote,
        task_list: importedTaskList,
        tasks: [
          { _id: 't1', type: 'task', title: 'reconhecer como atividade', status: 'active' },
          { _id: 't2', type: 'task', title: 'item pronto', status: 'completed' }
        ],
        summary: {
          recognized_notes_count: 1,
          note_created: true,
          task_list_created: true,
          tasks_created_count: 2,
          completed_tasks_count: 1
        }
      };
    });

    render(<App />);

    const importBtn = await screen.findByRole('button', { name: /^Importar \.md$/i });
    fireEvent.click(importBtn);

    const dialog = await screen.findByRole('dialog', {
      name: /Add-ons & Módulos — Importar Markdown/i
    });
    expect(within(dialog).getByText(/2 importações realizadas/i)).toBeInTheDocument();

    // Upload a .md file via the file input
    const fileInput = within(dialog).getByLabelText(/Selecionar arquivo Markdown/i);
    const mdFile = new File(
      ['- isso é uma nota\n[ ] reconhecer como atividade\n[x] item pronto'],
      'sprint-backlog.md',
      { type: 'text/markdown' }
    );
    fireEvent.change(fileInput, { target: { files: [mdFile] } });

    // Select target note list and verify live preview
    await waitFor(() => {
      expect(within(dialog).getByLabelText('Nome do arquivo .md')).toHaveValue(
        'sprint-backlog.md'
      );
    });
    fireEvent.change(within(dialog).getByLabelText('Lista da nota principal'), {
      target: { value: 'nl1' }
    });

    const notePreview = within(dialog).getByTestId('preview-main-note');
    expect(within(notePreview).getByText('sprint-backlog')).toBeInTheDocument();
    expect(within(notePreview).getByText(/- isso é uma nota/)).toBeInTheDocument();

    const taskPreview = within(dialog).getByTestId('preview-task-list');
    expect(within(taskPreview).getByText('2 atividades')).toBeInTheDocument();
    expect(within(taskPreview).getByText('reconhecer como atividade')).toBeInTheDocument();
    expect(within(taskPreview).getByText('item pronto')).toBeInTheDocument();

    // Submit import
    fireEvent.click(within(dialog).getByRole('button', { name: /Importar e transcrever \.md/i }));

    await waitFor(() => {
      expect(api.importMarkdownFile).toHaveBeenCalledTimes(1);
    });

    // Modal closes and new task list + main note appear in UI
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(await screen.findAllByText('sprint-backlog')).not.toHaveLength(0);
  });

  it('allows toggling the add-on module enabled/disabled from the Add-ons panel', async () => {
    const ws1 = { _id: 'ws1', name: 'Workspace Inicial', status: 'active' };
    api.listWorkspaces.mockResolvedValue([ws1]);
    api.listLists.mockResolvedValue([]);
    api.listRecords.mockResolvedValue([]);
    api.listModules.mockResolvedValue([
      {
        _id: 'mod1',
        slug: 'markdown-transcriber',
        name: 'Transcritor de Arquivo Markdown (.md)',
        description: 'Transcreve arquivos .md em notas e tarefas.',
        version: '1.0.0',
        status: 'enabled',
        stats: { imports_count: 0, notes_created: 0, tasks_created: 0, task_lists_created: 0 }
      }
    ]);
    api.updateModuleStatus.mockImplementation(async (_slug, status) => ({
      _id: 'mod1',
      slug: 'markdown-transcriber',
      name: 'Transcritor de Arquivo Markdown (.md)',
      description: 'Transcreve arquivos .md em notas e tarefas.',
      version: '1.0.0',
      status,
      stats: { imports_count: 0, notes_created: 0, tasks_created: 0, task_lists_created: 0 }
    }));

    render(<App />);

    const sidebarAddonBtn = await screen.findByRole('button', {
      name: /Add-ons · Importar \.md/i
    });
    fireEvent.click(sidebarAddonBtn);

    const dialog = await screen.findByRole('dialog', {
      name: /Add-ons & Módulos — Importar Markdown/i
    });
    const disableBtn = await within(dialog).findByRole('button', { name: 'Desativar módulo' });
    fireEvent.click(disableBtn);

    await waitFor(() => {
      expect(api.updateModuleStatus).toHaveBeenCalledWith('markdown-transcriber', 'disabled');
    });
    expect(within(dialog).getByText(/Este módulo está desativado/i)).toBeInTheDocument();
    expect(
      within(dialog).queryByLabelText('Conteúdo Markdown para transcrição')
    ).not.toBeInTheDocument();

    const enableBtn = within(dialog).getByRole('button', { name: 'Ativar módulo' });
    fireEvent.click(enableBtn);

    await waitFor(() => {
      expect(api.updateModuleStatus).toHaveBeenCalledWith('markdown-transcriber', 'enabled');
    });
    expect(
      await within(dialog).findByLabelText('Conteúdo Markdown para transcrição')
    ).toBeInTheDocument();
  });
});
