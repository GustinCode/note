#!/usr/bin/env bash
set -euo pipefail

# Manage the Docker container for the Workspaces, Notes & Tasks MVP server.
# Connects directly to the MongoDB instance installed on the host machine (127.0.0.1:27017).
#
# Usage:
#   ./server.sh [start|stop|restart|rebuild|status|logs|help] [--build] [--port <port>] [-f]

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="${PROJECT_ROOT}/backend"

IMAGE_NAME="${IMAGE_NAME:-note-mvp-server:latest}"
CONTAINER_NAME="${CONTAINER_NAME:-note-mvp-server}"

# Load defaults from backend/.env safely (without executing arbitrary shell code)
if [[ -f "${BACKEND_DIR}/.env" ]]; then
  while IFS='=' read -r key val; do
    [[ -z "${key}" || "${key}" =~ ^[[:space:]]*# ]] && continue
    key="${key// /}"
    val="${val%$'\r'}"
    val="${val#\"}"
    val="${val%\"}"
    case "${key}" in
      PORT) PORT="${PORT:-$val}" ;;
      MONGODB_URI) MONGODB_URI="${MONGODB_URI:-$val}" ;;
      MONGODB_DB_NAME) MONGODB_DB_NAME="${MONGODB_DB_NAME:-$val}" ;;
      CONTENT_ROOT) CONTENT_ROOT="${CONTENT_ROOT:-$val}" ;;
      RECOVERY_INTERVAL_MS) RECOVERY_INTERVAL_MS="${RECOVERY_INTERVAL_MS:-$val}" ;;
      RECOVERY_MAX_ATTEMPTS) RECOVERY_MAX_ATTEMPTS="${RECOVERY_MAX_ATTEMPTS:-$val}" ;;
      RECOVERY_BASE_DELAY_MS) RECOVERY_BASE_DELAY_MS="${RECOVERY_BASE_DELAY_MS:-$val}" ;;
      RECOVERY_STALE_OP_MS) RECOVERY_STALE_OP_MS="${RECOVERY_STALE_OP_MS:-$val}" ;;
      EDITING_LOCK_TTL_MS) EDITING_LOCK_TTL_MS="${EDITING_LOCK_TTL_MS:-$val}" ;;
    esac
  done < "${BACKEND_DIR}/.env"
fi

