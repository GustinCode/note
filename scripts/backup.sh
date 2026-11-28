#!/usr/bin/env bash
set -euo pipefail

# Consistent joint backup of MongoDB + Markdown content/ directory (Scope Section 17).
# Usage:
#   ./scripts/backup.sh [--output-dir <dir>] [--force] [--skip-diagnostics]
#
# Environment variables (optional, defaults read from backend/.env if present):
#   MONGODB_URI       (default: mongodb://127.0.0.1:27017/note_mvp)
#   MONGODB_DB_NAME   (default: note_mvp)
#   CONTENT_ROOT      (default: ./content relative to backend/)
#   API_BASE          (default: http://127.0.0.1:3001/api)
#   DOCKER_SERVICE    (default: mongo)

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
BACKEND_DIR="${PROJECT_ROOT}/backend"

# Load backend/.env safely without executing arbitrary code
if [[ -f "${BACKEND_DIR}/.env" ]]; then
  while IFS='=' read -r key val; do
    [[ -z "${key}" || "${key}" =~ ^[[:space:]]*# ]] && continue
    key="${key// /}"
    val="${val%$'\r'}"
    val="${val#\"}"
    val="${val%\"}"
    case "${key}" in
      MONGODB_URI) MONGODB_URI="${MONGODB_URI:-$val}" ;;
      MONGODB_DB_NAME) MONGODB_DB_NAME="${MONGODB_DB_NAME:-$val}" ;;
      CONTENT_ROOT) CONTENT_ROOT="${CONTENT_ROOT:-$val}" ;;
      PORT) BACKEND_PORT="${BACKEND_PORT:-$val}" ;;
    esac
  done < "${BACKEND_DIR}/.env"
fi

