import {
  STORAGE_KEY,
  BAR_WEIGHT_KG,
  createSession,
  emptyProgress,
  increaseDue,
  mergeProgress,
  plateLoading,
  PLATE_SIZES_KG,
  parseProgressJSON,
  serializeProgress
} from "./model.mjs";

const picker = document.querySelector("#workout-picker");
const progressPanels = document.querySelectorAll(".progress-panel");
const workoutOptions = document.querySelector("#workout-options");
const activeContainer = document.querySelector("#active-workout");
const activeBanner = document.querySelector("#active-banner");
const statusElement = document.querySelector("#app-status");
const noticeElement = document.querySelector("#app-notice");
const historyCount = document.querySelector("#history-count");
const historyList = document.querySelector("#history-list");
const sampleLine = document.querySelector("#sample-line");
const trendControls = document.querySelector(".trend-controls");
const trendExerciseSelect = document.querySelector("#trend-exercise");
const trendMetricSelect = document.querySelector("#trend-metric");
const trendChart = document.querySelector("#trend-chart");
const plateOptions = document.querySelector("#plate-options");
const exportButton = document.querySelector("#export-button");
const importButton = document.querySelector("#import-button");
const importFile = document.querySelector("#import-file");
const newWorkoutButton = document.querySelector("#new-workout");
const workoutForm = document.querySelector("#workout-form");
const workoutFormTitle = document.querySelector("#workout-form-title");
const exerciseEditor = document.querySelector("#exercise-editor");
const deleteWorkoutButton = document.querySelector("#delete-workout");
const plateDialog = document.querySelector("#plate-dialog");
const plateTotal = document.querySelector("#plate-total");
const plateSide = document.querySelector("#plate-side");
const settingsPanel = document.querySelector("#settings-panel");
const historyDialog = document.querySelector("#history-dialog");
const historyTitle = document.querySelector("#history-title");
const historyRows = document.querySelector("#history-rows");
const plateNote = document.querySelector("#plate-note");
const X_ICON = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m6 6 12 12M18 6 6 18"/></svg>';
const PAUSE_ICON = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8 5v14M16 5v14"/></svg>';
const PLAY_ICON = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m7 4 13 8-13 8Z"/></svg>';
const STOP_ICON = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="6" y="6" width="12" height="12" rx="1"/></svg>';

let storageReadError = null;
let storageWriteError = null;
let statusError = null;
let shownStatus = "";
let noticeTimer = null;
let timerInterval = null;
const REST_FADE_MS = 1000;
let restFadeTimer = null;
let restWasZero = false;
let restLeaving = false;
let showingWorkout = false;
let editingSet = null;
let editingWorkoutId = null;
let expandedWorkoutKey = null;
let audioContext = null;
let trendMetric = "oneRm";
// shortcut: expanded non-current cards; resets on reload, only the current exercise is expanded by default.
const expandedExercises = new Set();

function loadProgress() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved ? parseProgressJSON(saved) : emptyProgress();
  } catch (error) {
    storageReadError = `Saved progress could not be read (${error.message}). Import a backup to continue without overwriting it.`;
    return emptyProgress();
  }
}

