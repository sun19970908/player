// Multilingual (EN / ZH / JA / KO) semantic part classifier: maps the part names, ids, roles and groups that layered part
// packages use (English snake_case and camelCase, Japanese and Chinese layer names, numbered file names) to one role.
import type { LayerDef } from '../runtime/model'
import type { LeftRightConvention, SemanticRole, SideHint } from './types'

const EXACT_ROLE_MAP: Record<string, SemanticRole> = {
  // Background & back props
  bg: 'background', background: 'background', backdrop: 'background', sky: 'background',
  back_object: 'back_prop', prop_back: 'back_prop', weapon_back: 'back_prop',
  // Hair back & tails
  back_hair: 'back_hair', hair_back: 'back_hair', back_hair_mid: 'back_hair', back_hair_low: 'back_hair',
  hairback: 'back_hair', rear_hair: 'back_hair', hair_rear: 'back_hair', ponytail: 'back_hair',
  hair_bun: 'back_hair', back_hair_base: 'back_hair',
  twintail_l: 'twintail_l', twin_tail_l: 'twintail_l', twintail_l_low: 'twintail_l', twin_tail_l_low: 'twintail_l',
  hair_tail_l: 'twintail_l', hair_tail_left: 'twintail_l', braid_left: 'twintail_l', braid_l: 'twintail_l',
  twintail_r: 'twintail_r', twin_tail_r: 'twintail_r', twintail_r_low: 'twintail_r', twin_tail_r_low: 'twintail_r',
  hair_tail_r: 'twintail_r', hair_tail_right: 'twintail_r', braid_right: 'twintail_r', braid_r: 'twintail_r',
  tail: 'tail', whale_tail: 'tail', cat_tail: 'tail', fox_tail: 'tail', dragon_tail: 'tail',
  wing_l: 'wing_l', wing_left: 'wing_l', wingl: 'wing_l',
  wing_r: 'wing_r', wing_right: 'wing_r', wingr: 'wing_r',
  wing_back: 'back_prop', wings: 'back_prop', wings_tail: 'tail',
  hairb: 'back_hair',
  cape_back: 'cape_back', cloak_back: 'cape_back', coat_back: 'cape_back',
  // Body & clothing
  body: 'body', body_inner: 'body', body_base: 'body', torso: 'body', upper_body: 'body',
  legs: 'legs', lower_body: 'legs', socks: 'legs', shoes: 'legs', boots: 'legs', legwear: 'legs', footwear: 'legs',
  bottomwear: 'clothes', handwear: 'body',
  neck: 'neck', neck_base: 'neck',
  neck_shadow: 'neck_shadow', chin_shadow: 'neck_shadow',
  skirt: 'skirt', skirt_front: 'skirt', skirt_back: 'skirt', skirt_pleated: 'skirt',
  arm_l: 'arm_l', arm_left: 'arm_l', arml: 'arm_l', sleeve_l: 'arm_l', hand_l: 'arm_l',
  arm_r: 'arm_r', arm_right: 'arm_r', armr: 'arm_r', sleeve_r: 'arm_r', hand_r: 'arm_r',
  arms: 'body', arm: 'body',
  clothes: 'clothes', outfit: 'clothes', dress: 'clothes', coat: 'clothes', jacket: 'clothes',
  jacket_torso: 'clothes', topwear: 'clothes', clothes_front: 'clothes', clothes_back: 'clothes',
  cape_front: 'cape_front', cloak_front: 'cape_front',
  ribbon: 'ribbon', ribbon_bow: 'ribbon', bow: 'ribbon', ribbon_l: 'ribbon', ribbon_r: 'ribbon',
  strap_l: 'ribbon', strap_r: 'ribbon', neckwear: 'ribbon', necktie: 'ribbon', tie: 'ribbon',
  scarf: 'ribbon', lanyard: 'ribbon', necklace: 'ribbon', pendant: 'ribbon',
  // Ears & face
  ear_l: 'ear_l', ear_left: 'ear_l', earl: 'ear_l',
  ear_r: 'ear_r', ear_right: 'ear_r', earr: 'ear_r',
  face: 'face', face_base: 'face', face_blank: 'face', head: 'face', head_base: 'face',
  face_skin: 'face', head_skin: 'face',
  blush: 'blush', cheek_blush: 'blush', cheek: 'blush', cheeks: 'blush',
  nose: 'nose',
  // Eyes
  eyes: 'eye_both', eyes_open: 'eye_both', eye: 'eye_both',
  eye_l: 'eye_l', eye_left: 'eye_l', eye_open_l: 'eye_l',
  eye_r: 'eye_r', eye_right: 'eye_r', eye_open_r: 'eye_r',
  eye_l_sclera: 'eye_l_sclera', sclera_l: 'eye_l_sclera', sclera_left: 'eye_l_sclera',
  eye_white_l: 'eye_l_sclera', eyewhite_l: 'eye_l_sclera',
  eye_r_sclera: 'eye_r_sclera', sclera_r: 'eye_r_sclera', sclera_right: 'eye_r_sclera',
  eye_white_r: 'eye_r_sclera', eyewhite_r: 'eye_r_sclera',
  eye_l_iris: 'eye_l_iris', eye_l_pupil: 'eye_l_iris', iris_l: 'eye_l_iris', iris_left: 'eye_l_iris', pupil_l: 'eye_l_iris',
  eye_r_iris: 'eye_r_iris', eye_r_pupil: 'eye_r_iris', iris_r: 'eye_r_iris', iris_right: 'eye_r_iris', pupil_r: 'eye_r_iris',
  eye_l_highlight: 'eye_l_shine', eye_l_highlight_main: 'eye_l_shine', eye_l_highlight_sub: 'eye_l_shine',
  eye_l_shine: 'eye_l_shine', shine_l: 'eye_l_shine', highlight_l: 'eye_l_shine',
  eye_r_highlight: 'eye_r_shine', eye_r_highlight_main: 'eye_r_shine', eye_r_highlight_sub: 'eye_r_shine',
  eye_r_shine: 'eye_r_shine', shine_r: 'eye_r_shine', highlight_r: 'eye_r_shine',
  eye_l_lashes: 'eye_l_lashes', eye_l_lashes_upper: 'eye_l_lashes', eye_l_lashes_lower: 'eye_l_lashes',
  lash_upper_l: 'eye_l_lashes', lash_lower_l: 'eye_l_lashes', eyelash_l: 'eye_l_lashes', eye_frame_left: 'eye_l_lashes',
  eye_r_lashes: 'eye_r_lashes', eye_r_lashes_upper: 'eye_r_lashes', eye_r_lashes_lower: 'eye_r_lashes',
  lash_upper_r: 'eye_r_lashes', lash_lower_r: 'eye_r_lashes', eyelash_r: 'eye_r_lashes', eye_frame_right: 'eye_r_lashes',
  eye_l_crease: 'eye_l_crease', eyelid_l: 'eye_l_crease',
  eye_r_crease: 'eye_r_crease', eyelid_r: 'eye_r_crease',
  eye_closed: 'eye_closed_both', eyes_closed: 'eye_closed_both', eyes_happy: 'eye_closed_both',
  eye_l_closed: 'eye_l_closed', eye_closed_l: 'eye_l_closed', lid_l: 'eye_l_closed',
  eye_r_closed: 'eye_r_closed', eye_closed_r: 'eye_r_closed', lid_r: 'eye_r_closed',
  eye_l_smile: 'eye_l_smile', eye_smile_l: 'eye_l_smile', eye_l_happy: 'eye_l_smile',
  eye_r_smile: 'eye_r_smile', eye_smile_r: 'eye_r_smile', eye_r_happy: 'eye_r_smile',
  eye_l_starry: 'eye_l_starry', eye_starry_l: 'eye_l_starry',
  eye_r_starry: 'eye_r_starry', eye_starry_r: 'eye_r_starry',
  // Brows
  brows: 'brows', eyebrows: 'brows', eyebrow: 'brows', brow: 'brows',
  brow_l: 'brow_l', brow_left: 'brow_l', eyebrow_l: 'brow_l', left_brow: 'brow_l',
  brow_r: 'brow_r', brow_right: 'brow_r', eyebrow_r: 'brow_r', right_brow: 'brow_r',
  // Mouth
  mouth: 'mouth_closed', mouth_closed: 'mouth_closed', mouth_close: 'mouth_closed', mouth_neutral: 'mouth_closed',
  mouth_half: 'mouth_half', mouth_e: 'mouth_half',
  mouth_open: 'mouth_open', mouth_a: 'mouth_open', mouth_ah: 'mouth_open',
  mouth_o: 'mouth_round', mouth_u: 'mouth_round', mouth_round: 'mouth_round',
  mouth_i: 'mouth_wide', mouth_wide: 'mouth_wide', mouth_ee: 'mouth_wide',
  mouth_smile: 'mouth_smile', mouth_happy: 'mouth_smile',
  mouth_pout: 'mouth_pout',
  mouth_cavity: 'mouth_cavity', mouth_inside: 'mouth_cavity', mouth_interior: 'mouth_cavity',
  mouth_tongue: 'mouth_tongue', tongue: 'mouth_tongue',
  mouth_teeth: 'mouth_teeth', teeth: 'mouth_teeth',
  mouth_lip: 'mouth_lip', mouth_lip_open: 'mouth_lip', mouth_upper_lip: 'mouth_lip', mouth_lower_lip: 'mouth_lip',
  // Glasses & hair front & headwear
  glasses: 'glasses', glasses_frame: 'glasses', glasses_lens: 'glasses', glasses_chain: 'glasses', eyewear: 'glasses',
  side_hair_l: 'side_hair_l', hair_side_l: 'side_hair_l', sidelock_l: 'side_hair_l', side_lock_l: 'side_hair_l',
  side_hair_r: 'side_hair_r', hair_side_r: 'side_hair_r', sidelock_r: 'side_hair_r', side_lock_r: 'side_hair_r',
  front_hair: 'front_hair', hair_front: 'front_hair', hair_bangs: 'front_hair', bangs: 'front_hair',
  hairfront: 'front_hair', hair: 'front_hair', bangs_center: 'front_hair', bangs_l: 'front_hair', bangs_r: 'front_hair',
  hairf: 'front_hair',
  ahoge: 'ahoge',
  headwear: 'headwear', hat: 'headwear', hood: 'headwear', crown: 'headwear', headband: 'headwear',
  hairpin: 'headwear', hair_pin: 'headwear', hair_acc: 'headwear', hairacc: 'headwear',
  accessory: 'accessory', acc: 'accessory', earring_l: 'accessory', earring_r: 'accessory', earwear: 'accessory',
  front_object: 'front_prop', objects: 'front_prop',
  expression: 'expression_overlay',
}

