// SPDX-License-Identifier: AGPL-3.0-only
import type { Locale } from '@/lib/i18n/types';
import type { KeysUiStrings } from './types';
import { EN_KEYS_UI } from './en';

export async function loadKeysUiStrings(locale: Locale): Promise<KeysUiStrings> {
  let loaded: KeysUiStrings;
  switch (locale) {
    case 'fa':
      loaded = (await import('./fa')).FA_KEYS_UI;
      break;
    case 'zh':
      loaded = (await import('./zh')).ZH_KEYS_UI;
      break;
    case 'es':
      loaded = (await import('./es')).ES_KEYS_UI;
      break;
    case 'ja':
      loaded = (await import('./ja')).JA_KEYS_UI;
      break;
    case 'ko':
      loaded = (await import('./ko')).KO_KEYS_UI;
      break;
    case 'de':
      loaded = (await import('./de')).DE_KEYS_UI;
      break;
    case 'fr':
      loaded = (await import('./fr')).FR_KEYS_UI;
      break;
    case 'pt':
      loaded = (await import('./pt')).PT_KEYS_UI;
      break;
    case 'ru':
      loaded = (await import('./ru')).RU_KEYS_UI;
      break;
    case 'ar':
      loaded = (await import('./ar')).AR_KEYS_UI;
      break;
    case 'tr':
      loaded = (await import('./tr')).TR_KEYS_UI;
      break;
    case 'en':
    default:
      loaded = EN_KEYS_UI;
      break;
  }
  return loaded;
}
