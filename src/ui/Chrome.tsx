import { useState, useSyncExternalStore, type PointerEvent } from 'react'
import {
  Check,
  ChevronDown,
  Circle,
  CircleHelp,
  CloudCheck,
  CloudOff,
  Copy,
  Download,
  Upload,
  FileAudio,
  FilePlus2,
  FolderOpen,
  Library,
  Frame,
  Hand,
  Headphones,
  LayoutList,
  Link2,
  LoaderCircle,
  Maximize,
  Minus,
  MousePointer2,
  Pause,
  Pencil,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  SkipBack,
  Square,
  Trash2,
  Undo2,
  X,
} from 'lucide-react'
import { COLORS, NAMES, type Kind } from '../../shared/model.ts'
import { recent } from '../session'
import {
  Glyph,
  IconButton,
  Item,
  Modal,
  NameDialog,
  Pop,
  useAudioSettings,
  useMode,
  useStudio,
} from './controls'
import { PenButton, PenTools, type Drawing } from './Ink'
import { ClickToggle, Tap, TempoControl } from './Extras'

function Time() {
  const engine = useMode()
  const clock = useSyncExternalStore(engine.subscribe, () =>
    engine.counting ? engine.countBeat : Math.floor(engine.time * 100),
  )
  if (engine.counting)
    return (
      <output
        className="time count-beats"
        aria-live="off"
        aria-label={clock ? `Count-in beat ${clock} of 4` : 'Count-in'}
      >
        {[1, 2, 3, 4].map((beat) => (
          <span key={beat} aria-current={clock === beat ? 'step' : undefined}>
            {beat}
          </span>
        ))}
      </output>
    )
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    <output className={'time' + (engine.recording ? ' rec' : '')} aria-live="off" aria-label="Elapsed time">
      {pad(Math.floor(clock / 6000))}:{pad(Math.floor(clock / 100) % 60)}
      <span>.{pad(clock % 100)}</span>
    </output>
  )
}
function Transport() {
  const { project } = useStudio()
  const engine = useMode()
  const countIn = useSyncExternalStore(engine.subscribe, () => engine.countIn)
  const playing = engine.active && !engine.counting
  return (
    <div className="transport" role="group" aria-label="Transport">
      <div className="buttons">
        <IconButton
          label="Return to start"
          className="restart"
          disabled={engine.locked}
          onClick={() => engine.seek(0)}
        >
          <SkipBack size={16} fill="currentColor" />
        </IconButton>
        <IconButton
          label={playing ? (engine.recording ? 'Finish take' : 'Pause') : 'Play'}
          title={playing ? (engine.recording ? 'Finish take' : 'Pause entire board') : 'Play entire board'}
          className={'play' + (playing ? ' active' : '')}
          disabled={engine.busy || engine.counting}
          onClick={engine.toggle}
        >
          {engine.state === 'loading' ? (
            <LoaderCircle size={17} className="spin" />
          ) : playing ? (
            <Pause size={18} fill="currentColor" />
          ) : (
            <Play size={18} fill="currentColor" />
          )}
        </IconButton>
        <IconButton
          label="Stop"
          title="Stop all playback"
          disabled={engine.state === 'saving'}
          onClick={() => void engine.stop()}
        >
          <Square size={16} fill="currentColor" strokeWidth={2.5} />
        </IconButton>
        <IconButton
          label={engine.counting ? 'Cancel count-in' : engine.recording ? 'Stop recording' : 'Record'}
          className={'record' + (engine.recordActive ? ' active' : '')}
          disabled={engine.busy}
          aria-pressed={engine.recordActive}
          onClick={engine.record}
        >
          <Circle size={16} fill="currentColor" strokeWidth={1.4} />
        </IconButton>
      </div>
      <div className="v-rule" />
      <Time />
      <div className="v-rule" />
      <Pop
        label="Tempo"
        className="tempo"
        align="center"
        panelClass="tempo-menu"
        content={(close) => (
          <>
            <TempoControl />
            <Tap close={close} />
            <Item
              checked={project.click}
              onClick={() => {
                engine.session.edit((p) => ({ ...p, click: !p.click }))
              }}
            >
              Metronome
            </Item>
            <Item checked={countIn} disabled={engine.locked} onClick={engine.toggleCountIn}>
              1 bar count-in
            </Item>
          </>
        )}
      >
        {project.tempo} <small>BPM</small>
      </Pop>
      <div className="buttons clicks">
        <ClickToggle />
        <IconButton
          label="Count-in"
          title="1 bar count-in before recording"
          className={'count-in' + (countIn ? ' active' : '')}
          aria-pressed={countIn}
          disabled={engine.locked}
          onClick={engine.toggleCountIn}
        >
          1234
        </IconButton>
      </div>
    </div>
  )
}

