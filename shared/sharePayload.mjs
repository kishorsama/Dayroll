import {
  isNonEmptyString,
  isOptionalStringOrNull,
  isPlainObject,
  isValidDateStr,
  isValidHexColor,
  isValidTimeStr,
  sanitizeRecurrenceRule,
} from './backupPayload.mjs';

export const MAX_SHARE_BODY_BYTES = 256 * 1024; // 256 KB
export const VALID_SHARE_TTL_HOURS = [24, 168, 720];
export const DEFAULT_SHARE_TTL_HOURS = 168;

const MAX_SHARE_CONFIG_ITEMS = 100;
const MAX_SHARE_TIMETABLE_SESSIONS = 2000;
const VALID_CATEGORIES = new Set(['ATTENDED', 'HELD_NOT_ATTENDED', 'EXCLUDED']);
const VALID_WEIGHTING_MODES = new Set(['FIXED', 'PER_HOUR']);

export function isValidShareTtlHours(value) {
  return VALID_SHARE_TTL_HOURS.includes(Number(value));
}

function sanitizeShareSubject(raw, seenIds, validSemesterIds) {
  if (!isPlainObject(raw)) return null;
  if (!isNonEmptyString(raw.id, 128) || seenIds.has(raw.id)) return null;
  if (!isNonEmptyString(raw.name, 200)) return null;
  if (!isValidHexColor(raw.color)) return null;
  if (!isOptionalStringOrNull(raw.semester_id, 128)) return null;

  seenIds.add(raw.id);
  const rawSemId = typeof raw.semester_id === 'string' ? raw.semester_id : null;
  return {
    id: raw.id,
    name: raw.name.trim(),
    color: raw.color,
    semester_id: rawSemId && validSemesterIds.has(rawSemId) ? rawSemId : null,
  };
}

function isDefaultPendingStatus(status) {
  return (
    status.category === 'EXCLUDED' &&
    typeof status.label === 'string' &&
    status.label.trim().toLowerCase() === 'pending'
  );
}

function sanitizeShareStatus(raw, seenIds) {
  if (!isPlainObject(raw)) return null;
  if (!isNonEmptyString(raw.id, 128) || seenIds.has(raw.id)) return null;
  if (!isNonEmptyString(raw.label, 100)) return null;
  if (!VALID_CATEGORIES.has(raw.category)) return null;
  if (!isValidHexColor(raw.color)) return null;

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
  };
  if (sortOrder !== undefined) clean.sort_order = sortOrder;
  return clean;
}

function sanitizeShareSlotType(raw, seenIds) {
  if (!isPlainObject(raw)) return null;
  if (!isNonEmptyString(raw.id, 128) || seenIds.has(raw.id)) return null;
  if (!isNonEmptyString(raw.name, 200)) return null;
  if (!isValidTimeStr(raw.start_time) || !isValidTimeStr(raw.end_time)) return null;
  if (!VALID_WEIGHTING_MODES.has(raw.weighting_mode)) return null;
  const dur = Number(raw.default_duration_hours);
  if (!Number.isFinite(dur) || dur < 0 || dur > 24) return null;

  seenIds.add(raw.id);
  return {
    id: raw.id,
    name: raw.name.trim(),
    start_time: raw.start_time,
    end_time: raw.end_time,
    weighting_mode: raw.weighting_mode,
    default_duration_hours: dur,
  };
}

function sanitizeShareSemester(raw, seenIds) {
  if (!isPlainObject(raw)) return null;
  if (!isNonEmptyString(raw.id, 128) || seenIds.has(raw.id)) return null;
  if (!isNonEmptyString(raw.name, 200)) return null;
  if (!isValidDateStr(raw.start_date) || !isValidDateStr(raw.end_date)) return null;
  if (raw.end_date < raw.start_date) return null;

  seenIds.add(raw.id);
  return {
    id: raw.id,
    name: raw.name.trim(),
    start_date: raw.start_date,
    end_date: raw.end_date,
  };
}

