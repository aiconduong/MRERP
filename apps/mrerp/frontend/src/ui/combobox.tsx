import { Combobox as BaseCombobox } from '@base-ui/react/combobox'
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react'
import { AppIcon } from '../components/AppIcon'
import { useEscapeLayer } from '../taskboard/shared'
import { control } from './kit'
import { fold } from './search'
import { cx } from './tw'

export type ComboOption = { value: string; label: string; hint?: string; keywords?: string; icon?: ReactNode; disabled?: boolean }
export type ComboGroup = { label: string; options: ComboOption[] }

type CommonProps = {
  id?: string
  groups: ComboGroup[]
  'aria-label': string
  display?: string
  placeholder?: string
  disabled?: boolean
  required?: boolean
  title?: string
  ref?: Ref<HTMLInputElement>
  className?: string
  wrapperClassName?: string
  emptyText?: string
  dataDialogFocus?: boolean
  onOpenChange?: (open: boolean) => void
}

export type ComboboxProps = CommonProps & (
  | { multiple?: false; value: string; onValueChange: (value: string) => void }
  | { multiple: true; value: string[]; onValueChange: (value: string[]) => void }
)

function typedOnClosed(prev: string, next: string): string {
  if (!prev || next.length === 1) return next
  let p = 0
  while (p < prev.length && p < next.length && prev[p] === next[p]) p++
  let s = 0
  while (s < prev.length - p && s < next.length - p && prev[prev.length - 1 - s] === next[next.length - 1 - s]) s++
  return next.slice(p, next.length - s)
}

function EscapeLayer({ onClose, nativeDialog }: { onClose: () => void; nativeDialog: boolean }) {
  useEscapeLayer(onClose)
  useEffect(() => {
    if (!nativeDialog) return
    const preventCancel = (event: KeyboardEvent) => {
      if (event.key === 'Escape') event.preventDefault()
    }
    window.addEventListener('keydown', preventCancel, true)
    return () => window.removeEventListener('keydown', preventCancel, true)
  }, [nativeDialog])
  return null
}

