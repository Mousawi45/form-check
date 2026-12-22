# Form Check

Rep counting, form checks and set reviews from your phone camera, for the Daily Vitals gym tracker. Everything runs on the phone; video never leaves the device.

## Set Review (`review.html`)

Film one set (or pick a clip) and every rep gets scored, like a coach's breakdown:

- **Tracking:** MediaPipe Pose Landmarker (Heavy by default, Full as the faster option) on every frame, in the browser. A slow phone holds the clip still while it reads each frame, so none are skipped.
- **Cleaning:** resampled to 30 Hz, outlier filter, gap fill, Savitzky-Golay smoothing. On seated lifts the hip points get a one-second rolling median, and checks on points hidden behind the arms are left unscored ("not seen") instead of guessed.
- **Camera view:** side, rear, front or at an angle, from shoulder width against trunk length; the side nearest the camera is measured.
- **cm and m/s:** scaled from your height and body-segment proportions in the clip (about ±10–15%).
- **Reps and phases:** reps come from the load point's own path (bar, handles, hips…), split at 10% and 92% of each rep's range into the lift's phases (e.g. pull / bottom / return / top).
- **Per rep:** phase times, peak and average speed, speed against rep 1, and checks with real values. Each check has a good range, an ok range and points; the rep score is 100 minus the points lost. Ranges follow the same evidence as Form Check Live.
- **Replay:** skeleton coloured by the checks (green good, yellow minor, red fault), numbered live measurements, bar path, and a panel with rep scores, phase tabs, the set's bar-height and bar-speed chart, the numbers, the checks and one cue at a time.
- **Save video:** two styles. *Coach panel* puts the panel beside the lift (1080 px wide); *Full screen* is a 9:16 phone video with a glass top bar (rep count, rep score), an angle wedge and pill, a speed tag that follows the hands, and a dashboard below (phase tabs, angle ring, speed and live numbers, this rep's angle trace). Both end on the set summary. MP4 where the browser supports it, else WebM.
- **Set summary:** reps, set score, peak speed, time under tension, range of motion for each rep, and coach notes: a few plain sentences with the numbers (what went well, the two costliest fixes with the reps they hit, and what the speed says about how close to failure the set was).
- **Daily Vitals:** copy the result and paste it into the exercise in Daily Vitals → Gym. Reviews are also kept on the phone, with your set score over time per exercise.

Detailed profiles: lat pulldown and pull-ups (side and rear view), rows, chest presses, shoulder presses, curls, squats, leg press, Romanian deadlifts. Every other exercise in the library is reviewed with Form Check Live's rules plus phase times and speed.

## Form Check Live (`index.html`)

Live rep counting and form checks while you lift.

- Pose tracking runs on the phone (YOLO11n-pose via TensorFlow.js, WebGL).
- Each exercise is judged against an evidence-based standard. A rep is **full**, a **stretch partial** (stretched end reached, squeezed end missed; counts, since growth research rates it about as good as a full rep) or a **partial** (stretched end missed). Form flags and plan cues (tempo, pauses, squeezes) are shown with their evidence level and sources.
- **Scored review after each set:** the camera feed is recorded on the phone while you lift. When you stop, the set opens in the same review as `review.html` (MediaPipe Heavy, every frame): rep scores, replay, bar path, coach notes and a video to keep. Turn it off with *After each set: Just count*.
- **Live score:** from the side, each rep also shows an estimated score a moment after it ends. It comes from the lighter live tracker, so the review after the set is the one that counts. From behind the live tracker is not accurate enough, so no score is shown until the review.
- **Go live with today's workout** in Daily Vitals or Plate Crew opens this page with that day's exercises, sets and rep ranges. Results carry the exercise slot, so pasting a code in Daily Vitals → Gym lands it on the right exercise.
- Search any of the 69 exercises from the exercise button.

`set-review.js` and `set-review.css` are generated from Plate Crew's source; `review-engine.js` and `review-draw.js` are shared with it.

Open it in Chrome or Safari and add it to your home screen.
