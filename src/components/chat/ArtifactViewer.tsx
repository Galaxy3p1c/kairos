import { useState, useRef, useEffect } from 'react'
import { cn, copyToClipboard, downloadFile, getLanguageFromFilename } from '../../utils/helpers'
import { Copy, Check, Download, X, Maximize2, Minimize2, Code2, FileText, Image, Layers } from 'lucide-react'
import { Button, Tooltip } from '../ui'
import { CodeBlock } from './CodeBlock'
import { MarkdownRenderer } from './MarkdownRenderer'

export interface Artifact {
  id: string
  type: 'code' | 'markdown' | 'html' | 'svg' | 'mermaid'
  title: string
  content: string
  language?: string
  version: number
}

interface ArtifactViewerProps {
  artifact: Artifact
  onClose: () => void
  onVersionChange?: (version: number) => void
  versions?: Artifact[]
}

export function ArtifactViewer({ artifact, onClose, onVersionChange, versions = [] }: ArtifactViewerProps) {
  const [isExpanded, setIsExpanded] = useState(false)
  const [copied, setCopied] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  const typeIcons = {
    code: Code2,
    markdown: FileText,
    html: Layers,
    svg: Image,
    mermaid: Layers,
  }

  const TypeIcon = typeIcons[artifact.type] || Code2

  const handleCopy = async () => {
    await copyToClipboard(artifact.content)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const handleDownload = () => {
    const ext = artifact.type === 'code' ? (artifact.language || 'txt') : artifact.type
    downloadFile(artifact.content, `${artifact.title}.${ext}`, 'text/plain')
  }

  const renderContent = () => {
    switch (artifact.type) {
      case 'code':
        return (
          <CodeBlock
            language={artifact.language || 'text'}
            code={artifact.content}
            filename={artifact.title}
          />
        )
      case 'markdown':
        return <MarkdownRenderer content={artifact.content} />
      case 'html':
        return (
          <div className="border border-border rounded p-4 bg-surface">
            <iframe
              srcDoc={artifact.content}
              className="w-full h-[400px] border-0 bg-white"
              sandbox="allow-scripts allow-same-origin"
              title={artifact.title}
            />
          </div>
        )
      case 'svg':
        return (
          <div className="flex items-center justify-center p-4 bg-surface rounded">
            <div dangerouslySetInnerHTML={{ __html: artifact.content }} className="max-w-full max-h-[400px]" />
          </div>
        )
      case 'mermaid':
        return (
          <div className="border border-border rounded p-4 bg-surface">
            <pre className="mermaid">{artifact.content}</pre>
          </div>
        )
      default:
        return <pre className="p-4 bg-surface rounded overflow-x-auto">{artifact.content}</pre>
    }
  }

  return (
    <div
      ref={containerRef}
      className={cn(
        'fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm animate-in',
        isExpanded && 'animate-in'
      )}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="artifact-title"
    >
      <div
        className={cn(
          'bg-surface-elevated border border-border rounded-xl shadow-xl overflow-hidden flex flex-col',
          'max-h-[90vh] w-full',
          isExpanded ? 'max-w-[90vw]' : 'max-w-3xl'
        )}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-border">
          <div className="flex items-center gap-3 min-w-0">
            <TypeIcon className="h-5 w-5 text-accent flex-shrink-0" />
            <div className="min-w-0">
              <h2 id="artifact-title" className="font-semibold text-text truncate">{artifact.title}</h2>
              <div className="flex items-center gap-2 text-xs text-text-muted">
                <span className="px-2 py-0.5 bg-accent/20 text-accent rounded">{artifact.type}</span>
                {artifact.language && (
                  <span className="px-2 py-0.5 bg-surface border border-border rounded">{artifact.language}</span>
                )}
                <span>v{artifact.version}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {versions.length > 1 && (
              <select
                value={artifact.version}
                onChange={(e) => onVersionChange?.(Number(e.target.value))}
                className="px-2 py-1 bg-surface border border-border-input rounded text-sm text-text"
              >
                {versions.map((v) => (
                  <option key={v.version} value={v.version}>
                    Versión {v.version}
                  </option>
                ))}
              </select>
            )}

            <Tooltip content="Copiar contenido">
              <Button variant="ghost" size="icon" onClick={handleCopy} className="h-8 w-8">
                {copied ? <Check className="h-4 w-4 text-success" /> : <Copy className="h-4 w-4" />}
              </Button>
            </Tooltip>
            <Tooltip content="Descargar">
              <Button variant="ghost" size="icon" onClick={handleDownload} className="h-8 w-8">
                <Download className="h-4 w-4" />
              </Button>
            </Tooltip>
            <Tooltip content={isExpanded ? 'Reducir' : 'Expandir'}>
              <Button variant="ghost" size="icon" onClick={() => setIsExpanded(!isExpanded)} className="h-8 w-8">
                {isExpanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </Button>
            </Tooltip>
            <Tooltip content="Cerrar">
              <Button variant="ghost" size="icon" onClick={onClose} className="h-8 w-8">
                <X className="h-4 w-4" />
              </Button>
            </Tooltip>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-auto p-4">
          {renderContent()}
        </div>
      </div>
    </div>
  )
}


/** Lista de artefactos en el chat */
export function ArtifactList({ artifacts, onView }: { artifacts: Artifact[]; onView: (artifact: Artifact) => void }) {
  if (!artifacts.length) return null

  const typeIcons = {
    code: Code2,
    markdown: FileText,
    html: Layers,
    svg: Image,
    mermaid: Layers,
  }

  return (
    <div className="mt-4 border-t border-border pt-4">
      <h3 className="text-sm font-medium text-text-muted mb-3 flex items-center gap-2">
        <Layers className="h-4 w-4" />
        Artefactos ({artifacts.length})
      </h3>
      <div className="space-y-2">
        {artifacts.map((artifact) => {
          const TypeIcon = typeIcons[artifact.type] || Code2
          return (
            <button
              key={artifact.id}
              onClick={() => onView(artifact)}
              className="w-full flex items-center gap-3 p-3 bg-surface border border-border rounded-lg hover:bg-surface-elevated hover:border-accent/50 transition-all text-left group"
            >
              <TypeIcon className="h-5 w-5 text-accent flex-shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="font-medium text-text truncate">{artifact.title}</p>
                <div className="flex items-center gap-2 text-xs text-text-muted">
                  <span className="px-1.5 py-0.5 bg-accent/20 text-accent rounded">{artifact.type}</span>
                  {artifact.language && <span className="px-1.5 py-0.5 bg-surface border border-border rounded">{artifact.language}</span>}
                  <span>v{artifact.version}</span>
                </div>
              </div>
              <Code2 className="h-4 w-4 text-text-muted group-hover:text-accent transition-colors" />
            </button>
          )
        })}
      </div>
    </div>
  )
}