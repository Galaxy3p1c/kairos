import { useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  listConversations,
  createConversation,
  getConversation,
  updateConversationTitle,
  archiveConversation,
  deleteConversation,
} from '../utils/tauri'
import type { CreateConversation } from '../types'
import { useAppStore } from '../stores/appStore'

/** Lista de conversaciones. */
export function useConversations() {
  const setConversations = useAppStore((s) => s.setConversations)
  const queryClient = useQueryClient()

  const query = useQuery({
    queryKey: ['conversations'],
    queryFn: listConversations,
  })

  useEffect(() => {
    if (query.data) setConversations(query.data)
  }, [query.data, setConversations])

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['conversations'] })

  const createMutation = useMutation({
    mutationFn: (data: CreateConversation) => createConversation(data),
    onSuccess: (conv) => {
      useAppStore.getState().addConversation(conv)
      invalidate()
    },
  })

  const updateTitleMutation = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) => updateConversationTitle(id, title),
    onSuccess: invalidate,
  })

  const archiveMutation = useMutation({
    mutationFn: archiveConversation,
    onSuccess: invalidate,
  })

  const deleteMutation = useMutation({
    mutationFn: deleteConversation,
    onSuccess: (_data, id) => {
      useAppStore.getState().removeConversation(id)
      invalidate()
    },
  })

  return {
    conversations: query.data ?? [],
    isLoading: query.isLoading,
    error: query.error,
    refetch: query.refetch,
    createConversation: createMutation.mutateAsync,
    updateTitle: updateTitleMutation.mutateAsync,
    archiveConversation: archiveMutation.mutateAsync,
    deleteConversation: deleteMutation.mutateAsync,
    isCreating: createMutation.isPending,
  }
}

/** Carga los mensajes de la conversación activa en el store. */
export function useConversationMessages(conversationId: string | null) {
  const setMessages = useAppStore((s) => s.setMessages)
  // Solo importa si se está generando una respuesta en ESTA conversación.
  const streamingHere = useAppStore((s) => s.isStreaming && s.streamingConversationId === conversationId)

  const query = useQuery({
    queryKey: ['conversation', conversationId],
    queryFn: () => getConversation(conversationId!),
    enabled: !!conversationId,
    retry: 2,
  })

  useEffect(() => {
    // No pisar los mensajes de la conversación que está generando la respuesta;
    // cuando termina, este efecto vuelve a ejecutarse y se aplican los guardados.
    if (query.data && conversationId && query.data.id === conversationId && !streamingHere) {
      setMessages(conversationId, query.data.messages)
    }
  }, [query.data, conversationId, streamingHere, setMessages])

  return {
    isLoading: query.isLoading,
    error: query.error,
    hasData: !!query.data,
    refetch: query.refetch,
  }
}
