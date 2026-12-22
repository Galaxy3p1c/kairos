import { useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  listProviders,
  addProvider,
  updateProvider,
  deleteProvider,
  testProviderConnection,
  previewModels,
  fetchModels,
  storeApiKey,
  getApiKey,
  deleteApiKey,
} from '../utils/tauri'
import type { NewProvider, ProviderUpdate } from '../types'
import { useAppStore } from '../stores/appStore'

/** Hook para la lista de proveedores (fuente de verdad: el backend). */
export function useProviders() {
  const setProviders = useAppStore((s) => s.setProviders)
  const queryClient = useQueryClient()

  const query = useQuery({
    queryKey: ['providers'],
    queryFn: listProviders,
  })

  // Sincronizar con el store (en un efecto: hacerlo durante el render provoca bucles).
  useEffect(() => {
    if (query.data) setProviders(query.data)
  }, [query.data, setProviders])

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['providers'] })

  const addMutation = useMutation({
    mutationFn: (provider: NewProvider) => addProvider(provider),
    onSuccess: invalidate,
  })

  const updateMutation = useMutation({
    mutationFn: ({ id, updates }: { id: string; updates: ProviderUpdate }) => updateProvider(id, updates),
    onSuccess: invalidate,
  })

  const deleteMutation = useMutation({
    mutationFn: deleteProvider,
    onSuccess: (_data, id) => {
      useAppStore.getState().removeProvider(id)
      invalidate()
    },
  })

  const storeKeyMutation = useMutation({
    mutationFn: ({ providerId, key }: { providerId: string; key: string }) => storeApiKey(providerId, key),
  })

  const deleteKeyMutation = useMutation({ mutationFn: deleteApiKey })

  return {
    providers: query.data ?? [],
    isLoading: query.isLoading,
    error: query.error,
    refetch: query.refetch,
    addProvider: addMutation.mutateAsync,
    updateProvider: updateMutation.mutateAsync,
    deleteProvider: deleteMutation.mutateAsync,
    testConnection: testProviderConnection,
    previewModels,
    fetchModels,
    storeApiKey: storeKeyMutation.mutateAsync,
    hasApiKey: getApiKey,
    deleteApiKey: deleteKeyMutation.mutateAsync,
  }
}

/** Modelos disponibles de un proveedor ya guardado. */
export function useModels(providerId: string | null, { load = true }: { load?: boolean } = {}) {
  const query = useQuery({
    queryKey: ['models', providerId],
    queryFn: () => fetchModels(providerId!),
    // Con `load: false` solo se mira lo que ya está en la caché.
    enabled: load && !!providerId,
    staleTime: 1000 * 60 * 10,
  })

  return {
    models: query.data ?? [],
    isLoading: query.isLoading,
    error: query.error,
  }
}
