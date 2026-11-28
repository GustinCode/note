#!/usr/bin/env bash
set -euo pipefail

# Consistent joint restore of MongoDB + Markdown content/ directory (Scope Section 17).
# Usage:
#   ./scripts/restore.sh <backup_dir> --confirm [--skip-diagnostics]

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
BACKEND_DIR="${PROJECT_ROOT}/backend"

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

BACKUP_DIR=""
CONFIRMED=false
SKIP_DIAGNOSTICS=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --confirm)
      CONFIRMED=true
      shift
      ;;
    --skip-diagnostics)
      SKIP_DIAGNOSTICS=true
      shift
      ;;
    -h|--help)
      sed -n '3,6p' "$0"
      exit 0
      ;;
    *)
      if [[ -z "${BACKUP_DIR}" ]]; then
        BACKUP_DIR="$1"
        shift
      else
        echo "Erro: argumento desconhecido: $1" >&2
        exit 1
      fi
      ;;
  esac
done

if [[ -z "${BACKUP_DIR}" || ! -d "${BACKUP_DIR}" ]]; then
  echo "Uso: ./scripts/restore.sh <diretorio_do_backup> --confirm" >&2
  exit 1
fi

MONGO_ARCHIVE="${BACKUP_DIR}/mongo.archive.gz"
CONTENT_ARCHIVE="${BACKUP_DIR}/content.tar.gz"
MANIFEST_FILE="${BACKUP_DIR}/manifest.json"

if [[ ! -s "${MONGO_ARCHIVE}" || ! -s "${CONTENT_ARCHIVE}" ]]; then
  echo "Erro: backup incompleto — ambos 'mongo.archive.gz' e 'content.tar.gz' são obrigatórios (Seção 17)." >&2
  exit 1
fi

# Verify checksums before making any destructive changes
if [[ -f "${MANIFEST_FILE}" ]]; then
  echo "[1/4] Validando integridade (SHA-256) do backup..."
  node -e "
    const crypto = require('crypto');
    const fs = require('fs');
    const path = require('path');
    const dir = process.argv[1];
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    for (const [filename, meta] of Object.entries(manifest.files || {})) {
      const expected = meta.sha256;
      const actual = crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, filename))).digest('hex');
      if (actual !== expected) {
        console.error('Checksum inválido para ' + filename + ': esperado ' + expected + ', obtido ' + actual);
        process.exit(1);
      }
    }
  " "${BACKUP_DIR}"
fi

if [[ "${CONFIRMED}" != "true" ]]; then
  echo "ATENÇÃO: esta operação sobrescreverá o banco '${MONGODB_DB_NAME}' e os arquivos em '${RESOLVED_CONTENT_ROOT}'."
  echo "Reexecute com --confirm para autorizar a restauração."
  exit 1
fi

# Extract content archive into a temporary staging directory first to validate tarball integrity
STAGING_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "${STAGING_DIR}"
}
trap cleanup EXIT

tar -xzf "${CONTENT_ARCHIVE}" -C "${STAGING_DIR}"
mkdir -p "${STAGING_DIR}/notes" "${STAGING_DIR}/attachments"
touch "${STAGING_DIR}/notes/.gitkeep" "${STAGING_DIR}/attachments/.gitkeep"

# 2. Restore MongoDB
if command -v mongorestore >/dev/null 2>&1; then
  echo "[2/4] Restaurando MongoDB localmente (db=${MONGODB_DB_NAME})..."
  mongorestore --uri="${MONGODB_URI}" --nsInclude="${MONGODB_DB_NAME}.*" --drop --gzip --archive="${MONGO_ARCHIVE}" --quiet
elif command -v docker >/dev/null 2>&1 && docker compose -f "${PROJECT_ROOT}/docker-compose.yml" ps --status running "${DOCKER_SERVICE}" 2>/dev/null | grep -q "${DOCKER_SERVICE}"; then
  echo "[2/4] Restaurando MongoDB via docker compose (${DOCKER_SERVICE}, db=${MONGODB_DB_NAME})..."
  docker compose -f "${PROJECT_ROOT}/docker-compose.yml" exec -T "${DOCKER_SERVICE}" \
    mongorestore --nsInclude="${MONGODB_DB_NAME}.*" --drop --gzip --archive --quiet < "${MONGO_ARCHIVE}"
else
  echo "Erro: nem 'mongorestore' local nem o container Docker '${DOCKER_SERVICE}' em execução foram encontrados." >&2
  exit 1
fi

# 3. Replace content/ directory cleanly from validated staging directory
echo "[3/4] Restaurando arquivos Markdown em ${RESOLVED_CONTENT_ROOT}..."
mkdir -p "${RESOLVED_CONTENT_ROOT}"
find "${RESOLVED_CONTENT_ROOT}" -mindepth 1 -delete
cp -a "${STAGING_DIR}/." "${RESOLVED_CONTENT_ROOT}/"

# 4. Post-restore diagnostics check if backend is reachable
if [[ "${SKIP_DIAGNOSTICS}" == "false" ]] && command -v curl >/dev/null 2>&1; then
  echo "[4/4] Verificando integridade via ${API_BASE}/diagnostics..."
  if DIAG_JSON="$(curl -fsS --max-time 5 "${API_BASE}/diagnostics" 2>/dev/null)"; then
    node -e "
      const d = JSON.parse(process.argv[1]).data || {};
      console.log('Diagnóstico pós-restauração:', JSON.stringify({ healthy: d.healthy, counts: d.counts }));
      if (!d.healthy) process.exit(2);
    " "${DIAG_JSON}"
  else
    echo "Aviso: backend não está rodando em ${API_BASE}. Inicie o backend e consulte GET /api/diagnostics para confirmar integridade."
  fi
fi

echo "Restauração concluída com sucesso."
