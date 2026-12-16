import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import {
  ArrowDownToLine,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clipboard,
  CopyPlus,
  Delete,
  Eraser,
  FileText,
  Maximize2,
  Play,
  Plus,
  Redo2,
  Square,
  Trash2,
  Undo2,
  Volume2,
} from 'lucide-react'
import { BAR_OPTIONS, clamp, clockRate, type Tab } from '../../shared/model.ts'
import {
  blankBar,
  HIGH_OPEN,
  LOW_OPEN,
  MAX_FRET,
  MAX_TAB_BARS,
  parseTabText,
  pitchName,
  setFret,
  STRING_COUNTS,
  TAB_STEPS,
  tabNotes,
  textTab,
  tunings,
  type Fret,
  type StringCount,
  type TabBar,
} from '../../shared/tab.ts'
import { download, encodeMidi } from '../audio/codec'
import { IconButton, Item, Modal, Stepper, tint, useMode, useStudio } from './controls'
import { ModuleShell } from './Module'
import './tab.css'

const columns = Array.from({ length: TAB_STEPS }, (_, i) => i)
const beatLabels = ['1', 'e', '&', 'a', '2', 'e', '&', 'a', '3', 'e', '&', 'a', '4', 'e', '&', 'a']
function preset(strings: StringCount, keys: number[]) {
  return tunings[strings].find((t) => t.keys.every((k, i) => keys[i] === k))?.name ?? 'Custom'
}
function Tuning({ m, close }: { m: Tab; close: () => void }) {
  const { change, engine } = useStudio()
  const [keys, setKeys] = useState(m.tunings[m.strings])
  const selected = preset(m.strings, keys)
  return (
    <Modal title="Tab tuning" close={close} className="tab-tuning-dialog">
      <div className="tab-presets" role="group" aria-label="Tuning presets">
        {tunings[m.strings].map((t) => (
          <button key={t.name} aria-pressed={selected === t.name} onClick={() => setKeys(t.keys)}>
            {t.name}
          </button>
        ))}
      </div>
      <p>String 1 is the top line. Adjust open pitches in semitones and tap a note to listen.</p>
      {keys.map((key, i) => (
        <div key={i} className="tuning-row">
          <span>String {i + 1}</span>
          <Stepper
            label={'string ' + (i + 1) + ' pitch'}
            value={key}
            min={LOW_OPEN}
            max={HIGH_OPEN}
            onChange={(v) => {
              setKeys(keys.map((n, j) => (i === j ? v : n)))
              engine.previewString(m, v)
            }}
          >
            <button
              aria-label={'Hear ' + pitchName(key) + ' on string ' + (i + 1)}
              onClick={() => engine.previewString(m, key)}
            >
              <Volume2 size={14} />
              {pitchName(key)}
            </button>
          </Stepper>
        </div>
      ))}
      <div className="actions">
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        <button
          className="primary"
          onClick={() => {
            if (keys.some((key, i) => key !== m.tunings[m.strings][i]))
              change(m.id, { tunings: { ...m.tunings, [m.strings]: keys } })
            close()
          }}
        >
          Apply tuning
        </button>
      </div>
    </Modal>
  )
}

type Position = { bar: number; row: number; col: number }

function EditText({
  m,
  initial,
  apply,
  close,
}: {
  m: Tab
  initial: string
  apply: (bars: TabBar[], strings: StringCount) => void
  close: () => void
}) {
  const [text, setText] = useState(initial)
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    field.current?.select()
  }, [])
  let parsed: ReturnType<typeof parseTabText> | undefined
  let message: string
  try {
    parsed = parseTabText(text, m)
    const count = parsed.measures.length
    message =
      parsed.strings +
      ' strings · ' +
      preset(parsed.strings, m.tunings[parsed.strings]) +
      ' · ' +
      count +
      (count === 1 ? ' bar' : ' bars')
  } catch (error) {
    message = error instanceof Error ? error.message : 'Check the tab before applying.'
  }
  return (
    <Modal title="Edit tab as text" close={close} className="tab-text-dialog">
      <p>
        Enter 4, 5 or 6 lines. Use 0–24 for frets, x to damp and dashes for space. Separate bars with | and
        blocks with a blank line.
      </p>
      <textarea
        ref={field}
        aria-label="Tab text"
        aria-invalid={!parsed}
        aria-describedby="tab-text-status"
        className="rename"
        value={text}
        onChange={(e) => setText(e.target.value)}
        wrap="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
      />
      <p id="tab-text-status" role={parsed ? 'status' : 'alert'}>
        {message}
      </p>
      <p>
        Applying replaces the tab. Line up the strings in each bar to fit 16 steps. Note labels leave the
        selected tuning unchanged.
      </p>
      <div className="actions">
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        <button
          className="primary"
          disabled={!parsed}
          onClick={() => {
            if (parsed) apply(parsed.measures, parsed.strings)
          }}
        >
          Apply tab
        </button>
      </div>
    </Modal>
  )
}

