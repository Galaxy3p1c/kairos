import { forwardRef, SelectHTMLAttributes, useId, useRef, useEffect, useState } from 'react'
import { cn } from '../../utils/helpers'
import { ChevronDown, Check } from 'lucide-react'

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
  icon?: React.ReactNode
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string
  error?: string
  helperText?: string
  options: SelectOption[]
  placeholder?: string
  searchable?: boolean
  multiple?: boolean
}

const Select = forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, label, error, helperText, options, placeholder, searchable, multiple, id: providedId, ...props }, ref) => {
    const generatedId = useId()
    const id = providedId || generatedId
    const errorId = `${id}-error`
    const helperId = `${id}-helper`
    const [isOpen, setIsOpen] = useState(false)
    const [searchQuery, setSearchQuery] = useState('')
    const dropdownRef = useRef<HTMLDivElement>(null)
    const triggerRef = useRef<HTMLButtonElement>(null)
    const filteredOptions = options.filter(opt =>
      opt.label.toLowerCase().includes(searchQuery.toLowerCase()) || opt.value.toLowerCase().includes(searchQuery.toLowerCase())
    )

    useEffect(() => {
      function handleClickOutside(event: MouseEvent) {
        if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node) &&
            triggerRef.current && !triggerRef.current.contains(event.target as Node)) {
          setIsOpen(false)
        }
      }
      document.addEventListener('mousedown', handleClickOutside)
      return () => document.removeEventListener('mousedown', handleClickOutside)
    }, [])

    const selectedValues = multiple
      ? (props.value as string[] || [])
      : [props.value as string].filter(Boolean)

    return (
      <div className="w-full">
        {label && (
          <label htmlFor={id} className="block text-sm font-medium text-text mb-1.5">
            {label}
          </label>
        )}
        <div className="relative">
          <button
            ref={triggerRef}
            type="button"
            id={id}
            className={cn(
              'w-full bg-surface border border-border-input text-left text-text',
              'rounded-md transition-all duration-fast ease',
              'focus:outline-none focus:ring-2 focus:ring-accent focus:border-transparent',
              'disabled:opacity-50 disabled:cursor-not-allowed',
              'px-3 py-2 flex items-center justify-between gap-2',
              error && 'border-danger focus:ring-danger',
              className
            )}
            aria-haspopup="listbox"
            aria-expanded={isOpen}
            aria-invalid={error ? 'true' : 'false'}
            aria-describedby={error ? errorId : helperText ? helperId : undefined}
            onClick={() => setIsOpen(!isOpen)}
            disabled={props.disabled}
          >
            <span className="flex-1 truncate flex items-center gap-2">
              {multiple
                ? selectedValues.length > 0
                  ? selectedValues.map(v => {
                      const opt = options.find(o => o.value === v)
                      return opt ? (
                        <span key={v} className="inline-flex items-center gap-1 px-2 py-0.5 bg-accent/20 text-accent text-xs rounded">
                          {opt.label}
                        </span>
                      ) : null
                    })
                  : placeholder
                : options.find(o => o.value === props.value)?.label || placeholder}
            </span>
            <ChevronDown className={cn('h-4 w-4 text-text-muted transition-transform', isOpen && 'rotate-180')} />
          </button>

          {isOpen && (
            <div
              ref={dropdownRef}
              className="absolute z-50 mt-1 w-full max-h-60 overflow-auto bg-surface-elevated border border-border rounded-md shadow-lg animate-in"
              role="listbox"
              aria-label={label}
            >
              {searchable && (
                <div className="p-2 border-b border-border">
                  <input
                    type="text"
                    placeholder="Buscar..."
                    className="w-full bg-surface border border-border-input rounded px-3 py-1.5 text-sm text-text placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-accent"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                    autoFocus
                  />
                </div>
              )}
              <ul role="listbox" className="py-1">
                {filteredOptions.length === 0 ? (
                  <li className="px-3 py-2 text-text-muted text-sm text-center">No hay opciones</li>
                ) : (
                  filteredOptions.map((option) => {
                    const isSelected = multiple
                      ? selectedValues.includes(option.value)
                      : selectedValues[0] === option.value
                    return (
                      <li
                        key={option.value}
                        role="option"
                        aria-selected={isSelected}
                        aria-disabled={option.disabled}
                        className={cn(
                          'px-3 py-2 text-sm cursor-pointer transition-colors',
                          'hover:bg-accent/10',
                          isSelected && 'bg-accent/10 text-accent',
                          option.disabled && 'opacity-50 cursor-not-allowed'
                        )}
                        onClick={(e) => {
                          e.stopPropagation()
                          if (option.disabled) return
                          if (multiple) {
                            const newValues = isSelected
                              ? selectedValues.filter(v => v !== option.value)
                              : [...selectedValues, option.value]
                            props.onChange?.({ target: { value: newValues } } as unknown as React.ChangeEvent<HTMLSelectElement>)
                          } else {
                            props.onChange?.({ target: { value: option.value } } as unknown as React.ChangeEvent<HTMLSelectElement>)
                            setIsOpen(false)
                          }
                        }}
                      >
                        <div className="flex items-center gap-2">
                          {option.icon && <span>{option.icon}</span>}
                          <span className="truncate">{option.label}</span>
                          {isSelected && <Check className="h-4 w-4 text-accent flex-shrink-0" />}
                        </div>
                      </li>
                    )
                  })
                )}
              </ul>
            </div>
          )}
        </div>
        {error && (
          <p id={errorId} className="mt-1.5 text-sm text-danger" role="alert">
            {error}
          </p>
        )}
        {helperText && !error && (
          <p id={helperId} className="mt-1.5 text-sm text-text-muted">
            {helperText}
          </p>
        )}
      </div>
    )
  }
)

Select.displayName = 'Select'

export { Select }