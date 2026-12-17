// Calls to the host half's JSON routes.

const BASE = './api/dsh-projects/v1/'

export class ApiError extends Error {
  constructor(code, message, status) {
    super(message)
    this.code = code
    this.status = status
  }
}

export async function call(op, body = {}) {
  let response
  try {
    response = await fetch(BASE + op, {
      method: op === 'health' ? 'GET' : 'POST',
      headers: op === 'health' ? {} : { 'content-type': 'application/json' },
      body: op === 'health' ? undefined : JSON.stringify(body),
    })
  } catch (error) {
    throw new ApiError('network', error instanceof Error ? error.message : String(error), 0)
  }
  const result = await response.json().catch(() => undefined)
  if (result === undefined || typeof result !== 'object') {
    throw new ApiError(response.status === 404 ? 'unavailable' : 'bad-response', `HTTP ${response.status}`, response.status)
  }
  if (result.ok !== true) throw new ApiError(result.error?.code ?? 'error', result.error?.message ?? 'request failed', response.status)
  return result.value
}

export function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error)
    reader.onload = () => {
      const url = String(reader.result)
      resolve(url.slice(url.indexOf(',') + 1))
    }
    reader.readAsDataURL(file)
  })
}
