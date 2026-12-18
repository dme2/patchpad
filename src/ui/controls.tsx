import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type { ButtonHTMLAttributes, CSSProperties, PointerEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Minus, Plus, Volume1, Volume2, VolumeX, X } from 'lucide-react'
import {
  COLORS,
  clamp,
  type BoardModule,
  type Kind,
  type Point,
  type Port,
  type Project,
  type Track,
} from '../../shared/model.ts'
import type { Engine } from '../audio/engine'
import type { Edit, Session } from '../session'

export type StudioControls = {
  session: Session
  project: Project
  engine: Engine
  edit: (fn: Edit, group?: string) => void
  change: (id: string, patch: Partial<BoardModule>, group?: string) => void
  track: (port: Port, patch: Partial<Track>, group?: string) => void
  rename: (id?: string) => void
  remove: (id: string) => void
  duplicate: (m: BoardModule) => void
  toast: (message: string) => void
  focusSynth: (id: string) => void
  selectedSynth?: string
  startWire: (event: PointerEvent, port: Port) => void
  wire?: Port
  portClick: (port: Port) => void
  moving?: string
  beginDrag: (e: PointerEvent, m: BoardModule) => void
  chooseFile: (port: Port) => void
  audioDevices: (port?: Port) => void
  labels: boolean
  toggleLabels: () => void
}
const Studio = createContext<StudioControls | null>(null)
export const StudioProvider = Studio.Provider
export const useStudio = () => useContext(Studio)!
export function useEngine() {
  const { engine } = useStudio()
  useSyncExternalStore(engine.subscribe, engine.snapshot)
  return engine
}
export function useModuleState(id: string) {
  const { engine } = useStudio()
  return useSyncExternalStore(engine.subscribe, () => engine.moduleState(id))
}
export function useAudioSettings() {
  const { devices } = useStudio().engine
  return useSyncExternalStore(devices.subscribe, devices.snapshot)
}
export function useMode() {
  const { engine } = useStudio()
  useSyncExternalStore(
    engine.subscribe,
    () => engine.state + '-' + engine.clock?.port.id + '-' + engine.importing + '-' + engine.exporting,
  )
  return engine
}

