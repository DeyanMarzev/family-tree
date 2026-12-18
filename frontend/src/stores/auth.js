import { defineStore } from 'pinia'
import { ref, computed, onMounted } from 'vue'
import { api, setTokens, clearTokens, endSession, getAccessToken } from '@/services/api'
import { photoToken, setPhotoToken } from '@/services/photoAccess'
import { i18n } from '@/i18n'

export const useAuthStore = defineStore('auth', () => {
  const currentUser = ref(null)
  const loginError = ref('')
  const loading = ref(false)

  async function login(username, password) {
    loginError.value = ''
    loading.value = true
    try {
      const data = await api.post('/auth/login', { username, password })
      setTokens(data.access_token, data.refresh_token, data.photo_token)
      const me = await api.get('/auth/me')
      currentUser.value = {
        id: me.id,
        username: me.username,
        displayName: me.display_name,
        role: me.role,
      }
      return true
    } catch (err) {
      const t = i18n.global.t
      if (err.status === 429) {
        loginError.value = err.retryAfter
          ? t('login.tooManyAttempts', { minutes: Math.ceil(err.retryAfter / 60) })
          : t('login.tooManyAttemptsLater')
      } else if (err.status === 401) {
        loginError.value = t('login.invalidCredentials')
      } else {
        loginError.value = err.message || 'Login failed'
      }
      return false
    } finally {
      loading.value = false
    }
  }

  function logout() {
    currentUser.value = null
    endSession()
  }

  async function restoreSession() {
    if (!getAccessToken()) return
    let me
    try {
      me = await api.get('/auth/me')
    } catch {
      clearTokens()
      return
    }
    // Sessions from before photo passes existed have none yet. Fetched before
    // currentUser is set, because setting it starts loading the tree. Never
    // fatal: an older server without this endpoint serves photos without one.
    if (!photoToken.value) {
      try {
        const { photo_token } = await api.get('/auth/photo-token')
        setPhotoToken(photo_token)
      } catch { /* photos may not load until the next login or token refresh */ }
    }
    currentUser.value = {
      id: me.id,
      username: me.username,
      displayName: me.display_name,
      role: me.role,
    }
  }

  // Listen for transparent session expiry (token refresh failed mid-request)
  if (typeof window !== 'undefined') {
    window.addEventListener('auth:session-expired', () => logout())
  }

  const isAdmin  = computed(() => currentUser.value?.role === 'admin')
  const isEditor = computed(() => ['editor', 'admin'].includes(currentUser.value?.role))
  const canEdit  = computed(() => isEditor.value)

  return {
    currentUser,
    loginError,
    loading,
    login,
    logout,
    restoreSession,
    isAdmin,
    isEditor,
    canEdit,
  }
})