let progress = loadProgress();

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function formatDuration(seconds) {
  const value = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, "0")}`;
}

function formatDurationLong(seconds) {
  const value = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  return hours ? `${hours}h ${String(minutes).padStart(2, "0")}m` : `${minutes}m`;
}

function formatDate(value) {
  const date = new Date(value);
  const pad = (number) => String(number).padStart(2, "0");
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
function formatWeight(weight) {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(weight);
}

function formatSetsSummary(sets) {
  return sets.map((set) => `${set.weight == null ? "bodyweight" : formatWeight(set.weight)}×${set.reps}`).join(", ");
}

function loggedSetCount(session) {
  return session.exercises.reduce((count, exercise) => count + exercise.sets.filter((set) => Number.isInteger(set.reps)).length, 0);
}

// shortcut: history lookup matches exercise names; use stable IDs if renames should carry history forward.
function findExerciseHistory(exercise) {
  const name = exercise.name.trim().toLocaleLowerCase();
  const entries = [];
  for (const session of progress.history) {
    const trackedAt = session.finishedAt ?? session.startedAt;
    const timestamp = Date.parse(trackedAt);
    for (const previous of session.exercises) {
      if (previous.name.trim().toLocaleLowerCase() !== name) continue;
      const sets = previous.sets.filter((set) => set.reps !== null);
      if (sets.length) entries.push({ timestamp, sets });
    }
  }
  return entries.sort((a, b) => b.timestamp - a.timestamp);
}

function findLastTracking(exercise) {
  const name = exercise.name.trim().toLocaleLowerCase();
  let last = null;
  for (const session of progress.history) {
    const trackedAt = session.finishedAt ?? session.startedAt;
    const timestamp = Date.parse(trackedAt);
    for (const previous of session.exercises) {
      if (previous.name.trim().toLocaleLowerCase() !== name || !previous.sets.some((set) => set.reps !== null)) continue;
      if (!last || timestamp > last.timestamp) last = { sets: previous.sets, timestamp };
    }
  }
  return last;
}

function suggestNextSet(exercise) {
  const last = findLastTracking(exercise);
  if (last) {
    // Same set number last workout first; the most recent logged set only as a fallback.
    const sameSet = last.sets[exercise.sets.length];
    if (sameSet) return { weight: sameSet.weight, reps: sameSet.reps };
  }
  const own = [...exercise.sets].reverse().find((set) => set.reps !== null);
  if (own) return { weight: own.weight, reps: own.reps };
  const fallback = last ? [...last.sets].reverse().find((set) => set.reps !== null) : null;
  if (fallback) return { weight: fallback.weight, reps: fallback.reps };
  const [firstRep] = exercise.repTarget.match(/\d+/g) ?? [];
  return { weight: null, reps: firstRep ? Number(firstRep) : null };
}

function isResolved(exercise) {
  return exercise.skipped || (exercise.sets.length >= exercise.setCount && exercise.sets.every((set) => Number.isInteger(set.reps)));
}

function allResolved(session) {
  return session.exercises.every(isResolved);
}

function nextPendingExercise(session, fromIndex) {
  const { exercises } = session;
  for (let offset = 1; offset <= exercises.length; offset += 1) {
    const index = (fromIndex + offset) % exercises.length;
    if (!isResolved(exercises[index])) return exercises[index];
  }
  return null;
}

function workoutDisplayName(workout) {
  return workout.name ?? `Workout ${workout.key}`;
}

function sessionDisplayName(session) {
  return session.workoutName ?? `Workout ${session.workoutKey}`;
}

function allWorkouts() {
  return progress.customWorkouts;
}

function renderWorkoutOptions() {
  const blocked = Boolean(storageReadError);
  if (workoutForm.parentElement === workoutOptions) workoutForm.remove();
  workoutOptions.innerHTML = allWorkouts().map((workout) => {
    const lifts = workout.exercises.slice(0, 3).map((exercise) => exercise.name).join(", ");
    const name = workoutDisplayName(workout);
    const badge = workout.key.toUpperCase();
    const key = escapeHTML(workout.key);
    const displayName = escapeHTML(name);
    const count = `${workout.exercises.length} exercise${workout.exercises.length === 1 ? "" : "s"}`;
    const summary = lifts ? `${lifts}, ${count}` : count;
    const expanded = expandedWorkoutKey === workout.key;
    const listId = `workout-exercises-${key}`;
    const list = expanded
      ? `<ol class="workout-exercise-list" id="${listId}">${workout.exercises.map((exercise) => `<li><span>${escapeHTML(exercise.name)}</span><span class="workout-exercise-target">${exercise.setCount} × ${escapeHTML(exercise.repTarget)}</span></li>`).join("")}</ol>
        <button class="button-secondary workout-edit-button" type="button" data-edit-workout="${key}" aria-label="Edit ${displayName}">Edit</button>`
      : "";
    return `<div class="workout-row" data-workout-row="${key}">
      <button class="workout-start" type="button" data-start="${key}" ${blocked ? "disabled" : ""} aria-label="Start ${displayName}">
        <span class="workout-badge" aria-hidden="true">${escapeHTML(badge)}</span>
        <strong>${displayName}</strong>
      </button>
      <button class="workout-show" type="button" data-show-workout="${key}" aria-expanded="${expanded}" aria-controls="${listId}" aria-label="${expanded ? "Hide" : "Show"} exercises in ${displayName}">
        <span class="workout-show-text">${escapeHTML(summary)}</span>
        <span class="workout-chev" aria-hidden="true"></span>
      </button>
      ${list}
    </div>`;
  }).join("");
  placeWorkoutForm();
}

function placeWorkoutForm() {
  if (editingWorkoutId) {
    const row = [...workoutOptions.querySelectorAll("[data-workout-row]")].find((item) => item.dataset.workoutRow === editingWorkoutId);
    if (row) {
      row.after(workoutForm);
      return;
    }
  }
  workoutOptions.after(workoutForm);
}

function toggleWorkoutExercises(key) {
  if (!progress.customWorkouts.some((workout) => workout.key === key)) return;
  expandedWorkoutKey = expandedWorkoutKey === key ? null : key;
  if (expandedWorkoutKey) {
    editingWorkoutId = null;
    workoutForm.hidden = true;
  }
  renderWorkoutOptions();
}

function openWorkoutEditor(workout) {
  expandedWorkoutKey = null;
  openWorkoutForm(workout);
  workoutForm.hidden = false;
  renderWorkoutOptions();
  workoutForm.scrollIntoView({ behavior: "smooth", block: "nearest" });
  workoutForm.querySelector("[name='name']").focus({ preventScroll: true });
}

function renderActiveBanner() {
  // shown only on home; the session header already carries the workout name and Finish.
  const shell = activeBanner.closest(".app-shell");
  if (!progress.active || showingWorkout) {
    activeBanner.hidden = true;
    activeBanner.innerHTML = "";
    shell?.classList.remove("has-active-banner");
    return;
  }
  const session = progress.active;
  const logged = loggedSetCount(session);
  activeBanner.hidden = false;
  shell?.classList.add("has-active-banner");
  activeBanner.innerHTML = `<p class="eyebrow">In progress</p>
  <div class="banner-body">
    <div class="banner-info">
      <strong>${escapeHTML(sessionDisplayName(session))}</strong>
      <small>started ${formatDate(session.startedAt)}, ${logged} set${logged === 1 ? "" : "s"} logged</small>
    </div>
    <div class="banner-actions">
      <button class="button-primary" type="button" data-continue>Continue</button>
      <button class="button-secondary button-danger" type="button" data-finish>Finish</button>
    </div>
  </div>`;
}

function exerciseFieldset(row, index) {
  const restMinutes = Number.isFinite(row.restSeconds) ? String(row.restSeconds / 60) : "";
  return `<fieldset class="exercise-fields" data-index="${index}">
    <legend>Exercise ${index + 1}</legend>
    <label class="ex-name">Name<input name="ex-name" type="text" maxlength="100" value="${escapeHTML(row.name)}" placeholder="e.g. Back squat" required></label>
    <label>Sets<input name="ex-sets" type="number" min="1" max="30" step="1" value="${row.sets}" required></label>
    <label>Reps<input name="ex-reps" type="text" maxlength="40" value="${escapeHTML(row.repTarget)}" placeholder="e.g. 8–12" required></label>
    <label>Rest (min)<input name="ex-rest" type="number" min="0" max="60" step="0.25" value="${restMinutes}" required></label>
    <button class="icon-button button-danger" type="button" data-remove-exercise="${index}" aria-label="Remove exercise ${index + 1}">${X_ICON}</button>
  </fieldset>`;
}

function readExerciseRows() {
  return [...exerciseEditor.querySelectorAll("fieldset")].map((field) => {
    const minutes = Number(field.querySelector("[name='ex-rest']").value);
    return {
      name: field.querySelector("[name='ex-name']").value.trim(),
      sets: Number(field.querySelector("[name='ex-sets']").value),
      repTarget: field.querySelector("[name='ex-reps']").value.trim(),
      restSeconds: Number.isFinite(minutes) ? Math.round(minutes * 60) : Number.NaN
    };
  });
}

function renderExerciseEditor(rows) {
  exerciseEditor.innerHTML = rows.map(exerciseFieldset).join("");
}

function openWorkoutForm(workout) {
  editingWorkoutId = workout?.key ?? null;
  workoutFormTitle.textContent = editingWorkoutId ? "Edit workout" : "Add workout";
  deleteWorkoutButton.hidden = !editingWorkoutId;
  workoutForm.querySelector("[name='name']").value = workout?.name ?? "";
  // shortcut: auto-generated ids are "custom-…" uuids; the key field is for a short badge, leave it blank to force a real one.
  workoutForm.querySelector("[name='key']").value = workout && !workout.key.startsWith("custom-") ? workout.key : "";
  renderExerciseEditor(workout
    ? workout.exercises.map((exercise) => ({
        name: exercise.name,
        sets: exercise.setCount,
        repTarget: exercise.repTarget,
        restSeconds: exercise.restSeconds
      }))
    : [{ name: "", sets: 3, repTarget: "8–12", restSeconds: 90 }]);
}

function saveWorkout(form) {
  const data = new FormData(form);
  const name = String(data.get("name") ?? "").trim();
  const key = String(data.get("key") ?? "").trim().toUpperCase();
  if (!name || name.length > 80) {
    statusError = "Workout name must be 1–80 characters.";
    renderStatus();
    return;
  }
  if (!key || key.length > 6 || !/^[a-zA-Z0-9_-]{1,6}$/.test(key)) {
    statusError = "Badge must be 1–6 letters, numbers, - or _.";
    renderStatus();
    return;
  }
  if (progress.customWorkouts.some((workout) => workout.key !== editingWorkoutId && workout.key.toUpperCase() === key)) {
    statusError = `Badge ${key} is already used by another workout.`;
    renderStatus();
    return;
  }
  const rows = readExerciseRows();
  if (rows.length === 0) {
    statusError = "Add at least one exercise.";
    renderStatus();
    return;
  }
  for (const row of rows) {
    if (!row.name || row.name.length > 100) {
      statusError = "Each exercise needs a name of 1–100 characters.";
      renderStatus();
      return;
    }
    if (!Number.isInteger(row.sets) || row.sets < 1 || row.sets > 30) {
      statusError = "Exercise sets must be between 1 and 30.";
      renderStatus();
      return;
    }
    if (!row.repTarget || row.repTarget.length > 40) {
      statusError = "Enter a rep target like 8–12 (max 40 characters).";
      renderStatus();
      return;
    }
    if (!Number.isFinite(row.restSeconds) || row.restSeconds < 0 || row.restSeconds > 3600) {
      statusError = "Rest must be between 0 and 60 minutes.";
      renderStatus();
      return;
    }
  }
  const exercises = rows.map((row) => ({
    name: row.name,
    setCount: row.sets,
    repTarget: row.repTarget,
    restSeconds: row.restSeconds
  }));
  if (editingWorkoutId) {
    const workout = progress.customWorkouts.find((item) => item.key === editingWorkoutId);
    if (!workout) return;
    workout.key = key;
    workout.name = name;
    workout.exercises = exercises;
  } else {
    progress.customWorkouts.push({ key, name, exercises });
  }
  workoutForm.hidden = true;
  editingWorkoutId = null;
  commit();
}

function deleteCustomWorkout(key) {
  const workout = progress.customWorkouts.find((item) => item.key === key);
  if (!workout || !window.confirm(`Delete "${workout.name}"? Past sessions are kept.`)) return false;
  progress.customWorkouts = progress.customWorkouts.filter((item) => item.key !== key);
  commit();
  return true;
}

function plateButtonContent(weight) {
  const kg = Number(weight);
  const plates = kg > 0 ? plateLoading(kg, availablePlates).plates : [];
  if (!plates.length) return { html: `<span class="plate-bars is-empty" aria-hidden="true"></span><span class="plate-label">Plates</span>`, label: "Show plate loading" };
  const bars = plates.map((plate) => `<span class="plate plate-bar" data-size="${plate}"></span>`).join("");
  return {
    html: `<span class="plate-bars" aria-hidden="true">${bars}</span><span class="plate-label">Plates</span>`,
    label: `Show plate loading: ${plates.map(formatWeight).join(", ")} kg per side`
  };
}

function plateButtonMarkup(weight) {
  const content = plateButtonContent(weight);
  return `<button class="plate-button" type="button" data-plates title="Plate loading" aria-label="${content.label}">${content.html}</button>`;
}

function syncPlateButton(form) {
  const button = form?.querySelector("[data-plates]");
  if (!button) return;
  const content = plateButtonContent(form.elements.namedItem("weight")?.value ?? "");
  button.innerHTML = content.html;
  button.setAttribute("aria-label", content.label);
}

document.addEventListener("input", (event) => {
  if (event.target.closest(".set-editor input[name='weight']")) syncPlateButton(event.target.closest("form"));
});

function renderSetLog(exercise) {
  const id = escapeHTML(exercise.id);
  if (exercise.sets.length === 0) return "";
  const rows = exercise.sets.map((set, index) => {
    const editing = set.reps === null || (editingSet?.exerciseId === exercise.id && editingSet.index === index);
    if (editing) {
      return `<li class="set-edit-row">
        <span class="set-number">Set ${index + 1}</span>
        <form class="set-editor" data-save-set data-exercise-id="${id}" data-set-index="${index}">
          <label>Weight (kg)<input name="weight" type="number" inputmode="decimal" min="0" step="any" placeholder="bw" title="Leave blank for bodyweight" value="${set.weight ?? ""}"></label>
          <label>Reps<input name="reps" type="number" inputmode="numeric" min="1" max="500" step="1" value="${set.reps ?? ""}" required></label>
          ${plateButtonMarkup(set.weight ?? "")}
          <button class="button-primary" type="submit">Save</button>
        </form>
        <div class="set-edit-actions">
          <button type="button" data-cancel-edit>Cancel</button>
          <button class="button-danger" type="button" data-delete-set="${id}" data-set-index="${index}">Delete set</button>
        </div>
      </li>`;
    }
    return `<li class="set-row" data-edit-set="${id}" data-set-index="${index}" role="button" tabindex="0" title="Edit set ${index + 1}" aria-label="Edit set ${index + 1}">
      <span class="set-number">Set ${index + 1}</span>
      <span class="set-values">${set.weight == null ? "<em>bodyweight</em>" : `${formatWeight(set.weight)}<small> kg</small>`} × ${set.reps}<small> reps</small></span>
    </li>`;
  }).join("");
  return `<ol class="set-log">${rows}</ol>`;
}

function renderQuickAdd(exercise, isCurrent) {
  if (!isCurrent && !expandedExercises.has(exercise.id)) return "";
  const id = escapeHTML(exercise.id);
  const suggestion = suggestNextSet(exercise);
  return `<form class="set-editor quick-add" data-quick-set data-exercise-id="${id}">
    <span class="set-number">Set ${exercise.sets.length + 1}</span>
    <label>Weight (kg)<input name="weight" type="number" inputmode="decimal" min="0" step="any" placeholder="bw" title="Leave blank for bodyweight" value="${suggestion.weight ?? ""}"></label>
    <label>Reps<input name="reps" type="number" inputmode="numeric" min="1" max="500" step="1" value="${suggestion.reps ?? ""}" required></label>
    ${plateButtonMarkup(suggestion.weight ?? "")}
    <button class="button-primary" type="submit">Log</button>
  </form>`;
}

function renderGhostSets(exercise) {
  const last = findLastTracking(exercise);
  const lastSets = last ? last.sets.filter((set) => set.reps !== null) : [];
  const ghosts = lastSets.slice(exercise.sets.length + 1);
  if (!ghosts.length) return "";
  return `<ol class="ghost-list">${ghosts.map((set, offset) => {
    const number = exercise.sets.length + 2 + offset;
    const plain = `${set.weight == null ? "bodyweight" : `${formatWeight(set.weight)} kg`} × ${set.reps} reps`;
    return `<li class="set-row is-ghost" aria-label="Set ${number} not logged yet; last time ${plain}">
      <span class="set-number">Set ${number}</span>
      <span class="set-values">${set.weight == null ? "<em>bodyweight</em>" : `${formatWeight(set.weight)}<small> kg</small>`} × ${set.reps}<small> reps</small></span>
    </li>`;
  }).join("")}</ol>`;
}

function renderExercise(exercise, index, session, visibleCount) {
  const id = escapeHTML(exercise.id);
  const name = escapeHTML(exercise.name);
  const isCurrent = session.currentExerciseId === exercise.id;
  const resolved = isResolved(exercise);
  const logged = exercise.sets.filter((set) => set.reps !== null);
  const last = findLastTracking(exercise);
  const due = Boolean(last) && increaseDue(increaseIndicatorMode, last.sets, exercise.setCount, exercise.repTarget);
  const dueTitle = increaseIndicatorMode === "max"
    ? "Increase weight: every prescribed set last workout hit the top of the rep range."
    : "Increase weight: every prescribed set last workout was in the rep range.";
  const dueMark = due ? `<span class="increase-dot" role="img" aria-label="${dueTitle}" title="${dueTitle}"></span>` : "";

  if (!isCurrent && !expandedExercises.has(id)) {
    const summary = logged.length > 0
      ? escapeHTML(formatSetsSummary(logged))
      : `${exercise.setCount} × ${escapeHTML(exercise.repTarget)}`;
    const state = resolved
      ? '<span class="exercise-state" aria-hidden="true">Done ✓</span>'
      : logged.length > 0
        ? `<span class="exercise-state is-partial" aria-hidden="true">${logged.length}/${exercise.setCount}</span>`
        : "";
    return `<li class="exercise-card is-collapsed" data-exercise-card="${id}">
      <button class="exercise-toggle" type="button" data-expand="${id}" aria-expanded="false" aria-label="Expand ${name}${due ? `. ${dueTitle}` : ""}">
        <span class="exercise-index">${String(index + 1).padStart(2, "0")}</span>
        <span class="exercise-body">
          <strong>${name}</strong>
          ${dueMark}
          <span class="exercise-summary">${summary}</span>
          ${state}
        </span>
      </button>
    </li>`;
  }

  const progressBadge = resolved ? '<span class="exercise-state">Done ✓</span>' : "";
  return `<li class="exercise-card${isCurrent ? " is-current" : ""}" data-exercise-card="${id}">
    <span class="exercise-index">${String(index + 1).padStart(2, "0")}</span>
    <div class="exercise-body">
      <div class="exercise-heading">
        ${isCurrent ? `<h3>${name}</h3><span class="exercise-target">${exercise.setCount} × ${escapeHTML(exercise.repTarget)}</span>` : `<button class="exercise-toggle" type="button" data-expand="${id}" aria-expanded="true" aria-label="Collapse ${name}${due ? `. ${dueTitle}` : ""}">
          <h3>${name}</h3><span class="exercise-target">${exercise.setCount} × ${escapeHTML(exercise.repTarget)}</span>
        </button>`}
        ${dueMark}
        ${progressBadge}
        <details class="exercise-menu">
          <summary aria-label="Actions for ${name}" aria-haspopup="true">⋯</summary>
          <div class="exercise-menu-items">
            <button type="button" data-move="up" data-exercise-id="${id}" ${index === 0 ? "disabled" : ""}>Move up</button>
            <button type="button" data-move="down" data-exercise-id="${id}" ${index === visibleCount - 1 ? "disabled" : ""}>Move down</button>
            <button type="button" data-rename-toggle="${id}" aria-expanded="false">Rename</button>
            <button type="button" data-history="${id}">History</button>
            <button class="button-danger" type="button" data-delete="${id}">Delete exercise</button>
          </div>
        </details>
      </div>
      ${renderSetLog(exercise)}
      ${renderQuickAdd(exercise, isCurrent)}
      ${renderGhostSets(exercise)}
      <form class="rename-form" data-rename-exercise data-exercise-id="${id}" hidden>
        <input name="name" type="text" maxlength="100" required value="${name}" aria-label="New name for ${name}">
        <button class="button-secondary" type="submit">Save</button>
      </form>
    </div>
  </li>`;
}

function renderRestBar(session) {
  const remaining = remainingRestSeconds(session);
  const finished = remaining === 0;
  return `<div class="rest-bar${finished ? " is-done" : ""}${restLeaving ? " is-leaving" : ""}" role="timer">
    <div class="rest-fill" data-rest-fill></div>
    <div class="rest-info">
      <strong class="rest-clock" data-rest-clock aria-label="Rest timer">${formatDuration(remaining)}</strong>
      <span class="rest-total" data-rest-total>${finished ? "Ready" : `/ ${formatDuration(session.restTargetSeconds)}`}</span>
    </div>
    <div class="rest-controls">
      <button class="rest-step" type="button" data-rest-adjust="-15" title="Subtract 15 seconds" aria-label="Subtract 15 seconds" ${finished ? "disabled" : ""}>−15s</button>
      <button class="rest-step" type="button" data-rest-adjust="30" title="Add 30 seconds" aria-label="Add 30 seconds">+30s</button>
      <button class="icon-button" type="button" data-rest-pause title="${session.restStartedAt ? "Pause" : "Continue"}" aria-label="${session.restStartedAt ? "Pause" : "Continue"} rest timer" ${finished ? "disabled" : ""}>${session.restStartedAt ? PAUSE_ICON : PLAY_ICON}</button>
      <button class="icon-button" type="button" data-rest-stop title="Dismiss" aria-label="Dismiss rest timer">${STOP_ICON}</button>
    </div>
  </div>`;
}

function renderActiveWorkout(session) {
  const exercises = session.exercises.filter((exercise) => !exercise.skipped);
  const done = exercises.filter(isResolved).length;
  const readyToFinish = allResolved(session);
  return `<div class="session-heading">
    <button class="button-secondary" type="button" data-back>Back</button>
    <h2>${escapeHTML(sessionDisplayName(session))}</h2>
    <span class="session-progress">${done}<small>/${exercises.length} done</small></span>
    <button class="${readyToFinish ? "button-primary" : "button-secondary button-danger"}" type="button" data-finish title="Save logged sets and close">Finish</button>
  </div>
  <ol class="exercise-list">${exercises.map((exercise, index) => renderExercise(exercise, index, session, exercises.length)).join("")}</ol>
  ${exercises.length ? "" : "<p class=\"empty-state\">No exercises left in this workout.</p>"}
  <button class="button-secondary add-exercise" type="button" data-add-toggle aria-expanded="false">+ Add exercise</button>
  <form class="rename-form" data-add-form hidden>
    <input name="name" type="text" maxlength="100" required aria-label="New exercise name">
    <button class="button-secondary" type="submit">Save</button>
  </form>
  ${session.restExerciseId ? renderRestBar(session) : ""}`;
}

function renderHistory() {
  const active = progress.active;
  historyCount.textContent = String(progress.history.length + (active ? 1 : 0));
  sampleLine.hidden = Boolean(active) || progress.history.length > 0;
  if (progress.history.length === 0 && !active) {
    historyList.innerHTML = "<p class=\"empty-state\">Finished workouts will appear here.</p>";
    return;
  }

  const canResume = !progress.active;
  const exerciseRows = (session) => session.exercises.map((exercise) => {
    const sets = exercise.sets.length
      ? `<table class="history-sets">
        <thead><tr><th scope="col">Set</th><th scope="col">Weight</th><th scope="col">Reps</th></tr></thead>
        <tbody>${exercise.sets.map((set, setIndex) => `<tr><td>${setIndex + 1}</td><td>${set.weight == null ? "—" : `${formatWeight(set.weight)} kg`}</td><td>${set.reps === null ? "—" : set.reps}</td></tr>`).join("")}</tbody>
      </table>`
      : "<p class=\"muted\">No sets logged.</p>";
    return `<li><strong>${escapeHTML(exercise.name)}</strong>${sets}</li>`;
  }).join("");
  const activeSets = active ? loggedSetCount(active) : 0;
  const activeEntry = active ? `<div class="history-entry is-active">
    <div class="history-entry-header">
      <span class="history-index">Now</span>
      <details class="history-record">
        <summary>
          <span>${escapeHTML(sessionDisplayName(active))}</span>
          <span class="history-meta"><span class="history-stats">${activeSets} set${activeSets === 1 ? "" : "s"}</span><span class="history-active">In progress</span></span>
        </summary>
        <ol class="history-exercises">${exerciseRows(active)}</ol>
      </details>
    </div>
  </div>` : "";
  historyList.innerHTML = activeEntry + progress.history.map((session, index) => {
    const sessionId = escapeHTML(session.id);
    const duration = formatDurationLong((Date.parse(session.finishedAt) - Date.parse(session.startedAt)) / 1000);
    const sets = loggedSetCount(session);
    return `<div class=\"history-entry\">
      <div class="history-entry-header">
        <span class="history-index">${index + 1}</span>
        <details class=\"history-record\">
          <summary>
            <span>${escapeHTML(sessionDisplayName(session))}</span>
            <span class="history-meta"><span class="history-stats">${sets} set${sets === 1 ? "" : "s"}, ${duration}</span><span class="muted">${formatDate(session.finishedAt)}</span></span>
          </summary>
          <ol class=\"history-exercises\">${exerciseRows(session)}</ol>
        </details>
        <div class="history-actions">
          <button class=\"icon-button\" type=\"button\" data-resume-history=\"${sessionId}\" title=\"Resume workout\" aria-label=\"Resume workout ${session.workoutKey}\" ${canResume ? "" : "disabled"}>${PLAY_ICON}</button>
          <button class=\"icon-button button-danger\" type=\"button\" data-delete-history=\"${sessionId}\" title=\"Delete workout\" aria-label=\"Delete workout ${session.workoutKey}\">${X_ICON}</button>
        </div>
      </div>
    </div>`;
  }).join("");
}

function resumeHistoryWorkout(id) {
  if (progress.active) return;
  const index = progress.history.findIndex((session) => session.id === id);
  if (index < 0) return;
  const [session] = progress.history.splice(index, 1);
  session.finishedAt = null;
  session.exercises.forEach((exercise) => {
    if (exercise.sets.some((set) => Number.isInteger(set.reps))) exercise.skipped = false;
  });
  session.currentExerciseId = session.exercises.find((exercise) => !isResolved(exercise))?.id ?? null;
  clearRestTimer(session);
  progress.active = session;
  showingWorkout = true;
  editingSet = null;
  expandedExercises.clear();
  commit();
}

function deleteHistoryWorkout(id) {
  const session = progress.history.find((item) => item.id === id);
  if (!session || !window.confirm(`Delete finished ${sessionDisplayName(session)} from history?`)) return;
  progress.history = progress.history.filter((item) => item.id !== id);
  commit();
}

// shortcut: trend series matches exercise names; same rename caveat as findLastTracking.
function trendSeries(nameKey) {
  const seen = [];
  for (let index = progress.history.length - 1; index >= 0; index--) {
    const session = progress.history[index];
    const exercise = session.exercises.find((item) => item.name.trim().toLocaleLowerCase() === nameKey);
    const logged = exercise?.sets.filter((set) => set.reps !== null) ?? [];
    if (!logged.length) continue;
    const timestamp = Date.parse(session.finishedAt ?? session.startedAt);
    if (trendMetric === "volume") {
      seen.push({ timestamp, value: logged.reduce((total, set) => total + (set.weight ?? 0) * set.reps, 0) });
    } else {
      // Epley estimate over sets with a weight; bodyweight-only sets are skipped.
      const best = logged.filter((set) => set.weight != null).map((set) => set.weight * (1 + set.reps / 30));
      if (best.length) seen.push({ timestamp, value: Math.max(...best) });
    }
  }
  return seen;
}

function renderTrend() {
  const names = [];
  const nameKeys = new Set();
  for (const session of progress.history) {
    for (const exercise of session.exercises) {
      const key = exercise.name.trim().toLocaleLowerCase();
      if (!key || nameKeys.has(key)) continue;
      nameKeys.add(key);
      names.push({ key, label: exercise.name.trim() });
    }
  }
  names.sort((a, b) => a.label.localeCompare(b.label));
  const previous = trendExerciseSelect.value;
  trendExerciseSelect.innerHTML = names.map((item) => `<option value="${escapeHTML(item.key)}">${escapeHTML(item.label)}</option>`).join("");
  if (names.some((item) => item.key === previous)) trendExerciseSelect.value = previous;
  trendExerciseSelect.disabled = !names.length;
  trendMetricSelect.disabled = !names.length;
  trendControls.hidden = !names.length;
  if (!names.length) {
    trendChart.innerHTML = `<p class="muted">No workouts logged yet.</p>`;
    return;
  }
  const series = trendSeries(trendExerciseSelect.value || names[0].key);
  if (series.length < 2) {
    trendChart.innerHTML = `<p class="muted">Not enough sessions with this exercise yet — log it twice to see a trend.</p>`;
    return;
  }
  const left = 56;
  const right = 12;
  const top = 10;
  const bottom = 26;
  const width = 640;
  const height = 190;
  const values = series.map((point) => point.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const minTime = series[0].timestamp;
  const maxTime = series[series.length - 1].timestamp;
  const timeSpan = maxTime - minTime || 1;
  const x = (timestamp) => left + ((timestamp - minTime) / timeSpan) * (width - left - right);
  const y = (value) => top + (1 - (value - min) / span) * (height - top - bottom);
  const points = series.map((point) => `${x(point.timestamp).toFixed(1)},${y(point.value).toFixed(1)}`);
  const first = series[0];
  const last = series[series.length - 1];
  const delta = last.value - first.value;
  const deltaText = delta === 0 ? "no change" : `${delta > 0 ? "+" : "−"}${formatWeight(Math.abs(delta))} (${delta > 0 ? "+" : "−"}${formatWeight((Math.abs(delta) / first.value) * 100)}%)`;
  const unit = trendMetric === "volume" ? "kg" : "kg";
  const axisLabel = (value) => (value >= 1000 ? `${formatWeight(value / 1000)}k` : formatWeight(value));
  trendChart.innerHTML = `
    <p class="trend-delta">${formatWeight(first.value)} → ${formatWeight(last.value)} ${unit}, ${deltaText}</p>
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHTML(trendExerciseSelect.value)} ${trendMetric === "volume" ? "volume" : "estimated one-rep max"} over time">
      <polyline fill="none" stroke="var(--accent)" stroke-width="2" points="${points.join(" ")}"/>
      ${series.map((point, index) => `<circle cx="${x(point.timestamp).toFixed(1)}" cy="${y(point.value).toFixed(1)}" r="${index === series.length - 1 ? 4 : 2.5}" fill="${index === series.length - 1 ? "var(--accent)" : "var(--muted)"}"><title>${formatDate(point.timestamp)}, ${formatWeight(point.value)} ${unit}</title></circle>`).join("")}
      <text x="${left}" y="${height - 6}" fill="var(--muted)" font-size="11">${formatDate(minTime).slice(0, 5)}</text>
      <text x="${width - right}" y="${height - 6}" fill="var(--muted)" font-size="11" text-anchor="end">${formatDate(maxTime).slice(0, 5)}</text>
      <text x="${left - 6}" y="${y(max) + 4}" fill="var(--muted)" font-size="11" text-anchor="end">${axisLabel(max)}</text>
      <text x="${left - 6}" y="${y(min) + 4}" fill="var(--muted)" font-size="11" text-anchor="end">${axisLabel(min)}</text>
    </svg>`;
}

function renderStatus() {
  const text = storageReadError || storageWriteError || statusError || "";
  if (text === shownStatus) return;
  shownStatus = text;
  statusElement.textContent = text;
  // The line sits at the end of the page; bring a new message into view.
  if (text) statusElement.scrollIntoView({ block: "center" });
}

function remainingRestSeconds(session) {
  if (session.restRemainingSeconds !== null) return session.restRemainingSeconds;
  if (!session.restStartedAt) return 0;
  const elapsed = Math.max(0, Math.floor((Date.now() - Date.parse(session.restStartedAt)) / 1000));
  return Math.max(0, session.restTargetSeconds - elapsed);
}

function primeRestAudio() {
  const AudioContextType = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextType) return;
  try {
    audioContext ??= new AudioContextType();
    if (audioContext.state === "suspended") audioContext.resume().catch(() => {});
  } catch {}
}

function playRestSound() {
  if (!audioContext) return false;
  try {
    if (audioContext.state === "suspended") audioContext.resume().catch(() => {});
    const now = audioContext.currentTime;
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(880, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.12, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.7);
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start(now);
    oscillator.stop(now + 0.71);
    return true;
  } catch {
    return false;
  }
}

function markRestFinished(session) {
  if (!session.restSoundPlayed) session.restSoundPlayed = playRestSound();
}

function cancelRestFade() {
  if (restFadeTimer !== null) window.clearTimeout(restFadeTimer);
  restFadeTimer = null;
  restWasZero = false;
  restLeaving = false;
}

// The bar lingers 1s after the timer ends, then fades away on its own.
function scheduleRestFadeOut() {
  restWasZero = true;
  restFadeTimer = window.setTimeout(() => {
    restFadeTimer = null;
    const session = progress.active;
    if (!session?.restExerciseId || remainingRestSeconds(session) !== 0) return;
    restLeaving = true;
    render();
    restFadeTimer = window.setTimeout(() => {
      restFadeTimer = null;
      const current = progress.active;
      if (!current?.restExerciseId) return;
      clearRestTimer(current);
      saveProgress();
      render();
    }, 500);
  }, REST_FADE_MS);
}

function updateRestClock() {
  const session = progress.active;
  if (!session?.restExerciseId) {
    if (timerInterval !== null) window.clearInterval(timerInterval);
    timerInterval = null;
    return;
  }

  if (session.restStartedAt && !session.restSoundPlayed && timerInterval === null) {
    timerInterval = window.setInterval(updateRestClock, 1000);
  } else if ((!session.restStartedAt || session.restSoundPlayed) && timerInterval !== null) {
    window.clearInterval(timerInterval);
    timerInterval = null;
  }

  const remaining = remainingRestSeconds(session);
  const bar = activeContainer.querySelector(".rest-bar");
  if (bar) bar.classList.toggle("is-done", remaining === 0);
  const clock = activeContainer.querySelector("[data-rest-clock]");
  if (clock) clock.textContent = formatDuration(remaining);
  const total = activeContainer.querySelector("[data-rest-total]");
  if (total) {
    total.textContent = `${remaining === 0 ? "Ready" : `/ ${formatDuration(session.restTargetSeconds)}`}`;
  }
  const subButton = activeContainer.querySelector("[data-rest-adjust='-15']");
  if (subButton) subButton.disabled = remaining === 0;
  const pauseButton = activeContainer.querySelector("[data-rest-pause]");
  if (pauseButton) pauseButton.disabled = remaining === 0;
  const fill = activeContainer.querySelector("[data-rest-fill]");
  if (fill) fill.style.width = `${session.restTargetSeconds > 0 ? (remaining / session.restTargetSeconds) * 100 : 0}%`;
  if (remaining === 0 && !session.restSoundPlayed) {
    markRestFinished(session);
    saveProgress();
    if (timerInterval !== null) window.clearInterval(timerInterval);
    timerInterval = null;
  }
  if (remaining === 0) {
    if (!restWasZero) scheduleRestFadeOut();
  } else {
    restWasZero = false;
  }
}

function render() {
  const showingActive = Boolean(showingWorkout && progress.active);
  picker.hidden = showingActive;
  for (const panel of progressPanels) panel.hidden = showingActive;
  settingsPanel.hidden = showingActive;
  activeContainer.hidden = !showingActive;
  renderActiveBanner();
  renderWorkoutOptions();
  activeContainer.innerHTML = showingActive ? renderActiveWorkout(progress.active) : "";
  historyList.innerHTML = "";
  renderHistory();
  renderTrend();
  exportButton.disabled = Boolean(storageReadError);
  renderStatus();
  updateRestClock();
}

function saveProgress() {
  if (storageReadError) return false;
  try {
    localStorage.setItem(STORAGE_KEY, serializeProgress(progress));
    storageWriteError = null;
    return true;
  } catch {
    storageWriteError = "Could not save to this browser. Export a JSON backup before leaving this page.";
    return false;
  }
}

function commit() {
  if (storageReadError) {
    renderStatus();
    return;
  }
  saveProgress();
  statusError = null;
  render();
}

function clearNotice() {
  if (noticeTimer !== null) window.clearTimeout(noticeTimer);
  noticeTimer = null;
  noticeElement.textContent = "";
  noticeElement.hidden = true;
}

function showNotice(text, muted = false) {
  clearNotice();
  noticeElement.textContent = text;
  noticeElement.classList.toggle("is-muted", muted);
  noticeElement.hidden = !text;
  if (text) {
    noticeTimer = window.setTimeout(() => {
      noticeElement.textContent = "";
      noticeElement.hidden = true;
      noticeTimer = null;
    }, 5000);
  }
}

function startWorkout(key) {
  if (storageReadError) return;
  const workout = allWorkouts().find((item) => item.key === key);
  if (!workout) return;
  clearNotice();
  expandedWorkoutKey = null;
  editingWorkoutId = null;
  workoutForm.hidden = true;
  let savedMessage = "";
  if (progress.active) {
    const previous = progress.active;
    const logged = loggedSetCount(previous);
    if (logged > 0) {
      finalizeWorkout(previous);
      progress.history.unshift(previous);
      savedMessage = `Saved ${sessionDisplayName(previous)} — ${logged} set${logged === 1 ? "" : "s"}`;
    } else {
      clearRestTimer(previous);
    }
  }
  progress.active = createSession(workout);
  showingWorkout = true;
  editingSet = null;
  expandedExercises.clear();
  commit();
  if (savedMessage) showNotice(savedMessage);
}

function clearRestTimer(session) {
  cancelRestFade();
  session.restStartedAt = null;
  session.restExerciseId = null;
  session.restTargetSeconds = 0;
  session.restRemainingSeconds = null;
  session.restSoundPlayed = false;
}

function beginRest(session, exercise) {
  cancelRestFade();
  primeRestAudio();
  session.restStartedAt = new Date().toISOString();
  session.restExerciseId = exercise.id;
  session.restTargetSeconds = exercise.restSeconds;
  session.restRemainingSeconds = null;
  session.restSoundPlayed = false;
}

function stopRest() {
  const session = progress.active;
  if (!session?.restExerciseId) return;
  clearRestTimer(session);
  commit();
}

function adjustRest(deltaSeconds) {
  const session = progress.active;
  if (!session?.restExerciseId) return;
  const running = Boolean(session.restStartedAt);
  const remaining = remainingRestSeconds(session);
  const next = Math.max(0, Math.min(3600, remaining + deltaSeconds));
  if (next === 0) {
    session.restStartedAt = null;
    session.restRemainingSeconds = 0;
    primeRestAudio();
    markRestFinished(session);
  } else {
    session.restSoundPlayed = false;
    cancelRestFade();
    // The 100% mark stays where it is; only the remaining time moves. Past 100% the mark moves with it.
    if (next > session.restTargetSeconds) session.restTargetSeconds = next;
    if (running || (!session.restStartedAt && session.restRemainingSeconds > 0 && deltaSeconds > 0)) {
      session.restRemainingSeconds = null;
      session.restStartedAt = new Date(Date.now() - (session.restTargetSeconds - next) * 1000).toISOString();
    } else {
      session.restRemainingSeconds = next;
    }
  }
  commit();
}

function pauseOrContinueRest() {
  const session = progress.active;
  if (!session?.restExerciseId) return;
  if (session.restStartedAt) {
    session.restRemainingSeconds = remainingRestSeconds(session);
    session.restStartedAt = null;
    if (session.restRemainingSeconds === 0) {
      primeRestAudio();
      markRestFinished(session);
    }
    commit();
  } else if (session.restRemainingSeconds !== null) {
    // Resume where the bar stood instead of restarting it at full.
    const elapsed = Math.max(0, session.restTargetSeconds - session.restRemainingSeconds);
    session.restRemainingSeconds = null;
    session.restStartedAt = new Date(Date.now() - elapsed * 1000).toISOString();
    session.restSoundPlayed = false;
    primeRestAudio();
    commit();
  }
}

function readSetValues(form) {
  const reps = Number(form.elements.namedItem("reps").value);
  const rawWeight = String(form.elements.namedItem("weight").value).trim();
  const weight = rawWeight === "" ? null : Number(rawWeight);
  if (!Number.isInteger(reps) || reps < 1 || reps > 500 || (weight !== null && (!Number.isFinite(weight) || weight < 0))) {
    statusError = "Enter 1–500 reps and a nonnegative weight, or leave weight blank.";
    renderStatus();
    return null;
  }
  return { reps, weight };
}

function logQuickSet(form) {
  const session = progress.active;
  const exercise = session?.exercises.find((item) => item.id === form.dataset.exerciseId);
  if (!session || !exercise || exercise.skipped) return;
  const values = readSetValues(form);
  if (!values) return;
  exercise.sets.push({ ...values, loggedAt: new Date().toISOString() });
  if (isResolved(exercise)) expandedExercises.delete(exercise.id);
  session.currentExerciseId = session.exercises.find((item) => !isResolved(item))?.id ?? null;
  editingSet = null;
  beginRest(session, exercise);
  commit();
}

function deleteExercise(id) {
  const session = progress.active;
  const exercise = session?.exercises.find((item) => item.id === id);
  if (!session || !exercise || exercise.skipped) return;
  const loggedSets = exercise.sets.filter((set) => set.reps !== null).length;
  if (loggedSets && !window.confirm(`Delete ${exercise.name} from this workout? Its ${loggedSets} logged set(s) will remain in the saved record.`)) return;

  const wasCurrent = session.currentExerciseId === id;
  const index = session.exercises.indexOf(exercise);
  exercise.skipped = true;
  if (session.restExerciseId === id) clearRestTimer(session);
  if (wasCurrent) session.currentExerciseId = nextPendingExercise(session, index)?.id ?? null;
  if (editingSet?.exerciseId === id) editingSet = null;
  commit();
}
function openExerciseHistory(id) {
  const session = progress.active;
  const exercise = session?.exercises.find((item) => item.id === id);
  if (!exercise) return;
  const entries = findExerciseHistory(exercise);
  historyTitle.textContent = `${exercise.name} — history`;
  historyRows.innerHTML = entries.length
    ? entries.map((entry) => `<div class="history-row">
      <span class="history-date">${formatDate(entry.timestamp).slice(0, 10)}</span>
      <span class="history-sets">${entry.sets.map((set) => `${set.weight == null ? "bodyweight" : `${formatWeight(set.weight)} kg`} × ${set.reps}`).join(", ")}</span>
    </div>`).join("")
    : "<p class=\"empty-state\">No sets logged for this exercise yet.</p>";
  historyDialog.showModal();
}

function deleteSet(exerciseId, setIndex) {
  const session = progress.active;
  const exercise = session?.exercises.find((item) => item.id === exerciseId);
  const set = exercise?.sets[setIndex];
  if (!session || !exercise || !set) return;
  if ((set.reps !== null || set.weight !== null) && !window.confirm(`Delete set ${setIndex + 1} from ${exercise.name}?`)) return;

  exercise.sets.splice(setIndex, 1);
  if (editingSet?.exerciseId === exerciseId) {
    if (editingSet.index === setIndex) editingSet = null;
    else if (editingSet.index > setIndex) editingSet.index -= 1;
  }
  session.currentExerciseId = session.exercises.find((item) => !isResolved(item))?.id ?? null;
  commit();
}

function moveExercise(id, direction) {
  const session = progress.active;
  if (!session) return;
  const visible = session.exercises.filter((exercise) => !exercise.skipped);
  const index = visible.findIndex((exercise) => exercise.id === id);
  const target = index + (direction === "up" ? -1 : 1);
  if (index < 0 || target < 0 || target >= visible.length) return;
  const first = session.exercises.indexOf(visible[index]);
  const second = session.exercises.indexOf(visible[target]);
  [session.exercises[first], session.exercises[second]] = [session.exercises[second], session.exercises[first]];
  commit();
}

function renameExercise(form) {
  const session = progress.active;
  if (!session) return;
  const exercise = session.exercises.find((item) => item.id === form.dataset.exerciseId);
  const name = String(new FormData(form).get("name") ?? "").trim();
  if (!exercise || !name || name.length > 100) {
    statusError = "Enter an exercise name with 1–100 characters.";
    renderStatus();
    return;
  }
  exercise.name = name;
  commit();
}

function addExercise(form) {
  const session = progress.active;
  const name = String(new FormData(form).get("name") ?? "").trim();
  // 50 is the limit parseProgressJSON accepts; more would make the saved session unreadable.
  if (!session || session.exercises.length >= 50) return;
  if (!name || name.length > 100) {
    statusError = "Enter an exercise name with 1–100 characters.";
    renderStatus();
    return;
  }
  const id = `${session.id}-e${session.exercises.length + 1}`;
  session.exercises.push({ id, name, setCount: 3, repTarget: "8–12", restSeconds: 90, skipped: false, sets: [] });
  session.currentExerciseId = session.exercises.find((item) => !isResolved(item))?.id ?? null;
  commit();
  activeContainer.querySelector(`[data-exercise-card="${id}"]`)?.scrollIntoView({ block: "nearest" });
}

function openSetEditor(row) {
  editingSet = { exerciseId: row.dataset.editSet, index: Number(row.dataset.setIndex) };
  render();
  activeContainer.querySelector("[data-save-set] [name='reps']")?.focus();
}

function saveSet(form) {
  const session = progress.active;
  const exercise = session?.exercises.find((item) => item.id === form.dataset.exerciseId);
  const setIndex = Number(form.dataset.setIndex);
  const set = exercise?.sets[setIndex];
  if (!session || !set) return;
  const values = readSetValues(form);
  if (!values) return;
  const wasDraft = set.reps === null;
  set.reps = values.reps;
  set.weight = values.weight;
  if (wasDraft) set.loggedAt = new Date().toISOString();
  if (isResolved(exercise)) expandedExercises.delete(exercise.id);
  session.currentExerciseId = session.exercises.find((item) => !isResolved(item))?.id ?? null;
  editingSet = null;
  if (wasDraft) beginRest(session, exercise);
  commit();
}

function finalizeWorkout(session) {
  session.exercises = session.exercises.flatMap((exercise) => {
    const sets = exercise.sets.filter((set) => Number.isInteger(set.reps));
    if (sets.length === 0) return [];
    return [{ ...exercise, sets, skipped: exercise.skipped || sets.length < exercise.setCount }];
  });
  session.finishedAt = new Date().toISOString();
  session.currentExerciseId = null;
  clearRestTimer(session);
}

function finishWorkout() {
  const session = progress.active;
  if (!session) return;
  const logged = loggedSetCount(session);
  clearNotice();
  if (logged > 0) {
    finalizeWorkout(session);
    progress.history.unshift(session);
  } else {
    clearRestTimer(session);
  }
  progress.active = null;
  showingWorkout = false;
  editingSet = null;
  expandedExercises.clear();
  commit();
  if (logged > 0) showNotice(`Saved ${sessionDisplayName(session)} — ${logged} set${logged === 1 ? "" : "s"}`);
  else showNotice("Workout discarded — no sets logged", true);
}

function backToHome() {
  if (!progress.active) return;
  showingWorkout = false;
  editingSet = null;
  commit();
}

function continueWorkout() {
  if (!progress.active) return;
  showingWorkout = true;
  if (progress.active.restExerciseId) primeRestAudio();
  commit();
}

workoutOptions.addEventListener("click", (event) => {
  const showButton = event.target.closest("[data-show-workout]");
  if (showButton) {
    toggleWorkoutExercises(showButton.dataset.showWorkout);
    return;
  }
  const editButton = event.target.closest("[data-edit-workout]");
  if (editButton) {
    const workout = progress.customWorkouts.find((item) => item.key === editButton.dataset.editWorkout);
    if (workout) openWorkoutEditor(workout);
    return;
  }
  const button = event.target.closest("[data-start]");
  if (button && !button.disabled) startWorkout(button.dataset.start);
});

activeBanner.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.matches("[data-continue]")) continueWorkout();
  else if (button.matches("[data-finish]")) finishWorkout();
});

historyList.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.matches("[data-resume-history]")) resumeHistoryWorkout(button.dataset.resumeHistory);
  else if (button.matches("[data-delete-history]")) deleteHistoryWorkout(button.dataset.deleteHistory);
});

activeContainer.addEventListener("submit", (event) => {
  const form = event.target.closest("form");
  if (!form) return;
  if (form.matches("[data-save-set]")) {
    event.preventDefault();
    saveSet(form);
  } else if (form.matches("[data-quick-set]")) {
    event.preventDefault();
    logQuickSet(form);
  } else if (form.matches("[data-rename-exercise]")) {
    event.preventDefault();
    renameExercise(form);
  } else if (form.matches("[data-add-form]")) {
    event.preventDefault();
    addExercise(form);
  }
});

activeContainer.addEventListener("click", (event) => {
  const editRow = event.target.closest("[data-edit-set]");
  if (editRow) {
    openSetEditor(editRow);
    return;
  }
  const expand = event.target.closest("[data-expand]");
  if (expand) {
    const id = expand.dataset.expand;
    if (expandedExercises.has(id)) expandedExercises.delete(id);
    else expandedExercises.add(id);
    render();
    return;
  }
  const button = event.target.closest("button");
  if (!button) return;
  if (button.matches("[data-back]")) backToHome();
  else if (button.matches("[data-finish]")) finishWorkout();
  else if (button.matches("[data-rest-adjust]")) adjustRest(Number(button.dataset.restAdjust));
  else if (button.matches("[data-rest-pause]")) pauseOrContinueRest();
  else if (button.matches("[data-rest-stop]")) stopRest();
  else if (button.matches("[data-delete-set]")) deleteSet(button.dataset.deleteSet, Number(button.dataset.setIndex));
  else if (button.matches("[data-cancel-edit]")) {
    editingSet = null;
    render();
  } else if (button.matches("[data-delete]")) deleteExercise(button.dataset.delete);
  else if (button.matches("[data-history]")) openExerciseHistory(button.dataset.history);
  else if (button.matches("[data-rename-toggle]")) {
    const form = button.closest(".exercise-card").querySelector("[data-rename-exercise]");
    form.hidden = !form.hidden;
    button.setAttribute("aria-expanded", String(!form.hidden));
    if (!form.hidden) form.elements.namedItem("name").focus();
  } else if (button.matches("[data-move]")) moveExercise(button.dataset.exerciseId, button.dataset.move);
  else if (button.matches("[data-add-toggle]")) {
    const form = activeContainer.querySelector("[data-add-form]");
    form.hidden = !form.hidden;
    button.setAttribute("aria-expanded", String(!form.hidden));
    if (!form.hidden) form.elements.namedItem("name").focus();
  }
  const menu = button.closest(".exercise-menu");
  if (menu) menu.open = false;
});

// Close exercise menus when tapping elsewhere.
document.addEventListener("click", (event) => {
  document.querySelectorAll(".exercise-menu[open]").forEach((menu) => {
    if (!menu.contains(event.target)) menu.open = false;
  });
});

activeContainer.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    const renameForm = event.target.closest("[data-rename-exercise]");
    if (renameForm) {
      renameForm.hidden = true;
      const toggle = renameForm.closest(".exercise-card")?.querySelector("[data-rename-toggle]");
      toggle?.setAttribute("aria-expanded", "false");
      return;
    }
    const addForm = event.target.closest("[data-add-form]");
    if (addForm) {
      addForm.hidden = true;
      activeContainer.querySelector("[data-add-toggle]")?.setAttribute("aria-expanded", "false");
      return;
    }
    if (editingSet && event.target.closest("[data-save-set]")) {
      editingSet = null;
      render();
    }
    return;
  }
  if (event.key !== "Enter" && event.key !== " ") return;
  const row = event.target.closest("[data-edit-set]");
  if (row) {
    event.preventDefault();
    openSetEditor(row);
  }
});

newWorkoutButton.addEventListener("click", () => {
  openWorkoutEditor(null);
});

workoutForm.addEventListener("submit", (event) => {
  event.preventDefault();
  saveWorkout(workoutForm);
});

workoutForm.querySelector("[data-cancel-workout]").addEventListener("click", () => {
  workoutForm.hidden = true;
  editingWorkoutId = null;
  placeWorkoutForm();
});

workoutForm.querySelector("[data-add-exercise]").addEventListener("click", () => {
  if (readExerciseRows().length >= 50) return;
  renderExerciseEditor([...readExerciseRows(), { name: "", sets: 3, repTarget: "8–12", restSeconds: 90 }]);
});

exerciseEditor.addEventListener("click", (event) => {
  const button = event.target.closest("[data-remove-exercise]");
  if (!button) return;
  const rows = readExerciseRows();
  rows.splice(Number(button.dataset.removeExercise), 1);
  renderExerciseEditor(rows);
});

deleteWorkoutButton.addEventListener("click", () => {
  if (!editingWorkoutId) return;
  const key = editingWorkoutId;
  if (!deleteCustomWorkout(key)) return;
  workoutForm.hidden = true;
  editingWorkoutId = null;
  renderWorkoutOptions();
});

trendExerciseSelect.addEventListener("change", renderTrend);
trendMetricSelect.addEventListener("change", () => {
  trendMetric = trendMetricSelect.value;
  renderTrend();
});

const PLATES_STORAGE_KEY = "liftlog-plates";

function loadAvailablePlates() {
  try {
    const saved = JSON.parse(localStorage.getItem(PLATES_STORAGE_KEY) ?? "null");
    if (Array.isArray(saved)) return PLATE_SIZES_KG.filter((size) => saved.includes(size));
  } catch {
    // shortcut: an unreadable selection falls back to every plate.
  }
  return [...PLATE_SIZES_KG];
}

let availablePlates = loadAvailablePlates();

function renderPlateOptions() {
  plateOptions.innerHTML = PLATE_SIZES_KG.map((size) => `<label class="plate-option">
    <input type="checkbox" value="${size}" ${availablePlates.includes(size) ? "checked" : ""}>
    <span class="plate" data-size="${size}">${formatWeight(size)}</span>
  </label>`).join("");
}

renderPlateOptions();
plateOptions.addEventListener("change", () => {
  availablePlates = [...plateOptions.querySelectorAll("input:checked")].map((input) => Number(input.value));
  try {
    localStorage.setItem(PLATES_STORAGE_KEY, JSON.stringify(availablePlates));
  } catch {
    // shortcut: an unsaved selection only lasts this session.
  }
  document.querySelectorAll(".set-editor").forEach(syncPlateButton);
});

const INCREASE_INDICATOR_KEY = "liftlog-increase-indicator";
const INCREASE_INDICATOR_MODES = ["none", "range", "max"];
const increaseOptions = document.querySelector("#increase-indicator-options");

function loadIncreaseIndicator() {
  try {
    const saved = localStorage.getItem(INCREASE_INDICATOR_KEY);
    if (INCREASE_INDICATOR_MODES.includes(saved)) return saved;
  } catch {
    // shortcut: an unreadable choice falls back to showing no dots.
  }
  return "none";
}

let increaseIndicatorMode = loadIncreaseIndicator();

for (const radio of increaseOptions.querySelectorAll("input")) radio.checked = radio.value === increaseIndicatorMode;

increaseOptions.addEventListener("change", (event) => {
  if (!event.target.matches("input[name='increase-indicator']")) return;
  increaseIndicatorMode = event.target.value;
  try {
    localStorage.setItem(INCREASE_INDICATOR_KEY, increaseIndicatorMode);
  } catch {
    // shortcut: an unsaved choice only lasts this session.
  }
  render();
});

document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-plates]");
  if (!button) return;
  const raw = button.closest("form")?.elements.namedItem("weight")?.value.trim() ?? "";
  const weight = Number(raw);
  if (!raw) {
    plateTotal.textContent = "No weight entered.";
    plateSide.textContent = "";
    plateNote.textContent = "";
  } else if (weight < BAR_WEIGHT_KG) {
    plateTotal.textContent = `${formatWeight(weight)} kg — below the ${BAR_WEIGHT_KG} kg bar.`;
    plateSide.textContent = "Nothing to load.";
    plateNote.textContent = "";
  } else {
    const { perSide, plates, leftover } = plateLoading(weight, availablePlates);
    plateTotal.textContent = `${formatWeight(weight)} kg total — ${formatWeight(perSide)} kg per side`;
    plateSide.innerHTML = plates.map((plate) => `<span class="plate" data-size="${plate}">${formatWeight(plate)}</span>`).join("");
    plateNote.textContent = leftover > 0 ? `${formatWeight(leftover)} kg per side can't be made with the selected plates.` : "";
  }
  plateDialog.showModal();
});

