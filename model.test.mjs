import assert from "node:assert/strict";
import test from "node:test";
import {
  createSession,
  createWorkoutKey,
  emptyProgress,
  increaseDue,
  mergeProgress,
  parseProgressJSON,
  plateLoading,
  serializeProgress
} from "./model.mjs";

test("JSON backup round-trips reps and deleted exercises", () => {
  const progress = emptyProgress();
  const session = createSession("A", new Date("2026-11-15T10:00:00.000Z"));
  session.finishedAt = "2026-11-15T11:00:00.000Z";
  session.currentExerciseId = null;
  session.exercises.forEach((exercise) => { exercise.skipped = true; });
  session.exercises[0].sets = [
    { reps: 5, weight: 82.5, loggedAt: "2026-11-15T10:05:00.000Z" },
    { reps: 4, weight: null, loggedAt: "2026-11-15T10:09:00.000Z" }
  ];
  progress.history.push(session);

  assert.deepEqual(parseProgressJSON(serializeProgress(progress)), progress);
});
test("empty finished workouts survive JSON backups", () => {
  const progress = emptyProgress();
  const session = createSession("A", new Date("2026-11-15T10:00:00.000Z"));
  session.finishedAt = "2026-11-15T11:00:00.000Z";
  session.currentExerciseId = null;
  session.exercises = [];
  progress.history.push(session);

  assert.deepEqual(parseProgressJSON(serializeProgress(progress)), progress);
});
test("running timer and draft set survive JSON backup", () => {
  const progress = emptyProgress();
  const session = createSession("A", new Date("2026-11-15T10:00:00.000Z"));
  session.restStartedAt = "2026-11-15T10:04:00.000Z";
  session.restExerciseId = session.exercises[0].id;
  session.restTargetSeconds = 180;
  session.exercises[0].sets.push({ reps: null, weight: null, loggedAt: "2026-11-15T10:04:00.000Z" });
  progress.active = session;

  assert.deepEqual(parseProgressJSON(serializeProgress(progress)), progress);
});

test("paused countdown survives JSON backup", () => {
  const progress = emptyProgress();
  const session = createSession("B", new Date("2026-11-15T10:00:00.000Z"));
  session.restExerciseId = session.exercises[1].id;
  session.restTargetSeconds = 150;
  session.restRemainingSeconds = 54;
  progress.active = session;

  assert.deepEqual(parseProgressJSON(serializeProgress(progress)), progress);
});
test("import drops legacy per-set rest values", () => {
  const progress = emptyProgress();
  const session = createSession("A", new Date("2026-11-15T10:00:00.000Z"));
  session.finishedAt = "2026-11-15T11:00:00.000Z";
  session.currentExerciseId = null;
  session.exercises.forEach((exercise) => { exercise.skipped = true; });
  session.exercises[0].sets.push({
    reps: 5,
    restSeconds: 90,
    loggedAt: "2026-11-15T10:05:00.000Z"
  });
  progress.history.push(session);

  const imported = parseProgressJSON(JSON.stringify(progress));
  assert.equal(imported.history[0].exercises[0].sets[0].restSeconds, undefined);
  assert.equal(JSON.parse(serializeProgress(imported)).history[0].exercises[0].sets[0].restSeconds, undefined);
  assert.equal(imported.history[0].exercises[0].sets[0].weight, null);
});


test("JSON import rejects negative set weights", () => {
  const progress = emptyProgress();
  const session = createSession("A", new Date("2026-11-15T10:00:00.000Z"));
  session.finishedAt = "2026-11-15T11:00:00.000Z";
  session.currentExerciseId = null;
  session.exercises.forEach((exercise) => { exercise.skipped = true; });
  session.exercises[0].sets.push({
    reps: 5,
    weight: -1,
    loggedAt: "2026-11-15T10:05:00.000Z"
  });
  progress.history.push(session);

  assert.throws(() => parseProgressJSON(JSON.stringify(progress)), /Weight must be a nonnegative number/);
});
test("custom workouts round-trip and sessions snapshot their name", () => {
  const progress = emptyProgress();
  const workout = {
    key: createWorkoutKey(),
    name: "Push Day",
    exercises: [
      { name: "Deficit push-up", setCount: 4, repTarget: "6–10", restSeconds: 90 },
      { name: "Dips", setCount: 3, repTarget: "8–12", restSeconds: 120 }
    ]
  };
  progress.customWorkouts.push(workout);

  const session = createSession(workout, new Date("2026-11-15T10:00:00.000Z"));
  session.finishedAt = "2026-11-15T11:00:00.000Z";
  session.currentExerciseId = null;
  session.exercises.forEach((exercise) => { exercise.skipped = true; });
  progress.history.push(session);

  assert.equal(session.workoutKey, workout.key);
  assert.equal(session.workoutName, "Push Day");
  const imported = parseProgressJSON(serializeProgress(progress));
  assert.deepEqual(imported, progress);
  assert.deepEqual(imported.customWorkouts.find((item) => item.key === workout.key), workout);
});