interface HeaderProps {
  navigate: (action: string) => void
  copyLink: () => Promise<boolean>
}
export function Header({ navigate, copyLink }: HeaderProps) {
  const { project, session, rename, audioDevices } = useStudio()
  const audio = useAudioSettings()
  const engine = useMode()
  const status = useSyncExternalStore(session.subscribe, () => session.state)
  const [copied, setCopied] = useState(false)
  const saving = status === 'saving' || engine.state === 'saving' || engine.importing
  const error = status !== 'saved' && status !== 'saving'
  return (
    <header className="topbar">
      <div className="identity">
        <div className="brand">
          <img src="mark.svg" alt="" width={33} height={33} />
          <span>Patchpad</span>
        </div>
        <button
          className="all-projects"
          type="button"
          aria-label="Show all projects"
          aria-haspopup="dialog"
          title={engine.recordActive ? 'Finish the take before browsing projects' : 'Show all projects'}
          disabled={engine.locked}
          onClick={() => navigate('projects')}
        >
          <FolderOpen size={17} />
          <span>All projects</span>
        </button>
        <Pop
          label="Project menu"
          className="project-name"
          align="left"
          panelClass="project-menu"
          content={(close) => (
            <>
              <Item
                icon={<Library />}
                disabled={engine.locked}
                onClick={() => {
                  close()
                  navigate('projects')
                }}
              >
                All projects
              </Item>
              <Item
                icon={<Pencil />}
                onClick={() => {
                  close()
                  rename()
                }}
              >
                Rename project
              </Item>
              <Item
                icon={<FilePlus2 />}
                disabled={engine.locked}
                onClick={() => {
                  close()
                  navigate('new')
                }}
              >
                New blank project
              </Item>
              <Item
                icon={<Copy />}
                disabled={engine.locked}
                onClick={() => {
                  close()
                  navigate('duplicate')
                }}
              >
                Duplicate project
              </Item>
              <Item
                icon={<FileAudio />}
                disabled={engine.locked || engine.exporting}
                onClick={() => {
                  close()
                  void engine.exportMix()
                }}
              >
                {engine.exporting ? 'Exporting…' : 'Export mix as WAV'}
              </Item>
              <div className="rule" />
              <Item
                icon={<Download />}
                disabled={engine.locked}
                onClick={() => {
                  close()
                  navigate('export')
                }}
              >
                Download project
              </Item>
              <Item
                icon={<Upload />}
                disabled={engine.locked}
                onClick={() => {
                  close()
                  navigate('import')
                }}
              >
                Import project…
              </Item>
              <div className="rule" />
              <Item
                icon={<FolderOpen />}
                disabled={engine.locked}
                onClick={() => {
                  close()
                  navigate('starter')
                }}
              >
                Open fresh demo
              </Item>
              <div className="rule" />
              <Item
                danger
                icon={<Trash2 />}
                disabled={engine.locked || engine.exporting || status === 'deleted'}
                onClick={() => {
                  close()
                  navigate('delete')
                }}
              >
                Delete project
              </Item>
              {recent().some((d) => d.id !== session.id) && (
                <div className="menu-caption">Recent on this device</div>
              )}
              {recent()
                .filter((d) => d.id !== session.id)
                .slice(0, 4)
                .map((d) => (
                  <Item
                    key={d.id}
                    disabled={engine.locked}
                    icon={<RotateCcw />}
                    onClick={() => {
                      close()
                      navigate(d.id)
                    }}
                  >
                    {d.title}
                  </Item>
                ))}
            </>
          )}
        >
          <span title={project.title}>{project.title}</span>
          <ChevronDown size={15} />
        </Pop>
      </div>
      <Transport />
      <div className="save-area">
        <button
          className={
            'audio-button' + (audio.input.id || audio.output.id || audio.mode !== 'mono' ? ' custom' : '')
          }
          aria-label="Audio devices"
          aria-haspopup="dialog"
          disabled={engine.locked}
          title={
            engine.locked
              ? 'Finish the take before changing audio devices'
              : 'Audio devices · Input ' + audio.input.label + ' · Output ' + audio.output.label
          }
          onClick={() => audioDevices()}
        >
          <Headphones size={17} />
          <span>Audio</span>
        </button>
        <button
          className={'save-state' + (error ? ' problem' : '')}
          aria-label={error ? 'Unsaved' : saving ? 'Saving…' : 'Saved'}
          title={error ? 'Resolve save issue' : 'Changes are saved automatically'}
          onClick={() => (error ? navigate('save') : session.retry())}
        >
          {error ? (
            <CloudOff size={17} />
          ) : saving ? (
            <LoaderCircle size={16} className="spin" />
          ) : (
            <CloudCheck size={18} />
          )}
          <span>{error ? 'Unsaved' : saving ? 'Saving…' : 'Saved'}</span>
        </button>
        <button
          className="primary share"
          title="Anyone with this link can edit or delete the project"
          aria-label="Copy project link"
          onClick={async () => {
            if (await copyLink()) {
              setCopied(true)
              setTimeout(() => setCopied(false), 1800)
            }
          }}
        >
          {copied ? <Check size={16} /> : <Link2 size={17} />}
          <span>{copied ? 'Copied' : 'Copy link'}</span>
        </button>
      </div>
    </header>
  )
}

