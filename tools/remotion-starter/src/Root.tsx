import {Composition, Folder} from 'remotion';
import {CaptionedVideo, captionedSchema, calculateMetadata} from './CaptionedVideo';
import {ADDON_COMPONENTS} from './addons/Addons';
import addons from './addons/addons.json';

// One template, three formats. Props: video (file in public/), whisper (Whisper JSON in
// public/), title, accent, fps. Length and size follow the video unless given.
// Plus the add-on animations the Creator OS app uses (render them with tools/build-addons.mjs).
export const RemotionRoot: React.FC = () => (
  <>
    {([['Vertical', 1080, 1920], ['Square', 1080, 1080], ['Wide', 1920, 1080]] as const).map(([id, w, h]) => (
      <Composition
        key={id}
        id={`Captioned${id}`}
        component={CaptionedVideo}
        durationInFrames={300}
        fps={30}
        width={w}
        height={h}
        schema={captionedSchema}
        defaultProps={{video: 'input.mp4', whisper: 'input.json', title: '', accent: '#FFD21F', wordsPerPage: 4}}
        calculateMetadata={calculateMetadata}
      />
    ))}
    <Folder name="Addons">
      {addons.map((a) => (
        <Composition key={a.id} id={`Addon-${a.id}`} component={ADDON_COMPONENTS[a.id]} durationInFrames={a.frames} fps={30} width={a.w} height={a.h} defaultProps={{layer: 'all' as const}} />
      ))}
    </Folder>
  </>
);
