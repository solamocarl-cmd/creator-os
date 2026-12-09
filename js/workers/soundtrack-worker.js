// Makes the soundtrack off the main thread: music in a mood (or a decoded track), sound
// effects, ducking under speech, then a WAV file.
import { makeMusic, mixSoundtrack, encodeWav, rmsDb, musicGain, SR } from '../soundtrack.js';

export function build({ totalSec, mood, seed, music, speech, sfx, musicVolume, voiceDb, drop = null }) {
  let src = music;
  if (!src && mood) src = makeMusic(mood, totalSec, { seed, drop, speech });
  const level = src ? musicGain(rmsDb([src.L, src.R || src.L]), { voiceDb, musicVolume }) : 0;
  // Sound effects follow the voice too: a quiet recording gets quieter effects.
  const sfxLevel = Math.max(0.3, Math.min(1.6, 10 ** ((voiceDb + 18) / 20)));
  const mix = mixSoundtrack({ totalSec, music: src, musicLevel: level, speech, sfx, sfxLevel });
  return { wav: encodeWav([mix.L, mix.R], SR), level, sfxLevel, peak: mix.peak };
}

if (typeof self !== 'undefined' && typeof window === 'undefined') {
  self.onmessage = (e) => {
    try {
      const out = build(e.data);
      self.postMessage({ ok: true, ...out }, [out.wav.buffer]);
    } catch (err) {
      self.postMessage({ ok: false, error: err.message });
    }
  };
}