/** Detect side ('L' | 'R') from English / Japanese / Chinese / Korean tokens. */
export function detectSideHint(text: string): SideHint | undefined {
  const s = text.toLowerCase()
  const hasL = /(?:^|[_.\-\s(])(l|left)(?:$|[_.\-\s)\d])/.test(s) || /(?:左|왼)/.test(text) || /(?:[^\x00-\x7f]|\d)L(?:$|[^a-zA-Z])/.test(text)
  const hasR = /(?:^|[_.\-\s(])(r|right)(?:$|[_.\-\s)\d])/.test(s) || /(?:右|오른)/.test(text) || /(?:[^\x00-\x7f]|\d)R(?:$|[^a-zA-Z])/.test(text)
  if (hasL && !hasR) return 'L'
  if (hasR && !hasL) return 'R'
  // Suffix check like eyeL, eye_L_sclera, wingL, twintailL
  if (/(?:eye|brow|iris|pupil|lash|lid|sclera|shine|highlight|arm|ear|wing|tail|hair|lock|cheek|strap|ribbon|sleeve|hand|leg|shoe|boot|braid|bang)l(?:$|[^a-z])/.test(s)) return 'L'
  if (/(?:eye|brow|iris|pupil|lash|lid|sclera|shine|highlight|arm|ear|wing|tail|hair|lock|cheek|strap|ribbon|sleeve|hand|leg|shoe|boot|braid|bang)r(?:$|[^a-z])/.test(s)) return 'R'
  return undefined
}