export function Glyph({ kind, size = 22 }: { kind: Kind; size?: number }) {
  return (
    <svg
      role="presentation"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.85"
    >
      {kind === 'synth' && (
        <>
          <rect x="2" y="4.25" width="20" height="15.5" rx="2.5" />
          <path d="M7.3 5v8.5M12 5v8.5M17.5 5v8.5" strokeWidth="3" />
          <path d="M7.3 11v8M12 10v9M17.5 11v8" strokeWidth="1.25" />
        </>
      )}
      {kind === 'drums' &&
        Array.from({ length: 9 }, (_, i) => (
          <rect
            key={i}
            x={2.7 + (i % 3) * 7.1}
            y={2.7 + Math.floor(i / 3) * 7.1}
            width="4.45"
            height="4.45"
            rx="1.15"
            fill={[0, 2, 4, 6, 7].includes(i) ? 'currentColor' : 'none'}
            strokeWidth="1.65"
          />
        ))}
      {kind === 'tab' && (
        <>
          <path d="M2 4.5h20M2 9.5h20M2 14.5h20M2 19.5h20" strokeWidth="1.6" />
          <path d="M3 3v18M21 3v18" strokeWidth="1.6" />
          <circle cx="8" cy="14.5" r="2.45" fill="currentColor" stroke="none" />
          <circle cx="15.5" cy="9.5" r="2.45" fill="currentColor" stroke="none" />
        </>
      )}
      {kind === 'recorder' && (
        <>
          <rect x="1.7" y="4.35" width="20.6" height="15.3" rx="2.6" />
          <circle cx="7.4" cy="10.5" r="2.4" />
          <circle cx="16.6" cy="10.5" r="2.4" />
          <path d="M7.4 12.9h9.2M5.2 19.4l1.6-3h10.4l1.6 3" />
        </>
      )}
      {kind === 'note' && (
        <>
          <path d="M5.6 2.9h12.8c1.5 0 2.7 1.2 2.7 2.7V15l-6.2 6.1H5.6c-1.5 0-2.7-1.2-2.7-2.7V5.6c0-1.5 1.2-2.7 2.7-2.7Z" />
          <path d="M14.6 21v-3.9a2.4 2.4 0 0 1 2.4-2.4h4M7.5 8.4h9M7.5 12h5" />
        </>
      )}
      {kind === 'clock' && (
        <>
          <circle cx="12" cy="12" r="9.4" />
          <path d="M12 6.2v6l4 2.35" />
        </>
      )}
    </svg>
  )
}
export const tint = (kind: Kind): CSSProperties => ({ '--accent': COLORS[kind] }) as CSSProperties

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { label: string }
export function IconButton({ label, children, className = '', ...props }: ButtonProps) {
  return (
    <button className={'icon-button ' + className} type="button" aria-label={label} title={label} {...props}>
      {children}
    </button>
  )
}
type MenuBody = (close: () => void) => ReactNode
type PopProps = {
  label: string
  title?: string
  onDoubleClick?: () => void
  children: ReactNode
  content: MenuBody
  align?: 'left' | 'right' | 'center' | 'side'
  className?: string
  panelClass?: string
  disabled?: boolean
  active?: boolean
}
export function Pop({
  label,
  title,
  onDoubleClick,
  children,
  content,
  align = 'right',
  className = '',
  panelClass = '',
  disabled,
  active,
}: PopProps) {
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  useLayoutEffect(() => {
    if (!open || !button.current || !panel.current) return
    const position = () => {
      if (!button.current || !panel.current) return
      const r = button.current.getBoundingClientRect()
      let menu = panel.current.getBoundingClientRect()
      if (align === 'side') {
        // Keep the title exposed for the second click of a double-click.
        const right = r.right + 7
        const left = r.left - 7 - menu.width
        if (right + menu.width <= innerWidth - 10 || left >= 10) {
          const x = right + menu.width <= innerWidth - 10 ? right : left
          const y = clamp(r.top - 10, 10, innerHeight - menu.height - 10)
          Object.assign(panel.current.style, { left: x + 'px', top: y + 'px', maxHeight: '' })
          return
        }
        // On narrow phones the panel can scroll above or below its trigger.
        panel.current.style.maxHeight = Math.max(r.top, innerHeight - r.bottom) - 17 + 'px'
        menu = panel.current.getBoundingClientRect()
      }
      const start =
        align === 'right'
          ? r.right - menu.width
          : align === 'center'
            ? r.left + (r.width - menu.width) / 2
            : r.left
      const x = clamp(start, 10, innerWidth - menu.width - 10)
      const y =
        r.bottom + 7 + menu.height < innerHeight - 8 ? r.bottom + 7 : Math.max(10, r.top - menu.height - 7)
      Object.assign(panel.current.style, { left: x + 'px', top: y + 'px' })
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(panel.current)
    const check = (e: Event) => {
      if (!button.current?.contains(e.target as Node) && !panel.current?.contains(e.target as Node)) close()
    }
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Closing a menu must not also stop playback or cancel the count-in.
        e.stopPropagation()
        close()
        button.current?.focus()
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (e.target instanceof HTMLInputElement) return
        e.preventDefault()
        const items = [...panel.current!.querySelectorAll<HTMLElement>('button:not(:disabled)')]
        const i = items.indexOf(document.activeElement as HTMLElement)
        items[(i + (e.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length]?.focus()
      }
    }
    document.addEventListener('pointerdown', check, true)
    document.addEventListener('focusin', check, true)
    document.addEventListener('keydown', keys)
    window.addEventListener('resize', position)
    return () => {
      observer.disconnect()
      document.removeEventListener('pointerdown', check, true)
      document.removeEventListener('focusin', check, true)
      document.removeEventListener('keydown', keys)
      window.removeEventListener('resize', position)
    }
  }, [open, align])
  return (
    <>
      <button
        ref={button}
        type="button"
        className={className + (open || active ? ' active' : '')}
        title={title ?? label}
        aria-label={label}
        disabled={disabled}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        onDoubleClick={onDoubleClick}
      >
        {children}
      </button>
      {open &&
        createPortal(
          <div
            ref={panel}
            className={'pop ' + panelClass}
            role="group"
            aria-label={label}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            {content(close)}
          </div>,
          document.body,
        )}
    </>
  )
}
export function Item({
  children,
  icon,
  onClick,
  checked,
  disabled,
  danger = false,
  hint,
}: {
  children: ReactNode
  icon?: ReactNode
  onClick: () => void
  checked?: boolean
  disabled?: boolean
  danger?: boolean
  hint?: ReactNode
}) {
  return (
    <button
      type="button"
      className={'item' + (danger ? ' danger' : '')}
      onClick={onClick}
      disabled={disabled}
    >
      {icon}
      <span>{children}</span>
      {checked && <Check size={16} />}
      {hint && <small>{hint}</small>}
    </button>
  )
}

export function Modal({
  title,
  close,
  children,
  wide,
  className,
  actions,
  describedBy,
  busy,
}: {
  title: string
  close: () => void
  children: ReactNode
  wide?: boolean
  className?: string
  actions?: ReactNode
  describedBy?: string
  busy?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return createPortal(
    <dialog
      className={className || (wide ? 'wide' : '')}
      ref={ref}
      aria-label={title}
      aria-describedby={describedBy}
      onCancel={(e) => {
        e.preventDefault()
        // A dialog opened from the library still bubbles through its React parent.
        e.stopPropagation()
        if (!busy) close()
      }}
      onPointerDown={(e) => {
        if (!busy && e.target === ref.current) {
          const rect = ref.current!.getBoundingClientRect()
          if (
            e.clientX < rect.left ||
            e.clientX > rect.right ||
            e.clientY < rect.top ||
            e.clientY > rect.bottom
          )
            close()
        }
      }}
    >
      <div className="modal-title">
        <h2>{title}</h2>
        {actions}
        <IconButton label="Close" disabled={busy} onClick={close}>
          <X size={18} />
        </IconButton>
      </div>
      {children}
    </dialog>,
    document.body,
  )
}

export function NameDialog({
  title,
  label,
  initial,
  maxLength,
  automatic,
  save,
  close,
}: {
  title: string
  label: string
  initial: string
  maxLength: number
  automatic?: string
  save: (name: string) => void
  close: () => void
}) {
  const [value, setValue] = useState(initial)
  const field = useRef<HTMLInputElement>(null)
  const name = value.trim()
  const valid = automatic !== undefined || !!name
  useEffect(() => {
    field.current?.focus()
    field.current?.select()
  }, [])
  return (
    <Modal title={title} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!valid) return
          if (name !== initial) save(name)
          close()
        }}
      >
        <input
          ref={field}
          className="rename"
          value={value}
          aria-label={label}
          placeholder={automatic}
          maxLength={maxLength}
          onChange={(e) => setValue(e.target.value)}
        />
        {automatic !== undefined && <p className="rename-hint">Leave blank to use “{automatic}”.</p>}
        <div className="actions">
          <button type="button" className="secondary" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!valid}>
            Rename
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function Level({
  label,
  value,
  onChange,
}: {
  label: string
  value: number
  onChange: (v: number) => void
}) {
  const before = useRef(0.75)
  if (value > 0) before.current = value
  const Icon = value === 0 ? VolumeX : value > 0.55 ? Volume2 : Volume1
  return (
    <div className="level" onPointerDown={(e) => e.stopPropagation()}>
      <IconButton
        label={value === 0 ? 'Unmute ' + label : 'Mute ' + label}
        onClick={() => onChange(value ? 0 : before.current)}
      >
        <Icon size={16} />
      </IconButton>
      <Slider label={label + ' volume'} value={value} onChange={onChange} />
    </div>
  )
}
export function Slider({
  label,
  value,
  onChange,
  min = 0,
  max = 1,
  step = 0.01,
  disabled,
}: {
  label: string
  value: number
  onChange: (v: number) => void
  min?: number
  max?: number
  step?: number
  disabled?: boolean
}) {
  return (
    <input
      type="range"
      className="slider"
      aria-label={label}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      title={label + ' ' + Math.round(value * 100) + '%'}
      style={{ '--fill': ((value - min) / (max - min)) * 100 + '%' } as CSSProperties}
      value={value}
      onChange={(e) => onChange(+e.target.value)}
    />
  )
}
export function Stepper({
  value,
  min,
  max,
  children,
  onChange,
  label,
  disabled,
}: {
  value: number
  min: number
  max: number
  children: ReactNode
  onChange: (v: number) => void
  label: string
  disabled?: boolean
}) {
  return (
    <div className="stepper">
      <IconButton
        label={'Decrease ' + label}
        disabled={disabled || value <= min}
        onClick={() => onChange(value - 1)}
      >
        <Minus size={14} />
      </IconButton>
      {children}
      <IconButton
        label={'Increase ' + label}
        disabled={disabled || value >= max}
        onClick={() => onChange(value + 1)}
      >
        <Plus size={14} />
      </IconButton>
    </div>
  )
}
export function Choice<T extends string | number>({
  options,
  value,
  onChange,
  label,
  show = String,
  disabled,
  className = '',
  align = 'left',
}: {
  options: readonly T[]
  value: T
  onChange: (v: T) => void
  label: string
  show?: (v: T) => ReactNode
  disabled?: boolean
  className?: string
  align?: 'left' | 'right'
}) {
  return (
    <Pop
      label={label}
      align={align}
      disabled={disabled}
      className={'choice ' + className}
      panelClass="options"
      content={(close) =>
        options.map((o) => (
          <Item
            key={o}
            checked={value === o}
            onClick={() => {
              onChange(o)
              close()
            }}
          >
            {show(o)}
          </Item>
        ))
      }
    >
      {show(value)}
      <ChevronDown size={14} />
    </Pop>
  )
}

export function cursor(e: { clientX: number; clientY: number }): Point {
  return { x: e.clientX, y: e.clientY }
}
