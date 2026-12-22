import { create } from 'zustand'

/** Argumentos de herramienta que el modelo está generando ahora mismo. */
export interface ToolInput {
  conversationId: string
  name: string
  chars: number
  path: string | null
}

/** Va aparte del resto del estado: cambia a menudo y solo lo mira quien lo pinta. */
export const useToolInputStore = create<{ input: ToolInput | null }>(() => ({ input: null }))

export const setToolInput = (input: ToolInput | null) => {
  if (input || useToolInputStore.getState().input) useToolInputStore.setState({ input })
}
