// A leading slash always refers to the site's root, including subdirectory deployments.
export function resolveEndpoint(value: string): string {
  const endpoint = value.trim()
  const invalid = new Error('请使用 HTTPS、本地 HTTP 或以 / 开头的同源节点路径')
  if (!endpoint || /[\\\s]/.test(endpoint) || endpoint.startsWith('//')) throw invalid
  if (endpoint.startsWith('/')) {
    const url = new URL(endpoint, window.location.origin)
    if (url.origin !== window.location.origin) throw invalid
    return url.toString()
  }
  if (!/^https?:\/\//i.test(endpoint)) throw invalid
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    throw invalid
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.username || url.password || (url.protocol === 'http:' && !local)) throw invalid
  return endpoint
}
