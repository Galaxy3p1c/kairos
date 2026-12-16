import { forwardRef, InputHTMLAttributes } from 'react'
import { cn } from '../../utils/helpers'

export interface SwitchProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string
  disabled?: boolean
}

const Switch = forwardRef<HTMLInputElement, SwitchProps>(
  ({ className, label, disabled, id, ...props }, ref) => {
    const switchId = id || `switch-${Math.random().toString(36).slice(2, 9)}`

    return (
      <label className={cn('inline-flex items-center gap-3 cursor-pointer', disabled && 'opacity-50 cursor-not-allowed')}>
        <input
          ref={ref}
          type="checkbox"
          id={switchId}
          className={cn(
            'relative h-5 w-5 appearance-none rounded-full border-2 transition-colors',
            'checked:bg-accent checked:border-accent',
            'border-border-input bg-surface',
            'focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-2 focus:ring-offset-bg',
            disabled && 'opacity-50 cursor-not-allowed',
            className
          )}
          disabled={disabled}
          {...props}
        />
        {label && <span className="text-sm text-text">{label}</span>}
      </label>
    )
  }
)

Switch.displayName = 'Switch'

export { Switch }