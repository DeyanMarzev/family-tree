<template>
  <div class="login-screen">
    <div class="login-card">
      <h1 class="login-title">{{ $t('app.title') }}</h1>
      <h2 class="login-subtitle">{{ $t('login.title') }}</h2>

      <form @submit.prevent="handleLogin">
        <div class="login-field">
          <label for="username">{{ $t('login.username') }}</label>
          <input
            id="username"
            v-model="username"
            type="text"
            autocomplete="username"
            :placeholder="$t('login.usernamePlaceholder')"
            :disabled="auth.loading"
          />
        </div>

        <div class="login-field">
          <label for="password">{{ $t('login.password') }}</label>
          <input
            id="password"
            v-model="password"
            type="password"
            autocomplete="current-password"
            :placeholder="$t('login.passwordPlaceholder')"
            :disabled="auth.loading"
          />
        </div>

        <p v-if="auth.loginError" class="login-error">{{ auth.loginError }}</p>

        <button
          type="submit"
          class="btn btn-primary login-btn"
          :disabled="!username || !password || auth.loading"
        >
          {{ auth.loading ? $t('login.loggingIn') : $t('login.loginButton') }}
        </button>
      </form>
    </div>
  </div>
</template>

<script setup>
import { ref } from 'vue'
import { useAuthStore } from '@/stores/auth'

const auth = useAuthStore()
const username = ref('')
const password = ref('')

async function handleLogin() {
  await auth.login(username.value, password.value)
}
</script>

<style scoped>
.login-screen {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-secondary);
}

.login-card {
  background: var(--bg-primary);
  border: 1px solid var(--border);
  border-radius: 16px;
  padding: 40px;
  width: 360px;
  max-width: 90vw;
  box-shadow: var(--panel-shadow);
}

.login-title {
  font-size: 24px;
  font-weight: 700;
  color: var(--accent);
  text-align: center;
  margin-bottom: 8px;
}

.login-subtitle {
  font-size: 16px;
  font-weight: 500;
  color: var(--text-secondary);
  text-align: center;
  margin-bottom: 28px;
}

.login-field {
  margin-bottom: 16px;
}

.login-field label {
  display: block;
  font-size: 13px;
  color: var(--text-muted);
  margin-bottom: 6px;
  font-weight: 500;
}

.login-field input {
  width: 100%;
  padding: 8px 12px;
  border: 1px solid var(--input-border);
  border-radius: 8px;
  background: var(--bg-secondary);
  color: var(--text-primary);
  font-size: 14px;
  box-sizing: border-box;
}

.login-field input:focus {
  outline: none;
  border-color: var(--accent);
}

.login-error {
  color: var(--danger, #e74c3c);
  font-size: 13px;
  margin-bottom: 12px;
  text-align: center;
}

.login-btn {
  width: 100%;
  justify-content: center;
  padding: 10px;
  font-size: 15px;
  margin-top: 4px;
}

.login-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