/** Flip L<->R in a semantic role when translating character-left to image-left (or vice versa). */
export function flipRoleSide(role: SemanticRole): SemanticRole {
  const pairs: [SemanticRole, SemanticRole][] = [
    ['twintail_l', 'twintail_r'],
    ['wing_l', 'wing_r'],
    ['arm_l', 'arm_r'],
    ['ear_l', 'ear_r'],
    ['eye_l', 'eye_r'],
    ['eye_l_sclera', 'eye_r_sclera'],
    ['eye_l_iris', 'eye_r_iris'],
    ['eye_l_shine', 'eye_r_shine'],
    ['eye_l_lashes', 'eye_r_lashes'],
    ['eye_l_crease', 'eye_r_crease'],
    ['eye_l_closed', 'eye_r_closed'],
    ['eye_l_smile', 'eye_r_smile'],
    ['eye_l_starry', 'eye_r_starry'],
    ['brow_l', 'brow_r'],
    ['side_hair_l', 'side_hair_r'],
  ]
  for (const [a, b] of pairs) {
    if (role === a) return b
    if (role === b) return a
  }
  return role
}

/** Classify a layer's semantic role from its explicit role, id, name, filename, and group across EN/ZH/JA/KO. */
export function classifySemanticRole(
  id: string,
  name = '',
  explicitRole = '',
  sourceGroup = '',
  convention: LeftRightConvention = 'image',
): SemanticRole {
  const rawKeys = [explicitRole, id, name]
    .map((v) => v.trim())
    .filter(Boolean)

  for (const raw of rawKeys) {
    // Strip leading numeric ordering prefixes like "01_", "003a_", "04-"
    const stripped = raw
      .replace(/\.(?:png|webp|jpe?g)$/i, '')
      .replace(/^\d+[a-z]?[_\-\s.]+/i, '')
      .replace(/^part[_\-\s]+/i, '')
      .toLowerCase()
      .replace(/[\s-]+/g, '_')
    const exact = EXACT_ROLE_MAP[stripped]
    if (exact) return convention === 'character' ? flipRoleSide(exact) : exact
  }

  const combined = `${explicitRole} ${id} ${name}`.trim()
  const lower = combined.toLowerCase()
  const side = detectSideHint(combined)
  const pickLR = (l: SemanticRole, r: SemanticRole, fallback: SemanticRole): SemanticRole => {
    const out = side === 'L' ? l : side === 'R' ? r : fallback
    return convention === 'character' ? flipRoleSide(out) : out
  }

  // 1. Background / reference / master sheets (usually skipped unless requested)
  if (/(?:^|_)bg(?:$|_)|background|backdrop|背景|キャンバス/.test(lower)) return 'background'

  // 2. Eyes (check specific sub-layers before generic eye/iris!)
  const isEye = /eye|sclera|iris|irides|pupil|lash|lid|まぶた|白目|瞳|目|まつ毛|睫毛|眼|눈|속눈썹|동공/.test(lower)
  if (isEye) {
    if (/starry|star|星星|星目|星/.test(lower)) return pickLR('eye_l_starry', 'eye_r_starry', 'eye_l_starry')
    if (/smile|happy|笑|にこ|笑顔/.test(lower)) return pickLR('eye_l_smile', 'eye_r_smile', 'eye_l_smile')
    if (/closed|close|shut|sleep|blink|閉|闭|감은/.test(lower)) return pickLR('eye_l_closed', 'eye_r_closed', 'eye_closed_both')
    if (/highlight|shine|sparkle|catchlight|glint|高光|ハイライト|光/.test(lower)) return pickLR('eye_l_shine', 'eye_r_shine', 'eye_l_shine')
    if (/sclera|white|mask|白目|眼白|白眼|흰자/.test(lower)) return pickLR('eye_l_sclera', 'eye_r_sclera', 'eye_l_sclera')
    if (/crease|fold|double_lid|上まぶた|まぶた肌|二重|双眼皮|眼皮/.test(lower)) return pickLR('eye_l_crease', 'eye_r_crease', 'eye_l_crease')
    if (/lash|frame|line|lid|まつ毛|睫毛|眼眶|眼线|속눈썹/.test(lower)) return pickLR('eye_l_lashes', 'eye_r_lashes', 'eye_l_lashes')
    if (/iris|irides|pupil|虹膜|瞳|동공/.test(lower)) return pickLR('eye_l_iris', 'eye_r_iris', 'eye_l_iris')
    return pickLR('eye_l', 'eye_r', 'eye_both')
  }

  // 3. Eyebrows
  if (/brow|眉|눈썹/.test(lower)) return pickLR('brow_l', 'brow_r', 'brows')

  // 4. Mouth & lips
  if (/mouth|lip|tongue|teeth|oral|口|嘴|唇|舌|歯|牙|입/.test(lower)) {
    if (/tongue|舌/.test(lower)) return 'mouth_tongue'
    if (/teeth|tooth|歯|牙/.test(lower)) return 'mouth_teeth'
    if (/cavity|inside|interior|口腔|口内|口中/.test(lower)) return 'mouth_cavity'
    if (/pout|鼓|嘟/.test(lower)) return 'mouth_pout'
    if (/smile|happy|grin|笑/.test(lower)) return 'mouth_smile'
    if (/round|(?:^|_)o(?:$|_)|(?:^|_)u(?:$|_)|圆口/.test(lower)) return 'mouth_round'
    if (/wide|(?:^|_)i(?:$|_)|ee|龇/.test(lower)) return 'mouth_wide'
    if (/half|(?:^|_)e(?:$|_)|半/.test(lower)) return 'mouth_half'
    if (/open|(?:^|_)a(?:$|_)|ah|開|张|張/.test(lower) && !/lip|唇/.test(lower)) return 'mouth_open'
    if (/lip|唇/.test(lower)) return 'mouth_lip'
    if (/closed|close|shut|閉|闭/.test(lower)) return 'mouth_closed'
    return 'mouth_closed'
  }

  // 5. Glasses / Eyewear
  if (/glass|eyewear|spectacle|monocle|眼鏡|メガネ|眼镜|안경/.test(lower)) return 'glasses'

  // 6. Blush & Nose & Face
  if (/blush|cheek|頬紅|頬赤|赤み|腮红|红晕|볼터치/.test(lower)) return 'blush'
  if (/nose|鼻|코/.test(lower)) return 'nose'
  if (/head_base|face|顔|脸|臉|輪郭|轮廓|얼굴/.test(lower) && !/hair|髪|发|髮/.test(lower)) return 'face'

  // 7. Hair (order matters: ahoge -> twintail/braid -> back -> side -> front/bangs)
  if (/ahoge|アホ毛|呆毛/.test(lower)) return 'ahoge'
  if (/twin.?tail|braid|pigtail|双马尾|雙馬尾|ツインテ|辮|辫/.test(lower)) return pickLR('twintail_l', 'twintail_r', 'back_hair')
  if (/back.?hair|hair.?back|rear.?hair|ponytail|hair.?bun|後ろ髪|後髪|後頭部|后发|後髮|马尾|馬尾|뒷머리/.test(lower)) return 'back_hair'
  if (/side.?hair|hair.?side|side.?lock|横髪|鬓|鬢|侧发|側髮|옆머리/.test(lower)) return pickLR('side_hair_l', 'side_hair_r', 'front_hair')
  if (/front.?hair|hair.?front|bang|fringe|前髪|前发|前髮|刘海|瀏海|앞머리|頭頂|发冠|crown_hair/.test(lower)) return 'front_hair'
  if (/hair|髪|发|髮|머리/.test(lower)) {
    if (/acc|pin|clip|ribbon|ornament|飾|饰/.test(lower)) return 'headwear'
    return sourceGroup === 'hair_back' ? 'back_hair' : 'front_hair'
  }

  // 8. Ears / Wings / Tail
  if (/ear|耳|귀/.test(lower) && !/wear|ring|飾|饰/.test(lower)) return pickLR('ear_l', 'ear_r', 'ear_l')
  if (/ear.?wear|ear.?ring|耳飾|耳饰|耳环|耳環|귀걸이/.test(lower)) return 'accessory'
  if (/wing|羽|翼|翅/.test(lower)) return sourceGroup === 'head' ? 'headwear' : pickLR('wing_l', 'wing_r', 'back_prop')
  if (/tail|尻尾|尾/.test(lower)) return 'tail'

  // 9. Headwear & Accessories
  if (/hat|hood|crown|headwear|headdress|headband|beret|hairpin|hairclip|helmet|ピン留め|髪飾|发卡|頭飾|头饰|帽子|发饰|髮飾|王冠|花/.test(lower)) return 'headwear'
  if (/ribbon|bow|strap|tie|collar|scarf|necklace|pendant|charm|tassel|lanyard|領結|领结|飘带|飄帶|丝带|絲帶|领饰|領飾|链|鏈/.test(lower)) return 'ribbon'

  // 10. Body parts & clothes
  if (/neck.?shadow|chin.?shadow|颈影|頸影|首影/.test(lower)) return 'neck_shadow'
  if (/neck|首|颈|頸|목/.test(lower)) return 'neck'
  if (/skirt|スカート|裙|치마/.test(lower)) return 'skirt'
  if (/arm|sleeve|hand|wrist|腕|袖|手|팔/.test(lower)) return pickLR('arm_l', 'arm_r', 'body')
  if (/leg|foot|feet|shoe|boot|sock|thigh|下装|下裝|脚|腳|腿|靴/.test(lower)) return 'legs'
  if (/cape|cloak|veil|披風|披风|斗篷/.test(lower)) return /back|後|后/.test(lower) ? 'cape_back' : 'cape_front'
  if (/coat|jacket|dress|shirt|topwear|bodice|clothes|outfit|vest|apron|上衣|外套|衣|服/.test(lower)) return 'clothes'
  if (/body|torso|chest|bust|躯干|軀幹|身体|身體|胴|몸/.test(lower)) return 'body'

  if (/shadow|影/.test(lower)) return 'accessory'
  if (sourceGroup === 'hair') return 'front_hair'
  if (sourceGroup === 'body') return 'body'
  if (sourceGroup === 'head' || sourceGroup === 'face') return 'accessory'
  return 'unknown'
}

