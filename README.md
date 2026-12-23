# DANCE ARENA

A neon-arcade style **2-Player Webcam Dance Battle** web app that runs **100% locally in your browser** using MediaPipe Pose Landmarker (`@mediapipe/tasks-vision`) and the Web Audio API.

## Features
- **Dual-Zone Webcam Canvas**: Vertically split into **Player 1 (Left, Cyan)** and **Player 2 (Right, Magenta)** with glowing 60fps neon skeleton overlays.
- **Pose Matching Gameplay**: Scrolling beat bar with custom neon silhouettes (*Hands Up, T-Pose, Left Dab, Right Dab, Squat, Disco Point, Disco Left, Star Pose*) and real-time limb-angle scoring (`PERFECT`, `GOOD`, `MISS`).
- **Built-in Web Audio Synth + Custom MP3**: Selectable **100 / 120 / 140 BPM** synth drum & bass generator plus local `.mp3`/`.wav` upload with automatic BPM estimation.
- **Party Features**: Combo multipliers (`1x–4x`), live tug-of-war scorebar, floating hit effects, automatic **Funny Snapshot Recap** (3 candid shots per player), and a **Download Card** PNG exporter.
- **Solo / Practice Mode & Demo Mode**: Toggle Solo Practice for single-player sessions, or launch Virtual Dancers Demo Mode without a webcam.

## Run Locally
```bash
npm install
npm run build
npm start
```
Then open `http://localhost:8080`.
