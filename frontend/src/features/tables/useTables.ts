import {
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { tablesApi } from './tables-api'
import type {
  TableCreatePayload,
  TableUpdatePayload,
} from './types'

export const tableKeys = {
  all: ['tables'] as const,
  list: ['tables', 'list'] as const,
  sessions: (tableId: string) => ['tables', tableId, 'sessions'] as const,
}

export function useTables(includeInactive = false) {
  return useQuery({
    queryKey: [...tableKeys.list, includeInactive],
    queryFn: () => tablesApi.getTables(includeInactive),
  })
}

export function useTableSessions(tableId: string) {
  return useQuery({
    queryKey: tableKeys.sessions(tableId),
    queryFn: () => tablesApi.getSessions(tableId),
    enabled: Boolean(tableId),
  })
}

export function useCreateTable() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (payload: TableCreatePayload) =>
      tablesApi.createTable(payload),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: tableKeys.all })
    },
  })
}

export function useUpdateTable() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: ({
      tableId,
      payload,
    }: {
      tableId: string
      payload: TableUpdatePayload
    }) => tablesApi.updateTable(tableId, payload),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: tableKeys.all })
    },
  })
}

export function useOpenTableSession() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (tableId: string) => tablesApi.openSession(tableId),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: tableKeys.all })
      void client.invalidateQueries({ queryKey: ['tables'] })
    },
  })
}

export function useCloseTableSession() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (sessionId: string) => tablesApi.closeSession(sessionId),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: tableKeys.all })
      void client.invalidateQueries({ queryKey: ['tables'] })
    },
  })
}