/** Default back-to-front Z order when a source package lacks explicit z-indices (e.g., loose PNG folder). */
export const DEFAULT_Z_ORDER: Record<SemanticRole, number> = {
  background: 0,
  back_prop: 5,
  cape_back: 8,
  wing_l: 10,
  wing_r: 11,
  tail: 12,
  back_hair: 15,
  twintail_l: 18,
  twintail_r: 19,
  legs: 22,
  body: 25,
  neck: 27,
  neck_shadow: 29,
  arm_l: 31,
  arm_r: 32,
  skirt: 34,
  clothes: 36,
  cape_front: 38,
  ribbon: 40,
  ear_l: 43,
  ear_r: 44,
  face: 48,
  blush: 50,
  nose: 52,
  eye_l_closed: 54,
  eye_r_closed: 55,
  eye_closed_both: 55,
  eye_both: 58,
  eye_l: 58,
  eye_r: 59,
  eye_l_sclera: 58,
  eye_r_sclera: 59,
  eye_l_iris: 61,
  eye_r_iris: 62,
  eye_l_shine: 64,
  eye_r_shine: 65,
  eye_l_lashes: 67,
  eye_r_lashes: 68,
  eye_l_crease: 69,
  eye_r_crease: 70,
  eye_l_smile: 71,
  eye_r_smile: 72,
  eye_l_starry: 73,
  eye_r_starry: 74,
  mouth_cavity: 75,
  mouth_tongue: 76,
  mouth_teeth: 77,
  mouth_closed: 78,
  mouth_half: 78,
  mouth_open: 78,
  mouth_round: 78,
  mouth_wide: 78,
  mouth_smile: 79,
  mouth_pout: 79,
  mouth_lip: 80,
  expression_overlay: 82,
  side_hair_l: 85,
  side_hair_r: 86,
  front_hair: 90,
  ahoge: 92,
  brow_l: 94,
  brow_r: 95,
  brows: 95,
  glasses: 97,
  headwear: 99,
  accessory: 100,
  front_prop: 102,
  unknown: 50,
}

