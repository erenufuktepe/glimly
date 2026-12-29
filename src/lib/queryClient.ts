import { QueryClient } from '@tanstack/react-query'

// A wall display has no one to press retry; keep the last good data and keep trying.
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 2,
      refetchOnWindowFocus: false,
      refetchIntervalInBackground: true,
      gcTime: Infinity,
    },
  },
})