MONGODB_URI="${MONGODB_URI:-mongodb://127.0.0.1:27017/note_mvp}"
MONGODB_DB_NAME="${MONGODB_DB_NAME:-note_mvp}"
RAW_CONTENT_ROOT="${CONTENT_ROOT:-./content}"
if [[ "${RAW_CONTENT_ROOT}" = /* ]]; then
  RESOLVED_CONTENT_ROOT="${RAW_CONTENT_ROOT}"
else
  RESOLVED_CONTENT_ROOT="$(cd "${BACKEND_DIR}" && realpath -m "${RAW_CONTENT_ROOT}")"
fi
API_BASE="${API_BASE:-http://127.0.0.1:${BACKEND_PORT:-3001}/api}"
DOCKER_SERVICE="${DOCKER_SERVICE:-mongo}"

OUTPUT_BASE="${PROJECT_ROOT}/backups"
FORCE=false
SKIP_DIAGNOSTICS=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --output-dir)
      if [[ $# -lt 2 || -z "$2" ]]; then
        echo "Erro: --output-dir requer um caminho de diretório." >&2
        exit 1
      fi
      OUTPUT_BASE="$2"
      shift 2
      ;;
    --force)
      FORCE=true
      shift
      ;;
    --skip-diagnostics)
      SKIP_DIAGNOSTICS=true
      shift
      ;;
    -h|--help)
      sed -n '3,14p' "$0"
      exit 0
      ;;
    *)
      echo "Erro: argumento desconhecido: $1" >&2
      exit 1
      ;;
  esac
done

if [[ ! -d "${RESOLVED_CONTENT_ROOT}" ]]; then
  echo "Erro: diretório de conteúdo não encontrado: ${RESOLVED_CONTENT_ROOT}" >&2
  exit 1
fi

TIMESTAMP="$(date -u +%Y%m%d-%H%M%S)"
BACKUP_DIR="${OUTPUT_BASE}/backup-${TIMESTAMP}"
TEMP_DIR="${BACKUP_DIR}.tmp"

cleanup() {
  if [[ -d "${TEMP_DIR}" ]]; then
    rm -rf "${TEMP_DIR}"
  fi
}
trap cleanup EXIT

mkdir -p "${TEMP_DIR}"

DIAGNOSTICS_STATUS="skipped"
if [[ "${SKIP_DIAGNOSTICS}" == "false" ]] && command -v curl >/dev/null 2>&1; then
  if curl -fsS --max-time 5 "${API_BASE}/diagnostics" > "${TEMP_DIR}/diagnostics.json" 2>/dev/null; then
    PENDING_COUNT="$(node -e "
      const fs = require('fs');
      const d = JSON.parse(fs.readFileSync(process.argv[1], 'utf8')).data || {};
      const c = d.counts || {};
      const pending = (c.stale_or_failed_operations || 0) + (c.pending_deletion_records || 0);
      console.log(pending);
    " "${TEMP_DIR}/diagnostics.json")"

    ACTIVE_OPS_JSON="$(curl -fsS --max-time 5 "${API_BASE}/diagnostics/operations?status=pending" 2>/dev/null || echo '{"data":[]}')"
    PROCESSING_OPS_JSON="$(curl -fsS --max-time 5 "${API_BASE}/diagnostics/operations?status=processing" 2>/dev/null || echo '{"data":[]}')"
    IN_FLIGHT_PENDING="$(node -e "
      const pending = JSON.parse(process.argv[1]).data || [];
      const processing = JSON.parse(process.argv[2]).data || [];
      console.log(pending.length + processing.length);
    " "${ACTIVE_OPS_JSON}" "${PROCESSING_OPS_JSON}")"

    HEALTHY="$(node -e "
      const fs = require('fs');
      const d = JSON.parse(fs.readFileSync(process.argv[1], 'utf8')).data || {};
      console.log(d.healthy ? 'true' : 'false');
    " "${TEMP_DIR}/diagnostics.json")"

    DIAGNOSTICS_STATUS="healthy=${HEALTHY}"

    if (( PENDING_COUNT > 0 || IN_FLIGHT_PENDING > 0 )); then
      echo "Aviso: existem operações pendentes/falhas (stale/failed+pending_deletion=${PENDING_COUNT}, pending=${IN_FLIGHT_PENDING})." >&2
      if [[ "${FORCE}" != "true" ]]; then
        echo "Execute POST ${API_BASE}/diagnostics/recover antes do backup ou passe --force para continuar mesmo assim." >&2
        exit 2
      fi
    fi
  else
    DIAGNOSTICS_STATUS="backend_unreachable"
    echo "Aviso: backend não acessível em ${API_BASE}; continuando sem snapshot de diagnóstico." >&2
  fi
fi

# 1. Dump MongoDB
MONGO_ARCHIVE="${TEMP_DIR}/mongo.archive.gz"
if command -v mongodump >/dev/null 2>&1; then
  echo "[1/3] Executando mongodump local (db=${MONGODB_DB_NAME})..."
  mongodump --uri="${MONGODB_URI}" --db="${MONGODB_DB_NAME}" --archive="${MONGO_ARCHIVE}" --gzip --quiet
elif command -v docker >/dev/null 2>&1 && docker compose -f "${PROJECT_ROOT}/docker-compose.yml" ps --status running "${DOCKER_SERVICE}" 2>/dev/null | grep -q "${DOCKER_SERVICE}"; then
  echo "[1/3] Executando mongodump via docker compose (${DOCKER_SERVICE}, db=${MONGODB_DB_NAME})..."
  docker compose -f "${PROJECT_ROOT}/docker-compose.yml" exec -T "${DOCKER_SERVICE}" \
    mongodump --db="${MONGODB_DB_NAME}" --archive --gzip --quiet > "${MONGO_ARCHIVE}"
else
  echo "Erro: nem 'mongodump' local nem o container Docker '${DOCKER_SERVICE}' em execução foram encontrados." >&2
  echo "Suba o MongoDB com 'docker compose up -d' ou instale mongodb-database-tools." >&2
  exit 1
fi

if [[ ! -s "${MONGO_ARCHIVE}" ]]; then
  echo "Erro: o arquivo de dump do MongoDB ficou vazio." >&2
  exit 1
fi

# 2. Archive Markdown content/ directory
CONTENT_ARCHIVE="${TEMP_DIR}/content.tar.gz"
echo "[2/3] Compactando diretório de conteúdo (${RESOLVED_CONTENT_ROOT})..."
tar -czf "${CONTENT_ARCHIVE}" -C "${RESOLVED_CONTENT_ROOT}" .

# 3. Generate manifest & SHA-256 checksums
echo "[3/3] Gerando manifesto e checksums SHA-256..."
MONGO_SHA="$(sha256sum "${MONGO_ARCHIVE}" | awk '{print $1}')"
CONTENT_SHA="$(sha256sum "${CONTENT_ARCHIVE}" | awk '{print $1}')"

node -e "
  const fs = require('fs');
  const [outPath, dbName, contentRoot, diagStatus, mongoSha, contentSha] = process.argv.slice(1);
  const manifest = {
    created_at: new Date().toISOString(),
    mongodb_db_name: dbName,
    content_root: contentRoot,
    diagnostics_status: diagStatus,
    files: {
      'mongo.archive.gz': { sha256: mongoSha },
      'content.tar.gz': { sha256: contentSha }
    }
  };
  fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
" "${TEMP_DIR}/manifest.json" "${MONGODB_DB_NAME}" "${RESOLVED_CONTENT_ROOT}" "${DIAGNOSTICS_STATUS}" "${MONGO_SHA}" "${CONTENT_SHA}"

mv "${TEMP_DIR}" "${BACKUP_DIR}"
trap - EXIT

echo "Backup conjunto concluído com sucesso em: ${BACKUP_DIR}"