/** Map semantic role to LivLiv `LayerDef.group` and default parallax `depth`. */
export function groupAndDepthFor(role: SemanticRole, sourceGroup?: string): { group: LayerDef['group']; depth: number } {
  switch (role) {
    case 'back_hair':
      return { group: 'hair_back', depth: -0.35 }
    case 'twintail_l':
    case 'twintail_r':
      return { group: 'hair_back', depth: -0.25 }
    case 'side_hair_l':
    case 'side_hair_r':
      return { group: 'hair_side', depth: 0.25 }
    case 'front_hair':
    case 'ahoge':
      return { group: 'hair_front', depth: 0.35 }
    case 'background':
    case 'back_prop':
    case 'cape_back':
    case 'wing_l':
    case 'wing_r':
    case 'tail':
    case 'body':
    case 'legs':
    case 'neck':
    case 'neck_shadow':
    case 'skirt':
    case 'arm_l':
    case 'arm_r':
    case 'clothes':
    case 'cape_front':
    case 'ribbon':
    case 'front_prop':
      return { group: 'body', depth: 0 }
    case 'ear_l':
    case 'ear_r':
      return { group: 'head', depth: -0.05 }
    case 'face':
      return { group: 'head', depth: 0 }
    case 'blush':
    case 'nose':
      return { group: 'head', depth: 0.08 }
    case 'eye_both':
    case 'eye_l':
    case 'eye_r':
    case 'eye_l_sclera':
    case 'eye_r_sclera':
    case 'eye_l_iris':
    case 'eye_r_iris':
    case 'eye_l_shine':
    case 'eye_r_shine':
    case 'eye_l_lashes':
    case 'eye_r_lashes':
    case 'eye_l_crease':
    case 'eye_r_crease':
    case 'eye_closed_both':
    case 'eye_l_closed':
    case 'eye_r_closed':
    case 'eye_l_smile':
    case 'eye_r_smile':
    case 'eye_l_starry':
    case 'eye_r_starry':
      return { group: 'head', depth: 0.12 }
    case 'mouth_closed':
    case 'mouth_half':
    case 'mouth_open':
    case 'mouth_round':
    case 'mouth_wide':
    case 'mouth_smile':
    case 'mouth_pout':
    case 'mouth_cavity':
    case 'mouth_tongue':
    case 'mouth_teeth':
    case 'mouth_lip':
      return { group: 'head', depth: 0.14 }
    case 'brows':
    case 'brow_l':
    case 'brow_r':
      return { group: 'head', depth: 0.16 }
    case 'glasses':
      return { group: 'head', depth: 0.3 }
    case 'headwear':
      return { group: 'head', depth: 0.25 }
    case 'expression_overlay':
      return { group: 'head', depth: 0.1 }
    case 'accessory':
    case 'unknown':
    default: {
      const g = (sourceGroup || '').toLowerCase()
      if (g === 'hair' || g === 'hair_front') return { group: 'hair_front', depth: 0.2 }
      if (g === 'hair_back') return { group: 'hair_back', depth: -0.25 }
      if (g === 'hair_side') return { group: 'hair_side', depth: 0.2 }
      if (g === 'head' || g === 'face') return { group: 'head', depth: 0.12 }
      return { group: 'body', depth: 0 }
    }
  }
}

export function isSwingingRole(role: SemanticRole): boolean {
  return (
    role === 'twintail_l' ||
    role === 'twintail_r' ||
    role === 'ribbon' ||
    role === 'tail' ||
    role === 'ahoge' ||
    role === 'wing_l' ||
    role === 'wing_r'
  )
}

export function isEyeRole(role: SemanticRole): boolean {
  return role.startsWith('eye_')
}

export function isMouthRole(role: SemanticRole): boolean {
  return role.startsWith('mouth_')
}

export function isHeadAttachedRole(role: SemanticRole, sourceGroup?: string): boolean {
  const { group } = groupAndDepthFor(role, sourceGroup)
  return group !== 'body'
}