function sanitizeShareSettings(raw, validSemesterIds) {
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw)) return null;

  const clean = {};
  let hasField = false;

  if (raw.timeline_start_hour !== undefined) {
    const num = Number(raw.timeline_start_hour);
    if (!Number.isInteger(num) || num < 0 || num > 22) return null;
    clean.timeline_start_hour = num;
    hasField = true;
  }

  if (raw.timeline_end_hour !== undefined) {
    const num = Number(raw.timeline_end_hour);
    if (!Number.isInteger(num) || num < 1 || num > 24) return null;
    clean.timeline_end_hour = num;
    hasField = true;
  }

  if (
    clean.timeline_start_hour !== undefined &&
    clean.timeline_end_hour !== undefined &&
    clean.timeline_end_hour <= clean.timeline_start_hour
  ) {
    return null;
  }

  if (raw.target_percentage !== undefined) {
    const num = Number(raw.target_percentage);
    if (!Number.isFinite(num) || num < 1 || num > 100) return null;
    clean.target_percentage = Math.round(num * 100) / 100;
    hasField = true;
  }

  if (raw.week_starts_on !== undefined) {
    if (raw.week_starts_on !== 0 && raw.week_starts_on !== 1) return null;
    clean.week_starts_on = raw.week_starts_on;
    hasField = true;
  }

  if (raw.active_semester_id !== undefined) {
    if (!isOptionalStringOrNull(raw.active_semester_id, 128)) return null;
    if (raw.active_semester_id === null) {
      clean.active_semester_id = null;
      hasField = true;
    } else if (
      typeof raw.active_semester_id === 'string' &&
      validSemesterIds.has(raw.active_semester_id)
    ) {
      clean.active_semester_id = raw.active_semester_id;
      hasField = true;
    }
  }

  return hasField ? clean : undefined;
}

function sanitizeShareTimetable(raw, validSubjectIds, validSlotIds) {
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw)) return null;
  if (!isPlainObject(raw.seriesMeta) || !Array.isArray(raw.sessions)) return null;
  if (raw.sessions.length > MAX_SHARE_TIMETABLE_SESSIONS) return null;

  const FORBIDDEN_RECORD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const seriesMetaRaw = raw.seriesMeta;
  const parsedSeriesMeta = Object.create(null);
  for (const [seriesId, rawRule] of Object.entries(seriesMetaRaw)) {
    if (!isNonEmptyString(seriesId, 128)) return null;
    if (
      FORBIDDEN_RECORD_KEYS.has(seriesId) ||
      FORBIDDEN_RECORD_KEYS.has(seriesId.trim())
    ) {
      return null;
    }
    const rule = sanitizeRecurrenceRule(rawRule);
    if (!rule || rule === 'INVALID') return null;
    parsedSeriesMeta[seriesId] = rule;
  }

  const sessions = [];
  const usedSeriesIds = new Set();
  for (const item of raw.sessions) {
    if (!isPlainObject(item)) return null;
    if (!isValidDateStr(item.date)) return null;
    if (!isValidTimeStr(item.start_time) || !isValidTimeStr(item.end_time)) return null;
    if (!isNonEmptyString(item.subject_id, 128) || !validSubjectIds.has(item.subject_id)) {
      return null;
    }
    if (!isOptionalStringOrNull(item.slot_type_id, 128)) return null;
    const points = Number(item.points);
    if (!Number.isFinite(points) || points < 0 || points > 10_000) return null;
    if (!isOptionalStringOrNull(item.recurrence_id, 128)) return null;

    let recurrenceId = null;
    if (typeof item.recurrence_id === 'string' && item.recurrence_id.trim()) {
      const trimmedRecId = item.recurrence_id.trim();
      if (!Object.prototype.hasOwnProperty.call(parsedSeriesMeta, trimmedRecId)) {
        return null;
      }
      recurrenceId = trimmedRecId;
      usedSeriesIds.add(trimmedRecId);
    }

    const rawSlotId = typeof item.slot_type_id === 'string' ? item.slot_type_id : null;
    sessions.push({
      date: item.date,
      start_time: item.start_time,
      end_time: item.end_time,
      subject_id: item.subject_id,
      slot_type_id: rawSlotId && validSlotIds.has(rawSlotId) ? rawSlotId : null,
      points: Math.round(points * 100) / 100,
      ...(recurrenceId ? { recurrence_id: recurrenceId } : {}),
    });
  }

  if (sessions.length === 0) return undefined;

  const seriesMeta = {};
  for (const usedId of usedSeriesIds) {
    if (FORBIDDEN_RECORD_KEYS.has(usedId)) return null;
    seriesMeta[usedId] = parsedSeriesMeta[usedId];
  }

  return { seriesMeta, sessions };
}

