import { createI18n } from 'vue-i18n'
import bg from './bg.json'
import en from './en.json'

const i18n = createI18n({
  legacy: false,
  locale: localStorage.getItem('locale') || 'bg',
  fallbackLocale: 'en',
  messages: {
    bg,
    en,
  },
})

export default i18n
export { i18n }
