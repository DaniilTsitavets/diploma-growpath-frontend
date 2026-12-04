import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type UseInfiniteQueryResult,
} from '@tanstack/react-query'
import { useEffect } from 'react'
import type { PhotoKind } from '../model/types'
import { getJournal, listJournals, listPhotos, listUpdates, recordPlanting } from './journal-api'
import { uploadPhoto } from './photo-upload'

export const journalKeys = {
  all: ['journals'] as const,
  detail: (journalId: string) => ['journals', journalId] as const,
  updates: (journalId: string) => ['journals', journalId, 'updates'] as const,
  photos: (updateId: string) => ['updates', updateId, 'photos'] as const,
}

/** `pollWhileEmpty`: the journal draft is created asynchronously after an order, so an empty list may fill in. */
export function useJournals(pollWhileEmpty: boolean) {
  return useQuery({
    queryKey: journalKeys.all,
    queryFn: ({ signal }) => listJournals(signal),
    refetchInterval: (query) => (pollWhileEmpty && query.state.data?.length === 0 ? 3000 : false),
  })
}

export function useJournal(journalId: string) {
  return useQuery({
    queryKey: journalKeys.detail(journalId),
    queryFn: ({ signal }) => getJournal(journalId, signal),
  })
}

/** The update feed, newest first, one page at a time; `data.items` holds every page loaded so far. */
export function useUpdates(journalId: string) {
  return useInfiniteQuery({
    queryKey: journalKeys.updates(journalId),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => listUpdates(journalId, pageParam, signal),
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    select: (data) => ({ items: data.pages.flatMap((page) => page.items) }),
  })
}

/** Loads the following pages one after another until `found` is true or the feed ends. */
export function useLoadUntil(
  updates: Pick<
    UseInfiniteQueryResult,
    'hasNextPage' | 'isFetchingNextPage' | 'isPending' | 'isError' | 'fetchNextPage'
  >,
  found: boolean,
) {
  const { hasNextPage, isFetchingNextPage, isPending, isError, fetchNextPage } = updates
  useEffect(() => {
    if (!found && hasNextPage && !isFetchingNextPage && !isPending && !isError) {
      void fetchNextPage()
    }
  }, [found, hasNextPage, isFetchingNextPage, isPending, isError, fetchNextPage])
}

export function usePhotos(updateId: string) {
  return useQuery({
    queryKey: journalKeys.photos(updateId),
    queryFn: ({ signal }) => listPhotos(updateId, signal),
  })
}

export function useRecordPlanting(journalId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (plantedOn: string) => recordPlanting(journalId, plantedOn),
    meta: { handledInline: true },
    onSuccess: (journal) => {
      client.setQueryData(journalKeys.detail(journalId), journal)
      return client.invalidateQueries({ queryKey: journalKeys.all })
    },
  })
}

export function useUploadPhoto(updateId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ kind, file }: { kind: PhotoKind; file: File }) =>
      uploadPhoto(updateId, kind, file),
    meta: { handledInline: true },
    onSuccess: () => client.invalidateQueries({ queryKey: journalKeys.photos(updateId) }),
  })
}
