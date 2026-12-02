export const STORAGE_KEY = "rep-rest-progress";
export const PROGRESS_FORMAT = "rep-rest-progress";
export const PROGRESS_VERSION = 1;
export const MAX_IMPORT_CHARS = 5_000_000;

export const BAR_WEIGHT_KG = 20;
export const PLATE_SIZES_KG = [25, 20, 15, 10, 5, 2.5, 1.25];

export function plateLoading(weight, plateSizes = PLATE_SIZES_KG) {
  const perSide = Math.round(((Number(weight) - BAR_WEIGHT_KG) / 2) * 100) / 100;
  if (!(perSide > 0)) return { perSide: 0, plates: [], leftover: 0 };
  const plates = [];
  let remaining = perSide;
  for (const plate of plateSizes) {
    while (remaining >= plate) {
      plates.push(plate);
      remaining = Math.round((remaining - plate) * 100) / 100;
    }
  }
  return { perSide, plates, leftover: remaining };
}

// "range": every prescribed set reached the range floor; "max": every one reached the ceiling.
export function increaseDue(mode, sets, setCount, repTarget) {
  if (mode !== "range" && mode !== "max") return false;
  const bounds = (repTarget.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  if (!bounds.length) return false;
  const target = mode === "max" ? bounds[1] ?? bounds[0] : bounds[0];
  const prescribed = sets.filter((set) => Number.isInteger(set.reps)).slice(0, setCount);
  return prescribed.length >= setCount && prescribed.every((set) => set.reps >= target);
}

export const DEFAULT_WORKOUTS = [
  {
    key: "A",
    name: "Workout A",
    exercises: [
      { name: "Hack squat", setCount: 3, repTarget: "8–10", restSeconds: 180 },
      { name: "Shallow incline dumbbell press", setCount: 3, repTarget: "8–10", restSeconds: 150 },
      { name: "Neutral-grip pull-up", setCount: 3, repTarget: "6–10", restSeconds: 150 },
      { name: "Seated leg curl", setCount: 3, repTarget: "10–12", restSeconds: 90 },
      { name: "Cable lateral raise", setCount: 3, repTarget: "12–15", restSeconds: 60 },
      { name: "Overhead cable triceps extension", setCount: 2, repTarget: "10–12", restSeconds: 60 }
    ]
  },
  {
    key: "B",
    name: "Workout B",
    exercises: [
      { name: "Romanian deadlift", setCount: 3, repTarget: "8–10", restSeconds: 180 },
      { name: "Chest-supported T-bar row", setCount: 3, repTarget: "8–12", restSeconds: 150 },
      { name: "Pec deck chest fly", setCount: 3, repTarget: "10–15", restSeconds: 60 },
      { name: "Leg extension", setCount: 3, repTarget: "12–15", restSeconds: 90 },
      { name: "Cable straight-arm pulldown", setCount: 2, repTarget: "12–15", restSeconds: 60 },
      { name: "Seated incline dumbbell curl", setCount: 2, repTarget: "10–12", restSeconds: 60 },
      { name: "Seated cable rear fly", setCount: 2, repTarget: "12–15", restSeconds: 60 }
    ]
  }
];

export function emptyProgress() {
  return { format: PROGRESS_FORMAT, version: PROGRESS_VERSION, active: null, history: [], customWorkouts: DEFAULT_WORKOUTS.map((workout) => structuredClone(workout)) };
}

function createId() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function createWorkoutKey() {
  return `custom-${createId()}`;
}

export function createSession(workoutOrKey, now = new Date()) {
  const workout = typeof workoutOrKey === "string"
    ? DEFAULT_WORKOUTS.find((item) => item.key === workoutOrKey)
    : workoutOrKey;
  if (!workout || typeof workout.key !== "string" || !workout.key || !Array.isArray(workout.exercises)) {
    throw new Error("Unknown workout.");
  }

  const id = createId();
  const exercises = workout.exercises.map((exercise, index) => ({
    ...exercise,
    id: `${id}-e${index + 1}`,
    skipped: false,
    sets: []
  }));

  return {
    id,
    workoutKey: workout.key,
    // shortcut: sessions snapshot the workout name; renaming a workout later does not rewrite history.
    workoutName: typeof workout.name === "string" && workout.name.trim() ? workout.name.trim() : null,
    startedAt: now.toISOString(),
    finishedAt: null,
    currentExerciseId: exercises[0]?.id ?? null,
    restStartedAt: null,
    restExerciseId: null,
    restTargetSeconds: 0,
    restRemainingSeconds: null,
    restSoundPlayed: false,
    exercises
  };
}

export function serializeProgress(progress) {
  return JSON.stringify({
    format: PROGRESS_FORMAT,
    version: PROGRESS_VERSION,
    exportedAt: new Date().toISOString(),
    active: progress.active,
    history: progress.history,
    customWorkouts: progress.customWorkouts
  }, null, 2);
}

// Import merge: additive union. Workouts collide on key, history on session id;
// existing entries win so a local record is never clobbered by a backup.
export function mergeProgress(existing, imported) {
  const knownWorkoutKeys = new Set(existing.customWorkouts.map((workout) => workout.key));
  const addedWorkouts = imported.customWorkouts.filter((workout) => !knownWorkoutKeys.has(workout.key));

  const knownSessionIds = new Set(existing.history.map((session) => session.id));
  const addedHistory = imported.history.filter((session) => !knownSessionIds.has(session.id));
  const history = [...existing.history, ...addedHistory].sort((a, b) => Date.parse(b.finishedAt) - Date.parse(a.finishedAt));

  const adoptActive = existing.active === null && imported.active !== null
    && !history.some((session) => session.id === imported.active.id);

  return {
    format: existing.format,
    version: existing.version,
    active: adoptActive ? imported.active : existing.active,
    history,
    customWorkouts: [...existing.customWorkouts, ...addedWorkouts]
  };
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireId(value, label) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,120}$/.test(value)) {
    throw new Error(`${label} is invalid.`);
  }
  return value;
}

