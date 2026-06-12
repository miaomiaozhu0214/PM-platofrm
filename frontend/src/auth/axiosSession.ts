import axios, { AxiosError } from 'axios'
import toast from 'react-hot-toast'

const LOGIN_API_PATH = '/api/auth/login'

let interceptorInstalled = false
let redirectToLogin: (() => void) | null = null

/** 在 `<BrowserRouter>` 内调用，用于 401 时 `replace` 到登录页 */
export function bindAuthRedirectToLogin(fn: () => void) {
  redirectToLogin = fn
}

function isAuthLoginRequest(url: string) {
  try {
    const path = url.split('?')[0] || ''
    return path.endsWith(LOGIN_API_PATH) || path.endsWith(`${LOGIN_API_PATH}/`)
  } catch {
    return false
  }
}

function resolveRequestUrl(config: AxiosError['config']): string {
  if (!config?.url) return ''
  if (config.url.startsWith('http')) return config.url
  const base = config.baseURL || ''
  return `${base}${config.url}`
}

/** 全局安装一次：鉴权失败时清理本地会话并跳转登录 */
export function installAxiosSessionInterceptor() {
  if (interceptorInstalled) return
  interceptorInstalled = true

  axios.interceptors.response.use(
    (res) => res,
    (err: unknown) => {
      if (!axios.isAxiosError(err)) return Promise.reject(err)

      const status = err.response?.status
      if (status !== 401) return Promise.reject(err)

      const url = resolveRequestUrl(err.config)
      if (isAuthLoginRequest(url)) {
        return Promise.reject(err)
      }

      if (typeof window !== 'undefined' && window.location.pathname.startsWith('/login')) {
        return Promise.reject(err)
      }

      const serverMsg =
        typeof err.response?.data === 'object' && err.response?.data !== null && 'error' in err.response.data
          ? String((err.response.data as { error?: string }).error || '')
          : ''

      const hadToken = Boolean(localStorage.getItem('token'))
      localStorage.removeItem('token')
      localStorage.removeItem('user')

      const message = serverMsg.trim()
        ? serverMsg
        : hadToken
          ? '登录状态已失效，请重新登录'
          : '请先登录'

      const dedupeKey = 'pm-platform-auth-401-toast'
      if (!sessionStorage.getItem(dedupeKey)) {
        sessionStorage.setItem(dedupeKey, '1')
        toast.error(message, { duration: 4500 })
        setTimeout(() => sessionStorage.removeItem(dedupeKey), 2000)
      }

      if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
        if (redirectToLogin) {
          redirectToLogin()
        } else {
          window.location.replace('/login')
        }
      }

      return Promise.reject(err)
    },
  )
}
