import React, { useEffect, useState } from 'react';
import { Icon } from './Icon.jsx';

export function CreateRecordModal({
  open,
  type,
  workspaceName,
  defaultListId,
  lockedListName,
  noteLists = [],
  onClose,
  onCreate
}) {
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [listId, setListId] = useState(defaultListId || '');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setTitle('');
      setContent('');
      setListId(defaultListId || '');
      setSubmitting(false);
    }
  }, [open, defaultListId]);

  useEffect(() => {
    if (!open) return undefined;
    function handleKey(e) {
      if (e.key === 'Escape' && !submitting) {
        e.stopPropagation();
        onClose();
      }
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, submitting, onClose]);

  if (!open) return null;

  const isTask = type === 'task';
  const activeNoteLists = noteLists.filter((l) => l.status === 'active');

  async function handleSubmit(e) {
    e?.preventDefault();
    if (!title.trim() || submitting) return;
    setSubmitting(true);
    try {
      const ok = await onCreate({ title: title.trim(), content, list_id: listId || null });
      if (ok) onClose();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      data-modal="create-record"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <form
        className="modal create-modal"
        role="dialog"
        aria-modal="true"
        aria-label={isTask ? 'Nova tarefa' : 'Nova nota'}
        data-record-type={isTask ? 'task' : 'note'}
        onSubmit={handleSubmit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) handleSubmit(e);
        }}
      >
        <div className="modal-header">
          <div className="modal-header-title-group">
            <span className={`type-pill ${isTask ? 'task' : 'note'}`} aria-hidden="true">
              <Icon name={isTask ? 'checkSquare' : 'note'} size={14} />
            </span>
            <div>
              <h3 className="modal-title">{isTask ? 'Nova tarefa' : 'Nova nota'}</h3>
              <div className="modal-subtitle">Workspace: {workspaceName}</div>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Fechar"
            disabled={submitting}
            onClick={onClose}
          >
            <Icon name="x" size={16} />
          </button>
        </div>

        <div className="modal-body">
          <input
            type="text"
            className="create-title-input"
            autoFocus
            placeholder={isTask ? 'O que precisa ser feito?' : 'Título da nota'}
            aria-label="Título"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />

          {isTask ? (
            <div className="field-hint">
              <Icon name="checkSquare" size={14} />
              <span>
                Lista de tarefas: <strong>{lockedListName}</strong>
              </span>
            </div>
          ) : (
            <label className="field">
              <span className="field-label">
                Lista <span className="field-optional">(opcional)</span>
              </span>
              <select
                aria-label="Lista opcional"
                value={listId}
                onChange={(e) => setListId(e.target.value)}
              >
                <option value="">Sem lista (direto no Workspace)</option>
                {activeNoteLists.map((nl) => (
                  <option key={nl._id} value={nl._id}>
                    {nl.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="field">
            <span className="field-label-row">
              <span className="field-label">
                Conteúdo <span className="field-optional">(Markdown, opcional)</span>
              </span>
              <span className="field-microhint">Arquivo .md individual</span>
            </span>
            <textarea
              className="create-content-input"
              rows={6}
              placeholder="Comece a escrever… suporte a # títulos, **negrito**, listas e blocos de código."
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
          </label>
        </div>

        <div className="modal-footer">
          <span className="kbd-hint">
            <kbd>Ctrl</kbd> + <kbd>Enter</kbd> para criar
          </span>
          <button type="button" disabled={submitting} onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="primary" disabled={!title.trim() || submitting}>
            {submitting ? 'Criando…' : isTask ? 'Criar tarefa' : 'Criar nota'}
          </button>
        </div>
      </form>
    </div>
  );
}