export function TabCard({ m }: { m: Tab }) {
  const { change, edit, project, session, toast } = useStudio()
  const engine = useMode()
  const rate = clockRate(project, m)
  const [expanded, expand] = useState(false)
  const [tuning, tune] = useState(false)
  const [draft, setDraft] = useState<string>()
  const [upper, setUpper] = useState(false)
  const [cursor, setCursor] = useState<Position>({ bar: 0, row: 0, col: 0 })
  const [pin, setPin] = useState(false)
  const prefix = useRef<{ digit: number; cell: string; time: number } | undefined>(undefined)
  const grid = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const returnFocus = useRef(false)
  const dialogOpen = useRef(false)
  const playStep = useSyncExternalStore(engine.subscribe, () =>
    engine.moduleState(m.id) === 'playing'
      ? Math.floor(engine.beatFor(m.id) * 4 * rate) % (TAB_STEPS * m.measures.length)
      : -1,
  )
  const active = playStep >= 0
  const playingBar = Math.floor(playStep / TAB_STEPS)
  const bar = playingBar >= 0 && !pin ? playingBar : Math.min(cursor.bar, m.measures.length - 1)
  const playing = bar === playingBar ? playStep % TAB_STEPS : -1
  const row = Math.min(cursor.row, m.strings - 1),
    col = cursor.col
  const current = m.measures[bar]
  const value = current[row][col]
  const keys = m.tunings[m.strings]
  const locked = engine.locked
  const full = m.measures.length >= MAX_TAB_BARS
  const hasFrets = current.slice(0, m.strings).some((r) => r.some((f) => f !== null))
  const cell = bar + ':' + row + ':' + col
  function focusCell() {
    const el = field.current
    if (!el) return
    el.focus({ preventScroll: true })
    if (expanded) el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  // Only the selected cell owns a native input. Focus it after React has
  // moved the selection, never while the previous cell is still mounted.
  useLayoutEffect(() => {
    if (!returnFocus.current) return
    returnFocus.current = false
    focusCell()
  }, [cursor])
  useEffect(() => {
    if (!active) setPin(false)
  }, [active])
  const editing = tuning || draft !== undefined
  useEffect(() => {
    prefix.current = undefined
    if (!editing && (expanded || dialogOpen.current)) focusCell()
    dialogOpen.current = expanded || editing
  }, [expanded, editing])
  useEffect(() => {
    if (!expanded || pin || playing < 0) return
    const area = grid.current
    const target = area?.querySelector<HTMLElement>('[data-tab-cell="0-' + playing + '"]')
    if (!area || !target) return
    if (playing === 0 || target.offsetLeft + target.offsetWidth > area.scrollLeft + area.clientWidth)
      area.scrollLeft = Math.max(0, target.offsetLeft - 48)
  }, [expanded, pin, playing])
  function select(r: number, c: number, b = bar) {
    prefix.current = undefined
    returnFocus.current = true
    setCursor({ row: r, col: c, bar: b })
    if (active) setPin(true)
  }
  function listen(r: number, c: number) {
    const fret = current[r][c]
    if (typeof fret === 'number') engine.previewString(m, keys[r] + fret)
  }
  function input(fret: Fret, append = false, r = row, c = col) {
    if (locked) return
    if (!append) session.endGroup()
    const measures = setFret(m, bar, r, c, fret)
    if (measures !== m.measures) change(m.id, { measures }, 'tab-' + m.id + '-' + bar + '-' + r + '-' + c)
    if (typeof fret === 'number') engine.previewString(m, keys[r] + fret)
    select(r, c)
  }
  function typeDigit(digit: number) {
    const prev = prefix.current
    const now = performance.now()
    const combined =
      prev && prev.cell === cell && now - prev.time < 850 && value === prev.digit
        ? prev.digit * 10 + digit
        : undefined
    if (combined !== undefined && combined <= MAX_FRET) input(combined, true)
    else {
      input(digit)
      if (digit === 1 || digit === 2) prefix.current = { digit, cell, time: now }
    }
  }
  function enterText(text: string) {
    const next = text.trim().normalize('NFKC')
    if (/^\d$/.test(next)) typeDigit(+next)
    else if (/^\d{2}$/.test(next) && +next <= MAX_FRET) input(+next)
    else if (next.toLowerCase() === 'x') input('x')
  }
  function moveColumn(delta: number) {
    const step = clamp(bar * TAB_STEPS + col + delta, 0, m.measures.length * TAB_STEPS - 1)
    select(row, step % TAB_STEPS, Math.floor(step / TAB_STEPS))
  }
  function handleKey(e: KeyboardEvent<HTMLDivElement>) {
    if (editing || e.nativeEvent.isComposing) return
    const inGrid = !!(e.target as HTMLElement).closest('[data-tab-cell]')
    if (e.metaKey || e.ctrlKey) {
      if (expanded && (e.code === 'KeyZ' || e.code === 'KeyY')) {
        e.preventDefault()
        if (!locked) e.shiftKey || e.code === 'KeyY' ? session.redo() : session.undo()
      }
      return
    }
    if (!inGrid || e.altKey) return
    const key = e.key
    const digit = /^\d$/.test(key) ? key : /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1]
    if (digit !== undefined) {
      if (!locked && !e.repeat) typeDigit(+digit)
    } else if (key === 'ArrowLeft' || key === 'ArrowRight') moveColumn(key === 'ArrowLeft' ? -1 : 1)
    else if (key === 'ArrowUp' || key === 'ArrowDown')
      select(clamp(row + (key === 'ArrowUp' ? -1 : 1), 0, m.strings - 1), col)
    else if (key === 'Home' || key === 'End') select(row, key === 'Home' ? 0 : TAB_STEPS - 1)
    else if (key === 'Delete' || key === 'Backspace') input(null)
    else if (key.toLowerCase() === 'x') input('x')
    else if (key === 'Enter') keys.forEach((_, r) => listen(r, col))
    else if (key === ' ') {
      if (!e.repeat) {
        if (engine.recordActive) void engine.stop()
        else engine.toggleModule(m.id)
      }
    } else if (key === 'Escape' && !expanded) {
      if (engine.active || active) void engine.stop()
      else (e.target as HTMLElement).blur()
    } else return
    e.preventDefault()
    e.stopPropagation()
  }
  function setStrings(strings: StringCount) {
    if (locked) return
    if (
      strings < m.strings &&
      m.measures.some((b) => b.slice(strings, m.strings).some((line) => line.some((f) => f !== null)))
    ) {
      toast('Hidden strings are muted. Switch back to restore them.')
    }
    if (strings !== m.strings) change(m.id, { strings })
    select(Math.min(row, strings - 1), col)
  }
  function replacePattern(measures: TabBar[], strings = m.strings) {
    edit((p) => ({
      ...p,
      bars: BAR_OPTIONS.find((b) => b >= p.bars && b >= measures.length) ?? p.bars,
      modules: p.modules.map((o) => (o.id === m.id && o.kind === 'tab' ? { ...o, strings, measures } : o)),
    }))
  }
  function insertBar(copy: boolean) {
    if (locked || full) return
    const measures = m.measures.slice()
    measures.splice(bar + 1, 0, copy ? structuredClone(current) : blankBar())
    replacePattern(measures)
    select(row, 0, bar + 1)
  }
  function clearBar(remove: boolean) {
    if (locked) return
    const measures = m.measures.slice()
    if (remove && measures.length > 1) measures.splice(bar, 1)
    else measures[bar] = current.map((line, r) => (r < m.strings ? line.map(() => null) : line))
    change(m.id, { measures })
    select(row, 0, Math.min(bar, measures.length - 1))
  }
  const clipboard = async () => {
    try {
      await navigator.clipboard.writeText(textTab(m))
      toast('Tab copied as text')
    } catch {
      download(m.name + '.txt', textTab(m), 'text/plain')
      toast('Clipboard unavailable. Downloaded a text file.')
    }
  }
  const menu = (close: () => void) => (
    <>
      <Item
        icon={<CopyPlus />}
        disabled={locked || full}
        onClick={() => {
          close()
          insertBar(true)
        }}
      >
        Duplicate bar
      </Item>
      <Item
        icon={<Eraser />}
        disabled={locked || !hasFrets}
        onClick={() => {
          close()
          clearBar(false)
        }}
      >
        Clear bar
      </Item>
      {m.measures.length > 1 && (
        <Item
          icon={<Trash2 />}
          disabled={locked}
          onClick={() => {
            close()
            clearBar(true)
          }}
        >
          Delete bar
        </Item>
      )}
      <div className="rule" />
      <Item
        icon={<FileText />}
        disabled={locked}
        onClick={() => {
          close()
          setDraft(textTab(m))
        }}
      >
        Edit as text…
      </Item>
      <Item
        icon={<Clipboard />}
        onClick={() => {
          close()
          void clipboard()
        }}
      >
        Copy tab as text
      </Item>
      <Item
        icon={<ArrowDownToLine />}
        onClick={() => {
          close()
          download(m.name + '.txt', textTab(m), 'text/plain')
        }}
      >
        Download tab
      </Item>
      <Item
        icon={<ArrowDownToLine />}
        onClick={() => {
          close()
          const bars = m.measures.length / rate
          const midi = encodeMidi(project.tempo, tabNotes(m, bars, rate), [], bars * 4)
          download(m.name + '.mid', midi, 'audio/midi')
        }}
      >
        Export MIDI
      </Item>
      <div className="rule" />
    </>
  )

  const editor = (
    <div className="tab-editor" style={tint('tab')} onKeyDown={handleKey}>
      <div className="tab-options">
        <div className="tab-count">
          <span>Strings</span>
          <div className="tab-switch" role="group" aria-label="Number of strings">
            {STRING_COUNTS.map((n) => (
              <button
                key={n}
                aria-label={n + ' strings'}
                aria-pressed={m.strings === n}
                disabled={locked}
                onClick={() => setStrings(n)}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
        <button
          className="tab-tuning choice"
          aria-label="Tab tuning"
          title="Choose a tuning or adjust individual strings"
          disabled={locked}
          onClick={() => tune(true)}
        >
          <span>{preset(m.strings, keys)}</span>
          <ChevronDown size={14} />
        </button>
        <div className="tab-navigation">
          <IconButton label="Previous bar" disabled={bar === 0} onClick={() => select(row, 0, bar - 1)}>
            <ChevronLeft size={16} />
          </IconButton>
          <span>
            Bar {bar + 1}
            <span> / {m.measures.length}</span>
          </span>
          <IconButton
            label="Next bar"
            disabled={bar === m.measures.length - 1}
            onClick={() => select(row, 0, bar + 1)}
          >
            <ChevronRight size={16} />
          </IconButton>
          <IconButton label="Add bar" disabled={locked || full} onClick={() => insertBar(false)}>
            <Plus size={16} />
          </IconButton>
        </div>
      </div>
      <div
        ref={grid}
        className="tab-grid"
        role="grid"
        aria-label={m.strings + '-string tablature, bar ' + (bar + 1)}
        aria-readonly={locked}
        onPaste={(e) => {
          const text = e.clipboardData.getData('text/plain')
          if (locked) return
          e.preventDefault()
          if (text.includes('|')) setDraft(text)
          else enterText(text)
        }}
      >
        <div className="tab-beats tab-line" role="row">
          <span className="tab-string-label" aria-hidden="true" />
          {beatLabels.map((beat, i) => (
            <span
              key={i}
              role="columnheader"
              className={(i % 4 === 0 ? 'downbeat ' : '') + (playing === i ? 'now' : '')}
            >
              {beat}
            </span>
          ))}
        </div>
        {keys.map((key, r) => (
          <div key={r} className="tab-string tab-line" role="row">
            <button
              className="tab-string-label"
              aria-label={'Play open string ' + (r + 1) + ', ' + pitchName(key)}
              title={'String ' + (r + 1) + ' · ' + pitchName(key)}
              onClick={() => {
                select(r, col)
                engine.previewString(m, key)
              }}
            >
              {pitchName(key, false)}
              <sub>{Math.floor(key / 12) - 1}</sub>
            </button>
            {columns.map((c) => {
              const fret = current[r][c]
              const selected = row === r && col === c
              const title =
                'String ' +
                (r + 1) +
                ', step ' +
                (c + 1) +
                ', ' +
                (fret === null
                  ? 'empty'
                  : fret === 'x'
                    ? 'muted'
                    : 'fret ' + fret + ' · ' + pitchName(key + fret))
              return (
                <div
                  key={c}
                  role="gridcell"
                  aria-label={title}
                  title={title}
                  aria-selected={selected}
                  data-tab-cell={r + '-' + c}
                  className={[
                    'tab-cell',
                    c % 4 === 0 ? 'downbeat' : '',
                    playing === c ? 'now' : '',
                    fret !== null ? 'filled' : '',
                    fret === 'x' ? 'damped' : '',
                  ].join(' ')}
                  onClick={() => {
                    select(r, c)
                    listen(r, c)
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    input(null, false, r, c)
                  }}
                >
                  <span aria-hidden="true">{fret ?? (selected ? <Plus size={12} /> : null)}</span>
                  {selected && (
                    <input
                      ref={field}
                      className="tab-fret-input"
                      type="text"
                      inputMode="numeric"
                      aria-label={'Fret for string ' + (r + 1) + ', step ' + (c + 1)}
                      autoComplete="off"
                      autoCorrect="off"
                      spellCheck={false}
                      readOnly={locked}
                      value={fret ?? ''}
                      onBlur={() => {
                        prefix.current = undefined
                      }}
                      onChange={(e) => {
                        const event = e.nativeEvent as InputEvent
                        if (event.inputType?.startsWith('delete') || !e.currentTarget.value) input(null)
                        else enterText(event.data ?? e.currentTarget.value)
                      }}
                    />
                  )}
                </div>
              )
            })}
          </div>
        ))}
      </div>
      <div className="tab-frets" role="group" aria-label="Fret pad">
        {Array.from({ length: 13 }, (_, i) => (upper ? 12 : 0) + i).map((n) => (
          <button
            key={n}
            aria-label={'Fret ' + n}
            disabled={locked}
            aria-pressed={value === n}
            onClick={() => input(n)}
          >
            {n}
          </button>
        ))}
        <button
          className="more-frets"
          disabled={locked}
          aria-label={upper ? 'Show frets 0 to 12' : 'Show frets 12 to 24'}
          onClick={() => {
            setUpper((v) => !v)
            focusCell()
          }}
        >
          {upper ? '0–12' : '12–24'}
        </button>
        <button
          disabled={locked}
          className="mute-fret"
          aria-label="Damp string"
          title="Damp this string (X)"
          aria-pressed={value === 'x'}
          onClick={() => input('x')}
        >
          x
        </button>
        <IconButton disabled={locked} label="Clear fret" onClick={() => input(null)}>
          <Delete size={16} />
        </IconButton>
      </div>
      <div className="tab-info">
        <span>
          {locked
            ? 'Finish recording to edit.'
            : value === null
              ? 'Select a cell, then type or tap a fret (0–24).'
              : value === 'x'
                ? 'Damp string ' + (row + 1)
                : 'String ' + (row + 1) + '  ·  Fret ' + value + '  ·  ' + pitchName(keys[row] + value)}
        </span>
        <button
          title="Preview this column (Enter)"
          aria-label="Play column"
          onClick={() => {
            keys.forEach((_, r) => listen(r, col))
            focusCell()
          }}
          disabled={!keys.some((_, r) => typeof current[r][col] === 'number')}
        >
          <Volume2 size={14} />
          Play column
        </button>
      </div>
      {expanded && (
        <div className="tab-actions">
          <IconButton
            label="Undo"
            disabled={locked || !session.canUndo}
            onClick={() => {
              session.undo()
              select(row, col)
            }}
          >
            <Undo2 size={17} />
          </IconButton>
          <IconButton
            label="Redo"
            disabled={locked || !session.canRedo}
            onClick={() => {
              session.redo()
              select(row, col)
            }}
          >
            <Redo2 size={17} />
          </IconButton>
          <IconButton label="Duplicate bar" disabled={locked || full} onClick={() => insertBar(true)}>
            <CopyPlus size={17} />
          </IconButton>
          <IconButton label="Clear bar" disabled={locked || !hasFrets} onClick={() => clearBar(false)}>
            <Eraser size={17} />
          </IconButton>
          <IconButton label="Edit as text…" disabled={locked} onClick={() => setDraft(textTab(m))}>
            <FileText size={17} />
          </IconButton>
          <button
            className="primary"
            disabled={locked}
            onClick={() => {
              engine.toggleModule(m.id)
              focusCell()
            }}
          >
            {active ? <Square fill="currentColor" size={12} /> : <Play fill="currentColor" size={13} />}
            {active ? 'Stop' : 'Play'}
          </button>
        </div>
      )}
    </div>
  )
  return (
    <ModuleShell
      module={m}
      menu={menu}
      controls={
        <IconButton label="Expand tab editor" onClick={() => expand(true)}>
          <Maximize2 size={16} />
        </IconButton>
      }
    >
      {expanded ? (
        <Modal title={m.name} className="tab-expanded" close={() => expand(false)}>
          {editor}
        </Modal>
      ) : (
        editor
      )}
      {tuning && <Tuning m={m} close={() => tune(false)} />}
      {draft !== undefined && (
        <EditText
          m={m}
          initial={draft}
          close={() => setDraft(undefined)}
          apply={(measures, strings) => {
            if (locked) return
            if (strings !== m.strings || JSON.stringify(measures) !== JSON.stringify(m.measures))
              replacePattern(measures, strings)
            setDraft(undefined)
            select(0, 0, 0)
          }}
        />
      )}
    </ModuleShell>
  )
}