interface DockProps {
  hand: boolean
  pan: (hand: boolean) => void
  add: (kind: Kind, e?: PointerEvent) => void
  zoom: (factor: number) => void
  fit: () => void
  scale: number
  help: () => void
  stack: boolean
  mobile: boolean
  switchLayout: () => void
  cancel: () => void
  ink: Drawing
  draw: () => void
}
export function Dock({
  hand,
  pan,
  add,
  zoom,
  fit,
  scale,
  help,
  stack,
  mobile,
  switchLayout,
  cancel,
  ink,
  draw,
}: DockProps) {
  const { session, wire, project } = useStudio()
  const from = wire && project.modules.find((m) => m.id === wire.module)?.kind
  const engine = useMode()
  return (
    <>
      <div className="board-tools">
        <div className="history tool-box">
          <IconButton label="Undo" disabled={!session.canUndo || engine.locked} onClick={session.undo}>
            <Undo2 size={17} />
          </IconButton>
          <IconButton label="Redo" disabled={!session.canRedo || engine.locked} onClick={session.redo}>
            <Redo2 size={17} />
          </IconButton>
        </div>
        {!stack && (
          <div className="zoom tool-box">
            <IconButton label="Zoom out" onClick={() => zoom(1 / 1.16)}>
              <Minus size={16} />
            </IconButton>
            <button className="percent" title="Reset zoom" onClick={() => zoom(1 / scale)}>
              {Math.round(scale * 100)}%
            </button>
            <IconButton label="Zoom in" onClick={() => zoom(1.16)}>
              <Plus size={16} />
            </IconButton>
            <div className="v-rule" />
            <IconButton label="Fit to screen" onClick={fit}>
              <Maximize size={16} />
            </IconButton>
          </div>
        )}
        {mobile && !stack && (
          <div className="tool-box mobile-ink">
            <PenButton ink={ink} activate={draw} />
          </div>
        )}
        {mobile && (
          <div className="tool-box">
            <IconButton label={stack ? 'Free canvas' : 'Stack modules'} onClick={switchLayout}>
              {stack ? <Frame size={17} /> : <LayoutList size={17} />}
            </IconButton>
          </div>
        )}
      </div>
      {!stack && ink.settings.mode && <PenTools ink={ink} />}
      <nav className="dock tool-box" aria-label="Canvas tools">
        {!stack && !mobile && (
          <>
            <IconButton
              className={'tool' + (!hand && !ink.settings.mode ? ' active' : '')}
              label="Select (V)"
              aria-pressed={!hand && !ink.settings.mode}
              onClick={() => pan(false)}
            >
              <MousePointer2 size={22} fill="currentColor" strokeWidth={1.75} />
            </IconButton>
            <IconButton
              className={'tool' + (hand ? ' active' : '')}
              label="Pan (Shift+H)"
              aria-pressed={hand}
              onClick={() => pan(true)}
            >
              <Hand size={21} />
            </IconButton>
            <PenButton ink={ink} activate={draw} />
            <div className="v-rule" />
          </>
        )}
        {(['synth', 'drums', 'tab', 'recorder', 'note', 'clock'] as const).map((kind, i) => (
          <button
            key={kind}
            className="add"
            disabled={engine.locked}
            onPointerDown={(e) => add(kind, e)}
            onClick={(e) => {
              if (e.detail === 0) add(kind)
            }}
            aria-label={'Add ' + NAMES[kind]}
            title={'Add ' + NAMES[kind] + (stack ? '' : ' · Click or drag onto canvas')}
          >
            <i style={{ color: COLORS[kind] }}>
              <Glyph kind={kind} size={23} />
            </i>
            <span>{['Synth', 'Drums', 'Tab', 'Recorder', 'Note', 'Clock'][i]}</span>
          </button>
        ))}
      </nav>
      <IconButton label="Help and shortcuts" className="help tool-box" onClick={help}>
        <CircleHelp size={19} />
      </IconButton>
      {wire && (
        <div className="patch-hint">
          {wire.aux === 'clock'
            ? 'Choose a clock output'
            : wire.aux === 'note'
              ? 'Choose a note to attach'
              : from === 'note'
                ? 'Choose a module to attach this note'
                : from === 'clock'
                  ? 'Choose a synth, drum machine or tab'
                  : wire.track === undefined
                    ? 'Choose a track input'
                    : 'Choose an instrument output'}
          <IconButton label="Cancel patch" onClick={cancel}>
            <X size={15} />
          </IconButton>
        </div>
      )}
    </>
  )
}

