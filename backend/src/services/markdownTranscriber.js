const MAX_NAME_LENGTH = 200;

const FENCE_OPEN_RE = /^(\s*)(`{3,}|~{3,})/;
const ACTIVITY_LINE_RE = /^(\s*)(?:[-*]\s+)?\[([ xX]?)\]\s+(.+?)\s*$/;
const THEMATIC_BREAK_RE = /^\s*(?:-\s*){3,}\s*$/;
const NOTE_ITEM_RE = /^(\s*)-\s+(.+?)\s*$/;

function measureIndent(whitespace = '') {
  let count = 0;
  for (const ch of whitespace) {
    count += ch === '\t' ? 2 : 1;
  }
  return count;
}

function clampSingleLineName(raw, fallback = 'Sem título') {
  const normalized = String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) {
    return { value: fallback, overflowText: null };
  }
  if (normalized.length <= MAX_NAME_LENGTH) {
    return { value: normalized, overflowText: null };
  }
  return {
    value: `${normalized.slice(0, MAX_NAME_LENGTH - 3).trimEnd()}...`,
    overflowText: normalized
  };
}

export function deriveBaseNameFromFileName(rawFileName) {
  const raw = String(rawFileName ?? '').trim();
  const segments = raw.split(/[\\/]+/).filter(Boolean);
  const lastSegment = segments.length > 0 ? segments[segments.length - 1] : raw;

  const stripped = lastSegment.replace(/\.(?:md|markdown)$/i, '').trim();
  const { value: baseName } = clampSingleLineName(stripped, 'Nota Importada');

  const hasMdExtension = /\.(?:md|markdown)$/i.test(lastSegment);
  const sourceFileName = lastSegment
    ? hasMdExtension
      ? lastSegment
      : `${lastSegment}.md`
    : `${baseName}.md`;

  return {
    baseName,
    sourceFileName
  };
}

function dedentLines(lines) {
  const nonEmpty = lines.filter((line) => line.trim().length > 0);
  if (nonEmpty.length === 0) return '';

  let minIndent = Infinity;
  for (const line of nonEmpty) {
    const leading = /^(\s*)/.exec(line)?.[1] ?? '';
    minIndent = Math.min(minIndent, leading.length);
  }

  return lines
    .map((line) => {
      if (!line.trim()) return '';
      return line.slice(Math.min(minIndent, line.length));
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function parseMarkdownForTranscription(rawContent, { fileName = 'nota.md' } = {}) {
  const { baseName, sourceFileName } = deriveBaseNameFromFileName(fileName);
  const normalized = String(rawContent ?? '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');

  const recognizedNotes = [];
  const noteBodyLines = [];
  const activities = [];

  let activeFence = null; // { char: '`' | '~', length: number, owner: 'note' | 'activity' }
  let currentActivity = null; // { title, overflowText, completed, indent, detailLines: [], pendingBlanks: [] }

  function flushCurrentActivity(flushTrailingBlanksToNote = true) {
    if (!currentActivity) return;
    if (flushTrailingBlanksToNote && currentActivity.pendingBlanks.length > 0) {
      noteBodyLines.push(...currentActivity.pendingBlanks);
    }
    const detailBody = dedentLines(currentActivity.detailLines);
    const contentParts = [];
    if (currentActivity.overflowText) {
      contentParts.push(currentActivity.overflowText);
    }
    if (detailBody) {
      contentParts.push(detailBody);
    }
    activities.push({
      title: currentActivity.title,
      content: contentParts.join('\n\n'),
      completed: currentActivity.completed
    });
    currentActivity = null;
  }

  for (const line of lines) {
    if (activeFence) {
      const fenceCloseRe = new RegExp(
        `^\\s*${activeFence.char}{${activeFence.length},}\\s*$`
      );
      if (activeFence.owner === 'activity' && currentActivity) {
        currentActivity.detailLines.push(line);
      } else {
        noteBodyLines.push(line);
      }
      if (fenceCloseRe.test(line)) {
        activeFence = null;
      }
      continue;
    }

    const isBlank = line.trim().length === 0;
    if (isBlank) {
      if (currentActivity) {
        currentActivity.pendingBlanks.push('');
      } else {
        noteBodyLines.push('');
      }
      continue;
    }

    const leadingWs = /^(\s*)/.exec(line)?.[1] ?? '';
    const lineIndent = measureIndent(leadingWs);

    // 1. Check activity syntax first: `[ ] ...`, `[x] ...`, `- [ ] ...`, `- [x] ...`
    const activityMatch = ACTIVITY_LINE_RE.exec(line);
    if (activityMatch) {
      flushCurrentActivity(true);
      const marker = activityMatch[2] || '';
      const rawTaskText = activityMatch[3];
      const { value: title, overflowText } = clampSingleLineName(rawTaskText, 'Nova atividade');
      currentActivity = {
        title,
        overflowText,
        completed: marker.toLowerCase() === 'x',
        indent: measureIndent(activityMatch[1] || ''),
        detailLines: [],
        pendingBlanks: []
      };
      continue;
    }

    // 2. Check if this line is an indented continuation belonging to the current activity
    const isNoteBullet = !THEMATIC_BREAK_RE.test(line) && NOTE_ITEM_RE.test(line);
    if (currentActivity && lineIndent > currentActivity.indent && !isNoteBullet) {
      if (currentActivity.pendingBlanks.length > 0) {
        currentActivity.detailLines.push(...currentActivity.pendingBlanks);
        currentActivity.pendingBlanks = [];
      }
      currentActivity.detailLines.push(line);

      const fenceMatch = FENCE_OPEN_RE.exec(line);
      if (fenceMatch) {
        activeFence = {
          char: fenceMatch[2][0],
          length: fenceMatch[2].length,
          owner: 'activity'
        };
      }
      continue;
    }

    // Otherwise, close any open activity before processing note/markdown lines
    flushCurrentActivity(true);

    const fenceMatch = FENCE_OPEN_RE.exec(line);
    if (fenceMatch) {
      activeFence = {
        char: fenceMatch[2][0],
        length: fenceMatch[2].length,
        owner: 'note'
      };
      noteBodyLines.push(line);
      continue;
    }

    if (isNoteBullet) {
      const noteMatch = NOTE_ITEM_RE.exec(line);
      const noteText = noteMatch[2].trim();
      recognizedNotes.push(noteText);
      noteBodyLines.push(line);
      continue;
    }

    noteBodyLines.push(line);
  }

  flushCurrentActivity(false);

  const transcribedNoteContent = noteBodyLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const willCreateNote = recognizedNotes.length > 0 || transcribedNoteContent.length > 0;
  const completedActivitiesCount = activities.filter((a) => a.completed).length;
  const pendingActivitiesCount = activities.length - completedActivitiesCount;

  return {
    source_file_name: sourceFileName,
    base_name: baseName,
    will_create_note: willCreateNote,
    note_preview: {
      title: baseName,
      content: transcribedNoteContent,
      recognized_notes_count: recognizedNotes.length,
      recognized_notes: recognizedNotes
    },
    will_create_task_list: activities.length > 0,
    task_list_name: activities.length > 0 ? baseName : null,
    activities_count: activities.length,
    pending_activities_count: pendingActivitiesCount,
    completed_activities_count: completedActivitiesCount,
    activities
  };
}