function requireDate(value, label) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) {
    throw new Error(`${label} must be a valid date.`);
  }
  return value;
}

function requireInteger(value, minimum, maximum, label) {
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${label} is out of range.`);
  }
  return value;
}

function requireName(value, maximum, label) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maximum) {
    throw new Error(`${label} is invalid.`);
  }
  return value.trim();
}

function isResolved(exercise) {
  return exercise.skipped || (exercise.sets.length >= exercise.setCount && exercise.sets.every((set) => Number.isInteger(set.reps)));
}

function validateSession(value, active) {
  if (!isRecord(value)) throw new Error("A workout record is invalid.");

  const id = requireId(value.id, "Workout ID");
  const workoutKey = requireId(value.workoutKey, "Workout type");
  const workoutName = value.workoutName === undefined || value.workoutName === null
    ? null
    : requireName(value.workoutName, 80, "Workout name");
  const startedAt = requireDate(value.startedAt, "Workout start time");
  const finishedAt = active ? value.finishedAt : requireDate(value.finishedAt, "Workout finish time");
  if (active && finishedAt !== null) throw new Error("The active workout cannot have a finish time.");

  if (!Array.isArray(value.exercises) || value.exercises.length > 50) {
    throw new Error("Workout exercises are invalid.");
  }

  const exerciseIds = new Set();
  const exercises = value.exercises.map((exercise) => {
    if (!isRecord(exercise)) throw new Error("An exercise record is invalid.");
    const exerciseId = requireId(exercise.id, "Exercise ID");
    if (exerciseIds.has(exerciseId)) throw new Error("Exercise IDs must be unique within a workout.");
    exerciseIds.add(exerciseId);

    if (typeof exercise.name !== "string" || !exercise.name.trim() || exercise.name.length > 100) {
      throw new Error("Exercise names must contain 1–100 characters.");
    }
    if (typeof exercise.repTarget !== "string" || !exercise.repTarget.trim() || exercise.repTarget.length > 40) {
      throw new Error("Exercise rep targets are invalid.");
    }
    if (typeof exercise.skipped !== "boolean") throw new Error("Exercise skip state is invalid.");
    // shortcut: 30 sets per exercise, raise the UI and import limits if users need more.
    if (!Array.isArray(exercise.sets) || exercise.sets.length > 30) throw new Error("Exercise sets are invalid.");

    const setCount = requireInteger(exercise.setCount, 1, 30, "Planned set count");
    const restSeconds = requireInteger(exercise.restSeconds, 0, 3600, "Rest target");
    const sets = exercise.sets.map((set) => {
      if (!isRecord(set)) throw new Error("A set record is invalid.");
      const reps = set.reps === null ? null : requireInteger(set.reps, 1, 500, "Reps");
      const weight = set.weight === undefined || set.weight === null ? null : set.weight;
      if (weight !== null && (typeof weight !== "number" || !Number.isFinite(weight) || weight < 0)) {
        throw new Error("Weight must be a nonnegative number.");
      }
      return { reps, weight, loggedAt: requireDate(set.loggedAt, "Set log time") };
    });
    return {
      id: exerciseId,
      name: exercise.name.trim(),
      setCount,
      repTarget: exercise.repTarget.trim(),
      restSeconds,
      skipped: exercise.skipped,
      sets
    };
  });

  const currentExerciseId = value.currentExerciseId === null
    ? null
    : requireId(value.currentExerciseId, "Current exercise ID");
  if (currentExerciseId !== null && !exerciseIds.has(currentExerciseId)) {
    throw new Error("Current exercise is not in the workout.");
  }

  const restStartedAt = value.restStartedAt === null
    ? null
    : requireDate(value.restStartedAt, "Rest start time");
  const restExerciseId = value.restExerciseId === undefined
    ? (restStartedAt !== null ? currentExerciseId : null)
    : value.restExerciseId === null
      ? null
      : requireId(value.restExerciseId, "Rest exercise ID");
  if (restExerciseId !== null && !exerciseIds.has(restExerciseId)) {
    throw new Error("Rest exercise is not in the workout.");
  }

  const restTargetSeconds = requireInteger(value.restTargetSeconds, 0, 3600, "Rest target");
  const restRemainingSeconds = value.restRemainingSeconds === undefined || value.restRemainingSeconds === null
    ? null
    : requireInteger(value.restRemainingSeconds, 0, 3600, "Paused rest time");
  const restSoundPlayed = value.restSoundPlayed === undefined ? false : value.restSoundPlayed;
  if (typeof restSoundPlayed !== "boolean") throw new Error("Rest sound state is invalid.");
  if (restStartedAt !== null && (restExerciseId === null || restRemainingSeconds !== null)) {
    throw new Error("Running rest timer state is invalid.");
  }
  if (restStartedAt === null && restExerciseId !== null && restRemainingSeconds === null) {
    throw new Error("Paused rest timer state is invalid.");
  }
  if (restExerciseId === null && restRemainingSeconds !== null) {
    throw new Error("Paused rest timer is missing its exercise.");
  }

  if (active) {
    if (currentExerciseId !== null && !exerciseIds.has(currentExerciseId)) {
      throw new Error("Current exercise is not in the workout.");
    }
  } else {
    if (currentExerciseId !== null || restStartedAt !== null || restExerciseId !== null || restRemainingSeconds !== null) {
      throw new Error("A finished workout cannot have an active exercise or rest timer.");
    }
    if (!exercises.every(isResolved)) throw new Error("Finished workouts must resolve every exercise.");
  }

  return {
    id,
    workoutKey,
    workoutName,
    startedAt,
    finishedAt,
    currentExerciseId,
    restStartedAt,
    restExerciseId,
    restTargetSeconds,
    restRemainingSeconds,
    restSoundPlayed,
    exercises
  };
}


export function parseProgressJSON(text) {
  if (typeof text !== "string" || text.length > MAX_IMPORT_CHARS) {
    throw new Error("The progress file is empty or larger than 5 MB.");
  }

  let value;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("The selected file is not valid JSON.");
  }

  if (!isRecord(value) || value.format !== PROGRESS_FORMAT || value.version !== PROGRESS_VERSION) {
    throw new Error("This is not a supported Liftlog progress file.");
  }
  if (value.active !== null && !isRecord(value.active)) throw new Error("Active workout data is invalid.");
  if (!Array.isArray(value.history) || value.history.length > 5000) throw new Error("Workout history is invalid.");

  // Old backups without a workouts list get the default plan; a present (even empty)
  // list is respected so deleting workouts survives import.
  const customWorkouts = value.customWorkouts === undefined
    ? DEFAULT_WORKOUTS.map((workout) => structuredClone(workout))
    : validateCustomWorkouts(value.customWorkouts);

  const active = value.active === null ? null : validateSession(value.active, true);
  const history = value.history.map((session) => validateSession(session, false));
  const sessionIds = new Set();
  for (const session of [...history, ...(active ? [active] : [])]) {
    if (sessionIds.has(session.id)) throw new Error("Workout IDs must be unique.");
    sessionIds.add(session.id);
  }

  return { format: PROGRESS_FORMAT, version: PROGRESS_VERSION, active, history, customWorkouts };
}

function validateCustomWorkouts(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 50) throw new Error("Custom workouts are invalid.");
  const keys = new Set();
  return value.map((workout) => {
    if (!isRecord(workout)) throw new Error("A custom workout is invalid.");
    const key = requireId(workout.key, "Custom workout ID");
    if (keys.has(key)) throw new Error("Custom workout IDs must be unique.");
    keys.add(key);
    const name = requireName(workout.name, 80, "Custom workout name");
    if (!Array.isArray(workout.exercises) || workout.exercises.length < 1 || workout.exercises.length > 50) {
      throw new Error("Custom workout exercises are invalid.");
    }
    const exercises = workout.exercises.map((exercise) => {
      if (!isRecord(exercise)) throw new Error("A custom workout exercise is invalid.");
      return {
        name: requireName(exercise.name, 100, "Exercise name"),
        setCount: requireInteger(exercise.setCount, 1, 30, "Planned set count"),
        repTarget: requireName(exercise.repTarget, 40, "Exercise rep target"),
        restSeconds: requireInteger(exercise.restSeconds, 0, 3600, "Rest target")
      };
    });
    return { key, name, exercises };
  });
}
