import axios from 'axios'

function formatValidationDetail(detail: unknown): string {
  if (typeof detail === 'string') return detail

  if (Array.isArray(detail)) {
    return detail
      .map((item) => {
        if (typeof item === 'string') return item

        if (typeof item === 'object' && item !== null) {
          const entry = item as Record<string, unknown>
          const location = Array.isArray(entry.loc)
            ? entry.loc.filter((part) => part !== 'body').join(' → ')
            : ''

          const message =
            typeof entry.msg === 'string'
              ? entry.msg
              : 'Invalid value'

          return location ? `${location}: ${message}` : message
        }

        return 'Invalid input'
      })
      .join('. ')
  }

  if (typeof detail === 'object' && detail !== null) {
    return JSON.stringify(detail)
  }

  return 'An unexpected error occurred.'
}

export function getApiErrorMessage(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const detail = error.response?.data?.detail

    if (detail !== undefined) {
      return formatValidationDetail(detail)
    }

    if (error.code === 'ERR_NETWORK') {
      return 'Unable to connect to the server. Check that the backend is running.'
    }

    if (error.response?.status === 401) {
      return 'Your session has expired. Please sign in again.'
    }

    if (error.response?.status === 403) {
      return 'You do not have permission to perform this action.'
    }

    if (error.response?.status === 404) {
      return 'The requested resource was not found.'
    }

    if (error.response?.status === 409) {
      return 'This operation conflicts with the current data.'
    }

    if (error.response && error.response.status >= 500) {
      return 'The server encountered an error. Please try again later.'
    }
  }

  if (error instanceof Error) return error.message

  return 'An unexpected error occurred.'
}