/**
 * Validates and returns a canonical SharePayloadV1 object, or null if invalid/empty.
 */
export function sanitizeSharePayload(data) {
  if (!isPlainObject(data) || data.version !== 1) {
    return null;
  }

  let title;
  if (data.title !== undefined && data.title !== null) {
    if (typeof data.title !== 'string' || data.title.length > 160) return null;
    const trimmed = data.title.trim().slice(0, 80);
    if (trimmed) title = trimmed;
  }

  let description;
  if (data.description !== undefined && data.description !== null) {
    if (typeof data.description !== 'string' || data.description.length > 480) return null;
    const trimmed = data.description.trim().slice(0, 240);
    if (trimmed) description = trimmed;
  }

  for (const arrKey of ['subjects', 'statuses', 'slotTypes', 'semesters']) {
    if (data[arrKey] !== undefined) {
      if (!Array.isArray(data[arrKey]) || data[arrKey].length > MAX_SHARE_CONFIG_ITEMS) {
        return null;
      }
    }
  }

  const semesterIds = new Set();
  const semesters = [];
  if (data.semesters) {
    for (const item of data.semesters) {
      const clean = sanitizeShareSemester(item, semesterIds);
      if (!clean) return null;
      semesters.push(clean);
    }
  }

  const subjectIds = new Set();
  const subjects = [];
  if (data.subjects) {
    for (const item of data.subjects) {
      const clean = sanitizeShareSubject(item, subjectIds, semesterIds);
      if (!clean) return null;
      subjects.push(clean);
    }
  }

  const statusIds = new Set();
  const statuses = [];
  if (data.statuses) {
    for (const item of data.statuses) {
      const clean = sanitizeShareStatus(item, statusIds);
      if (!clean) return null;
      if (isDefaultPendingStatus(clean)) continue;
      statuses.push(clean);
    }
  }

  const slotIds = new Set();
  const slotTypes = [];
  if (data.slotTypes) {
    for (const item of data.slotTypes) {
      const clean = sanitizeShareSlotType(item, slotIds);
      if (!clean) return null;
      slotTypes.push(clean);
    }
  }

  const settings = sanitizeShareSettings(data.settings, semesterIds);
  if (settings === null) return null;

  const timetable = sanitizeShareTimetable(data.timetable, subjectIds, slotIds);
  if (timetable === null) return null;

  const hasContent =
    subjects.length > 0 ||
    statuses.length > 0 ||
    slotTypes.length > 0 ||
    semesters.length > 0 ||
    settings !== undefined ||
    timetable !== undefined;
  if (!hasContent) {
    return null;
  }

  const cleanPayload = { version: 1 };
  if (title !== undefined) cleanPayload.title = title;
  if (description !== undefined) cleanPayload.description = description;
  if (subjects.length > 0) cleanPayload.subjects = subjects;
  if (statuses.length > 0) cleanPayload.statuses = statuses;
  if (slotTypes.length > 0) cleanPayload.slotTypes = slotTypes;
  if (semesters.length > 0) cleanPayload.semesters = semesters;
  if (settings !== undefined) cleanPayload.settings = settings;
  if (timetable !== undefined) cleanPayload.timetable = timetable;
  return cleanPayload;
}

export function countSharePayloadItems(payload) {
  const subjects = Array.isArray(payload?.subjects) ? payload.subjects.length : 0;
  const statuses = Array.isArray(payload?.statuses) ? payload.statuses.length : 0;
  const slotTypes = Array.isArray(payload?.slotTypes) ? payload.slotTypes.length : 0;
  const semesters = Array.isArray(payload?.semesters) ? payload.semesters.length : 0;
  const settings = isPlainObject(payload?.settings) ? Object.keys(payload.settings).length : 0;
  const timetableSessions = Array.isArray(payload?.timetable?.sessions)
    ? payload.timetable.sessions.length
    : 0;
  const timetableSeries = isPlainObject(payload?.timetable?.seriesMeta)
    ? Object.keys(payload.timetable.seriesMeta).length
    : 0;
  return {
    subjects,
    statuses,
    slotTypes,
    semesters,
    settings,
    timetableSessions,
    timetableSeries,
  };
}