exportButton.addEventListener("click", () => {
  if (storageReadError) return;
  const blob = new Blob([serializeProgress(progress)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `rep-rest-progress-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
});

importButton.addEventListener("click", () => importFile.click());
importFile.addEventListener("change", async () => {
  const file = importFile.files?.[0];
  if (!file) return;
  try {
    if (file.size > 5_000_000) throw new Error("The progress file is larger than 5 MB.");
    const imported = parseProgressJSON(await file.text());
    const merged = mergeProgress(progress, imported);
    const additions = (merged.history.length - progress.history.length)
      + (merged.customWorkouts.length - progress.customWorkouts.length)
      + (merged.active && !progress.active ? 1 : 0);
    if (additions === 0) {
      statusError = "Import skipped — this file adds nothing new.";
      renderStatus();
      return;
    }
    progress = merged;
    storageReadError = null;
    storageWriteError = null;
    statusError = null;
    showingWorkout = false;
    editingSet = null;
    expandedExercises.clear();
    saveProgress();
    render();
    historyCount.scrollIntoView({ block: "nearest" });
    historyCount.classList.remove("is-new");
    void historyCount.offsetWidth; // restart the flash
    historyCount.classList.add("is-new");
  } catch (error) {
    statusError = `Import failed: ${error.message}`;
    renderStatus();
  } finally {
    importFile.value = "";
  }
});

render();

if ("serviceWorker" in navigator && window.isSecureContext) {
  navigator.serviceWorker.register("./sw.js").catch(() => {
    statusError = "Offline caching is unavailable. Serve this app from HTTPS or localhost.";
    renderStatus();
  });
}