import {AbsoluteFill, Sequence, spring, interpolate, useCurrentFrame, useVideoConfig, staticFile, OffthreadVideo, CalculateMetadataFunction} from 'remotion';
import {parseMedia} from '@remotion/media-parser';

export type Word = {word: string; start: number; end: number};
export type Props = {video: string; whisper: string; title: string; accent: string; wordsPerPage: number; words?: Word[]};
export const captionedSchema = undefined;

// Reads the Whisper JSON and the video's length before rendering.
export const calculateMetadata: CalculateMetadataFunction<Props> = async ({props}) => {
  const res = await fetch(staticFile(props.whisper));
  const data = await res.json();
  const words: Word[] = data.segments.flatMap((s: {words: Word[]}) => s.words);
  const {slowDurationInSeconds} = await parseMedia({src: staticFile(props.video), fields: {slowDurationInSeconds: true}});
  return {durationInFrames: Math.max(1, Math.round(slowDurationInSeconds * 30)), props: {...props, words}};
};

const Page: React.FC<{words: Word[]; startSec: number; accent: string}> = ({words, startSec, accent}) => {
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  const t = startSec + frame / fps;
  const pop = spring({frame, fps, config: {damping: 12, mass: 0.6}, durationInFrames: 10});
  const size = Math.round(Math.min(width, height) * 0.078);
  return (
    <AbsoluteFill style={{justifyContent: 'flex-end', alignItems: 'center', paddingBottom: height * 0.26}}>
      <div style={{transform: `scale(${0.82 + 0.18 * pop})`, textAlign: 'center', maxWidth: width * 0.86, lineHeight: 1.15}}>
        {words.map((w, i) => {
          const on = t >= w.start - 0.02 && t < (words[i + 1]?.start ?? w.end + 0.3);
          return (
            <span key={i} style={{
              display: 'inline-block', margin: `0 ${size * 0.2}px`, fontFamily: 'system-ui, sans-serif', fontWeight: 900, fontSize: size,
              color: on ? accent : '#fff', transform: on ? 'scale(1.08)' : 'none',
              WebkitTextStroke: `${Math.max(2, size * 0.08)}px black`, paintOrder: 'stroke fill', textShadow: '0 4px 12px rgba(0,0,0,0.5)',
            }}>{w.word}</span>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};

const Title: React.FC<{text: string; accent: string}> = ({text, accent}) => {
  const frame = useCurrentFrame();
  const {fps, width, height, durationInFrames} = useVideoConfig();
  const s = spring({frame, fps, config: {damping: 9}, durationInFrames: 14});
  const out = interpolate(frame, [durationInFrames - 6, durationInFrames], [1, 0], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});
  const size = Math.round(Math.min(width, height) * 0.085);
  return (
    <AbsoluteFill style={{alignItems: 'center', paddingTop: height * 0.14, opacity: out}}>
      <div style={{transform: `scale(${0.4 + 0.6 * s}) rotate(-1.5deg)`, background: accent, color: '#111', fontFamily: 'system-ui, sans-serif', fontWeight: 900,
        fontSize: size, padding: `${size * 0.4}px ${size * 0.6}px`, borderRadius: size * 0.3, maxWidth: width * 0.8, textAlign: 'center', boxShadow: '0 12px 30px rgba(0,0,0,0.35)'}}>{text}</div>
    </AbsoluteFill>
  );
};

export const CaptionedVideo: React.FC<Props> = ({video, title, accent, wordsPerPage, words = []}) => {
  const {fps} = useVideoConfig();
  const pages: Word[][] = [];
  for (const w of words) {
    const last = pages[pages.length - 1];
    if (!last || last.length >= wordsPerPage || w.start - last[last.length - 1].end > 0.6) pages.push([w]);
    else last.push(w);
  }
  return (
    <AbsoluteFill style={{backgroundColor: 'black'}}>
      <OffthreadVideo src={staticFile(video)} style={{width: '100%', height: '100%', objectFit: 'cover'}} />
      {title ? <Sequence durationInFrames={Math.round(2.5 * fps)} name="Title"><Title text={title} accent={accent} /></Sequence> : null}
      {pages.map((p, i) => {
        const from = Math.round(p[0].start * fps);
        const until = Math.round(((pages[i + 1]?.[0].start ?? p[p.length - 1].end + 0.4)) * fps);
        return (
          <Sequence key={i} from={from} durationInFrames={Math.max(1, until - from)} name={p.map((w) => w.word).join(' ')}>
            <Page words={p} startSec={from / fps} accent={accent} />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
