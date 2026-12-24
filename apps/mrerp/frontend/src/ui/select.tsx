import * as SelectPrimitive from '@radix-ui/react-select'
import { useState } from 'react'
import { AppIcon } from '../components/AppIcon'
import { useEscapeLayer } from '../taskboard/shared'
import { control } from './kit'
import { cx } from './tw'

const EMPTY = '__empty__'

function EscapeLayer({ onClose }: { onClose: () => void }) {
  useEscapeLayer(onClose)
  return null
}

export function Dropdown<T extends string>({
  value,
  options,
  onValueChange,
  'aria-label': ariaLabel,
  className,
  disabled,
  id,
}: {
  value: T
  options: readonly (readonly [T, string])[]
  onValueChange: (value: T) => void
  'aria-label': string
  className?: string
  disabled?: boolean
  id?: string
}) {
  const [open, setOpen] = useState(false)
  const toRadix = (v: T) => (v === '' ? EMPTY : v)
  const fromRadix = (v: string) => (v === EMPTY ? '' : v) as T

  return (
    <SelectPrimitive.Root value={toRadix(value)} onValueChange={(v) => onValueChange(fromRadix(v))} disabled={disabled} open={open} onOpenChange={setOpen}>
      {open && <EscapeLayer onClose={() => setOpen(false)}/>}
      <span className="relative inline-flex">
        <SelectPrimitive.Trigger
          aria-label={ariaLabel}
          id={id}
          className={cx(
            control,
            'inline-flex cursor-pointer items-center justify-between gap-2 data-[state=open]:border-primary! data-[state=open]:shadow-ring pointer-coarse:h-11 pointer-coarse:text-[15px]',
            className,
          )}
        >
          <SelectPrimitive.Value/>
          <SelectPrimitive.Icon asChild>
            <span className="shrink-0 text-ink-3">
              <AppIcon name="selector" size={14}/>
            </span>
          </SelectPrimitive.Icon>
        </SelectPrimitive.Trigger>
      </span>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={4}
          className="tw z-[200] max-h-[min(300px,var(--radix-select-content-available-height))] min-w-(--radix-select-trigger-width) overflow-hidden rounded-[10px] border border-line bg-surface text-ink shadow-card"
        >
          <SelectPrimitive.ScrollUpButton className="flex h-[22px] cursor-default items-center justify-center text-ink-3">
            <span className="inline-flex -rotate-90">
              <AppIcon name="chevronRight" size={14}/>
            </span>
          </SelectPrimitive.ScrollUpButton>
          <SelectPrimitive.Viewport className="p-1">
            {options.map(([optValue, optLabel]) => (
              <SelectPrimitive.Item
                key={optValue || EMPTY}
                value={toRadix(optValue)}
                className="relative flex min-h-8 cursor-pointer select-none items-center rounded-md py-1.5 pl-2.5 pr-[30px] text-[13px] text-ink outline-none! shadow-none! data-highlighted:bg-surface-2 pointer-coarse:min-h-11 pointer-coarse:text-[15px]"
              >
                <SelectPrimitive.ItemText>{optLabel}</SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator className="absolute right-2 flex items-center text-primary">
                  <AppIcon name="check" size={14}/>
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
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
