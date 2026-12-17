import { memo } from 'react'
import React from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { CodeBlock } from './CodeBlock'

/** Componentes personalizados para ReactMarkdown */
const components = {
  code: ({ node: _node, className, children, ...props }: any) => {
    const text = String(children ?? '')
    const lang = /language-([\w+#-]+)/.exec(className || '')?.[1]
    if (!lang && !text.includes('\n')) {
      return <code className="font-mono text-sm bg-surface px-1.5 py-0.5 rounded" {...props}>{children}</code>
    }
    return <CodeBlock language={lang || 'text'} code={text.replace(/\n$/, '')} />
  },
  pre: ({ children, ...props }: any) => (
    <div {...props}>{children}</div>
  ),
  blockquote: ({ children, ...props }: any) => (
    <blockquote className="border-l-4 border-accent pl-4 italic text-text-muted my-4" {...props}>
      {children}
    </blockquote>
  ),
  a: ({ href, children, ...props }: any) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline" {...props}>
      {children}
    </a>
  ),
  ul: ({ children, ...props }: any) => (
    <ul className="list-disc pl-6 space-y-1 my-4" {...props}>{children}</ul>
  ),
  ol: ({ children, ...props }: any) => (
    <ol className="list-decimal pl-6 space-y-1 my-4" {...props}>{children}</ol>
  ),
  li: ({ children, ...props }: any) => (
    <li className="text-base" {...props}>{children}</li>
  ),
  h1: ({ children, ...props }: any) => (
    <h1 className="text-display font-bold mb-4 mt-8" {...props}>{children}</h1>
  ),
  h2: ({ children, ...props }: any) => (
    <h2 className="text-xl font-bold mb-3 mt-6" {...props}>{children}</h2>
  ),
  h3: ({ children, ...props }: any) => (
    <h3 className="text-lg font-semibold mb-2 mt-4" {...props}>{children}</h3>
  ),
  p: ({ children, ...props }: any) => (
    <p className="mb-4 last:mb-0 leading-relaxed" {...props}>{children}</p>
  ),
  hr: ({ ...props }: any) => (
    <hr className="border-border my-8" {...props} />
  ),
  table: ({ children, ...props }: any) => (
    <div className="overflow-x-auto my-4">
      <table className="w-full border-collapse" {...props}>{children}</table>
    </div>
  ),
  th: ({ children, ...props }: any) => (
    <th className="border border-border px-3 py-2 text-left bg-surface-elevated font-semibold" {...props}>{children}</th>
  ),
  td: ({ children, ...props }: any) => (
    <td className="border border-border px-3 py-2 text-left" {...props}>{children}</td>
  ),
  strong: ({ children, ...props }: any) => (
    <strong className="font-semibold" {...props}>{children}</strong>
  ),
  em: ({ children, ...props }: any) => (
    <em className="italic" {...props}>{children}</em>
  ),
  del: ({ children, ...props }: any) => (
    <del className="line-through" {...props}>{children}</del>
  ),
}

export interface MarkdownRendererProps {
  content: string
  isStreaming?: boolean
}

/** Memorizado: los mensajes que ya no cambian no se vuelven a procesar con cada trozo que llega. */
export const MarkdownRenderer = memo(function MarkdownRenderer({ content, isStreaming }: MarkdownRendererProps) {
  if (!content && !isStreaming) return null

  return (
    <ReactMarkdown
      components={components}
      remarkPlugins={[remarkGfm]}
      unwrapDisallowed={false}
    >
      {content}
    </ReactMarkdown>
  )
})
