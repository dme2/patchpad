import { useMemo, useState } from 'react'
import {
  ArrowDownToLine,
  ChevronDown,
  Circle,
  FileAudio,
  Mic,
  Piano,
  Plus,
  Repeat2,
  Trash2,
  Unplug,
  Upload,
} from 'lucide-react'
import {
  BAR_OPTIONS,
  COLORS,
  drumHits,
  clockRate,
  findSource,
  isSource,
  setInput,
  type DrumHit,
  type Drums,
  type MidiNote,
  type Port,
  type RecorderModule,
  type Track,
} from '../../shared/model.ts'
import { tabNotes } from '../../shared/tab.ts'
import { download, encodeMidi } from '../audio/codec'
import { drumPeaks, projectSeconds } from '../audio/sound'
import { Choice, Glyph, IconButton, Item, Level, Pop, useEngine, useMode, useStudio } from './controls'
import { PianoRoll } from './PianoRoll'
import { Jack, ModuleShell } from './Module'

function Roll({ notes, beats, live = false }: { notes: MidiNote[]; beats: number; live?: boolean }) {
  const pitches = notes.map((n) => n.key)
  const bottom = Math.min(...pitches),
    top = Math.max(...pitches)
  const spread = Math.max(12, top - bottom)
  const middle = (bottom + top) / 2
  return (
    <svg className={'clip-roll' + (live ? ' live' : '')} viewBox="0 0 360 50" preserveAspectRatio="none">
      {notes.map((n, i) => (
        <rect
          key={i}
          x={1.5 + (n.at / beats) * 360}
          y={23 + ((middle - n.key) / spread) * 34}
          rx="1.4"
          width={Math.max(2.8, (n.length / beats) * 360 - 1.5)}
          height="4.6"
          fill="currentColor"
        />
      ))}
    </svg>
  )
}
function DrumWave({ hits, kit }: { hits: DrumHit[]; kit: Drums['kit'] }) {
  const { project } = useStudio()
  const seconds = projectSeconds(project)
  const peaks = useMemo(
    () => drumPeaks(kit, hits, seconds, project.tempo, 360),
    [kit, hits, seconds, project.tempo],
  )
  return <Wave peaks={peaks} width={1} />
}
function Wave({ peaks, width }: { peaks: number[]; width: number }) {
  const wave = useMemo(() => {
    const bars = Math.max(2, Math.floor(177 * width))
    const d = []
    const max = Math.max(...peaks, 0.001)
    for (let i = 0; i < bars; i++) {
      const start = Math.floor((i / bars) * peaks.length)
      const peak = Math.max(0, ...peaks.slice(start, Math.ceil(((i + 1) / bars) * peaks.length)))
      const h = 0.7 + Math.pow(peak / max, 0.68) * 18
      d.push('M' + (i * 2 + 1) + ' ' + (21 - h).toFixed(1) + 'v' + (h * 2).toFixed(1))
    }
    return d.join('')
  }, [peaks, width])
  return (
    <svg
      className="wave"
      style={{ width: width * 100 + '%' }}
      viewBox={'0 0 ' + Math.max(4, Math.floor(177 * width) * 2) + ' 42'}
      preserveAspectRatio="none"
    >
      <path d={wave} stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
    </svg>
  )
}
function LiveClip({ track: t }: { track: Track }) {
  const engine = useEngine()
  const { project } = useStudio()
  if (!engine.recording || !t.armed || !t.source) return null
  if (t.source === 'mic')
    return (
      <div className="live-mic" style={{ width: (engine.beat / (project.bars * 4)) * 100 + '%' }}>
        <Mic size={15} /> <i style={{ width: Math.round((engine.mic?.level ?? 0) * 80) + 'px' }} />
      </div>
    )
  const notes = engine.take?.preview(t.source, engine.beat)
  return notes?.length ? <Roll notes={notes} beats={project.bars * 4} live /> : null
}

