import { useQuery } from '@tanstack/react-query'
import { listProjects } from '../utils/tauri'

/** Proyectos del chat, los editados más recientemente primero. */
export function useProjects() {
  const query = useQuery({ queryKey: ['projects'], queryFn: listProjects, staleTime: 10_000 })
  return { projects: query.data ?? [], isLoading: query.isLoading }
}
