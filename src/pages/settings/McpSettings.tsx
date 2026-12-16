import { useState } from 'react'
import { Server, Plus, Trash2, Edit2, Play, Square, Loader2, ChevronDown, FileJson } from 'lucide-react'
import { cn } from '@/utils/helpers'
import { Button, Input, Select, Modal, Textarea } from '@/components/ui'
import { useMCPServers } from '@/hooks'
import { useToast } from '@/components/ui/Toast'
import type { MCPSERVER, MCPServerInput } from '@/types'

/** Divide una línea de argumentos respetando comillas. */
export function splitArgs(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let quote: string | null = null
  let has = false
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = null
      else cur += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
      has = true
    } else if (/\s/.test(ch)) {
      if (cur || has) out.push(cur)
      cur = ''
      has = false
    } else {
      cur += ch
    }
  }
  if (cur || has) out.push(cur)
  return out
}

const joinArgs = (args: string[]) => args.map((a) => (/[\s"']/.test(a) || a === '' ? JSON.stringify(a) : a)).join(' ')

/** Líneas CLAVE=valor (o «Clave: valor» para cabeceras). */
function parsePairs(text: string, sep: '=' | ':'): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split('\n')) {
    const i = line.indexOf(sep)
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim()
  }
  return out
}
const pairsText = (obj: Record<string, string>, sep: string) =>
  Object.entries(obj ?? {}).map(([k, v]) => `${k}${sep}${v}`).join('\n')

/** Acepta el formato de Claude Desktop / Cursor: { "mcpServers": { nombre: {...} } }. */
export function parseMcpJson(text: string): MCPServerInput[] {
  const data = JSON.parse(text)
  const servers = data.mcpServers ?? data.servers ?? data
  if (typeof servers !== 'object' || servers === null || Array.isArray(servers)) {
    throw new Error('Se esperaba un objeto { "mcpServers": { ... } }')
  }
  return Object.entries(servers as Record<string, any>).map(([name, cfg]) => {
    const isHttp = typeof cfg.url === 'string'
    return {
      name,
      transport: isHttp ? 'http' : 'stdio',
      command: isHttp ? null : String(cfg.command ?? ''),
      args: Array.isArray(cfg.args) ? cfg.args.map(String) : [],
      env: cfg.env ?? {},
      url: isHttp ? cfg.url : null,
      headers: cfg.headers ?? {},
      enabled: cfg.disabled !== true,
    }
  })
}

interface FormState {
  name: string
  transport: 'stdio' | 'http'
  command: string
  args: string
  env: string
  url: string
  headers: string
}
const emptyForm: FormState = { name: '', transport: 'stdio', command: '', args: '', env: '', url: '', headers: '' }

function toForm(s: MCPSERVER): FormState {
  return {
    name: s.name,
    transport: s.transport,
    command: s.command ?? '',
    args: joinArgs(s.args ?? []),
    env: pairsText(s.env, '='),
    url: s.url ?? '',
    headers: pairsText(s.headers, ': '),
  }
}

function fromForm(f: FormState): MCPServerInput {
  // Permite escribir el comando completo («npx -y paquete») en el campo Comando.
  const cmdParts = splitArgs(f.command.trim())
  return {
    name: f.name.trim(),
    transport: f.transport,
    command: f.transport === 'stdio' ? (cmdParts[0] ?? '') : null,
    args: f.transport === 'stdio' ? [...cmdParts.slice(1), ...splitArgs(f.args)] : [],
    env: f.transport === 'stdio' ? parsePairs(f.env, '=') : {},
    url: f.transport === 'http' ? f.url.trim() : null,
    headers: f.transport === 'http' ? parsePairs(f.headers, ':') : {},
    enabled: true,
  }
}

export function McpSettings() {
  const { servers, isLoading, addServer, updateServer, deleteServer, startServer, stopServer, busyId } = useMCPServers()
  const { success, error } = useToast()
  const [modal, setModal] = useState<'add' | 'import' | { edit: MCPSERVER } | null>(null)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [json, setJson] = useState('')
  const [saving, setSaving] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)

  const msg = (err: unknown) => (err instanceof Error ? err.message : String(err))

  const openAdd = () => { setForm(emptyForm); setModal('add') }
  const openEdit = (s: MCPSERVER) => { setForm(toForm(s)); setModal({ edit: s }) }

  const save = async () => {
    setSaving(true)
    try {
      const input = fromForm(form)
      const saved = typeof modal === 'object' && modal
        ? await updateServer({ id: modal.edit.id, server: input })
        : await addServer(input)
      setModal(null)
      if (saved.status === 'error') error(`${saved.name} no arrancó`, saved.error ?? '')
      else success('Servidor guardado', `${saved.name}: ${saved.tools.length} herramientas`)
    } catch (err) {
      error('No se pudo guardar', msg(err))
    } finally {
      setSaving(false)
    }
  }

  const importJson = async () => {
    setSaving(true)
    try {
      const list = parseMcpJson(json)
      if (list.length === 0) throw new Error('No hay servidores en el JSON')
      let ok = 0
      for (const s of list) {
        const saved = await addServer(s)
        if (saved.status !== 'error') ok++
      }
      setModal(null)
      setJson('')
      success('Importados', `${list.length} servidores (${ok} funcionando)`)
    } catch (err) {
      error('JSON no válido', msg(err))
    } finally {
      setSaving(false)
    }
  }

  const toggle = async (s: MCPSERVER) => {
    try {
      const r = s.status === 'running' ? await stopServer(s.id) : await startServer(s.id)
      if (r.status === 'error') error(`${s.name} no arrancó`, r.error ?? '')
    } catch (err) {
      error('Error', msg(err))
    }
  }

  return (
    <div className="space-y-6 max-w-2xl">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="font-medium text-text flex items-center gap-2">
            <Server className="h-5 w-5" />
            Servidores MCP
          </h3>
          <p className="text-sm text-text-muted mt-1">Añaden herramientas externas (GitHub, bases de datos, navegador…).</p>
        </div>
        <div className="flex gap-2 flex-shrink-0">
          <Button variant="secondary" onClick={() => { setJson(''); setModal('import') }}>
            <FileJson className="h-4 w-4 mr-2" />
            Importar JSON
          </Button>
          <Button onClick={openAdd}>
            <Plus className="h-4 w-4 mr-2" />
            Agregar
          </Button>
        </div>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-text-muted" /></div>
      ) : servers.length === 0 ? (
        <div className="text-center py-12 text-text-muted border border-dashed border-border rounded-lg">
          <Server className="h-12 w-12 mx-auto mb-4 opacity-50" />
          <p className="text-lg">No hay servidores MCP configurados</p>
          <p className="text-sm mt-1">Agrega uno o pega la configuración JSON de Claude Desktop</p>
        </div>
      ) : (
        <div className="space-y-3">
          {servers.map((s) => {
            const busy = busyId === s.id
            return (
              <div key={s.id} className="rounded-lg border border-border bg-surface">
                <div className="p-4 flex items-center gap-3">
                  <span
                    className={cn(
                      'h-2.5 w-2.5 rounded-full flex-shrink-0',
                      s.status === 'running' ? 'bg-success' : s.status === 'error' ? 'bg-danger' : 'bg-border-input'
                    )}
                    aria-hidden="true"
                  />
                  <button className="flex-1 min-w-0 text-left" onClick={() => setExpanded(expanded === s.id ? null : s.id)}>
                    <div className="font-medium text-text flex items-center gap-2">
                      {s.name}
                      <ChevronDown className={cn('h-4 w-4 text-text-muted transition-transform', expanded === s.id && 'rotate-180')} />
                    </div>
                    <div className="text-sm text-text-muted truncate font-mono">
                      {s.transport === 'stdio' ? joinArgs([s.command ?? '', ...(s.args ?? [])]) : s.url}
                    </div>
                    <div className={cn('text-xs mt-0.5', s.status === 'error' ? 'text-danger' : 'text-text-muted')}>
                      {s.status === 'running'
                        ? `Funcionando · ${s.tools.length} herramientas`
                        : s.status === 'error'
                          ? 'Error al arrancar'
                          : 'Detenido'}
                    </div>
                  </button>
                  <Button variant="secondary" size="sm" onClick={() => toggle(s)} disabled={busy}>
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" />
                      : s.status === 'running' ? <><Square className="h-3.5 w-3.5 mr-1.5" />Detener</>
                      : <><Play className="h-3.5 w-3.5 mr-1.5" />{s.status === 'error' ? 'Reintentar' : 'Iniciar'}</>}
                  </Button>
                  <Button variant="ghost" size="icon" onClick={() => openEdit(s)} aria-label={`Editar ${s.name}`}>
                    <Edit2 className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => deleteServer(s.id).catch((e) => error('Error', msg(e)))}
                    className="text-danger"
                    aria-label={`Eliminar ${s.name}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
                {expanded === s.id && (
                  <div className="border-t border-border px-4 py-3 space-y-2">
                    {s.error && (
                      <pre className="m-0 p-3 bg-danger/10 border border-danger/20 rounded text-xs text-danger whitespace-pre-wrap break-words font-mono">
                        {s.error}
                      </pre>
                    )}
                    {s.tools.length > 0 ? (
                      <ul className="space-y-1.5">
                        {s.tools.map((t) => (
                          <li key={t.name} className="text-sm">
                            <span className="font-mono text-text">{t.name}</span>
                            {!t.readOnly && <span className="ml-2 text-xs text-warning">modifica</span>}
                            {t.description && <p className="text-text-muted text-xs line-clamp-2">{t.description}</p>}
                          </li>
                        ))}
                      </ul>
                    ) : !s.error && (
                      <p className="text-sm text-text-muted">Inicia el servidor para ver sus herramientas.</p>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      <Modal
        isOpen={modal === 'add' || (typeof modal === 'object' && modal !== null)}
        onClose={() => setModal(null)}
        title={typeof modal === 'object' && modal ? 'Editar servidor MCP' : 'Agregar servidor MCP'}
      >
        <div className="space-y-4">
          <Input
            label="Nombre"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="github"
          />
          <Select
            label="Tipo"
            value={form.transport}
            onChange={(e) => setForm({ ...form, transport: e.target.value as 'stdio' | 'http' })}
            options={[
              { value: 'stdio', label: 'Programa local (stdio)' },
              { value: 'http', label: 'Servidor remoto (HTTP)' },
            ]}
          />
          {form.transport === 'stdio' ? (
            <>
              <Input
                label="Comando"
                value={form.command}
                onChange={(e) => setForm({ ...form, command: e.target.value })}
                placeholder="npx -y @modelcontextprotocol/server-memory"
                helperText="Puedes escribir el comando completo con sus argumentos."
              />
              <Input
                label="Argumentos adicionales (opcional)"
                value={form.args}
                onChange={(e) => setForm({ ...form, args: e.target.value })}
                placeholder='/Users/yo/Documentos "con espacios"'
              />
              <Textarea
                label="Variables de entorno (opcional)"
                value={form.env}
                onChange={(e) => setForm({ ...form, env: e.target.value })}
                placeholder={'GITHUB_TOKEN=...\nOTRA_VARIABLE=valor'}
                rows={3}
                className="font-mono text-sm"
              />
            </>
          ) : (
            <>
              <Input
                label="URL"
                value={form.url}
                onChange={(e) => setForm({ ...form, url: e.target.value })}
                placeholder="https://ejemplo.com/mcp"
              />
              <Textarea
                label="Cabeceras (opcional)"
                value={form.headers}
                onChange={(e) => setForm({ ...form, headers: e.target.value })}
                placeholder="Authorization: Bearer ..."
                rows={2}
                className="font-mono text-sm"
              />
            </>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setModal(null)}>Cancelar</Button>
            <Button onClick={save} disabled={saving}>
              {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {saving ? 'Arrancando…' : 'Guardar'}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal isOpen={modal === 'import'} onClose={() => setModal(null)} title="Importar configuración JSON">
        <div className="space-y-4">
          <p className="text-sm text-text-muted">
            Pega la configuración en el formato de Claude Desktop o Cursor.
          </p>
          <Textarea
            value={json}
            onChange={(e) => setJson(e.target.value)}
            rows={10}
            className="font-mono text-sm"
            placeholder={'{\n  "mcpServers": {\n    "memory": {\n      "command": "npx",\n      "args": ["-y", "@modelcontextprotocol/server-memory"]\n    }\n  }\n}'}
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setModal(null)}>Cancelar</Button>
            <Button onClick={importJson} disabled={saving || !json.trim()}>
              {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Importar
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