test("old backups without a workouts list get the default plan", () => {
  const progress = emptyProgress();
  const session = createSession("A", new Date("2026-11-15T10:00:00.000Z"));
  session.finishedAt = "2026-11-15T11:00:00.000Z";
  session.currentExerciseId = null;
  session.exercises.forEach((exercise) => { exercise.skipped = true; });
  progress.history.push(session);

  const legacy = { format: "rep-rest-progress", version: 1, active: null, history: [session] };
  const imported = parseProgressJSON(JSON.stringify(legacy));
  assert.deepEqual(imported.customWorkouts.map((workout) => workout.key), ["A", "B"]);
  assert.equal(imported.customWorkouts[0].name, "Workout A");
});

test("an empty workouts list is not reseeded with defaults", () => {
  const progress = emptyProgress();
  progress.customWorkouts = [];
  assert.deepEqual(parseProgressJSON(serializeProgress(progress)).customWorkouts, []);
});

test("default workouts can be edited and deleted like any other", () => {
  const progress = emptyProgress();
  progress.customWorkouts[0].name = "Leg Day";
  progress.customWorkouts[0].exercises = [{ name: "Squat", setCount: 5, repTarget: "5–8", restSeconds: 150 }];
  progress.customWorkouts = progress.customWorkouts.slice(1);
  const imported = parseProgressJSON(serializeProgress(progress));
  assert.deepEqual(imported.customWorkouts.map((workout) => workout.key), ["B"]);
  assert.equal(imported.customWorkouts[0].name, "Workout B");
});

test("import rejects custom workouts with invalid rest targets", () => {
  const progress = emptyProgress();
  progress.customWorkouts.push({
    key: "custom-x",
    name: "Bad",
    exercises: [{ name: "Callisthenics", setCount: 3, repTarget: "3–5", restSeconds: -1 }]
  });
  assert.throws(() => parseProgressJSON(JSON.stringify(progress)), /Rest target is out of range/);
});

test("import rejects duplicate custom workout keys", () => {
  const progress = emptyProgress();
  progress.customWorkouts.push(
    { key: "custom-x", name: "One", exercises: [{ name: "A", setCount: 3, repTarget: "3–5", restSeconds: 60 }] },
    { key: "custom-x", name: "Two", exercises: [{ name: "B", setCount: 3, repTarget: "3–5", restSeconds: 60 }] }
  );
  assert.throws(() => parseProgressJSON(JSON.stringify(progress)), /must be unique/);
});

test("JSON import rejects invalid rep counts before accepting the record", () => {
  const progress = emptyProgress();
  const session = createSession("B", new Date("2026-11-15T10:00:00.000Z"));
  session.finishedAt = "2026-11-15T11:00:00.000Z";
  session.currentExerciseId = null;
  session.exercises.forEach((exercise) => { exercise.skipped = true; });
  session.exercises[0].sets.push({
    reps: 0,
    loggedAt: "2026-11-15T10:05:00.000Z"
  });
  progress.history.push(session);

  assert.throws(() => parseProgressJSON(JSON.stringify(progress)), /Reps is out of range/);
});

test("merge keeps local records and adds file records newest first", () => {
  const local = emptyProgress();
  const localSession = createSession("A", new Date("2026-11-13T10:00:00.000Z"));
  localSession.finishedAt = "2026-11-13T11:00:00.000Z";
  localSession.currentExerciseId = null;
  localSession.exercises.forEach((exercise) => { exercise.skipped = true; });
  local.history.push(localSession);

  const file = emptyProgress();
  const fileSession = createSession("B", new Date("2026-11-10T10:00:00.000Z"));
  fileSession.finishedAt = "2026-11-10T11:00:00.000Z";
  fileSession.currentExerciseId = null;
  fileSession.exercises.forEach((exercise) => { exercise.skipped = true; });
  file.history.push(fileSession, localSession);
  const fileWorkout = { key: "C", name: "Workout C", exercises: [{ name: "Curl", setCount: 3, repTarget: "8–12", restSeconds: 90 }] };
  file.customWorkouts = [{ key: "A", name: "File version of A", exercises: [{ name: "Squat", setCount: 3, repTarget: "3–5", restSeconds: 180 }] }, fileWorkout];

  const merged = mergeProgress(local, file);
  assert.deepEqual(merged.history.map((session) => session.id), [localSession.id, fileSession.id]);
  assert.deepEqual(merged.customWorkouts.map((workout) => workout.key), ["A", "B", "C"]);
  assert.equal(merged.customWorkouts[0].name, "Workout A");
  assert.equal(merged.customWorkouts[2].name, "Workout C");
  assert.deepEqual(merged.format, local.format);
});

