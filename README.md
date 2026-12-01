# Liftlog
Your mobile Gym notebook.

This README was written by a human, the rest of app was not

Vibe-coded minimal tracking app for weight exercises. Works fully offline, no signup, data is only stored on your device.

I built this because I wasn't happy with the existing tracking apps (FitNotes is great, but I walways found starting a workout and changing it on the fly a bit awkward.)

I went through several rounds of cleanup and adjustments to unsloppify the UI and keep it as focused and minimal as possible. Functionality is intentionally minimal:
- Add your workouts in advance and log weights/reps while you do them. You can add new workouts and change the current ones at any time.
- When logging, you can immediately see your last logged weight for the same set and exercise so you immediately know what is needed to progress.
- Changing and moving around exercises is easy in case you have to substitute an exercise because equipment is currently occupied, you're in a different gym, etc.
- No login or confirmation emails, no cloud, workouts are only stored locally on your phone. You can export/import them as JSON if you need to synchronize them across devices. State is merged with the local state if you import data from elsewhere.
- Some simple analytics that show your progress over time (1RM and Total Volume)
- There's a simple plate calculator that shows you the weight needed for the current exercise.
- Can be installed locally as on offline app

I spent quite a bit of time to unsloppify everything and make it minimal, functional and hopefully accessible.
