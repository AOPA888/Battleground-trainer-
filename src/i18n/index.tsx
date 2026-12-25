import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import enCardsRaw from '../data/en-cards.json';
import { setBobVoiceDisabledByLang } from '../utils/sfx';

export type Language = 'zh' | 'en';

interface EnCardEntry {
  n: string;
  t?: string;
  gt?: string;
  hpn?: string;
  hpt?: string;
}

const EN_CARDS = enCardsRaw as Record<string, EnCardEntry>;
const LANG_STORAGE_KEY = 'bg_trainer_lang_v1';

export function detectInitialLanguage(): Language {
  if (typeof window === 'undefined') return 'zh';
  try {
    const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
    if (saved === 'zh' || saved === 'en') return saved;
  } catch {
    // ignore storage errors
  }
  const nav = typeof navigator !== 'undefined' ? (navigator.language || '') : '';
  return /^zh/i.test(nav) ? 'zh' : 'en';
}

let currentLang: Language = 'zh';
const listeners = new Set<(lang: Language) => void>();

export function getCurrentLanguage(): Language {
  return currentLang;
}

function applyLangSideEffects(next: Language): void {
  currentLang = next;
  setBobVoiceDisabledByLang(next === 'en');
  if (typeof document !== 'undefined') {
    document.documentElement.lang = next === 'en' ? 'en' : 'zh-CN';
    document.title = next === 'en' ? 'Battlegrounds Solo Trainer' : '酒馆战棋个人训练器 · Solo Trainer';
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  }
  for (const fn of listeners) fn(next);
}

export function subscribeLanguage(fn: (lang: Language) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

interface LanguageContextValue {
  lang: Language;
  isEn: boolean;
  setLang: (lang: Language) => void;
  toggleLang: () => void;
  t: (zh: string, en: string) => string;
}

const LanguageContext = createContext<LanguageContextValue>({
  lang: 'zh',
  isEn: false,
  setLang: () => {},
  toggleLang: () => {},
  t: (zh) => zh,
});

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<Language>(() => {
    const init = detectInitialLanguage();
    currentLang = init;
    setBobVoiceDisabledByLang(init === 'en');
    return init;
  });

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
      document.title = lang === 'en' ? 'Battlegrounds Solo Trainer' : '酒馆战棋个人训练器 · Solo Trainer';
    }
    setBobVoiceDisabledByLang(lang === 'en');
  }, [lang]);

  const setLang = useCallback((next: Language) => {
    setLangState(next);
    applyLangSideEffects(next);
  }, []);

  const toggleLang = useCallback(() => {
    setLangState((prev) => {
      const next: Language = prev === 'zh' ? 'en' : 'zh';
      applyLangSideEffects(next);
      return next;
    });
  }, []);

  const value = useMemo<LanguageContextValue>(
    () => ({
      lang,
      isEn: lang === 'en',
      setLang,
      toggleLang,
      t: (zh: string, en: string) => (lang === 'en' ? en : zh),
    }),
    [lang, setLang, toggleLang],
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
};

export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext);
}

export function getEnCard(cardId: string | undefined | null): EnCardEntry | undefined {
  if (!cardId) return undefined;
  return EN_CARDS[cardId];
}

export function locCardName(cardId: string | undefined | null, zhFallback: string, lang: Language = currentLang): string {
  if (lang !== 'en' || !cardId) return zhFallback;
  const entry = EN_CARDS[cardId];
  return entry?.n || zhFallback;
}

export function locCardText(
  cardId: string | undefined | null,
  zhFallback: string,
  isGolden = false,
  lang: Language = currentLang,
): string {
  if (lang !== 'en' || !cardId) return zhFallback;
  const entry = EN_CARDS[cardId];
  if (!entry) return zhFallback;
  if (isGolden && entry.gt) return entry.gt;
  return entry.t ?? zhFallback;
}

export function locHeroName(heroId: string | undefined | null, zhFallback: string, lang: Language = currentLang): string {
  if (lang !== 'en' || !heroId) return zhFallback;
  return EN_CARDS[heroId]?.n || zhFallback;
}

export function locHeroPowerName(heroId: string | undefined | null, zhFallback: string, lang: Language = currentLang): string {
  if (lang !== 'en' || !heroId) return zhFallback;
  const e = EN_CARDS[heroId];
  return e?.hpn || e?.n || zhFallback;
}

export function locHeroPowerText(heroId: string | undefined | null, zhFallback: string, lang: Language = currentLang): string {
  if (lang !== 'en' || !heroId) return zhFallback;
  const e = EN_CARDS[heroId];
  return e?.hpt || e?.t || zhFallback;
}

