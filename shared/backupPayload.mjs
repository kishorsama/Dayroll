export const MAX_BACKUP_BYTES = 10 * 1024 * 1024; // 10 MB

const MAX_COLLECTION_ITEMS = 50_000;
const VALID_DISABLED_MODES = new Set(['none', 'all', 'from_date']);
const VALID_CATEGORIES = new Set(['ATTENDED', 'HELD_NOT_ATTENDED', 'EXCLUDED']);
const VALID_WEIGHTING_MODES = new Set(['FIXED', 'PER_HOUR']);
const VALID_FREQUENCIES = new Set(['DAILY', 'WEEKLY', 'MONTHLY']);
const VALID_MONTHLY_MODES = new Set(['DAY_OF_MONTH', 'ORDINAL_WEEKDAY']);
const VALID_END_TYPES = new Set(['NEVER', 'DATE', 'COUNT']);

export function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function isNonEmptyString(value, maxLen = 512) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLen;
}

export function isOptionalStringOrNull(value, maxLen = 512) {
  return value === undefined || value === null || (typeof value === 'string' && value.length <= maxLen);
}

export function isValidHexColor(value) {
  return typeof value === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value);
}

export function isValidDateStr(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const check = new Date(Date.UTC(y, m - 1, d));
  return (
    check.getUTCFullYear() === y &&
    check.getUTCMonth() === m - 1 &&
    check.getUTCDate() === d
  );
}

