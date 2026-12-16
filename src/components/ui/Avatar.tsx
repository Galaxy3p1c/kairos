import { ReactNode, useState, useRef, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '../../utils/helpers'
import { ChevronDown } from 'lucide-react'
import { Button } from './Button'

export interface AvatarProps {
  src?: string
  alt?: string
  name?: string
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl'
  status?: 'online' | 'away' | 'busy' | 'offline'
  clickable?: boolean
  onClick?: () => void
}

const sizeClasses = {
  xs: 'h-6 w-6 text-[10px]',
  sm: 'h-8 w-8 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-12 w-12 text-base',
  xl: 'h-16 w-16 text-lg',
}

const statusSizes = {
  xs: 'h-1.5 w-1.5',
  sm: 'h-2 w-2',
  md: 'h-2.5 w-2.5',
  lg: 'h-3 w-3',
  xl: 'h-4 w-4',
}

const statusColors = {
  online: 'bg-success',
  away: 'bg-warning',
  busy: 'bg-danger',
  offline: 'bg-text-muted',
}

function getInitials(name: string): string {
  return name
    .split(' ')
    .map((n) => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2)
}

export function Avatar({ src, alt, name, size = 'md', status, clickable, onClick }: AvatarProps) {
  const [imageError, setImageError] = useState(false)

  const content = (
    <div
      className={cn(
        'relative inline-flex items-center justify-center rounded-full overflow-hidden bg-border-input',
        'flex-shrink-0',
        sizeClasses[size],
        clickable && 'cursor-pointer hover:opacity-80 transition-opacity'
      )}
      onClick={onClick}
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
      onKeyDown={clickable ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick?.() }} : undefined}
    >
      {src && !imageError ? (
        <img
          src={src}
          alt={alt || name || 'Avatar'}
          className="h-full w-full object-cover"
          onError={() => setImageError(true)}
        />
      ) : (
        <span className="font-medium text-text-muted">
          {name ? getInitials(name) : '?'}
        </span>
      )}
      {status && (
        <span
          className={cn(
            'absolute bottom-0 right-0 border-2 border-bg rounded-full',
            statusSizes[size],
            statusColors[status]
          )}
          aria-label={`Estado: ${status}`}
        />
      )}
    </div>
  )

  return content
}

export interface AvatarMenuProps {
  trigger: ReactNode
  items: Array<{
    label: string
    onClick: () => void
    icon?: ReactNode
    danger?: boolean
    disabled?: boolean
  }>
  align?: 'left' | 'right'
}

export function AvatarMenu({ trigger, items, align = 'right' }: AvatarMenuProps) {
  const [isOpen, setIsOpen] = useState(false)
  const triggerRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (triggerRef.current && !triggerRef.current.contains(event.target as Node) &&
          menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const menuContent = isOpen ? (
    <div
      ref={menuRef}
      className={cn(
        'fixed z-50 mt-2 w-48 bg-surface-elevated border border-border rounded-lg shadow-lg py-1 animate-in',
        align === 'right' ? 'right-0' : 'left-0'
      )}
      role="menu"
      style={{
        top: triggerRef.current?.getBoundingClientRect().bottom,
        left: align === 'left' ? triggerRef.current?.getBoundingClientRect().left : undefined,
        right: align === 'right' ? window.innerWidth - (triggerRef.current?.getBoundingClientRect().right || 0) : undefined,
      }}
    >
      {items.map((item, index) => (
        <button
          key={index}
          role="menuitem"
          onClick={() => { item.onClick(); setIsOpen(false) }}
          disabled={item.disabled}
          className={cn(
            'w-full px-3 py-2 text-sm flex items-center gap-2 text-left transition-colors',
            'hover:bg-accent/10 focus:outline-none focus:bg-accent/10',
            item.danger && 'text-danger hover:bg-danger/10',
            item.disabled && 'opacity-50 cursor-not-allowed'
          )}
        >
          {item.icon && <span className="h-4 w-4 flex-shrink-0">{item.icon}</span>}
          <span className="truncate">{item.label}</span>
        </button>
      ))}
    </div>
  ) : null

  return (
    <div ref={triggerRef} className="relative inline-block">
      <Button variant="ghost" size="icon" onClick={() => setIsOpen(!isOpen)} className="p-0 h-10 w-10">
        {trigger}
        <ChevronDown className="h-4 w-4 ml-1" />
      </Button>
      {createPortal(menuContent, document.body)}
    </div>
  )
}