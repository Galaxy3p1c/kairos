import { useEffect, useState, useRef } from 'react'
import { createHighlighter } from 'shiki'
import { copyToClipboard } from '../../utils/helpers'
import { CopyIcon, DownloadIcon } from '../ui/MorphIcons'
import { Button, Tooltip } from '../ui'

interface CodeBlockProps {
  language?: string
  code: string
  filename?: string
  showLineNumbers?: boolean
  wrap?: boolean
}

export function CodeBlock({ language = 'text', code, filename, showLineNumbers = true, wrap = true }: CodeBlockProps) {
  const [highlighted, setHighlighted] = useState<string>('')
  const [copied, setCopied] = useState(false)
  const [saved, setSaved] = useState(false)
  const [loading, setLoading] = useState(true)
  const preRef = useRef<HTMLPreElement>(null)

  useEffect(() => {
    let mounted = true
    setLoading(true)
    setHighlighted('')

    getHighlighterInstance()
      .then((highlighter) => {
        if (!mounted) return
        const lang = highlighter.getLoadedLanguages().includes(language) ? language : 'text'
        const html = highlighter.codeToHtml(code, {
          lang,
          themes: { light: 'github-light', dark: 'github-dark' },
          defaultColor: false,
        })
        setHighlighted(html)
        setLoading(false)
      })
      .catch(() => {
        if (!mounted) return
        setHighlighted('')
        setLoading(false)
      })

    return () => { mounted = false }
  }, [code, language, showLineNumbers, wrap, filename])

  const handleCopy = async () => {
    await copyToClipboard(code)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const handleDownload = () => {
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
    const blob = new Blob([code], { type: 'text/plain' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename || `code.${language}`
    a.click()
    URL.revokeObjectURL(url)
  }

  if (loading) {
    return (
      <div className="code-block group my-4">
        <div className="code-block-header">
          <span className="code-block-language">{language}</span>
          {filename && <span className="text-xs text-text-muted">{filename}</span>}
        </div>
        <pre className="p-4 overflow-x-auto font-mono text-sm m-0 text-text-muted"><code>{code}</code></pre>
      </div>
    )
  }

  return (
    <div className="code-block group my-4">
      <div className="code-block-header">
        <span className="code-block-language">{language}</span>
        {filename && <span className="text-xs text-text-muted mr-2">{filename}</span>}
        <div className="flex items-center gap-1">
          <Tooltip content="Copiar código">
            <Button variant="ghost" size="icon" onClick={handleCopy} className="code-block-copy">
              <CopyIcon copied={copied} className={copied ? 'h-4 w-4 text-success' : 'h-4 w-4'} />
            </Button>
          </Tooltip>
          <Tooltip content="Descargar">
            <Button variant="ghost" size="icon" onClick={handleDownload} className="code-block-copy">
              <DownloadIcon done={saved} className={saved ? 'h-4 w-4 text-success' : 'h-4 w-4'} />
            </Button>
          </Tooltip>
        </div>
      </div>
      {highlighted ? (
        <div className="relative" dangerouslySetInnerHTML={{ __html: highlighted }} />
      ) : (
        <pre className="p-4 overflow-x-auto font-mono text-sm m-0"><code>{code}</code></pre>
      )}
    </div>
  )
}

/** Highlighter singleton para uso global */
let highlighterPromise: ReturnType<typeof createHighlighter> | null = null

export function getHighlighterInstance() {
  if (!highlighterPromise) {
    highlighterPromise = createHighlighter({
      themes: ['github-dark', 'github-light'],
      langs: [
        'javascript', 'typescript', 'tsx', 'jsx', 'python', 'rust', 'go', 'java',
        'cpp', 'c', 'csharp', 'php', 'ruby', 'swift', 'kotlin', 'scala',
        'html', 'css', 'scss', 'json', 'yaml', 'toml', 'markdown', 'bash',
        'sql', 'dockerfile', 'graphql', 'proto', 'hcl', 'ini', 'shell', 'diff',
      ],
    })
  }
  return highlighterPromise
}