export const TRIBE_LABELS_EN: Record<string, string> = {
  BEAST: 'Beast',
  DEMON: 'Demon',
  DRAGON: 'Dragon',
  ELEMENTAL: 'Elemental',
  MECHANICAL: 'Mech',
  MECH: 'Mech',
  MURLOC: 'Murloc',
  NAGA: 'Naga',
  PIRATE: 'Pirate',
  QUILBOAR: 'Quilboar',
  UNDEAD: 'Undead',
  ABERRATION: 'Aberration',
  ALL: 'All',
  NEUTRAL: 'Neutral',
};

export function locTribe(tribe: string, lang: Language = currentLang, zhMap?: Record<string, string>): string {
  if (lang === 'en') return TRIBE_LABELS_EN[tribe] ?? tribe;
  return zhMap?.[tribe] ?? tribe;
}

export const KEYWORD_LABELS_EN: Record<string, string> = {
  TAUNT: 'Taunt',
  DIVINE_SHIELD: 'Divine Shield',
  WINDFURY: 'Windfury',
  MEGA_WINDFURY: 'Mega-Windfury',
  VENOMOUS: 'Venomous',
  POISONOUS: 'Poisonous',
  REBORN: 'Reborn',
  STEALTH: 'Stealth',
  CLEAVE: 'Cleave',
  MAGNETIC: 'Magnetic',
  RESILIENT: 'Resilient',
  CANT_ATTACK: "Can't Attack",
  BATTLECRY: 'Battlecry',
  DEATHRATTLE: 'Deathrattle',
  START_OF_COMBAT: 'Start of Combat',
  END_OF_TURN: 'End of Turn',
  AVENGE: 'Avenge',
  CHOOSE_ONE: 'Choose One',
  SPELLCRAFT: 'Spellcraft',
  RALLY: 'Rally',
  SECRET: 'Secret',
};

export const KEYWORD_LABELS_ZH: Record<string, string> = {
  TAUNT: '嘲讽',
  DIVINE_SHIELD: '圣盾',
  WINDFURY: '风怒',
  MEGA_WINDFURY: '超级风怒',
  VENOMOUS: '烈毒',
  POISONOUS: '剧毒',
  REBORN: '复生',
  STEALTH: '潜行',
  CLEAVE: '顺劈',
  MAGNETIC: '磁力',
  RESILIENT: '坚韧',
  CANT_ATTACK: '无法攻击',
  BATTLECRY: '战吼',
  DEATHRATTLE: '亡语',
  START_OF_COMBAT: '战斗开始时',
  END_OF_TURN: '回合结束时',
  AVENGE: '复仇',
  CHOOSE_ONE: '抉择',
  SPELLCRAFT: '塑造法术',
  RALLY: '进击',
  SECRET: '奥秘',
};

export function locKeyword(kw: string, lang: Language = currentLang): string {
  return lang === 'en' ? (KEYWORD_LABELS_EN[kw] ?? kw) : (KEYWORD_LABELS_ZH[kw] ?? kw);
}

export function locDifficulty(diff: string, lang: Language = currentLang): string {
  if (lang === 'en') {
    if (diff === 'casual') return 'Casual';
    if (diff === 'high') return 'High-MMR';
    return 'Standard';
  }
  if (diff === 'casual') return '休闲';
  if (diff === 'high') return '高分段';
  return '标准';
}

const DARK_GIFT_EN: Record<string, { label: string; desc: string }> = {
  '时空倒转': { label: 'Time Turning', desc: 'Your End of Turn effects trigger twice.' },
  '正在孵化': { label: 'Incubating', desc: 'After 2 turns, double this minion\'s stats.' },
  '进攻献祭': { label: 'Offensive Sacrifice', desc: 'Deathrattle: Give a random friendly minion this minion\'s Attack.' },
  '防御献祭': { label: 'Defensive Sacrifice', desc: 'Deathrattle: Give a random friendly minion this minion\'s Health.' },
  '刷新眼界': { label: 'Fresh Perspective', desc: 'Deathrattle: Your next 2 Refreshes cost (0).' },
  '神秘精华': { label: 'Mystic Essence', desc: 'Deathrattle: Get a random Tavern spell.' },
  '魔像制作': { label: 'Golemancy', desc: 'Deathrattle: Summon a Golem with this minion\'s stats.' },
  '死亡之拥': { label: "Death's Embrace", desc: 'Gains stats for each Deathrattle triggered this game.' },
  '泰蕾苟萨': { label: 'Persistent', desc: 'Permanently keeps enchantments from combat.' },
  '圣盾': { label: 'Divine Shield', desc: 'Divine Shield' },
  '嘲讽': { label: 'Taunt', desc: 'Taunt' },
  '风怒': { label: 'Windfury', desc: 'Windfury' },
  '复生': { label: 'Reborn', desc: 'Reborn' },
  '烈毒': { label: 'Venomous', desc: 'Venomous' },
  '潜行': { label: 'Stealth', desc: 'Stealth' },
  '坚韧': { label: 'Resilient', desc: 'Resilient' },
};

