# Attendance Tracker — Product & Data Spec

## 1. Problem

College timetable is unstable (changes 3-4 times per semester, in both timing and subject).
A fixed/rigid timetable-driven attendance tracker breaks every time the schedule changes.
Need a flexible, manual-log-based system instead.

## 2. Core Principles

- **Manual entry only.** No auto-generated sessions from a fixed timetable. The user fills in
  a cell whenever they remember (same day, next day, days later — no penalty for delay).
- **No forced present/absent dropdown.** Status is a free-form, user-defined label
  (e.g. `AAI-PR`, `AB`, `DL`, `H`, `Sub-Lecture`, etc.), same way the user already tracks
  attendance on paper/Excel.
- **Every status maps to exactly one counting behavior** (chosen once when the status is
  created, reused after that):
  - `ATTENDED` → counts toward numerator AND denominator
  - `HELD_NOT_ATTENDED` → counts toward denominator only (e.g. absent)
  - `EXCLUDED` → does not affect percentage at all (e.g. holiday, cancelled class, disabled subject)
- **Empty cell = untouched.** No implicit meaning. Does not affect percentage calculation
  at all until the user fills it in.
- **Subjects behave like "accounts"** (inspired by finance-tracker apps):
  - Each subject has running totals (points attended / points held).
  - A subject can be **disabled** in two ways without deleting history (and can be re-enabled anytime with history intact):
    - **Exclude all history**: excludes all past and future sessions from overall percentage.
    - **Disable from a date forward**: keeps sessions before the chosen date in the percentage and excludes sessions on or after that date.
- **Points, not session-count, are the unit of attendance weight.**
  - Lab / Practical slot → flat `1 point` regardless of duration (e.g. a 2-hour lab = 1 point).
  - Lecture slot → `1 point per hour` (a 1-hour lecture = 1 point, a 2-hour lecture = 2 points).
  - Weight belongs to the **slot/session type**, not the subject — if a substitute lecturer
    fills in during a lab slot, it's still worth 1 point flat; if during a lecture slot, it's
    per-hour.
  - Points default automatically based on slot type, but are **always manually editable per
    session** (handles one-off cases: shortened lecture, partial lab, extra seminar, etc.).

## 3. Substitution Handling

- Timetable may say "Practical" for a slot, but if the teacher doesn't show up, someone else
  may take a lecture in that same slot instead.
- Because entry is fully manual, this requires no special logic — the user just logs
  whatever subject actually happened that day, with the slot's point-weighting rule applied
  (fixed=1 if it's a lab slot, per-hour if it's a lecture slot).

## 4. Percentage Formula

```
Overall % = Σ(points where status = ATTENDED, and session is not excluded by subject disable rule)
          / Σ(points where status = ATTENDED OR HELD_NOT_ATTENDED, and session is not excluded by subject disable rule)
```

- Subject disable rule:
  - `disabled_mode = 'none'`: all sessions active.
  - `disabled_mode = 'all'`: all sessions excluded.
  - `disabled_mode = 'from_date'`: sessions with `session.date >= subject.disabled_from` excluded; earlier sessions remain active.
- Also compute **per-subject %** using the same formula scoped to one subject (most colleges
  require 75% per-subject, not just overall).
- `EXCLUDED` statuses and sessions excluded by a subject's disable rule are removed entirely from both
  numerator and denominator.
- Empty/untouched timeline space is not part of the calculation at all.

## 5. Data Model & Architecture

- **Architecture:** Local-First PC App & PWA (React + TypeScript + Vite + Tailwind CSS + Dexie.js / IndexedDB + `vite-plugin-pwa`), auto-saving to `data/attendance.json` via local Node server (`npm run dev` / `npm start`) with IndexedDB cache and JSON/CSV export/import.
- **Opt-in starter template & quick tour:** Starts clean with no forced onboarding wizard and no persisted dummy data. First-time users on a blank workspace see a non-blocking Quick Start card offering a 1-click starter template (`DBMS`, `ML`, `IOT` + `Present` [`ATTENDED`], `Absent` [`HELD_NOT_ATTENDED`], `Off` [`EXCLUDED`]) or preset semester template (`Sem 8`), plus a replayable guided tour (rendered with an isolated, in-memory demo preview across Timeline, Subjects, Statuses, Slot Presets, Semesters, Month View, Summary & Subject Drill-Down, Rooms & Sharing, and Backup/Templates/Cloud Sync, followed by a starter-setup/template vs. blank-canvas choice). Subjects, Statuses, and Slot Types can also be created directly from the sidebar, settings, or inline while logging a session.

