// Voice notes: say a revision out loud instead of typing it. Where the browser has speech
// recognition (Chrome, Edge, Safari, Android) the words appear as you speak; elsewhere the
// note is recorded and written out by the app's own on-device transcription.

const Recognition = () => globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition || null;

// 'live' (speech recognition), 'record' (record, then transcribe here) or null.
export function voiceNoteMode() {
  if (Recognition()) return 'live';
  if (globalThis.MediaRecorder && globalThis.navigator?.mediaDevices?.getUserMedia) return 'record';
  return null;
}

export const VOICE_LANGS = [
  ['en-US', 'English'],
  ['fil-PH', 'Filipino'],
];

/**
 * Starts listening. opts: { lang, onText(text, final), onState('listening'|'writing'|'done'|'error', message) }
 * Returns { stop() }: stop ends the note (the last words are still written out).
 */
export function startVoiceNote({ lang = 'en-US', onText = () => {}, onState = () => {} } = {}) {
  const R = Recognition();
  if (R) return live(R, lang, onText, onState);
  return recorded(lang, onText, onState);
}

function live(R, lang, onText, onState) {
  const rec = new R();
  rec.lang = lang;
  rec.interimResults = true;
  rec.continuous = true;
  rec.maxAlternatives = 1;
  let said = '';
  let ended = false;
  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) said = `${said} ${r[0].transcript}`.trim();
      else interim += r[0].transcript;
    }
    onText(`${said} ${interim}`.trim(), false);
  };
  rec.onerror = (e) => {
    if (e.error === 'no-speech' || e.error === 'aborted') return;
    ended = true;
    onState('error', e.error === 'not-allowed' || e.error === 'service-not-allowed' ? 'The microphone is blocked. Allow it for this site, or type the note.' : `Couldn't hear the note (${e.error}). Type it instead.`);
  };
  rec.onend = () => {
    if (ended && !said) return;
    ended = true;
    onText(said, true);
    onState('done');
  };
  try {
    rec.start();
    onState('listening');
  } catch (e) {
    onState('error', e.message);
  }
  return { stop: () => rec.stop() };
}

function recorded(lang, onText, onState) {
  let mr = null;
  let stream = null;
  let stopped = false;
  const chunks = [];
  (async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (stopped) return stream.getTracks().forEach((t) => t.stop());
      mr = new MediaRecorder(stream);
      mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        onState('writing', 'Writing out your note');
        try {
          const { transcribeBlob } = await import('./ai-local.js');
          const res = await transcribeBlob(new Blob(chunks, { type: mr.mimeType || 'audio/webm' }), { language: lang.startsWith('fil') ? 'tl' : 'en' });
          onText(res.text.trim(), true);
          onState('done');
        } catch (e) {
          onState('error', `Couldn't write out the note: ${e.message}`);
        }
      };
      mr.start();
      onState('listening');
    } catch (e) {
      onState('error', e.name === 'NotAllowedError' ? 'The microphone is blocked. Allow it for this site, or type the note.' : e.message);
    }
  })();
  return {
    stop: () => {
      stopped = true;
      if (mr && mr.state !== 'inactive') mr.stop();
    },
  };
}
