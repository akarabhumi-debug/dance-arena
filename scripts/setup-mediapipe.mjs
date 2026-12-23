import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');

const wasmSrc = path.join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const wasmDst = path.join(root, 'public', 'mediapipe', 'wasm');

if (fs.existsSync(wasmSrc)) {
  fs.mkdirSync(wasmDst, { recursive: true });
  for (const file of fs.readdirSync(wasmSrc)) {
    fs.copyFileSync(path.join(wasmSrc, file), path.join(wasmDst, file));
  }
  console.log(`Copied MediaPipe WASM files to ${wasmDst}`);
} else {
  console.warn('MediaPipe WASM directory not found in node_modules');
}

const modelDstDir = path.join(root, 'public', 'models');
const oldLite = path.join(modelDstDir, 'pose_landmarker_lite.task');
if (fs.existsSync(oldLite)) {
  fs.unlinkSync(oldLite);
}
const modelDst = path.join(modelDstDir, 'pose_landmarker_full.task');
const modelUrl =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';

if (!fs.existsSync(modelDst)) {
  fs.mkdirSync(modelDstDir, { recursive: true });
  try {
    console.log('Downloading pose_landmarker_full.task for high-accuracy local tracking...');
    const res = await fetch(modelUrl);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(modelDst, buf);
    console.log(`Saved local model (${(buf.length / (1024 * 1024)).toFixed(2)} MB) to ${modelDst}`);
  } catch (err) {
    console.warn(`Could not pre-download pose model (${err instanceof Error ? err.message : String(err)}); browser will use CDN fallback.`);
  }
} else {
  console.log('Local pose_landmarker_full.task already present.');
}