### `Subject`
| Field          | Type    | Notes                                                        |
|----------------|---------|--------------------------------------------------------------|
| id             | string  | unique id                                                    |
| name           | string  | e.g. "DBMS", "DBMS Lab"                                      |
| color          | string  | hex color for pastel pill body & sidebar checkbox            |
| disabled_mode  | enum    | `none` \| `all` \| `from_date` (default `none`)              |
| disabled_from  | string? | `YYYY-MM-DD`, required when `disabled_mode = 'from_date'`    |

### `Status`
| Field       | Type    | Notes                                              |
|-------------|---------|-----------------------------------------------------|
| id          | string  | unique id                                            |
| label       | string  | free-form, user-defined, e.g. "AB", "H", "AAI-PR"   |
| category    | enum    | `ATTENDED` \| `HELD_NOT_ATTENDED` \| `EXCLUDED`      |
| color       | string  | hex color for grid event pill display               |

### `SlotType` (reusable time-slot preset with default point-weighting)
| Field                 | Type   | Notes                                         |
|-----------------------|--------|------------------------------------------------|
| id                    | string | unique id                                       |
| name                  | string | e.g. "Lab 8:15-10:15", "Lecture 10:30-11:30"    |
| start_time            | string | `"HH:mm"`, e.g. `"08:15"`                       |
| end_time              | string | `"HH:mm"`, e.g. `"10:15"`                       |
| weighting_mode        | enum   | `FIXED` (=1 point) \| `PER_HOUR` (1 point/hour) |
| default_duration_hours| number | derived from start/end, used for `PER_HOUR`     |

### `Session` (one logged event pill on the timeline)
| Field       | Type    | Notes                                                        |
|-------------|---------|----------------------------------------------------------------|
| id          | string  | unique id                                                       |
| date        | date    | calendar date (`YYYY-MM-DD`)                                    |
| start_time  | string  | `"HH:mm"` (inherited from SlotType or custom on timeline)       |
| end_time    | string  | `"HH:mm"` (inherited from SlotType or custom on timeline)       |
| slot_type_id| string? | optional FK → SlotType (when using a configured slot preset)    |
| subject_id  | string  | FK → Subject                                                    |
| status_id   | string  | FK → Status                                                     |
| points      | number  | defaults from slot_type or time weighting; manually editable    |
| note        | string? | optional free text                                              |

> Untouched timeline space simply means **no Session row exists** for that date + time.
> Nothing is stored, nothing is computed, until the user adds one.

## 6. Views

### A. Horizontal Google Calendar Grid View (primary)
- **Google Calendar Material 3 layout rotated horizontally**:
  - **Dates as rows** going down in a sticky left date rail (`SUN 13`, `MON 14`, today highlighted in a blue circle).
  - **Proportional continuous time ruler** across the top (`07:00` → `20:00`, configurable in settings) with hourly gridlines, subtle `SlotType` lane hints, and a live vertical red current-time marker on today's row.
  - **Top bar & left sidebar** modeled after Google Calendar: `+ Create` / `+ Log` pill button, mini month calendar for jumping dates, compact overall attendance card, and a **"Subjects"** checklist (showing each subject's `%`, toggling active vs. disabled with choice of *Exclude all history* or *Disable from date forward*).
- **Event pills colored by Subject + vertical Status bar**:
  - Each logged session renders proportionally from `start_time` to `end_time` with a soft pastel fill derived from `Subject.color`, dark readable text, and a bold left vertical stripe (`5px`) + badge colored by `Status.color`, displaying Subject + Status label (and points).
  - Left sidebar subject checkboxes match each subject's `Subject.color`.
- **Anchored popovers**:
  - Clicking empty timeline space opens a quick-entry popover pre-filled with that date & clicked time (snapping to an overlapping `SlotType` if configured).
  - Clicking a filled pill opens a detail popover to edit or delete it.

### B. Dashboard / Summary View
- Accessible via the top-right Google Calendar-style segmented toggle (`Grid | Summary`).
- Overall attendance % and total attended / held points.
- Per-subject attendance % cards/table, each showing attended points / held points, 75% threshold indicator, and disable/enable controls (*Exclude all history* or *Disable from date forward*).

## 7. Explicit Non-Goals (per user decisions during spec discussion)

- No auto-generated sessions from a recurring timetable.
- No forced present/absent binary status — status is always a free-form label mapped to
  one of the 3 categories.
- No timetable "versioning" system — the user logs what actually happened on the timeline.
- No nudges/reminders required for missed logging days (acceptable to backfill anytime).
- No initial forced wizard or dummy sample sessions — clean blank calendar start with optional opt-in starter subjects/statuses and replayable tour.

## 8. Future Considerations (not yet built by default)

- Whether a substituted-in lecture inside a lab slot should ever retroactively "owe" a
  makeup lab session (left as a manual/flag feature if needed later, not built by default).
- Bulk-entry (e.g. mark a whole week at once) to speed up backfilling multiple missed days.
- Optional cloud sync adapter on top of the local Dexie repository.