export function Combobox(props: ComboboxProps) {
  const {
    id,
    groups,
    'aria-label': ariaLabel,
    display,
    placeholder,
    disabled,
    required,
    title,
    ref,
    className,
    wrapperClassName,
    emptyText,
    dataDialogFocus,
    onOpenChange,
    multiple,
  } = props

  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  useImperativeHandle(ref, () => inputRef.current!, [])
  const listRef = useRef<HTMLDivElement>(null)
  const scrollTopRef = useRef<number | null>(null)
  const justOpenedRef = useRef(false)

  const optionMap = useMemo(() => {
    const map = new Map<string, ComboOption>()
    for (const group of groups) {
      for (const opt of group.options) map.set(opt.value, opt)
    }
    return map
  }, [groups])

  const needle = fold(query)
  const filteredGroups = useMemo(() => {
    if (!needle) return groups.filter((group) => group.options.length > 0)
    return groups
      .map((group) => ({
        label: group.label,
        options: group.options.filter((opt) =>
          fold(`${opt.label} ${opt.hint ?? ''} ${opt.keywords ?? ''}`).includes(needle),
        ),
      }))
      .filter((group) => group.options.length > 0)
  }, [groups, needle])

  const items = useMemo(
    () => filteredGroups.map((group) => ({ value: group.label, items: group.options.map((opt) => opt.value) })),
    [filteredGroups],
  )

  const selectedValues = multiple ? props.value : props.value ? [props.value] : []
  const selectedLabels = selectedValues.map((val) => optionMap.get(val)?.label).filter((label): label is string => !!label)
  const closedText = display ?? selectedLabels.join(', ')
  const activePlaceholder = multiple
    ? (selectedValues.length > 0 ? `Đã chọn ${selectedValues.length} · gõ để tìm` : (placeholder ?? 'Tìm…'))
    : (selectedLabels[0] || (placeholder ?? 'Tìm…'))

  function handleOpenChange(next: boolean, details?: BaseCombobox.Root.OpenChangeEventDetails) {
    if (multiple && !next && details?.reason === 'item-press') {
      details.cancel()
      return
    }
    if (next) {
      setDialog(inputRef.current?.closest('dialog') ?? null)
      justOpenedRef.current = true
    } else {
      setQuery('')
      scrollTopRef.current = null
      justOpenedRef.current = false
    }
    setOpen(next)
    onOpenChange?.(next)
  }

  useLayoutEffect(() => {
    if (open && scrollTopRef.current !== null && listRef.current) {
      listRef.current.scrollTop = scrollTopRef.current
      scrollTopRef.current = null
    }
  })

  useEffect(() => {
    if (!open || !justOpenedRef.current) return
    if (listRef.current) listRef.current.scrollTop = 0
    const raf = requestAnimationFrame(() => {
      if (listRef.current) listRef.current.scrollTop = 0
      justOpenedRef.current = false
    })
    return () => cancelAnimationFrame(raf)
  }, [open])

  return (
    <BaseCombobox.Root
      multiple={multiple}
      items={items}
      filter={null}
      open={open}
      onOpenChange={handleOpenChange}
      inputValue={open ? query : closedText}
      onInputValueChange={(next, details) => {
        if (details.reason === 'input-change') setQuery(open ? next : typedOnClosed(closedText, next))
      }}
      value={multiple ? props.value : (props.value || null)}
      onValueChange={(next, details) => {
        if (details.reason === 'escape-key') return
        if (multiple) {
          if (listRef.current && !query) scrollTopRef.current = listRef.current.scrollTop
          props.onValueChange(Array.isArray(next) ? next : [])
          setQuery('')
        } else {
          props.onValueChange(typeof next === 'string' ? next : '')
          handleOpenChange(false)
        }
      }}
      disabled={disabled}
    >
      {open && <EscapeLayer onClose={() => handleOpenChange(false)} nativeDialog={dialog !== null} />}
      <div className={cx('relative min-w-0 max-w-full', wrapperClassName)}>
        <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3">
          <AppIcon name="search" size={15} />
        </span>
        <BaseCombobox.Input
          id={id}
          ref={inputRef}
          aria-label={ariaLabel}
          required={required}
          title={title}
          data-dialog-focus={dataDialogFocus ? '' : undefined}
          placeholder={open ? activePlaceholder : (placeholder ?? 'Tìm…')}
          onKeyDown={(event) => {
            if (!open && event.key === 'Escape') {
              (event as { preventBaseUIHandler?: () => void }).preventBaseUIHandler?.()
              return
            }
            if (event.nativeEvent.isComposing && event.key === 'Enter') {
              (event as { preventBaseUIHandler?: () => void }).preventBaseUIHandler?.()
              event.stopPropagation()
            }
          }}
          className={cx(
            control,
            'truncate pr-8 pl-9 pointer-coarse:h-11 pointer-coarse:text-[15px]',
            className,
          )}
        />
        <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-ink-3">
          <AppIcon name="selector" size={14} />
        </span>
      </div>
      <BaseCombobox.Portal container={dialog ?? undefined}>
        <BaseCombobox.Positioner positionMethod="fixed" sideOffset={4} align="start" className="tw z-[1100]">
          <BaseCombobox.Popup data-combobox-popup="" className="flex max-h-[min(340px,var(--available-height))] min-w-[max(280px,var(--anchor-width))] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-[10px] border border-line bg-surface text-ink shadow-card">
            <BaseCombobox.List
              ref={listRef}
              aria-label={ariaLabel}
              className="flex-1 overflow-auto overscroll-contain p-1.5"
            >
              {filteredGroups.map((group) => (
                <BaseCombobox.Group key={group.label} items={group.options.map((opt) => opt.value)}>
                  <BaseCombobox.GroupLabel className="px-2 pt-2.5 pb-1 text-[11px] font-semibold tracking-[0.08em] text-ink-3 uppercase first:pt-1">
                    {group.label}
                  </BaseCombobox.GroupLabel>
                  {group.options.map((opt) => (
                    <BaseCombobox.Item
                      key={opt.value}
                      value={opt.value}
                      disabled={opt.disabled}
                      className="flex min-h-[42px] w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13.5px] font-medium text-ink outline-none select-none transition-colors data-[disabled]:cursor-default data-[disabled]:opacity-45 data-[highlighted]:bg-surface-2 data-[selected]:bg-primary-transparent data-[selected]:font-semibold data-[selected]:data-[highlighted]:bg-primary-transparent pointer-coarse:min-h-11"
                    >
                      {opt.icon}
                      <span className="grid min-w-0 flex-1">
                        <span className="truncate">{opt.label}</span>
                        {opt.hint && <small className="truncate text-[11.5px] font-normal text-ink-3">{opt.hint}</small>}
                      </span>
                      <BaseCombobox.ItemIndicator className="ml-auto shrink-0 text-primary">
                        <AppIcon name="check" size={16} />
                      </BaseCombobox.ItemIndicator>
                    </BaseCombobox.Item>
                  ))}
                </BaseCombobox.Group>
              ))}
              {filteredGroups.length === 0 && (
                <div className="px-2.5 py-2 text-xs text-ink-3">
                  {query.trim() ? `Không tìm thấy “${query.trim()}”.` : (emptyText ?? 'Không có mục nào.')}
                </div>
              )}
            </BaseCombobox.List>
          </BaseCombobox.Popup>
        </BaseCombobox.Positioner>
      </BaseCombobox.Portal>
    </BaseCombobox.Root>
  )
}