PORT="${PORT:-3001}"
HOST="${HOST:-127.0.0.1}"
MONGODB_URI="${MONGODB_URI:-mongodb://127.0.0.1:27017/note_mvp}"
MONGODB_DB_NAME="${MONGODB_DB_NAME:-note_mvp}"
RAW_CONTENT_ROOT="${CONTENT_ROOT:-./content}"
if [[ "${RAW_CONTENT_ROOT}" = /* ]]; then
  RESOLVED_CONTENT_ROOT="${RAW_CONTENT_ROOT}"
else
  RESOLVED_CONTENT_ROOT="$(cd "${BACKEND_DIR}" && realpath -m "${RAW_CONTENT_ROOT}")"
fi

RECOVERY_INTERVAL_MS="${RECOVERY_INTERVAL_MS:-15000}"
RECOVERY_MAX_ATTEMPTS="${RECOVERY_MAX_ATTEMPTS:-5}"
RECOVERY_BASE_DELAY_MS="${RECOVERY_BASE_DELAY_MS:-1000}"
RECOVERY_STALE_OP_MS="${RECOVERY_STALE_OP_MS:-60000}"
EDITING_LOCK_TTL_MS="${EDITING_LOCK_TTL_MS:-60000}"

COMMAND="start"
FORCE_BUILD=false
FOLLOW_LOGS=false

if [[ $# -gt 0 && "$1" != -* ]]; then
  COMMAND="$1"
  shift
fi

while [[ $# -gt 0 ]]; do
  case "$1" in
    --build)
      FORCE_BUILD=true
      shift
      ;;
    --port)
      if [[ $# -lt 2 || -z "$2" ]]; then
        echo "Erro: --port requer um número de porta." >&2
        exit 1
      fi
      PORT="$2"
      shift 2
      ;;
    -f|--follow)
      FOLLOW_LOGS=true
      shift
      ;;
    -h|--help)
      COMMAND="help"
      shift
      ;;
    *)
      echo "Erro: opção desconhecida: $1" >&2
      exit 1
      ;;
  esac
done

show_help() {
  cat <<EOF
Uso: ./server.sh [comando] [opções]

Comandos:
  start      Constrói a imagem (se necessário) e inicia o container '${CONTAINER_NAME}' (padrão)
  stop       Para e remove o container '${CONTAINER_NAME}'
  restart    Reinicia o container '${CONTAINER_NAME}'
  rebuild    Força o rebuild da imagem Docker e recria o container
  status     Exibe o status do container, /api/health e /api/diagnostics
  logs       Exibe os logs do container (use -f para acompanhar em tempo real)
  help       Mostra esta ajuda

Opções:
  --build         Força rebuild da imagem antes de iniciar
  --port <porta>  Porta HTTP do servidor (padrão: ${PORT})
  -f, --follow    Acompanhar logs em tempo real (usado com 'logs')
EOF
}

require_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    echo "Erro: Docker não encontrado no PATH." >&2
    exit 1
  fi
  if ! docker info >/dev/null 2>&1; then
    echo "Erro: não foi possível conectar ao daemon do Docker." >&2
    echo "Dicas:" >&2
    echo "  1. Inicie o serviço: sudo systemctl start docker" >&2
    echo "  2. Se for erro de permissão, adicione seu usuário ao grupo docker: sudo usermod -aG docker \"\$USER\" (e reabra a sessão)" >&2
    exit 1
  fi
}

check_host_mongo() {
  if command -v mongosh >/dev/null 2>&1; then
    if ! mongosh --quiet --eval "db.adminCommand('ping').ok" "${MONGODB_URI}" >/dev/null 2>&1; then
      echo "Erro: não foi possível conectar ao MongoDB em '${MONGODB_URI}'." >&2
      echo "Verifique se o serviço MongoDB está ativo na sua máquina (ex.: sudo systemctl start mongodb)." >&2
      exit 1
    fi
  else
    # Fallback TCP check using node
    if ! node -e "
      const net = require('net');
      const u = new URL(process.argv[1].replace(/^mongodb(\+srv)?:\/\//, 'http://'));
      const sock = net.createConnection({ host: u.hostname || '127.0.0.1', port: Number(u.port || 27017), timeout: 3000 });
      sock.on('connect', () => { sock.end(); process.exit(0); });
      sock.on('error', () => process.exit(1));
      sock.on('timeout', () => { sock.destroy(); process.exit(1); });
    " "${MONGODB_URI}" 2>/dev/null; then
      echo "Erro: porta do MongoDB inacessível para '${MONGODB_URI}'." >&2
      echo "Verifique se o serviço MongoDB está ativo na sua máquina." >&2
      exit 1
    fi
  fi
}

build_image() {
  echo "[Docker] Construindo imagem '${IMAGE_NAME}'..."
  docker build -t "${IMAGE_NAME}" "${PROJECT_ROOT}"
}

stop_container() {
  if docker ps -a --format '{{.Names}}' | grep -qx "${CONTAINER_NAME}"; then
    echo "[Docker] Parando e removendo container '${CONTAINER_NAME}'..."
    docker rm -f "${CONTAINER_NAME}" >/dev/null
  else
    echo "[Docker] Container '${CONTAINER_NAME}' não está em execução."
  fi
}

wait_for_health() {
  local health_url="http://${HOST}:${PORT}/api/health"
  echo -n "[Server] Aguardando servidor responder em ${health_url}"
  for _ in $(seq 1 30); do
    if curl -fsS --max-time 2 "${health_url}" >/dev/null 2>&1; then
      echo " OK!"
      return 0
    fi
    if ! docker ps --format '{{.Names}}' | grep -qx "${CONTAINER_NAME}"; then
      echo " FALHOU!"
      echo "O container encerrou inesperadamente. Últimos logs:" >&2
      docker logs --tail 50 "${CONTAINER_NAME}" >&2 || true
      return 1
    fi
    echo -n "."
    sleep 1
  done
  echo " TIMEOUT!"
  docker logs --tail 50 "${CONTAINER_NAME}" >&2 || true
  return 1
}

start_container() {
  require_docker
  check_host_mongo

  mkdir -p "${RESOLVED_CONTENT_ROOT}/notes" "${RESOLVED_CONTENT_ROOT}/attachments"

  if [[ "${FORCE_BUILD}" == "true" ]] || ! docker image inspect "${IMAGE_NAME}" >/dev/null 2>&1; then
    build_image
  fi

  if docker ps -a --format '{{.Names}}' | grep -qx "${CONTAINER_NAME}"; then
    docker rm -f "${CONTAINER_NAME}" >/dev/null
  fi

  echo "[Docker] Iniciando container '${CONTAINER_NAME}' (porta ${PORT}, MongoDB host: ${MONGODB_URI})..."
  docker run -d \
    --name "${CONTAINER_NAME}" \
    --restart unless-stopped \
    --network host \
    --user "$(id -u):$(id -g)" \
    -v "${RESOLVED_CONTENT_ROOT}:/app/content" \
    -e NODE_ENV=production \
    -e HOST="${HOST}" \
    -e PORT="${PORT}" \
    -e MONGODB_USE_MEMORY=false \
    -e MONGODB_URI="${MONGODB_URI}" \
    -e MONGODB_DB_NAME="${MONGODB_DB_NAME}" \
    -e CONTENT_ROOT=/app/content \
    -e FRONTEND_DIST_DIR=/app/public \
    -e CORS_ORIGIN="http://localhost:${PORT},http://127.0.0.1:${PORT},http://localhost:5173" \
    -e RECOVERY_INTERVAL_MS="${RECOVERY_INTERVAL_MS}" \
    -e RECOVERY_MAX_ATTEMPTS="${RECOVERY_MAX_ATTEMPTS}" \
    -e RECOVERY_BASE_DELAY_MS="${RECOVERY_BASE_DELAY_MS}" \
    -e RECOVERY_STALE_OP_MS="${RECOVERY_STALE_OP_MS}" \
    -e EDITING_LOCK_TTL_MS="${EDITING_LOCK_TTL_MS}" \
    "${IMAGE_NAME}" >/dev/null

  wait_for_health
  echo ""
  echo "Servidor MVP iniciado em container Docker!"
  echo "  Aplicação Web : http://localhost:${PORT}"
  echo "  Health Check  : http://localhost:${PORT}/api/health"
  echo "  Diagnóstico   : http://localhost:${PORT}/api/diagnostics"
  echo "  Arquivos .md  : ${RESOLVED_CONTENT_ROOT}/notes"
}

show_status() {
  require_docker
  if docker ps --format '{{.Names}}' | grep -qx "${CONTAINER_NAME}"; then
    docker ps --filter "name=^/${CONTAINER_NAME}$" --format 'table {{.Names}}\t{{.Status}}\t{{.Image}}'
    echo ""
    if curl -fsS --max-time 3 "http://${HOST}:${PORT}/api/health" >/dev/null 2>&1; then
      echo "API Health : OK (http://localhost:${PORT}/api/health)"
      DIAG_JSON="$(curl -fsS --max-time 3 "http://${HOST}:${PORT}/api/diagnostics" 2>/dev/null || true)"
      if [[ -n "${DIAG_JSON}" ]]; then
        node -e "
          const d = JSON.parse(process.argv[1]).data || {};
          console.log('Diagnóstico:', JSON.stringify({ healthy: d.healthy, counts: d.counts }));
        " "${DIAG_JSON}"
      fi
    else
      echo "API Health : INACESSÍVEL em http://${HOST}:${PORT}/api/health"
    fi
  else
    echo "Container '${CONTAINER_NAME}' não está rodando."
    exit 1
  fi
}

show_logs() {
  require_docker
  if [[ "${FOLLOW_LOGS}" == "true" ]]; then
    docker logs -f --tail 100 "${CONTAINER_NAME}"
  else
    docker logs --tail 100 "${CONTAINER_NAME}"
  fi
}

case "${COMMAND}" in
  start)
    start_container
    ;;
  stop)
    require_docker
    stop_container
    ;;
  restart)
    start_container
    ;;
  rebuild)
    FORCE_BUILD=true
    start_container
    ;;
  status)
    show_status
    ;;
  logs)
    show_logs
    ;;
  help)
    show_help
    ;;
  *)
    echo "Comando desconhecido: ${COMMAND}" >&2
    show_help >&2
    exit 1
    ;;
esac