export function isValidTimeStr(value) {
  return typeof value === 'string' && /^(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/.test(value);
}

export function sanitizeRecurrenceRule(raw) {
  if (raw === undefined || raw === null) return raw === null ? null : undefined;
  if (!isPlainObject(raw)) return 'INVALID';
  if (!VALID_FREQUENCIES.has(raw.frequency) || !VALID_END_TYPES.has(raw.endType)) {
    return 'INVALID';
  }
  const interval = Number(raw.interval);
  if (!Number.isFinite(interval) || interval < 1 || interval > 52) {
    return 'INVALID';
  }

  const rule = {
    frequency: raw.frequency,
    interval: Math.floor(interval),
    endType: raw.endType,
  };

  if (raw.weekdays !== undefined) {
    if (!Array.isArray(raw.weekdays) || raw.weekdays.length > 7) return 'INVALID';
    const validDays = [];
    for (const day of raw.weekdays) {
      if (!Number.isInteger(day) || day < 0 || day > 6) return 'INVALID';
      if (!validDays.includes(day)) validDays.push(day);
    }
    rule.weekdays = validDays;
  }

  if (raw.monthlyMode !== undefined) {
    if (!VALID_MONTHLY_MODES.has(raw.monthlyMode)) return 'INVALID';
    rule.monthlyMode = raw.monthlyMode;
  }

  if (raw.endDate !== undefined) {
    if (!isValidDateStr(raw.endDate)) return 'INVALID';
    rule.endDate = raw.endDate;
  }

  if (raw.count !== undefined) {
    const count = Number(raw.count);
    if (!Number.isFinite(count) || count < 1 || count > 1000) return 'INVALID';
    rule.count = Math.floor(count);
  }

  return rule;
}

function sanitizeSubject(raw, seenIds) {
  if (!isPlainObject(raw)) return null;
  if (!isNonEmptyString(raw.id, 128) || seenIds.has(raw.id)) return null;
  if (!isNonEmptyString(raw.name, 200)) return null;
  if (!VALID_DISABLED_MODES.has(raw.disabled_mode)) return null;
  if (raw.color !== undefined && !isValidHexColor(raw.color)) return null;
  if (!isOptionalStringOrNull(raw.semester_id, 128)) return null;
  if (raw.disabled_from !== null && raw.disabled_from !== undefined && !isValidDateStr(raw.disabled_from)) {
    return null;
  }
  const createdAt = Number(raw.created_at);
  if (!Number.isFinite(createdAt) || createdAt < 0) return null;

  seenIds.add(raw.id);
  const clean = {
    id: raw.id,
    name: raw.name.trim(),
    disabled_mode: raw.disabled_mode,
    disabled_from: raw.disabled_mode === 'from_date' ? raw.disabled_from ?? null : null,
    created_at: createdAt,
  };
  if (raw.color !== undefined) clean.color = raw.color;
  if (raw.semester_id !== undefined) clean.semester_id = raw.semester_id;
  return clean;
}

function sanitizeStatus(raw, seenIds) {
  if (!isPlainObject(raw)) return null;
  if (!isNonEmptyString(raw.id, 128) || seenIds.has(raw.id)) return null;
  if (!isNonEmptyString(raw.label, 100)) return null;
  if (!VALID_CATEGORIES.has(raw.category)) return null;
  if (!isValidHexColor(raw.color)) return null;
  const createdAt = Number(raw.created_at);
  if (!Number.isFinite(createdAt) || createdAt < 0) return null;

  let sortOrder;
  if (raw.sort_order !== undefined && raw.sort_order !== null) {
    const num = Number(raw.sort_order);
    if (!Number.isFinite(num) || num < 0) return null;
    sortOrder = Math.floor(num);
  }

  seenIds.add(raw.id);
  const clean = {
    id: raw.id,
    label: raw.label.trim(),
    category: raw.category,
    color: raw.color,
    created_at: createdAt,
  };
  if (sortOrder !== undefined) clean.sort_order = sortOrder;
  return clean;
}

function sanitizeSlotType(raw, seenIds) {
  if (!isPlainObject(raw)) return null;
  if (!isNonEmptyString(raw.id, 128) || seenIds.has(raw.id)) return null;
  if (!isNonEmptyString(raw.name, 200)) return null;
  if (!isValidTimeStr(raw.start_time) || !isValidTimeStr(raw.end_time)) return null;
  if (!VALID_WEIGHTING_MODES.has(raw.weighting_mode)) return null;
  const dur = Number(raw.default_duration_hours);
  if (!Number.isFinite(dur) || dur < 0 || dur > 24) return null;
  const createdAt = Number(raw.created_at);
  if (!Number.isFinite(createdAt) || createdAt < 0) return null;

  seenIds.add(raw.id);
  return {
    id: raw.id,
    name: raw.name.trim(),
    start_time: raw.start_time,
    end_time: raw.end_time,
    weighting_mode: raw.weighting_mode,
    default_duration_hours: dur,
    created_at: createdAt,
  };
}

function sanitizeRoomSource(raw) {
  if (raw === undefined || raw === null) return undefined;
  if (!isPlainObject(raw)) return 'INVALID';
  if (
    !isNonEmptyString(raw.userId, 128) ||
    !isNonEmptyString(raw.username, 128) ||
    !isNonEmptyString(raw.displayName, 200) ||
    !isNonEmptyString(raw.roomName, 120)
  ) {
    return 'INVALID';
  }
  return {
    userId: raw.userId.trim(),
    username: raw.username.trim(),
    displayName: raw.displayName.trim(),
    roomName: raw.roomName.trim(),
  };
}

function sanitizeSession(raw, seenIds) {
  if (!isPlainObject(raw)) return null;
  if (!isNonEmptyString(raw.id, 128) || seenIds.has(raw.id)) return null;
  if (!isValidDateStr(raw.date)) return null;
  if (!isValidTimeStr(raw.start_time) || !isValidTimeStr(raw.end_time)) return null;
  if (!isOptionalStringOrNull(raw.slot_type_id, 128)) return null;
  if (!isNonEmptyString(raw.subject_id, 128)) return null;
  if (!isNonEmptyString(raw.status_id, 128)) return null;
  const points = Number(raw.points);
  if (!Number.isFinite(points) || points < 0 || points > 10_000) return null;
  if (raw.note !== undefined && (typeof raw.note !== 'string' || raw.note.length > 2000)) {
    return null;
  }
  const roomSource = sanitizeRoomSource(raw.room_source);
  if (roomSource === 'INVALID') return null;
  if (!isOptionalStringOrNull(raw.recurrence_id, 128)) return null;
  const rule = sanitizeRecurrenceRule(raw.recurrence_rule);
  if (rule === 'INVALID') return null;

  const createdAt = Number(raw.created_at);
  const updatedAt = Number(raw.updated_at);
  if (!Number.isFinite(createdAt) || createdAt < 0 || !Number.isFinite(updatedAt) || updatedAt < 0) {
    return null;
  }

  seenIds.add(raw.id);
  const clean = {
    id: raw.id,
    date: raw.date,
    start_time: raw.start_time,
    end_time: raw.end_time,
    subject_id: raw.subject_id,
    status_id: raw.status_id,
    points,
    created_at: createdAt,
    updated_at: updatedAt,
  };
  if (raw.slot_type_id !== undefined) clean.slot_type_id = raw.slot_type_id;
  if (raw.note !== undefined && raw.note.trim()) clean.note = raw.note.trim();
  if (roomSource !== undefined) clean.room_source = roomSource;
  if (raw.recurrence_id !== undefined) clean.recurrence_id = raw.recurrence_id;
  if (rule !== undefined) clean.recurrence_rule = rule;
  return clean;
}

function sanitizeSemester(raw, seenIds) {
  if (!isPlainObject(raw)) return null;
  if (!isNonEmptyString(raw.id, 128) || seenIds.has(raw.id)) return null;
  if (!isNonEmptyString(raw.name, 200)) return null;
  if (!isValidDateStr(raw.start_date) || !isValidDateStr(raw.end_date)) return null;
  if (raw.end_date < raw.start_date) return null;
  const createdAt = Number(raw.created_at);
  if (!Number.isFinite(createdAt) || createdAt < 0) return null;

  seenIds.add(raw.id);
  return {
    id: raw.id,
    name: raw.name.trim(),
    start_date: raw.start_date,
    end_date: raw.end_date,
    created_at: createdAt,
  };
}

function sanitizeSettings(raw) {
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw)) return null;
  const rawStart = Number(raw.timeline_start_hour);
  const startHour = Number.isFinite(rawStart)
    ? Math.max(0, Math.min(22, Math.floor(rawStart)))
    : 7;
  const rawEnd = Number(raw.timeline_end_hour);
  const endHour = Number.isFinite(rawEnd)
    ? Math.max(startHour + 1, Math.min(24, Math.floor(rawEnd)))
    : Math.max(startHour + 1, 20);
  const rawTarget = Number(raw.target_percentage);
  const targetPct = Number.isFinite(rawTarget)
    ? Math.max(1, Math.min(100, rawTarget))
    : 75;
  if (!isOptionalStringOrNull(raw.active_semester_id, 128)) return null;

  return {
    id: 'default',
    timeline_start_hour: startHour,
    timeline_end_hour: endHour,
    target_percentage: targetPct,
    week_starts_on: raw.week_starts_on === 1 ? 1 : 0,
    active_semester_id: raw.active_semester_id ?? null,
  };
}

