import { i18n } from '@/i18n'

// The label shown for a person who has no name yet, in the user's language.
export function noName() {
  return i18n.global.t('app.noName')
}
