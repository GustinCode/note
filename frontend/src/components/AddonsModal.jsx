import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client.js';
import { formatDateTime, pluralize } from '../utils/format.js';
import { buildLocalMarkdownPreview } from '../utils/markdownTranscriberPreview.js';
import { Icon } from './Icon.jsx';

const MODULE_SLUG = 'markdown-transcriber';

const FALLBACK_MODULE = {
  slug: MODULE_SLUG,
  name: 'Transcritor de Arquivo Markdown (.md)',
  description:
    'Transforma arquivos .md em uma nota consolidada com o nome do arquivo e, quando houver atividades, cria uma Lista de Tarefas com o mesmo nome, cria a nota de cada atividade e a converte em tarefa.',
  version: '1.0.0',
  status: 'enabled',
  stats: {
    imports_count: 0,
    notes_created: 0,
    tasks_created: 0,
    task_lists_created: 0
  },
  last_run_at: null
};

const EXAMPLE_MARKDOWN = `# Planejamento da Sprint

- Alinhar requisitos com o time
- Documentar regras do módulo de importação
[ ] Criar parser de arquivos .md
[ ] Validar conversão de nota para atividade
[x] Configurar estrutura inicial do projeto`;

function readFileTextCompat(file) {
  if (file && typeof file.text === 'function') {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo selecionado.'));
    reader.readAsText(file, 'utf-8');
  });
}