test("merge adopts an active workout only from a file, not over a local one", () => {
  const file = emptyProgress();
  file.active = createSession("B", new Date("2026-11-15T10:00:00.000Z"));
  assert.equal(mergeProgress(emptyProgress(), file).active, file.active);

  const busy = emptyProgress();
  busy.active = createSession("A", new Date("2026-11-15T09:00:00.000Z"));
  assert.equal(mergeProgress(busy, file).active, busy.active);
});

test("merge drops a file active workout whose id already exists locally", () => {
  const local = emptyProgress();
  const session = createSession("A", new Date("2026-11-13T10:00:00.000Z"));
  session.finishedAt = "2026-11-13T11:00:00.000Z";
  session.currentExerciseId = null;
  session.exercises.forEach((exercise) => { exercise.skipped = true; });
  local.history.push(session);

  const file = emptyProgress();
  file.active = createSession("B", new Date("2026-11-15T10:00:00.000Z"));
  file.active.id = session.id;

  assert.equal(mergeProgress(local, file).active, null);
});

test("re-merging the same file adds nothing", () => {
  const file = emptyProgress();
  const session = createSession("A", new Date("2026-11-15T10:00:00.000Z"));
  session.finishedAt = "2026-11-15T11:00:00.000Z";
  session.currentExerciseId = null;
  session.exercises.forEach((exercise) => { exercise.skipped = true; });
  file.history.push(session);
  file.customWorkouts.push({ key: "C", name: "Workout C", exercises: [{ name: "Curl", setCount: 3, repTarget: "8–12", restSeconds: 90 }] });

  const once = mergeProgress(emptyProgress(), file);
  const twice = mergeProgress(once, file);
  assert.equal(twice.history.length, once.history.length);
  assert.equal(twice.customWorkouts.length, once.customWorkouts.length);
});

test("plate loading splits the loadable weight across both sides", () => {
  assert.deepEqual(plateLoading(100), { perSide: 40, plates: [25, 15], leftover: 0 });
  assert.deepEqual(plateLoading(60), { perSide: 20, plates: [20], leftover: 0 });
  assert.deepEqual(plateLoading(62.5), { perSide: 21.25, plates: [20, 1.25], leftover: 0 });
  assert.deepEqual(plateLoading(20), { perSide: 0, plates: [], leftover: 0 });
});

test("plate loading only uses the available plates", () => {
  assert.deepEqual(plateLoading(100, [25, 10]), { perSide: 40, plates: [25, 10], leftover: 5 });
  assert.deepEqual(plateLoading(60, []), { perSide: 20, plates: [], leftover: 20 });
});

test("increase due in range mode needs every prescribed set at the floor", () => {
  assert.equal(increaseDue("range", [{ reps: 8 }, { reps: 10 }, { reps: 15 }], 3, "8–10"), true);
  assert.equal(increaseDue("range", [{ reps: 8 }, { reps: 7 }, { reps: 10 }], 3, "8–10"), false);
  assert.equal(increaseDue("range", [{ reps: 9 }, { reps: 9 }], 3, "8–10"), false);
  assert.equal(increaseDue("range", [{ reps: 12 }], 1, "8"), true);
});

test("increase due in max mode needs every prescribed set at the ceiling", () => {
  assert.equal(increaseDue("max", [{ reps: 10 }, { reps: 12 }, { reps: 10 }], 3, "8–10"), true);
  assert.equal(increaseDue("max", [{ reps: 10 }, { reps: 9 }], 2, "8–10"), false);
  assert.equal(increaseDue("max", [{ reps: 8 }], 1, "8"), true);
});

test("increase due ignores extra sets, missing sets and mode none", () => {
  assert.equal(increaseDue("range", [{ reps: 8 }, { reps: 8 }, { reps: 8 }, { reps: 1 }], 3, "8–10"), true);
  assert.equal(increaseDue("none", [{ reps: 10 }], 1, "8–10"), false);
  assert.equal(increaseDue("range", [{ reps: 10 }], 1, ""), false);
});
