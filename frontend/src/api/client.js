const API_BASE = import.meta.env.VITE_API_BASE || '/api';

const SESSION_STORAGE_KEY = 'note_mvp_tab_session_id';

export function getTabSessionId() {
  let id = sessionStorage.getItem(SESSION_STORAGE_KEY);
  if (!id) {
    id =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? `tab-${crypto.randomUUID().slice(0, 8)}`
        : `tab-${Math.random().toString(36).slice(2, 10)}`;
    sessionStorage.setItem(SESSION_STORAGE_KEY, id);
  }
  return id;
}

export function generateIdempotencyKey() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const ERROR_MESSAGES_PT = {
  VALIDATION_ERROR: 'Dados inválidos. Verifique os campos informados.',
  INVALID_ID: 'Identificador inválido.',
  FORBIDDEN_FIELD: 'Campo de armazenamento não permitido na requisição.',
  INVALID_STORAGE_PATH: 'Caminho de arquivo inválido ou não autorizado.',
  NOT_FOUND: 'Recurso não encontrado.',
  USER_NOT_FOUND: 'Identidade de usuário proprietário não encontrada.',
  WORKSPACE_NOT_FOUND: 'Workspace não encontrado.',
  LIST_NOT_FOUND: 'Lista não encontrada.',
  RECORD_NOT_FOUND: 'Registro não encontrado.',
  MODULE_NOT_FOUND: 'Módulo ou add-on não encontrado.',
  MODULE_DISABLED: 'Este módulo está desativado. Ative-o no painel de Add-ons para utilizá-lo.',
  INVALID_STATE_FOR_TYPE: 'Estado incompatível com o tipo do registro (notas não podem ser concluídas).',
  INVALID_STATE_TRANSITION: 'Operação não permitida no estado atual do item.',
  WORKSPACE_ARCHIVED: 'Workspace arquivado não aceita novas listas ou registros.',
  LIST_ARCHIVED: 'Lista arquivada não aceita novos registros.',
  LIST_COMPLETED: 'Lista de tarefas concluída precisa ser reaberta antes de receber novas tarefas.',
  LIST_TYPE_MISMATCH: 'A lista selecionada é incompatível com o tipo do registro.',
  WORKSPACE_MISMATCH: 'A lista selecionada pertence a outro Workspace.',
  LAST_ACTIVE_WORKSPACE: 'Não é permitido arquivar ou excluir o último Workspace ativo.',
  CONFIRMATION_REQUIRED: 'Esta exclusão permanente exige confirmação explícita.',
  EDITING_LOCK_CONFLICT: 'Este conteúdo está sendo editado em outra sessão/aba no momento.',
  SESSION_ID_REQUIRED: 'Identificador de sessão obrigatório para controle de edição.',
  RECORD_PENDING_DELETION: 'Este registro está em exclusão pendente de recuperação e não pode ser editado.',
  PENDING_OPERATION_CONFLICT: 'Existe uma operação crítica pendente envolvendo este item. Aguarde a recuperação.',
  IDEMPOTENCY_IN_PROGRESS: 'Esta operação já está em processamento.',
  FILE_WRITE_FAILED: 'Falha ao gravar o arquivo Markdown. O registro não foi confirmado.',
  FILE_READ_FAILED: 'Não foi possível ler o arquivo Markdown associado.',
  FILE_DELETE_FAILED: 'Falha ao excluir o arquivo Markdown. O registro foi mantido e a recuperação foi agendada.',
  DB_OPERATION_FAILED: 'Falha temporária no banco de dados. A operação foi revertida com segurança.',
  OPERATION_PENDING_RECOVERY: 'Operação ainda não concluída: pendente de recuperação automática.',
  DELETE_PENDING_RECOVERY: 'Arquivo removido, mas a exclusão no banco está pendente de recuperação automática.',
  NETWORK_ERROR: 'Não foi possível conectar ao servidor backend.',
  INTERNAL_ERROR: 'Erro interno inesperado no servidor.'
};

export class ApiError extends Error {
  constructor({ code, message, status, pending = false, operationId = null, details = null }) {
    super(ERROR_MESSAGES_PT[code] || message || 'Erro ao comunicar com o backend.');
    this.name = 'ApiError';
    this.code = code || 'INTERNAL_ERROR';
    this.rawMessage = message;
    this.status = status;
    this.pending = pending;
    this.operationId = operationId;
    this.details = details;
  }
}

async function request(path, { method = 'GET', body, idempotencyKey } = {}) {
  const headers = {
    'X-Session-Id': getTabSessionId()
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (idempotencyKey) {
    headers['Idempotency-Key'] = idempotencyKey;
  }

  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
  } catch {
    throw new ApiError({
      code: 'NETWORK_ERROR',
      message: 'Não foi possível conectar ao servidor backend.',
      status: 0
    });
  }

  let json = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }

  if (!response.ok) {
    const err = json?.error || {};
    throw new ApiError({
      code: err.code || 'INTERNAL_ERROR',
      message: err.message || `HTTP ${response.status}`,
      status: response.status,
      pending: Boolean(err.pending),
      operationId: err.operation_id || null,
      details: err.details || null
    });
  }

  return json?.data;
}