function TrackLine({ recorder: r, index: i }: { recorder: RecorderModule; index: number }) {
  const { project, track, edit, toast, chooseFile } = useStudio()
  const engine = useMode()
  const [editing, setEditing] = useState(false)
  const t = r.tracks[i]
  const port: Port = { module: r.id, track: i }
  const source = findSource(project, t.source)
  const mic = t.source === 'mic'
  const { clip } = t
  const synth = clip?.kind === 'synth'
  const name = source
    ? source.name === 'Drum Machine'
      ? 'Drums'
      : source.name
    : mic
      ? 'Microphone'
      : clip?.kind === 'audio'
        ? clip.title
        : clip?.kind === 'synth'
          ? 'MIDI clip'
          : clip?.kind === 'drums'
            ? 'Drums'
            : 'Track ' + (i + 1)
  const drum = source?.kind === 'drums' ? source : undefined
  const tab = source?.kind === 'tab' ? source : undefined
  const preview = (drum || tab) && (!clip || (engine.recording && t.armed))
  const rate = clockRate(project, source)
  const liveHits = useMemo(() => (drum ? drumHits(drum, project.bars, rate) : []), [drum, project.bars, rate])
  const liveTab = useMemo(() => (tab ? tabNotes(tab, project.bars, rate) : []), [tab, project.bars, rate])
  const hits = preview ? (drum ? liveHits : null) : clip?.kind === 'drums' ? clip.hits : null
  const kit = preview ? drum?.kit : clip?.kind === 'drums' ? clip.kit : null
  const notes = preview ? (tab ? liveTab : null) : synth ? clip.notes : null
  const clipKind = preview ? source?.kind : synth && clip.patch.pluck ? 'tab' : clip?.kind
  const color = source ? COLORS[source.kind] : mic ? COLORS.mic : undefined
  const change = (v: Partial<Track>, group?: string) => track(port, v, group)
  const route = (id: string | null) => edit((p) => setInput(p, port, id))
  const editable = synth || (!clip && source?.kind === 'synth')
  const patch = source?.kind === 'synth' ? source.patch : synth ? clip.patch : undefined
  const menu = (close: () => void) => (
    <>
      <div className="track-mix">
        <strong>Track {i + 1}</strong>
        <Level
          label={'track ' + (i + 1) + ' output'}
          value={t.volume}
          onChange={(volume) => change({ volume }, r.id + i + 'volume')}
        />
      </div>
      <div className="rule" />
      {editable && (
        <>
          <Item
            icon={<Piano />}
            disabled={engine.locked}
            onClick={() => {
              void engine.stop()
              close()
              setEditing(true)
            }}
          >
            Edit piano roll
          </Item>
          <div className="rule" />
        </>
      )}
      <div className="menu-caption">Input</div>
      {project.modules.map(
        (m) =>
          isSource(m) && (
            <Item
              key={m.id}
              checked={m.id === t.source}
              icon={
                <i style={{ color: COLORS[m.kind] }}>
                  <Glyph kind={m.kind} size={17} />
                </i>
              }
              disabled={engine.locked}
              onClick={() => {
                route(m.id)
                close()
              }}
            >
              {m.name}
            </Item>
          ),
      )}
      <Item
        checked={mic}
        icon={<Mic />}
        disabled={engine.locked}
        onClick={() => {
          route('mic')
          close()
        }}
      >
        Microphone
      </Item>
      {!!t.source && (
        <Item
          icon={<Unplug />}
          disabled={engine.locked}
          onClick={() => {
            route(null)
            close()
          }}
        >
          Disconnect input
        </Item>
      )}
      <div className="rule" />
      <Item
        icon={<Upload />}
        disabled={engine.locked}
        onClick={() => {
          close()
          chooseFile(port)
        }}
      >
        Import audio…
      </Item>
      {(!!notes?.length || hits) && (
        <Item
          icon={<ArrowDownToLine />}
          onClick={() => {
            download(name + '.mid', encodeMidi(project.tempo, notes ?? [], hits ?? []), 'audio/midi')
            close()
          }}
        >
          Export MIDI
        </Item>
      )}
      {clip?.kind === 'audio' && (
        <Item
          icon={<FileAudio />}
          onClick={async () => {
            close()
            try {
              download(clip.title + '.wav', await engine.session.audio(clip.asset), 'audio/wav')
            } catch (e) {
              toast((e as Error).message)
            }
          }}
        >
          Download audio
        </Item>
      )}
      {clip && (
        <Item
          icon={<Trash2 />}
          disabled={engine.locked}
          danger
          onClick={() => {
            change({ clip: null })
            close()
          }}
        >
          Clear clip
        </Item>
      )}
    </>
  )
  const fillName = 'Track ' + (i + 1)
  const isRecording = engine.recording && t.armed && !!t.source
  return (
    <div className={'track-line' + (t.mute ? ' muted' : '') + (isRecording ? ' recording' : '')}>
      {editing && patch && (
        <PianoRoll
          port={port}
          initial={synth ? clip.notes : []}
          patch={patch}
          close={() => setEditing(false)}
        />
      )}
      <Jack module={r} track={i} color={color} />
      <div className="track-info">
        <span className="track-number">{i + 1}</span>
        <div className="track-controls">
          <Pop
            label={fillName + ' settings'}
            align="left"
            className={'track-title' + (!source && !mic && !clip ? ' empty' : '')}
            content={menu}
            panelClass="input-menu"
          >
            <span>{name}</span>
            <ChevronDown size={12} />
          </Pop>
          <div className="switches">
            <IconButton
              label={(t.armed ? 'Disarm' : 'Arm') + ' track ' + (i + 1)}
              aria-pressed={t.armed}
              disabled={engine.locked}
              className="arm"
              onClick={() => {
                if (!t.source) {
                  toast('Choose an input from the track menu or drag a cable here.')
                  return
                }
                change({ armed: !t.armed })
              }}
            >
              <Circle size={11} strokeWidth={2.5} fill={t.armed ? 'currentColor' : 'none'} />
            </IconButton>
            <button
              aria-label={'Mute track ' + (i + 1)}
              title="Mute"
              aria-pressed={t.mute}
              onClick={() => change({ mute: !t.mute })}
            >
              M
            </button>
            <button
              aria-label={'Solo track ' + (i + 1)}
              title="Solo"
              aria-pressed={t.solo}
              onClick={() => change({ solo: !t.solo })}
            >
              S
            </button>
          </div>
        </div>
      </div>
      <Pop
        label={clipKind ? fillName + ' clip options' : 'Add input to track ' + (i + 1)}
        align="center"
        content={menu}
        className={'clip ' + (clipKind || 'empty')}
        panelClass="input-menu"
      >
        <span className="clip-grid" style={{ backgroundSize: 100 / project.bars + '% 100%' }} />
        {!clipKind && !isRecording && <Plus size={17} strokeWidth={1.8} />}
        {!!notes?.length && <Roll notes={notes} beats={project.bars * 4} />}
        {preview && tab && !notes?.length && <span className="tab-waiting">Add frets to the tab</span>}
        {hits && kit && <DrumWave hits={hits} kit={kit} />}
        {clip?.kind === 'audio' && !preview && (
          <Wave peaks={clip.peaks} width={clip.duration / projectSeconds(project)} />
        )}
        {isRecording && <LiveClip track={t} />}
      </Pop>
    </div>
  )
}
function Playhead() {
  const { project } = useStudio()
  const engine = useEngine()
  return (
    <span
      className={'playhead' + (engine.recording ? ' red' : '')}
      style={{ left: (engine.beat / (project.bars * 4)) * 100 + '%' }}
    />
  )
}

