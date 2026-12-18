import { defineStore } from 'pinia'
import { ref, computed, onMounted } from 'vue'
import { api, setTokens, clearTokens, getAccessToken } from '@/services/api'

export const useAuthStore = defineStore('auth', () => {
  const currentUser = ref(null)
  const loginError = ref('')
  const loading = ref(false)

  async function login(username, password) {
    loginError.value = ''
    loading.value = true
    try {
      const data = await api.post('/auth/login', { username, password })
      setTokens(data.access_token, data.refresh_token)
      const me = await api.get('/auth/me')
      currentUser.value = {
        id: me.id,
        username: me.username,
        displayName: me.display_name,
        role: me.role,
      }
      return true
    } catch (err) {
      loginError.value = err.message || 'Login failed'
      return false
    } finally {
      loading.value = false
    }
  }

  function logout() {
    currentUser.value = null
    clearTokens()
  }

  async function restoreSession() {
    if (!getAccessToken()) return
    try {
      const me = await api.get('/auth/me')
      currentUser.value = {
        id: me.id,
        username: me.username,
        displayName: me.display_name,
        role: me.role,
      }
    } catch {
      clearTokens()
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