export const api = {
  // Workspaces
  listWorkspaces: (status) =>
    request(`/workspaces${status ? `?status=${encodeURIComponent(status)}` : ''}`),
  createWorkspace: (name) => request('/workspaces', { method: 'POST', body: { name } }),
  updateWorkspace: (id, name) => request(`/workspaces/${id}`, { method: 'PATCH', body: { name } }),
  archiveWorkspace: (id) => request(`/workspaces/${id}/archive`, { method: 'POST' }),
  restoreWorkspace: (id) => request(`/workspaces/${id}/restore`, { method: 'POST' }),
  getWorkspaceDeleteImpact: (id) => request(`/workspaces/${id}/delete-impact`),
  deleteWorkspace: (id, payload) => request(`/workspaces/${id}`, { method: 'DELETE', body: payload }),

  // Lists
  listLists: (kind, workspaceId, status) => {
    const params = new URLSearchParams({ workspace_id: workspaceId });
    if (status) params.set('status', status);
    return request(`/lists/${kind}?${params.toString()}`);
  },
  createList: (kind, { workspace_id, name }) =>
    request(`/lists/${kind}`, { method: 'POST', body: { workspace_id, name } }),
  updateList: (kind, id, payload) =>
    request(`/lists/${kind}/${id}`, { method: 'PATCH', body: payload }),
  reorderLists: (kind, workspace_id, ordered_ids) =>
    request(`/lists/${kind}/reorder`, { method: 'POST', body: { workspace_id, ordered_ids } }),
  archiveList: (kind, id) => request(`/lists/${kind}/${id}/archive`, { method: 'POST' }),
  restoreList: (kind, id, payload = {}) =>
    request(`/lists/${kind}/${id}/restore`, { method: 'POST', body: payload }),
  reopenTaskList: (id) => request(`/lists/task/${id}/reopen`, { method: 'POST' }),
  getListDeleteImpact: (kind, id) => request(`/lists/${kind}/${id}/delete-impact`),
  deleteList: (kind, id, payload) =>
    request(`/lists/${kind}/${id}`, { method: 'DELETE', body: payload }),

  // Notes & Tasks
  listRecords: ({ workspace_id, list_id, type, status } = {}) => {
    const params = new URLSearchParams();
    if (workspace_id) params.set('workspace_id', workspace_id);
    if (list_id) params.set('list_id', list_id);
    if (type) params.set('type', type);
    if (status) params.set('status', status);
    return request(`/notes?${params.toString()}`);
  },
  getRecord: (id) => request(`/notes/${id}`),
  createRecord: (payload, idempotencyKey = generateIdempotencyKey()) =>
    request('/notes', { method: 'POST', body: payload, idempotencyKey }),
  updateRecord: (id, payload) => request(`/notes/${id}`, { method: 'PATCH', body: payload }),
  archiveRecord: (id) => request(`/notes/${id}/archive`, { method: 'POST' }),
  restoreRecord: (id) => request(`/notes/${id}/restore`, { method: 'POST' }),
  convertRecord: (id, payload) =>
    request(`/notes/${id}/convert`, { method: 'POST', body: payload }),
  moveRecord: (id, payload) => request(`/notes/${id}/move`, { method: 'POST', body: payload }),
  deleteRecord: (id, confirm = true) =>
    request(`/notes/${id}`, { method: 'DELETE', body: { confirm } }),
  acquireLock: (id) => request(`/notes/${id}/lock`, { method: 'POST' }),
  releaseLock: (id) => request(`/notes/${id}/lock`, { method: 'DELETE' }),
  releaseLockKeepalive: (id) => {
    try {
      fetch(`${API_BASE}/notes/${id}/lock`, {
        method: 'DELETE',
        headers: { 'X-Session-Id': getTabSessionId() },
        keepalive: true
      }).catch(() => {});
    } catch {
      // ignore unload error
    }
  },

  // Diagnostics & Recovery
  getDiagnostics: () => request('/diagnostics'),
  listOperations: (status) =>
    request(`/diagnostics/operations${status ? `?status=${encodeURIComponent(status)}` : ''}`),
  runRecovery: () => request('/diagnostics/recover', { method: 'POST' }),
  retryOperation: (id) => request(`/diagnostics/operations/${id}/retry`, { method: 'POST' }),

  // Add-ons & Modules
  listModules: () => request('/modules'),
  getModule: (slug) => request(`/modules/${encodeURIComponent(slug)}`),
  updateModuleStatus: (slug, status) =>
    request(`/modules/${encodeURIComponent(slug)}`, { method: 'PATCH', body: { status } }),
  previewMarkdownImport: ({ file_name, content }) =>
    request('/modules/markdown-transcriber/preview', {
      method: 'POST',
      body: { file_name, content }
    }),
  importMarkdownFile: (payload, idempotencyKey = generateIdempotencyKey()) =>
    request('/modules/markdown-transcriber/import', {
      method: 'POST',
      body: payload,
      idempotencyKey
    })
};