export function Recorder({ m }: { m: RecorderModule }) {
  const { project, edit } = useStudio()
  const engine = useMode()
  const barLabels = Math.min(8, project.bars)
  return (
    <ModuleShell
      module={m}
      controls={
        <>
          <Choice
            label="Loop length"
            className="bars"
            options={BAR_OPTIONS}
            align="right"
            value={project.bars}
            disabled={engine.locked}
            show={(n) => n + ' bar' + (n === 1 ? '' : 's')}
            onChange={(bars) => edit((p) => ({ ...p, bars }))}
          />
          <IconButton
            className={'loop' + (project.loop ? ' active' : '')}
            label="Loop playback"
            aria-pressed={project.loop}
            onClick={() => edit((p) => ({ ...p, loop: !p.loop }))}
          >
            <Repeat2 size={17} strokeWidth={2.2} />
          </IconButton>
        </>
      }
      menu={(close) => (
        <>
          <Item
            icon={<FileAudio />}
            disabled={engine.locked || engine.exporting}
            onClick={() => {
              void engine.exportMix()
              close()
            }}
          >
            Export mix as WAV
          </Item>
          <div className="rule" />
        </>
      )}
    >
      <div className="timeline">
        <div className="ruler">
          <div className="ruler-side" />
          <div
            className="marks"
            role="slider"
            tabIndex={0}
            aria-label="Playback position"
            aria-valuemin={0}
            aria-valuemax={project.bars * 4}
            aria-valuenow={Math.floor(engine.beat)}
            title="Click to move playhead"
            onPointerDown={(e) => {
              const rect = e.currentTarget.getBoundingClientRect()
              engine.seek(((e.clientX - rect.left) / rect.width) * project.bars * 4)
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
                engine.seek(engine.beat + (e.key === 'ArrowLeft' ? -1 : 1))
            }}
          >
            {Array.from({ length: barLabels }, (_, n) => (
              <span key={n}>
                {1 + (n * project.bars) / barLabels}
                <i />
                <i />
                <i />
              </span>
            ))}
            <Playhead />
          </div>
        </div>
        {m.tracks.map((_, i) => (
          <TrackLine key={i} index={i} recorder={m} />
        ))}
      </div>
    </ModuleShell>
  )
}