export function AddonsModal({
  open,
  workspace,
  noteLists = [],
  defaultNoteListId = '',
  onClose,
  onImport,
  onNotify,
  onRestoreWorkspace
}) {
  const [moduleInfo, setModuleInfo] = useState(FALLBACK_MODULE);
  const [loadingModule, setLoadingModule] = useState(false);
  const [togglingStatus, setTogglingStatus] = useState(false);

  const [fileName, setFileName] = useState('');
  const [content, setContent] = useState('');
  const [noteListId, setNoteListId] = useState(defaultNoteListId || '');
  const [dragActive, setDragActive] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const fileInputRef = useRef(null);

  const loadModuleInfo = async () => {
    if (typeof api.listModules !== 'function') return;
    setLoadingModule(true);
    try {
      const list = await api.listModules();
      if (Array.isArray(list)) {
        const found = list.find((m) => m.slug === MODULE_SLUG);
        if (found) {
          setModuleInfo(found);
        }
      }
    } catch (err) {
      onNotify?.(err.message || 'Erro ao carregar módulos.', 'error');
    } finally {
      setLoadingModule(false);
    }
  };

  useEffect(() => {
    if (open) {
      setFileName('');
      setContent('');
      setNoteListId(defaultNoteListId || '');
      setDragActive(false);
      setSubmitting(false);
      loadModuleInfo();
    }
  }, [open, defaultNoteListId]);

  useEffect(() => {
    if (!open) return undefined;
    function handleKeyDown(e) {
      if (e.key === 'Escape' && !submitting && !togglingStatus) {
        e.stopPropagation();
        onClose?.();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, submitting, togglingStatus, onClose]);

  const hasInput = content.trim().length > 0;
  const preview = useMemo(
    () => buildLocalMarkdownPreview(content, fileName || 'nota.md'),
    [content, fileName]
  );

  if (!open) return null;

  const isEnabled = moduleInfo.status === 'enabled';
  const isWorkspaceArchived = !workspace || workspace.status === 'archived';
  const activeNoteLists = noteLists.filter((nl) => nl.status === 'active');
  const hasRecognizedOutput =
    hasInput && (preview.will_create_note || preview.activities_count > 0);
  const canSubmit =
    isEnabled &&
    !isWorkspaceArchived &&
    Boolean(fileName.trim()) &&
    hasRecognizedOutput &&
    !submitting;

  async function handleToggleModuleStatus() {
    if (typeof api.updateModuleStatus !== 'function' || togglingStatus) return;
    const nextStatus = isEnabled ? 'disabled' : 'enabled';
    setTogglingStatus(true);
    try {
      const updated = await api.updateModuleStatus(MODULE_SLUG, nextStatus);
      if (updated) {
        setModuleInfo(updated);
      } else {
        setModuleInfo((prev) => ({ ...prev, status: nextStatus }));
      }
      onNotify?.(
        nextStatus === 'enabled'
          ? 'Módulo Transcritor Markdown ativado.'
          : 'Módulo Transcritor Markdown desativado.',
        'success'
      );
    } catch (err) {
      onNotify?.(err.message || 'Não foi possível alterar o status do módulo.', 'error');
    } finally {
      setTogglingStatus(false);
    }
  }

  async function handleFileChosen(file) {
    if (!file) return;
    try {
      const text = await readFileTextCompat(file);
      setFileName(file.name || 'nota.md');
      setContent(text);
    } catch (err) {
      onNotify?.(err.message || 'Falha ao ler arquivo Markdown.', 'error');
    }
  }

  function handleLoadExample() {
    if (!fileName.trim()) {
      setFileName('planejamento-sprint.md');
    }
    setContent(EXAMPLE_MARKDOWN);
  }

  async function handleSubmit(e) {
    e?.preventDefault();
    if (!canSubmit || !workspace) return;
    setSubmitting(true);
    try {
      const ok = await onImport({
        workspace_id: workspace._id,
        note_list_id: noteListId || null,
        file_name: fileName.trim(),
        content
      });
      if (ok) {
        onClose?.();
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      data-modal="addons"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting && !togglingStatus) onClose?.();
      }}
    >
      <div
        className="modal addons-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="addons-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div className="modal-header-title-group">
            <span className="type-pill note" aria-hidden="true">
              <Icon name="puzzle" size={15} />
            </span>
            <div>
              <h3 id="addons-modal-title" className="modal-title">
                Add-ons &amp; Módulos — Importar Markdown (.md)
              </h3>
              <div className="modal-subtitle">
                {workspace
                  ? `Workspace: ${workspace.name}`
                  : 'Selecione um Workspace ativo para importar'}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Fechar"
            disabled={submitting || togglingStatus}
            onClick={onClose}
          >
            <Icon name="x" size={16} />
          </button>
        </div>

        <form
          className="addons-form"
          onSubmit={handleSubmit}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              handleSubmit(e);
            }
          }}
        >
          <div className="modal-body">
            <section className="addon-module-card" aria-label="Módulo Transcritor Markdown">
              <div className="addon-module-top">
                <div className="addon-module-info">
                  <div className="addon-module-title-row">
                    <strong>{moduleInfo.name}</strong>
                    <span className="addon-version">v{moduleInfo.version || '1.0.0'}</span>
                    <span className={`pill ${isEnabled ? 'completed' : 'archived'}`}>
                      {isEnabled ? 'Ativo' : 'Desativado'}
                    </span>
                  </div>
                  <p className="addon-module-desc">{moduleInfo.description}</p>
                  <div className="addon-module-stats tabular-nums">
                    <span>
                      {pluralize(
                        moduleInfo.stats?.imports_count ?? 0,
                        'importação realizada',
                        'importações realizadas'
                      )}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {pluralize(
                        moduleInfo.stats?.notes_created ?? 0,
                        'nota gerada',
                        'notas geradas'
                      )}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {pluralize(
                        moduleInfo.stats?.tasks_created ?? 0,
                        'tarefa convertida',
                        'tarefas convertidas'
                      )}
                    </span>
                    {moduleInfo.last_run_at && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Último uso: {formatDateTime(moduleInfo.last_run_at)}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="addon-module-actions">
                  <button
                    type="button"
                    className="small"
                    disabled={loadingModule || togglingStatus || submitting}
                    onClick={handleToggleModuleStatus}
                  >
                    {togglingStatus
                      ? 'Atualizando…'
                      : isEnabled
                        ? 'Desativar módulo'
                        : 'Ativar módulo'}
                  </button>
                </div>
              </div>

              <div className="addon-syntax-rules" aria-label="Regras de reconhecimento">
                <div className="addon-rule-chip">
                  <span className="addon-rule-label">Nota:</span>
                  <code>- isso é uma nota</code>
                  <span className="muted">→ entra na nota do arquivo .md</span>
                </div>
                <div className="addon-rule-chip">
                  <span className="addon-rule-label">Atividade:</span>
                  <code>[ ] reconhecer como atividade</code>
                  <span className="muted">
                    → cria Lista de Tarefas, nota e converte em tarefa
                  </span>
                </div>
              </div>
            </section>

            {isWorkspaceArchived && workspace && (
              <div className="banner warning banner-actions">
                <span className="banner-text">
                  <Icon name="archive" size={15} />
                  <span>
                    Workspace arquivado (somente leitura): restaure o Workspace antes de importar
                    arquivos Markdown.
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

            {!isEnabled && (
              <div className="banner warning">
                <Icon name="info" size={16} />
                <span>
                  Este módulo está desativado. Clique em <strong>Ativar módulo</strong> acima para
                  habilitar a transcrição e importação de arquivos <code>.md</code>.
                </span>
              </div>
            )}

            {isEnabled && !isWorkspaceArchived && (
              <>
                <div
                  className={`addon-dropzone ${dragActive ? 'is-dragging' : ''}`.trim()}
                  onDragEnter={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setDragActive(true);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setDragActive(true);
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setDragActive(false);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setDragActive(false);
                    const droppedFile = e.dataTransfer?.files?.[0];
                    if (droppedFile) handleFileChosen(droppedFile);
                  }}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".md,.markdown,text/markdown,text/plain"
                    className="sr-only-input"
                    aria-label="Selecionar arquivo Markdown (.md)"
                    onChange={(e) => {
                      const picked = e.target.files?.[0];
                      if (picked) handleFileChosen(picked);
                      e.target.value = '';
                    }}
                  />
                  <div className="addon-dropzone-copy">
                    <span className="addon-dropzone-icon" aria-hidden="true">
                      <Icon name="upload" size={20} />
                    </span>
                    <div>
                      <strong>
                        {fileName
                          ? `Arquivo carregado: ${fileName}`
                          : 'Selecione ou arraste um arquivo .md aqui'}
                      </strong>
                      <div className="muted">
                        O nome do arquivo define o título da nota principal e o nome da Lista de
                        Tarefas.
                      </div>
                    </div>
                  </div>
                  <div className="addon-dropzone-buttons">
                    <button
                      type="button"
                      className="small"
                      disabled={submitting}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Icon name="upload" size={14} /> Escolher arquivo .md
                    </button>
                    <button
                      type="button"
                      className="ghost-btn small"
                      disabled={submitting}
                      onClick={handleLoadExample}
                    >
                      Preencher exemplo
                    </button>
                  </div>
                </div>

                <div className="addon-fields-grid">
                  <label className="field">
                    <span className="field-label">Nome do arquivo .md</span>
                    <input
                      type="text"
                      placeholder="ex.: reuniao-projeto.md"
                      aria-label="Nome do arquivo .md"
                      value={fileName}
                      disabled={submitting}
                      onChange={(e) => setFileName(e.target.value)}
                    />
                  </label>

                  <label className="field">
                    <span className="field-label">
                      Lista da nota principal <span className="field-optional">(opcional)</span>
                    </span>
                    <select
                      aria-label="Lista da nota principal"
                      value={noteListId}
                      disabled={submitting}
                      onChange={(e) => setNoteListId(e.target.value)}
                    >
                      <option value="">Sem lista (direto no Workspace)</option>
                      {activeNoteLists.map((nl) => (
                        <option key={nl._id} value={nl._id}>
                          {nl.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="field">
                  <span className="field-label-row">
                    <span className="field-label">Conteúdo Markdown para transcrição</span>
                    <span className="field-microhint">
                      Suporta <code>- nota</code>, <code>[ ] atividade</code>,{' '}
                      <code>- [ ]</code> e <code>[x]</code>
                    </span>
                  </span>
                  <textarea
                    className="create-content-input addon-content-textarea"
                    rows={6}
                    placeholder={'- isso é uma nota\n[ ] reconhecer como atividade'}
                    aria-label="Conteúdo Markdown para transcrição"
                    value={content}
                    disabled={submitting}
                    onChange={(e) => setContent(e.target.value)}
                  />
                </label>

                {hasInput && (
                  <section
                    className="addon-preview-section"
                    aria-label="Pré-visualização da transcrição"
                  >
                    <div className="addon-preview-header">
                      <strong>Pré-visualização do resultado</strong>
                      <span className="muted">
                        Nome base identificado: <code>{preview.base_name}</code>
                      </span>
                    </div>

                    <div className="addon-preview-grid">
                      <div className="addon-preview-box" data-testid="preview-main-note">
                        <div className="addon-preview-box-head">
                          <span className="type-pill note">
                            <Icon name="note" size={12} /> Nota Principal
                          </span>
                          {preview.will_create_note ? (
                            <span className="pill completed">Será criada</span>
                          ) : (
                            <span className="pill archived">Sem notas</span>
                          )}
                        </div>

                        {preview.will_create_note ? (
                          <>
                            <div className="addon-preview-target">
                              Título: <strong>{preview.note_preview.title}</strong>
                              <span className="muted">
                                {' '}
                                ·{' '}
                                {pluralize(
                                  preview.note_preview.recognized_notes_count,
                                  'item "- " reconhecido',
                                  'itens "- " reconhecidos'
                                )}
                              </span>
                            </div>
                            <pre className="addon-preview-code">
                              {preview.note_preview.content}
                            </pre>
                          </>
                        ) : (
                          <p className="muted addon-preview-empty">
                            O arquivo contém apenas atividades; nenhuma nota vazia desnecessária
                            será criada.
                          </p>
                        )}
                      </div>

                      <div className="addon-preview-box" data-testid="preview-task-list">
                        <div className="addon-preview-box-head">
                          <span className="type-pill task">
                            <Icon name="checkSquare" size={12} /> Lista de Tarefas
                          </span>
                          {preview.will_create_task_list ? (
                            <span className="pill completed tabular-nums">
                              {pluralize(preview.activities_count, 'atividade', 'atividades')}
                            </span>
                          ) : (
                            <span className="pill archived">Nenhuma atividade</span>
                          )}
                        </div>

                        {preview.will_create_task_list ? (
                          <>
                            <div className="addon-preview-target">
                              Lista: <strong>{preview.task_list_name}</strong>
                              <span className="muted">
                                {' '}
                                ({preview.pending_activities_count} pendente
                                {preview.pending_activities_count === 1 ? '' : 's'}
                                {preview.completed_activities_count > 0
                                  ? `, ${preview.completed_activities_count} concluída${
                                      preview.completed_activities_count === 1 ? '' : 's'
                                    }`
                                  : ''}
                                )
                              </span>
                            </div>
                            <ul className="addon-activity-list">
                              {preview.activities.map((act, idx) => (
                                <li
                                  key={`${act.title}-${idx}`}
                                  className={`addon-activity-item ${
                                    act.completed ? 'is-completed' : ''
                                  }`.trim()}
                                >
                                  <span className="addon-activity-check" aria-hidden="true">
                                    {act.completed ? '[x]' : '[ ]'}
                                  </span>
                                  <span className="addon-activity-title">{act.title}</span>
                                  <span className="addon-flow-badge" title="Cria nota .md e converte em tarefa preservando o ID">
                                    Nota <Icon name="arrowRight" size={11} /> Tarefa
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </>
                        ) : (
                          <p className="muted addon-preview-empty">
                            Nenhum item <code>[ ]</code> encontrado — nenhuma Lista de Tarefas será
                            criada.
                          </p>
                        )}
                      </div>
                    </div>
                  </section>
                )}
              </>
            )}
          </div>

          <div className="modal-footer">
            {isEnabled && !isWorkspaceArchived && (
              <span className="kbd-hint">
                <kbd>Ctrl</kbd> + <kbd>Enter</kbd> para importar
              </span>
            )}
            <button type="button" disabled={submitting} onClick={onClose}>
              Cancelar
            </button>
            {isEnabled && !isWorkspaceArchived && (
              <button type="submit" className="primary" disabled={!canSubmit}>
                <Icon name="upload" size={15} />
                {submitting ? 'Transcrevendo…' : 'Importar e transcrever .md'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
