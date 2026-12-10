// Exercise library grouped by body part (same list as Fitness Quest).
// Cardio exercises log minutes + distance; everything else logs sets of reps × weight.
export const CATEGORIES = ["Legs", "Back", "Chest", "Arms", "Shoulders", "Abs", "Cardio"];

const LIB = {
  Legs: ["Back Squat", "Front Squat", "Belt Squat", "Leg Press", "Walking Lunge", "Romanian Deadlift", "Leg Extension", "Lying Leg Curl", "Seated Leg Curl", "Kettlebell Swing",
    "Standing Calf Raise", "Seated Calf Raise", "Bulgarian Split Squat", "Hack Squat", "Hip Thrust", "Goblet Squat"],
  Back: ["Deadlift", "Pull-up", "Chin-up", "Lat Pulldown", "Underhand Lat Pulldown", "Neutral Grip Lat Pulldown", "Single Arm Lat Pulldown", "Straight-Arm Pulldown", "Pullover", "Barbell Row", "Dumbbell Row", "Seated Cable Row", "Machine Row", "T-Bar Row", "Landmine Row", "Barbell Shrug",
    "Face Pull", "Back Extension"],
  Chest: ["Flat Barbell Bench Press", "Incline Barbell Bench Press", "Decline Barbell Bench Press", "Flat Dumbbell Bench Press", "Incline Dumbbell Bench Press", "Decline Dumbbell Bench Press",
    "Flat Dumbbell Fly", "Incline Dumbbell Fly", "Decline Dumbbell Fly", "Cable Crossover", "Push-up", "Chest Dips", "Flat Machine Chest Press", "Incline Machine Chest Press", "Decline Machine Chest Press", "Pec Deck"],
  Arms: ["Barbell Curl", "Dumbbell Curl", "Hammer Curl", "Preacher Curl", "Cable Curl", "Concentration Curl", "Tricep Pushdown",
    "Skull Crusher", "Overhead Tricep Extension", "Close-Grip Bench Press", "Tricep Dips", "Wrist Curl"],
  Shoulders: ["Overhead Press", "Seated Dumbbell Press", "Seated Barbell Press", "Arnold Press", "Lateral Raise", "Cable Lateral Raise", "Front Raise",
    "Rear Delt Fly", "Rear Delt Raise", "Upright Row", "Machine Shoulder Press"],
  Abs: ["Crunch", "Plank", "Side Plank", "Hanging Leg Raise", "Russian Twist", "Cable Crunch", "Ab Wheel Rollout",
    "Bicycle Crunch", "Mountain Climbers", "Dead Bug", "Sit-up"],
  Cardio: ["Running", "Treadmill", "Cycling", "Stationary Bike", "Rowing Machine", "Elliptical", "Stair Climber",
    "Jump Rope", "Swimming", "Walking", "HIIT", "Hiking"]
};

export const EXERCISES = CATEGORIES.flatMap(category => LIB[category].map(name => ({ name, category })));

const COLORS = { Legs: "#4fa8ff", Back: "#5fd35a", Chest: "#e8413c", Arms: "#ff9a2e", Shoulders: "#b77cff", Abs: "#ff6fb0", Cardio: "#ffcc33", Other: "#8a94a6" };
export const catColor = cat => COLORS[cat] || COLORS.Other;

// Older names used by the post builder, mapped to a body part
const ALIASES = { "pull up": "Back", "chin up": "Back", "dip": "Chest", "lunge": "Legs", "bicep curl": "Arms", "tricep extension": "Arms",
  "rowing": "Cardio", "barbell row": "Back" };

const byName = new Map(EXERCISES.map(e => [e.name.toLowerCase(), e.category]));
export function categoryOf(name) {
  const k = String(name || "").trim().toLowerCase();
  return byName.get(k) || mineByName().get(k) || ALIASES[k.replace(/-/g, " ")] || null;
}

// ---- The signed-in person's own exercises (saved in Supabase, see migration 014) ----
// Kept here so every picker and suggestion list can include them.
let mine = [], mineFor = null, loading = null;
const mineByName = () => new Map(mine.map(e => [e.name.toLowerCase(), e.category]));
export const myExercises = () => mine;
export const isBuiltIn = name => byName.has(String(name || "").trim().toLowerCase());
// Built-in exercises followed by the person's own (marked custom: true)
export const allExercises = () => [...EXERCISES, ...mine];
// Load once per signed-in user. If the database update hasn't been run yet, the list stays empty.
export function loadMyExercises(userId, fetcher) {
  if (!userId) { mine = []; mineFor = null; return Promise.resolve(mine); }
  if (mineFor === userId) return loading || Promise.resolve(mine);
  mineFor = userId;
  loading = fetcher()
    .then(rows => { if (mineFor === userId) mine = (rows || []).map(r => ({ ...r, custom: true })); })
    .catch(e => { console.warn("Couldn't load your exercises", e); if (mineFor === userId) mineFor = null; })
    .finally(() => { loading = null; });
  return loading.then(() => mine);
}
export function rememberMyExercise(row) {
  mine = [...mine.filter(e => e.id !== row.id), { ...row, custom: true }].sort((a, b) => a.name.localeCompare(b.name));
}
export function forgetMyExercise(id) { mine = mine.filter(e => e.id !== id); }

// Category for a stored entry (entries saved before body parts existed have none)
export function entryCategory(entry) {
  if (entry.category && (CATEGORIES.includes(entry.category) || entry.category === "Other")) return entry.category;
  if (entry.cardio) return "Cardio";
  return categoryOf(entry.name) || "Other";
}
export const isCardio = entry => !!entry.cardio || entry.category === "Cardio";