export function locDarkGift(
  zhLabel: string,
  zhDesc: string,
  lang: Language = currentLang,
): { label: string; desc: string } {
  if (lang !== 'en') return { label: zhLabel, desc: zhDesc };
  const exact = DARK_GIFT_EN[zhLabel];
  if (exact) return exact;
  return { label: zhLabel, desc: zhDesc };
}

const EXACT_MESSAGES_EN: Record<string, string> = {
  '铸币不足': 'Not enough Gold',
  '手牌已满': 'Hand is full',
  '场面已满': 'Board is full',
  '无效目标': 'Invalid target',
  '无效选项': 'Invalid choice',
  '需要选择目标': 'Select a target',
  '当前不是招揽阶段': 'Not in Recruit phase',
  '当前不是上限模式': 'Not in Max-Cap mode',
  '请先完成当前的发现/选择': 'Finish the current Discover/choice first',
  '请先完成当前的时空扭曲阶段': 'Finish the current Timewarp first',
  '本回合已使用过英雄技能': 'Hero Power already used this turn',
  '本回合已发动过': 'Already activated this turn',
  '本回合已使用过自选初始酒馆': 'Initial custom shop already used this turn',
  '本回合已购买或刷新过，请使用「自选刷新」': 'Already bought or refreshed — use Custom Refresh',
  '已撤销上一步操作': 'Undid last action',
  '已保存当前对局进度': 'Match progress saved',
  '已清除存档': 'Saved match cleared',
  '未找到可恢复的存档': 'No saved match found',
  '该随从在公共牌池中已无剩余': 'No copies left in shared pool',
  '已达最高酒馆等级': 'Already at max Tavern Tier',
  '当前没有可购买的饰品，请选择一个': 'An affordable Trinket is available — pick one',
};

export function locEngineMessage(zhMsg: string, lang: Language = currentLang): string {
  if (lang !== 'en' || !zhMsg) return zhMsg;
  if (EXACT_MESSAGES_EN[zhMsg]) return EXACT_MESSAGES_EN[zhMsg];
  let m: RegExpMatchArray | null;
  if ((m = zhMsg.match(/^铸币不足（需要\s*(\d+)\s*枚?）$/))) return `Not enough Gold (need ${m[1]})`;
  if ((m = zhMsg.match(/^该(?:卡牌|随从)已锁定，还需花费\s*(\d+)\s*枚铸币解锁$/))) return `Locked — spend ${m[1]} more Gold to unlock`;
  if ((m = zhMsg.match(/^该(?:卡牌|随从)已锁定，(\d+)\s*回合后解锁$/))) return `Locked — unlocks in ${m[1]} turn(s)`;
  if ((m = zhMsg.match(/^第\s*(\d+)\s*回合解锁$/))) return `Unlocks on Turn ${m[1]}`;
  if ((m = zhMsg.match(/^升级至等级\s*(\d+)（消耗\s*(\d+)）/))) return `Upgraded to Tier ${m[1]} (Cost ${m[2]})`;
  if ((m = zhMsg.match(/^已导出当前残局/))) return 'Snapshot exported';
  if ((m = zhMsg.match(/^已导入残局/))) return 'Snapshot imported';
  if ((m = zhMsg.match(/^当前酒馆最多可选\s*(\d+)\s*个随从$/))) return `Max ${m[1]} minion(s) allowed in this shop`;
  if ((m = zhMsg.match(/^战斗结算出错：(.+)$/))) return `Combat error: ${m[1]}`;
  if ((m = zhMsg.match(/^开局初始化出错：(.+)$/))) return `Game init error: ${m[1]}`;
  if ((m = zhMsg.match(/^进入下回合出错：(.+)$/))) return `Next turn error: ${m[1]}`;
  return zhMsg;
}

export function matchesCardSearch(
  query: string,
  cardId: string,
  zhName: string,
  zhText = '',
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (zhName.toLowerCase().includes(q) || zhText.toLowerCase().includes(q)) return true;
  const en = EN_CARDS[cardId];
  if (en) {
    if (en.n.toLowerCase().includes(q)) return true;
    if (en.t && en.t.toLowerCase().includes(q)) return true;
    if (en.hpn && en.hpn.toLowerCase().includes(q)) return true;
    if (en.hpt && en.hpt.toLowerCase().includes(q)) return true;
  }
  return cardId.toLowerCase().includes(q);
}