/**
 * Validates and returns a stripped, canonical BackupPayloadV1 object, or null if invalid.
 */
export function sanitizeBackupPayload(data) {
  if (!isPlainObject(data) || data.version !== 1) {
    return null;
  }
  if (
    !Array.isArray(data.subjects) ||
    !Array.isArray(data.statuses) ||
    !Array.isArray(data.slotTypes) ||
    !Array.isArray(data.sessions)
  ) {
    return null;
  }
  if (data.semesters !== undefined && !Array.isArray(data.semesters)) {
    return null;
  }
  if (
    data.subjects.length > MAX_COLLECTION_ITEMS ||
    data.statuses.length > MAX_COLLECTION_ITEMS ||
    data.slotTypes.length > MAX_COLLECTION_ITEMS ||
    data.sessions.length > MAX_COLLECTION_ITEMS ||
    (data.semesters && data.semesters.length > MAX_COLLECTION_ITEMS)
  ) {
    return null;
  }
  if (
    data.exported_at !== undefined &&
    (typeof data.exported_at !== 'string' || data.exported_at.length > 64)
  ) {
    return null;
  }

  const subjectIds = new Set();
  const subjects = [];
  for (const item of data.subjects) {
    const clean = sanitizeSubject(item, subjectIds);
    if (!clean) return null;
    subjects.push(clean);
  }

  const statusIds = new Set();
  const statuses = [];
  for (const item of data.statuses) {
    const clean = sanitizeStatus(item, statusIds);
    if (!clean) return null;
    statuses.push(clean);
  }

  const slotIds = new Set();
  const slotTypes = [];
  for (const item of data.slotTypes) {
    const clean = sanitizeSlotType(item, slotIds);
    if (!clean) return null;
    slotTypes.push(clean);
  }

  const sessionIds = new Set();
  const sessions = [];
  for (const item of data.sessions) {
    const clean = sanitizeSession(item, sessionIds);
    if (!clean) return null;
    sessions.push(clean);
  }

  const semesters = [];
  if (data.semesters) {
    const semesterIds = new Set();
    for (const item of data.semesters) {
      const clean = sanitizeSemester(item, semesterIds);
      if (!clean) return null;
      semesters.push(clean);
    }
  }

  const settings = sanitizeSettings(data.settings);
  if (settings === null) return null;

  const cleanPayload = {
    version: 1,
    exported_at: data.exported_at ?? new Date().toISOString(),
    subjects,
    statuses,
    slotTypes,
    sessions,
  };
  if (data.semesters !== undefined) cleanPayload.semesters = semesters;
  if (settings !== undefined) cleanPayload.settings = settings;
  return cleanPayload;
}

/**
 * Validates the BackupPayloadV1 JSON structure used across local file storage and Cloudflare D1 sync.
 */
export function isValidBackupPayload(data) {
  return sanitizeBackupPayload(data) !== null;
}
