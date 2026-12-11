// syllablesOf, loading the reader (syllables.ts) and its table the first time it is called: a page that never gives a
// clip its text downloads neither
import type { Syllable } from './syllables'

/** the syllables of a line of Chinese (lang 'zh' or 'zh-…'; without lang, a line with Chinese characters and no kana is
 *  taken as Chinese), or null: another language, a word in Latin letters, nothing to say */
export async function syllablesOf(text: string, lang?: string): Promise<Syllable[] | null> {
  return (await import('./syllables')).syllablesOf(text, lang)
}
