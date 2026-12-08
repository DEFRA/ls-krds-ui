import { getTraceId } from '@defra/hapi-tracing'

import { config } from '#/config/config.js'
import { createKrdsClient } from './krds-client.js'

let client
let built = false

/**
 * The KRDS client, built from config on first use so tests can set config
 * before anything reads it. Null when KRDS_BASE_URL is not set, so local
 * development works without KRDS.
 * @returns {ReturnType<typeof createKrdsClient> | null}
 */
export function getKrdsClient() {
  if (!built) {
    const baseUrl = config.get('krds.baseUrl')
    const tracingHeader = config.get('tracing.header')

    client = baseUrl
      ? createKrdsClient({
          baseUrl,
          clientId: config.get('krds.clientId'),
          clientSecret: config.get('krds.clientSecret'),
          timeoutMs: config.get('krds.timeoutMs'),
          getHeaders: () => {
            const traceId = getTraceId()
            return traceId ? { [tracingHeader]: traceId } : {}
          }
        })
      : null
    built = true
  }

  return client
}

/** Drops the cached client, so the next call rebuilds it from config. */
export function resetKrdsClient() {
  client = null
  built = false
}
