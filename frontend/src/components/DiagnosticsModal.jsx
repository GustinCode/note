import React, { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { formatDateTime } from '../utils/format.js';
import { Icon } from './Icon.jsx';

const OP_STATUS_META = {
  completed: { label: 'Concluída', badgeClass: 'completed' },
  failed: { label: 'Falhou', badgeClass: 'danger' },
  pending: { label: 'Pendente', badgeClass: 'archived' },
  processing: { label: 'Processando', badgeClass: 'info' }
};

const OP_TYPE_LABEL = {
  create: 'Criação',
  update: 'Atualização',
  delete: 'Exclusão',
  move: 'Movimentação'
};

export function DiagnosticsModal({ open, onClose, onNotify, onRefreshParent }) {
  const [report, setReport] = useState(null);
  const [operations, setOperations] = useState([]);
  const [loading, setLoading] = useState(false);
  const [recovering, setRecovering] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const [diag, ops] = await Promise.all([api.getDiagnostics(), api.listOperations()]);
      setReport(diag);
      setOperations(ops);
    } catch (err) {
      onNotify(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (open) load();
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    function handleKeyDown(e) {
      if (e.key === 'Escape' && !recovering) {
        e.stopPropagation();
        onClose?.();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, recovering, onClose]);

  if (!open) return null;

  async function handleRunRecovery() {
    setRecovering(true);
    try {
      const res = await api.runRecovery();
      onNotify(`Recuperação executada (${res.processed} operações processadas).`, 'success');
      await load();
      onRefreshParent?.();
    } catch (err) {
      onNotify(err.message, 'error');
    } finally {
      setRecovering(false);
    }
  }

  async function handleRetryOp(id) {
    try {
      await api.retryOperation(id);
      onNotify('Reprocessamento da operação disparado.', 'success');
      await load();
      onRefreshParent?.();
    } catch (err) {
      onNotify(err.message, 'error');
    }
  }

  const metrics = report
    ? [
        ['Arquivos órfãos', report.counts?.orphan_files ?? 0],
        ['Registros sem arquivo', report.counts?.missing_files ?? 0],
        ['Temporários abandonados', report.counts?.abandoned_temp_files ?? 0],
        ['Operações paradas/falhas', report.counts?.stale_or_failed_operations ?? 0],
        ['Exclusões pendentes', report.counts?.pending_deletion_records ?? 0]
      ]
    : [];

  return (
    <div
      className="modal-backdrop"
      data-modal="diagnostics"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !recovering) onClose?.();
      }}
    >
      <div
        className="modal diagnostics-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="diagnostics-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div className="modal-header-title-group">
            <span
              className={`type-pill ${report?.healthy === false ? 'warning-pill' : ''}`.trim()}
              aria-hidden="true"
            >
              <Icon name={report?.healthy === false ? 'alert' : 'shieldCheck'} size={15} />
            </span>
            <div>
              <h3 id="diagnostics-modal-title" className="modal-title">
                Diagnóstico de Consistência &amp; Recuperação
              </h3>
              <div className="modal-subtitle">
                Integridade entre metadados MongoDB e arquivos Markdown
              </div>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Fechar"
            disabled={recovering}
            onClick={onClose}
          >
            <Icon name="x" size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div className="diag-toolbar">
            <span className="muted">
              O diagnóstico apenas inspeciona e reporta inconsistências; nunca exclui dados
              recuperáveis automaticamente.
            </span>
            <div className="action-row">
              <button type="button" onClick={load} disabled={loading || recovering}>
                {loading ? 'Verificando…' : 'Atualizar'}
              </button>
              <button
                type="button"
                className="primary"
                disabled={recovering}
                onClick={handleRunRecovery}
              >
                {recovering ? 'Recuperando…' : 'Executar recuperação agora'}
              </button>
            </div>
          </div>

          {report && (
            <>
              <div className={`banner ${report.healthy ? 'success' : 'warning'}`}>
                <Icon name={report.healthy ? 'shieldCheck' : 'alert'} size={17} />
                <div>
                  <strong>
                    Status geral:{' '}
                    {report.healthy ? 'Íntegro (sem divergências)' : 'Atenção necessária'}
                  </strong>
                </div>
              </div>

              <div className="diag-metrics-grid" role="list" aria-label="Indicadores de consistência">
                {metrics.map(([label, value]) => (
                  <div
                    key={label}
                    role="listitem"
                    className={`diag-metric-card ${value > 0 ? 'has-issue' : ''}`.trim()}
                  >
                    <span className="diag-metric-value">{value}</span>
                    <span className="diag-metric-label">{label}</span>
                  </div>
                ))}
              </div>
            </>
          )}

          {report && !report.healthy && (
            <div className="action-box">
              {report.orphan_files?.length > 0 && (
                <div className="diag-detail-item">
                  <strong>Arquivos órfãos sem documento no banco:</strong>{' '}
                  <code>{report.orphan_files.join(', ')}</code>
                </div>
              )}
              {report.missing_files?.length > 0 && (
                <div className="diag-detail-item">
                  <strong>Registros com arquivo Markdown ausente:</strong>{' '}
                  {report.missing_files.map((m) => `${m.title} (${m.storage_key})`).join(', ')}
                </div>
              )}
              {report.abandoned_temp_files?.length > 0 && (
                <div className="diag-detail-item">
                  <strong>Arquivos temporários abandonados:</strong>{' '}
                  <code>{report.abandoned_temp_files.join(', ')}</code>
                </div>
              )}
            </div>
          )}

          <div className="diag-ops-section">
            <div className="diag-ops-header">
              <strong>Histórico recente de operações duráveis (file_operations)</strong>
              {operations.length > 0 && (
                <span className="muted">Últimas {Math.min(operations.length, 20)} operações</span>
              )}
            </div>

            {operations.length === 0 ? (
              <div className="diag-empty-ops muted">Nenhuma operação registrada ainda.</div>
            ) : (
              <div className="table-scroll">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Tipo</th>
                      <th>Status</th>
                      <th>Tentativas</th>
                      <th>Atualizado</th>
                      <th>Último erro</th>
                      <th>Ação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {operations.slice(0, 20).map((op) => {
                      const statusMeta = OP_STATUS_META[op.status] || {
                        label: op.status,
                        badgeClass: 'archived'
                      };
                      return (
                        <tr key={op._id}>
                          <td data-label="Tipo">
                            <span className="op-type-cell">
                              <span>{OP_TYPE_LABEL[op.type] || op.type}</span>
                              <code>{op.type}</code>
                            </span>
                          </td>
                          <td data-label="Status">
                            <span className={`badge ${statusMeta.badgeClass}`}>
                              {statusMeta.label}
                            </span>
                          </td>
                          <td data-label="Tentativas" className="tabular-nums">
                            {op.attempts}/{op.max_attempts}
                          </td>
                          <td data-label="Atualizado" className="muted tabular-nums">
                            {formatDateTime(op.updated_at || op.created_at) || '—'}
                          </td>
                          <td data-label="Último erro" className="diag-error-cell">
                            {op.last_error || '—'}
                          </td>
                          <td data-label="Ação">
                            {(op.status === 'failed' || op.status === 'pending') && (
                              <button
                                type="button"
                                className="small"
                                onClick={() => handleRetryOp(op._id)}
                              >
                                <Icon name="restore" size={12} /> Retentar
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" onClick={onClose}>
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}
