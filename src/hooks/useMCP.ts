import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  listMCPServers, addMCPServer, updateMCPServer, deleteMCPServer, startMCPServer, stopMCPServer,
} from '../utils/tauri'
import type { MCPSERVER, MCPServerInput } from '../types'

const KEY = ['mcp-servers']

/** Servidores MCP configurados, con su estado y herramientas. */
export function useMCPServers() {
  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: KEY, queryFn: listMCPServers })

  // Actualiza un servidor en la caché con la respuesta del backend.
  const replace = (server: MCPSERVER) =>
    queryClient.setQueryData<MCPSERVER[]>(KEY, (old = []) =>
      old.some((s) => s.id === server.id) ? old.map((s) => (s.id === server.id ? server : s)) : [...old, server]
    )

  const add = useMutation({ mutationFn: (server: MCPServerInput) => addMCPServer(server), onSuccess: replace })
  const update = useMutation({
    mutationFn: ({ id, server }: { id: string; server: MCPServerInput }) => updateMCPServer(id, server),
    onSuccess: replace,
  })
  const remove = useMutation({
    mutationFn: (id: string) => deleteMCPServer(id),
    onSuccess: (_, id) => queryClient.setQueryData<MCPSERVER[]>(KEY, (old = []) => old.filter((s) => s.id !== id)),
  })
  const start = useMutation({ mutationFn: (id: string) => startMCPServer(id), onSuccess: replace })
  const stop = useMutation({ mutationFn: (id: string) => stopMCPServer(id), onSuccess: replace })

  return {
    servers: query.data ?? [],
    isLoading: query.isLoading,
    error: query.error,
    refetch: query.refetch,
    addServer: add.mutateAsync,
    updateServer: update.mutateAsync,
    deleteServer: remove.mutateAsync,
    startServer: start.mutateAsync,
    stopServer: stop.mutateAsync,
    busyId: (start.isPending && start.variables) || (stop.isPending && stop.variables) || null,
  }
}
