// A line's syllables, for lip sync from the text (align.ts): each one's vowel and how it starts. Chinese for now: a
// character's reading comes from a table made from Unicode CLDR's (zh-table.ts, 13 KB gzipped, loaded the first time it
// is needed); numbers and clock times are read out, punctuation makes a pause. A line with a word in Latin letters gets
// none: its mouth follows the sound alone, as does a line whose syllables do not fit its sound.

/** a: a; ə: Chinese e, en, er (open, neither round nor spread); o, u: round lips; i, e, ü: spread lips */
export type Vowel = 'a' | 'ə' | 'o' | 'u' | 'i' | 'e' | 'ü'

export interface Syllable {
  /** its vowel */
  v: Vowel
  /** the lips shut before it (b, p, m: 'lips'), or the lower lip touches the teeth (f, v: 'teeth') */
  close?: 'lips' | 'teeth'
  /** how it starts: with its vowel (also y, w), a soft consonant (m, n, l, r), or another consonant (the default) */
  onset?: 'vowel' | 'soft' | 'consonant'
  /** a pause comes before it (a comma, a full stop) */
  pause?: boolean
  /** how long it is against the others (default 1) */
  w?: number
}

const VOWELS: Vowel[] = ['a', 'ə', 'o', 'u', 'i', 'e', 'ü']
// the table's onset codes: a vowel, b p, m, f, n l r, another consonant
const ONSETS: [Syllable['onset'], Syllable['close']][] = [['vowel', undefined], ['consonant', 'lips'], ['soft', 'lips'], ['consonant', 'teeth'], ['soft', undefined], ['consonant', undefined]]
const PAUSE = /[，。！？、；：…—～~,.!?;:\n\r]/
const HAN = /\p{Script=Han}/u
const KANA = /[぀-ヿㇰ-ㇿ가-힯]/ // kana, hangul: not Chinese

type Table = { FIRST: number; TABLE: string }
let table: Promise<Table> | undefined

/** the syllables of a line of Chinese (lang 'zh' or 'zh-…'; without lang, a line with Chinese characters and no kana is
 *  taken as Chinese), or null: another language, a word in Latin letters, nothing to say. Loads the table the first time */
export async function syllablesOf(text: string, lang?: string): Promise<Syllable[] | null> {
  if (!isChinese(text, lang)) return null
  const t = await (table ??= import('./zh-table'))
  const out = zhSyllables(text, t)
  return out?.length ? out : null
}

/** lang says Chinese, or there is none and the line looks Chinese */
export function isChinese(text: string, lang?: string): boolean {
  return lang ? /^zh(-|$)/i.test(lang) : HAN.test(text) && !KANA.test(text)
}

/** syllablesOf with the table at hand; null for a line with a word in Latin letters (no reading for it yet) */
export function zhSyllables(text: string, t: Table): Syllable[] | null {
  text = text.normalize('NFKC') // full-width digits, letters and marks as the plain ones
  const out: Syllable[] = []
  let pause = true, last = ''
  const add = (s: Syllable) => { out.push(pause ? { ...s, pause: true } : s); pause = false }
  const han = (ch: string) => {
    if (ch === '儿' && ERHUA.has(last + ch)) return // 一会儿: one syllable
    last = ch
    if (ch === '〇') ch = '零'
    const k = ch.codePointAt(0)! - t.FIRST, c = k >= 0 && k < t.TABLE.length ? t.TABLE.charCodeAt(k) - 48 : -1
    // a rare character, or one without a reading: still a syllable
    add(c >= 0 && c < VOWELS.length * 6 ? syllable(VOWELS[Math.floor(c / 6)], c % 6) : { v: 'a' })
  }
  const said = (s: string) => { for (const ch of s) han(ch) }
  // clock times, numbers, Chinese characters, pauses; Latin letters give up; the rest (spaces, quotes, emoji) is passed over
  const re = /(\d{1,2}):(\d\d)(?!\d)|(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(%)?|([A-Za-z])|([\s\S])/gu
  for (let m; (m = re.exec(text));) {
    if (m[1]) said(clock(m[1], m[2]))
    else if (m[3]) {
      const n = m[3].replace(/,/g, ''), next = text[re.lastIndex] ?? '', before = text[m.index - 1] ?? ''
      if (m[5]) said('百分之')
      if (m[4]) said(`${number(n)}点${digits(m[4].slice(1))}`)
      else if (next === '年' && n.length === 4) said(digits(n)) // 2026年
      else if (n === '2' && !m[5] && before !== '第' && MEASURE.test(next)) said('两') // 2个, 2万, but 第2, 2月
      else said(number(n))
    } else if (m[6]) return null
    else if (PAUSE.test(m[7])) pause = true
    else if (HAN.test(m[7])) han(m[7])
    else last = ''
  }
  return out
}

function syllable(v: Vowel, onset: number): Syllable {
  const [o, close] = ONSETS[onset]
  const s: Syllable = { v }
  if (o !== 'consonant') s.onset = o
  if (close) s.close = close
  return s
}

// 儿 that joins the syllable before it
const ERHUA = new Set('会儿 点儿 哪儿 这儿 那儿 玩儿 块儿 孩儿 事儿 味儿 劲儿 活儿 空儿 边儿 份儿'.split(' '))
// after these a lone 2 is 两: a measure word, or a larger unit
const MEASURE = /^[个位只本次天年种件点张条句分岁遍份双杯块台部场首篇层家周秒斤米倍人名下节门辆套盒碗瓶口对小万千百亿]$/
const DIGIT = '零一二三四五六七八九'

/** digit by digit (a year, a phone number) */
function digits(s: string): string { return [...s].map((d) => DIGIT[+d]).join('') }

/** a whole number as it is read: 一万二千三百零五; with a leading 0 or very long, digit by digit */
function number(s: string): string {
  return s.length > 1 && s[0] === '0' || s.length > 8 ? digits(s) : cardinal(+s)
}

/** 10:30 as it is read: 十点三十; 2:05 两点零五 */
function clock(h: string, min: string): string {
  return (+h === 2 ? '两' : cardinal(+h)) + '点' + (min === '00' ? '' : min[0] === '0' ? '零' + DIGIT[+min[1]] : cardinal(+min))
}

function cardinal(n: number): string {
  if (n === 0) return '零'
  const four = (q: number, lead: boolean) => { // 0..9999; a leading 2 before 千 or 百 is 两
    let s = '', zero = false
    for (const [unit, size] of [['千', 1000], ['百', 100], ['十', 10], ['', 1]] as const) {
      const d = Math.floor(q / size) % 10
      if (d) { if (zero) s += '零'; s += (d === 1 && size === 10 && !s && lead ? '' : d === 2 && size >= 100 && !s && lead ? '两' : DIGIT[d]) + unit; zero = false }
      else if (s) zero = true
    }
    return s
  }
  const hi = Math.floor(n / 10000), lo = n % 10000
  if (!hi) return four(lo, true)
  return (hi === 2 ? '两' : four(hi, true)) + '万' + (lo ? (lo < 1000 ? '零' : '') + four(lo, false) : '')
}
