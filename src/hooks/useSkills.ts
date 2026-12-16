import { useQuery } from '@tanstack/react-query'
import { listSkills } from '../utils/tauri'

/** Skills instaladas (incluye las del proyecto si se pasa su carpeta). */
export function useSkills(workspace?: string | null) {
  const query = useQuery({
    queryKey: ['skills', workspace ?? null],
    queryFn: () => listSkills(workspace),
    staleTime: 10_000,
  })
  return { skills: query.data ?? [], isLoading: query.isLoading, refetch: query.refetch }
}
