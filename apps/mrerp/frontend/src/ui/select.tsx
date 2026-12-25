import * as SelectPrimitive from '@radix-ui/react-select'
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { AppIcon } from '../components/AppIcon'
import { useEscapeLayer } from '../taskboard/shared'
import { control } from './kit'
import { cx } from './tw'

export type DropdownOption<T extends string> = readonly [value: T, label: string, disabled?: boolean]
export type DropdownEntry<T extends string> = DropdownOption<T> | { label: string; options: readonly DropdownOption<T>[] }

function EscapeLayer({ onClose, nativeDialog }: { onClose: () => void; nativeDialog: boolean }) {
  useEscapeLayer(onClose)
  useEffect(() => {
    if (!nativeDialog) return
    // Closing the menu via the Escape stack must also suppress the browser's dialog cancel.
    const preventCancel = (event: KeyboardEvent) => {
      if (event.key === 'Escape') event.preventDefault()
    }
    window.addEventListener('keydown', preventCancel, true)
    return () => window.removeEventListener('keydown', preventCancel, true)
  }, [nativeDialog])
  return null
}

export function Dropdown<T extends string>({
  value,
  options,
  onValueChange,
  'aria-label': ariaLabel,
  className,
  wrapperClassName,
  disabled,
  required,
  ref,
  id,
  title,
  fallbackToFirst = false,
  onCloseAutoFocus,
}: {
  value: T
  options: readonly DropdownEntry<T>[]
  onValueChange: (value: T) => void
  'aria-label'?: string
  className?: string
  wrapperClassName?: string
  disabled?: boolean
  required?: boolean
  ref?: Ref<HTMLButtonElement>
  id?: string
  title?: string
  fallbackToFirst?: boolean
  onCloseAutoFocus?: (event: Event) => void
}) {
  const [open, setOpen] = useState(false)
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useImperativeHandle(ref, () => trigger.current!, [])
  const choices = options.flatMap(entry => 'options' in entry ? entry.options : [entry])
  // Radix item values must be nonempty and unique, while native options may share a value.
  const match = choices.findIndex(([optionValue]) => optionValue === value)
  const selected = match < 0 && fallbackToFirst && choices.length ? 0 : match
  // Keep an empty required choice invalid in Radix's native form control.
  const missing = required && choices[selected]?.[0] === ''
  let index = 0
  const renderOption = ([, label, optionDisabled]: DropdownOption<T>) => {
    const key = String(index++)
    return <SelectPrimitive.Item
      key={key}
      value={key}
      disabled={optionDisabled}
      className="relative flex min-h-8 cursor-pointer select-none items-center rounded-md py-1.5 pl-2.5 pr-[30px] text-[13px] [overflow-wrap:anywhere] text-ink outline-none! shadow-none! data-disabled:cursor-default data-disabled:text-ink-3 data-highlighted:bg-surface-2 pointer-coarse:min-h-11 pointer-coarse:text-[15px]"
    >
      <SelectPrimitive.ItemText>{label}</SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator className="absolute right-2 flex items-center text-primary">
        <AppIcon name="check" size={14}/>
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  }

  return (
    <SelectPrimitive.Root value={selected === -1 || missing ? '' : String(selected)} onValueChange={key => {
      const option = choices[Number.parseInt(key, 10)]
      if (option) onValueChange(option[0])
    }} disabled={disabled} required={required} open={open} onOpenChange={next => {
      if (next) setDialog(trigger.current?.closest('dialog') ?? null)
      setOpen(next)
    }}>
      {open && <EscapeLayer onClose={() => setOpen(false)} nativeDialog={dialog !== null}/>}
      <span className={cx('relative [:where(&)]:inline-flex min-w-0 max-w-full', wrapperClassName)}>
        <SelectPrimitive.Trigger
          ref={trigger}
          aria-label={ariaLabel}
          id={id}
          title={title}
          className={cx(
            control.replace('h-9 w-full', '[:where(&)]:h-9 [:where(&)]:w-full').replace('text-sm', '[:where(&)]:text-sm'),
            'inline-flex min-w-0 [:where(&)]:max-w-full cursor-pointer items-center justify-between gap-2 disabled:cursor-default data-[state=open]:border-primary! data-[state=open]:shadow-ring pointer-coarse:[:where(&)]:h-11 pointer-coarse:text-[15px]',
            className,
          )}
        >
          <span className="min-w-0 truncate"><SelectPrimitive.Value placeholder={missing ? choices[selected][1] : undefined}/></span>
          <SelectPrimitive.Icon asChild>
            <span className="shrink-0 text-ink-3">
              <AppIcon name="selector" size={14}/>
            </span>
          </SelectPrimitive.Icon>
        </SelectPrimitive.Trigger>
      </span>
      <SelectPrimitive.Portal container={dialog}>
        <SelectPrimitive.Content
          data-select-popup=""
          position="popper"
          sideOffset={4}
          onCloseAutoFocus={onCloseAutoFocus}
          className="tw z-[200] max-h-[min(300px,var(--radix-select-content-available-height))] min-w-(--radix-select-trigger-width) max-w-(--radix-select-content-available-width) overflow-hidden rounded-[10px] border border-line bg-surface text-ink shadow-card"
        >
          <SelectPrimitive.ScrollUpButton className="flex h-[22px] cursor-default items-center justify-center text-ink-3">
            <span className="inline-flex -rotate-90">
              <AppIcon name="chevronRight" size={14}/>
            </span>
          </SelectPrimitive.ScrollUpButton>
          <SelectPrimitive.Viewport className="p-1">
            {options.map((entry, position) => 'options' in entry
              ? <SelectPrimitive.Group key={`group-${position}`}>
                <SelectPrimitive.Label className="px-2.5 py-1.5 text-xs font-semibold text-ink-3">{entry.label}</SelectPrimitive.Label>
                {entry.options.map(renderOption)}
              </SelectPrimitive.Group>
              : renderOption(entry))}
          </SelectPrimitive.Viewport>
          <SelectPrimitive.ScrollDownButton className="flex h-[22px] cursor-default items-center justify-center text-ink-3">
            <span className="inline-flex rotate-90">
              <AppIcon name="chevronRight" size={14}/>
            </span>
          </SelectPrimitive.ScrollDownButton>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}