export function RenameDialog({ id, close }: { id?: string; close: () => void }) {
  const { project, edit, change } = useStudio()
  return (
    <NameDialog
      title={id ? 'Rename module' : 'Rename project'}
      label={id ? 'Module name' : 'Project name'}
      initial={id ? (project.modules.find((m) => m.id === id)?.name ?? '') : project.title}
      maxLength={id ? 48 : 80}
      save={(name) => {
        if (id) change(id, { name })
        else edit((p) => ({ ...p, title: name }))
      }}
      close={close}
    />
  )
}

export function Help({ close }: { close: () => void }) {
  return (
    <Modal title="Playing in Patchpad" close={close} wide>
      <div className="guide">
        <p>
          <b>Build a board</b>Click or drag a tool from the dock. Drag a module’s header to move it. Drag the
          background to pan. Scroll to zoom or use the corner controls. Use the pencil to sketch on the canvas
          and the eraser to remove strokes. Drag a note’s gold socket to a module to keep them together.
        </p>
        <p>
          <b>Patch a track</b>Drag a colored output to a recorder input, or tap both sockets. Click a cable to
          disconnect it. Use Audio in the toolbar to choose a microphone, interface or speakers. To record
          audio, choose Audio devices in the track menu and use the selected input on that track.
        </p>
        <p>
          <b>Organize tracks</b>Choose <strong>Add track</strong> on a recorder to expand from four to eight
          tracks. Double-click a track name or choose <strong>Rename track</strong> in its menu. Clear the
          title to use the input or clip name again.
        </p>
        <p>
          <b>Play a component</b>Press Play on a drum machine, tab editor or recorder to hear it with
          everything connected by recorder or clock cables. Stop the group from any of its controls. Separate
          groups can play independently. The top Play and Stop buttons control the whole board. In a tab grid,{' '}
          <kbd>Space</kbd> plays or stops that tab’s group.
        </p>
        <p>
          <b>Play and record</b>Select a synth to target it with the computer keyboard. Play with <kbd>A</kbd>{' '}
          through <kbd>K</kbd> or use its piano. To play with a controller, open MIDI In beside Arp, choose
          your device and press Connect. The red dot arms a track. Turn on <strong>1234</strong> beside the
          metronome for four clicks before recording. Press Stop during the count to cancel. Record runs for
          one pass. MIDI overdubs from the synth stack with existing notes. Tab, drum and microphone takes
          replace the clip. Click a MIDI clip and choose Edit piano roll to fix notes. Undo restores the
          previous take.
        </p>
        <p>
          <b>Build a drum loop</b>Choose Make 4 bars to turn the repeating beat into four editable bars.
          Select a numbered bar to edit it. Use +4 bars to copy the last four bars, up to 32. The arrows move
          between groups. During playback, the small play arrow beside the step numbers resumes following the
          beat.
        </p>
        <p>
          <b>Write a tab</b>Choose 4, 5 or 6 strings. Select a cell and type a fret from 0 to 24 or use the
          pad. Arrow keys move between cells. Stack frets vertically for chords. Use X to damp a string or
          Delete to clear a cell. Press Enter to hear a chord. Paste text into a selected cell to import a
          riff.
        </p>
        <p>
          <b>Stay in sync</b>All instruments follow the project tempo. Patch a blue clock cable to change the
          rate of a live drum pattern, tab or arpeggiator. Switch between a drum take and its live pattern in
          the track menu. Clear a recorded tab clip to hear live tab edits again.
        </p>
        <p>
          <b>Keep your work</b>Choose <strong>All projects</strong> beside the project name to find a board by
          name or link. By default, everyone with access to Patchpad can find and edit all boards. Download a
          project from the menu to move the board, including audio, to another server.
        </p>
        <div className="shortcuts">
          <span>
            Play / pause <kbd>Space</kbd>
          </span>
          <span>
            Record <kbd>R</kbd>
          </span>
          <span>
            Stop / cancel <kbd>Esc</kbd>
          </span>
          <span>
            Fit canvas <kbd>0</kbd>
          </span>
          <span>
            Undo <kbd>⌘ / Ctrl Z</kbd>
          </span>
          <span>
            Pan / select <kbd>Shift H / V</kbd>
          </span>
        </div>
      </div>
    </Modal>
  )
}
