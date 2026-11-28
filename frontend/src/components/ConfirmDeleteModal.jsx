import React, { useEffect, useState } from 'react';
import { Icon } from './Icon.jsx';

export function ConfirmDeleteModal({
  modal,
  workspaces,
  allListsOfKind,
  onClose,
  onConfirm,
  onArchiveInstead
}) {
  const [confirmed, setConfirmed] = useState(false);
  const [transferWorkspaceId, setTransferWorkspaceId] = useState('');
  const [preserveListId, setPreserveListId] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setConfirmed(false);
    setTransferWorkspaceId('');
    setPreserveListId('');
    setSubmitting(false);
  }, [modal?.entityType, modal?.target?._id]);

  useEffect(() => {
    if (!modal) return undefined;
    function handleKeyDown(e) {
      if (e.key === 'Escape' && !submitting) {
        e.stopPropagation();
        onClose?.();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [modal, submitting, onClose]);

  if (!modal) return null;

  const { entityType, target, impact } = modal;

  const activeOtherWorkspaces = (workspaces || []).filter(
    (w) => w.status === 'active' && w._id !== target._id
  );
  const activeOtherLists = (allListsOfKind || []).filter(
    (l) => l.status === 'active' && l._id !== target._id
  );

  const blocked =
    (entityType === 'workspace' && (impact?.is_last_active || impact?.has_pending_operations)) ||
    (entityType === 'list' && impact?.has_pending_operations);

  async function handleSubmit() {
    if (blocked || !confirmed || submitting) return;
    setSubmitting(true);
    try {
      const payload = { confirm: true };
      if (entityType === 'workspace' && transferWorkspaceId) {
        payload.transfer_to_workspace_id = transferWorkspaceId;
      }
      if (entityType === 'list' && preserveListId) {
        if (preserveListId === '__detach__') {
          payload.detach_items = true;
        } else {
          payload.preserve_to_list_id = preserveListId;
        }
      }
      await onConfirm(payload);
    } finally {
      setSubmitting(false);
    }
  }

  const canPreserveListItems =
    entityType === 'list' &&
    !blocked &&
    impact?.affected_items_count > 0 &&
    (modal.kind === 'note' || activeOtherLists.length > 0);

  const canOfferArchiveRecord =
    entityType === 'record' && target?.status !== 'archived' && typeof onArchiveInstead === 'function';

  return (
    <div
      className="modal-backdrop confirm-modal-backdrop"
      data-modal="confirm-delete"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose?.();
      }}
    >
      <div
        className="modal confirm-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-delete-modal-title"
        data-entity-type={entityType}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div className="modal-header-title-group">
            <span className="modal-danger-badge" aria-hidden="true">
              <Icon name="trash" size={16} />
            </span>
            <div>
              <h3 id="confirm-delete-modal-title" className="modal-title">
                Confirmar exclusão permanente
              </h3>
              <div className="modal-subtitle">
                {entityType === 'workspace'
                  ? 'Remoção definitiva de Workspace'
                  : entityType === 'list'
                    ? `Remoção definitiva de lista de ${modal.kind === 'task' ? 'tarefas' : 'notas'}`
                    : `Remoção definitiva de ${target.type === 'task' ? 'tarefa' : 'nota'} e arquivo .md`}
              </div>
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
          {entityType === 'workspace' && (
            <>
              <div className="banner danger">
                <Icon name="alert" size={16} />
                <span>
                  Você está prestes a excluir permanentemente o Workspace{' '}
                  <strong>{target.name}</strong>.
                </span>
              </div>

              {impact && (
                <div className="action-box">
                  <div className="action-box-head">
                    <strong>Conteúdos afetados neste Workspace</strong>
                    <span className="muted">Total de registros: {impact.affected.total_records ?? 0}</span>
                  </div>
                  <ul className="impact-grid">
                    <li>
                      <span className="impact-count">{impact.affected.note_lists}</span>
                      <span className="impact-label">Listas de notas</span>
                    </li>
                    <li>
                      <span className="impact-count">{impact.affected.task_lists}</span>
                      <span className="impact-label">Listas de tarefas</span>
                    </li>
                    <li>
                      <span className="impact-count">{impact.affected.notes}</span>
                      <span className="impact-label">Notas</span>
                    </li>
                    <li>
                      <span className="impact-count">{impact.affected.tasks}</span>
                      <span className="impact-label">Tarefas</span>
                    </li>
                  </ul>
                  {impact.affected.archived_records > 0 && (
                    <div className="muted">
                      Inclui {impact.affected.archived_records}{' '}
                      {impact.affected.archived_records === 1 ? 'registro arquivado' : 'registros arquivados'}.
                    </div>
                  )}
                </div>
              )}

              {impact?.is_last_active && (
                <div className="banner warning">
                  <Icon name="info" size={16} />
                  <span>
                    Exclusão bloqueada: o sistema deve manter pelo menos um Workspace ativo.
                  </span>
                </div>
              )}

              {impact?.has_pending_operations && (
                <div className="banner warning">
                  <Icon name="alert" size={16} />
                  <span>
                    Exclusão bloqueada: existem operações críticas pendentes para este Workspace.
                  </span>
                </div>
              )}

              {!blocked &&
                (impact?.affected?.total_records > 0 ||
                  impact?.affected?.note_lists > 0 ||
                  impact?.affected?.task_lists > 0) &&
                activeOtherWorkspaces.length > 0 && (
                  <div className="action-box">
                    <label className="field">
                      <span className="field-label">
                        Opcional — preservar conteúdos transferindo para outro Workspace:
                      </span>
                      <select
                        value={transferWorkspaceId}
                        onChange={(e) => setTransferWorkspaceId(e.target.value)}
                      >
                        <option value="">Não transferir (excluir tudo permanentemente)</option>
                        {activeOtherWorkspaces.map((w) => (
                          <option key={w._id} value={w._id}>
                            Transferir listas e itens para &quot;{w.name}&quot;
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}
            </>
          )}

          {entityType === 'list' && (
            <>
              <div className="banner danger">
                <Icon name="alert" size={16} />
                <span>
                  Você está prestes a excluir permanentemente a lista{' '}
                  <strong>{target.name}</strong>.
                </span>
              </div>

              {impact && (
                <div className="action-box">
                  <div className="action-box-head">
                    <strong>Itens vinculados à lista</strong>
                    <span className="pill">{impact.affected_items_count}</span>
                  </div>
                  <div className="muted">
                    {impact.affected_items_count === 0
                      ? 'Esta lista não possui registros vinculados.'
                      : 'Sem preservação, todos os itens vinculados e seus arquivos Markdown serão removidos.'}
                  </div>
                </div>
              )}

              {impact?.has_pending_operations && (
                <div className="banner warning">
                  <Icon name="alert" size={16} />
                  <span>
                    Exclusão bloqueada: existe uma operação pendente envolvendo um item desta lista.
                  </span>
                </div>
              )}

              {canPreserveListItems && (
                <div className="action-box">
                  <label className="field">
                    <span className="field-label">
                      Opcional — preservar itens antes de excluir a lista:
                    </span>
                    <select
                      value={preserveListId}
                      onChange={(e) => setPreserveListId(e.target.value)}
                    >
                      <option value="">Não preservar (excluir itens e arquivos .md)</option>
                      {modal.kind === 'note' && (
                        <option value="__detach__">
                          Manter notas no Workspace (sem lista)
                        </option>
                      )}
                      {activeOtherLists.map((l) => (
                        <option key={l._id} value={l._id}>
                          Mover todos os itens para &quot;{l.name}&quot;
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
            </>
          )}

          {entityType === 'record' && (
            <>
              <div className="banner danger">
                <Icon name="alert" size={16} />
                <span>
                  Você está prestes a excluir permanentemente{' '}
                  <strong>{target.title}</strong> e seu arquivo Markdown associado. Para preservar o
                  conteúdo sem mantê-lo no fluxo ativo, prefira <strong>Arquivar</strong>.
                </span>
              </div>
              {target.content_file?.storage_key && (
                <div className="action-box compact-box">
                  <span className="muted">
                    Arquivo que será removido primeiro no disco:{' '}
                    <code>{target.content_file.storage_key}</code>
                  </span>
                </div>
              )}
            </>
          )}

          {!blocked && (
            <label className="confirm-check-row">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              <span>Confirmo que compreendo que esta exclusão é permanente e irreversível.</span>
            </label>
          )}
        </div>

        <div className="modal-footer">
          {canOfferArchiveRecord && (
            <button
              type="button"
              className="ghost-btn modal-footer-left"
              disabled={submitting}
              onClick={() => onArchiveInstead(target._id)}
            >
              <Icon name="archive" size={15} /> Arquivar em vez disso
            </button>
          )}
          <button type="button" disabled={submitting} onClick={onClose}>
            Cancelar
          </button>
          <button
            type="button"
            className="danger"
            disabled={blocked || !confirmed || submitting}
            onClick={handleSubmit}
          >
            {submitting ? 'Excluindo…' : 'Excluir permanentemente'}
          </button>
        </div>
      </div>
    </div>
  );
}
