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
  '坚韧刚毅': { label: 'Fortitude', desc: '+4/+4.' },
  '鹰身人之爪': { label: "Harpy's Talons", desc: 'Divine Shield, Windfury.' },
  '死亡之口': { label: 'Jaws of Death', desc: 'Start of Combat: Trigger this minion\'s Deathrattle.' },
  '同类亲和': { label: 'Affinity', desc: 'Every 2 turns, at end of turn, get a random minion of this type.' },
  '锋锐之剑': { label: 'Sharpened Sword', desc: 'Whenever you play a card, gain +2 Attack.' },
  '坚实之盾': { label: 'Toughened Shield', desc: 'Whenever you play a card, gain +2 Health.' },
  '稳健成长': { label: 'Steady Growth', desc: 'At the end of your turn, gain stats (+2/+2 up to +4/+4).' },
  '时光倒转': { label: 'Time Turning', desc: 'Your End of Turn effects also trigger at Start of Turn.' },
  '时空倒转': { label: 'Time Turning', desc: 'Your End of Turn effects also trigger at Start of Turn.' },
  '隐秘鬼祟': { label: 'Furtiveness', desc: 'Stealth.' },
  '鲜血连结': { label: 'Consanguinity', desc: 'Rally: Get 2 Blood Gems.' },
  '刷新眼界': { label: 'Fresh Perspective', desc: 'Deathrattle: Your next 2 Refreshes cost (0).' },
  '不断复制': { label: 'Replication', desc: 'Every 2 turns, at end of turn, get a plain copy of this.' },
  '战争之痕': { label: 'Battle Scars', desc: 'Has stats for each Battlecry you triggered this game.' },
  '死亡之拥': { label: "Death's Embrace", desc: 'Has stats for each Deathrattle you triggered this game.' },
  '法术虹吸': { label: 'Spell Siphon', desc: 'Has stats for each Tavern spell you cast this game.' },
  '镀金随从': { label: 'Gilding', desc: 'Golden, but gives no Triple Reward.' },
  '双重幻象': { label: 'Double Vision', desc: 'Get an extra copy of this minion.' },
  '托雷斯的祝福': { label: "Toreth's Blessing", desc: 'Divine Shield absorbs 2 extra hits.' },
  '融合怪': { label: 'Amalgamation', desc: 'Has all minion types.' },
  '磁性极化': { label: 'Polarization', desc: 'End of Turn: Magnetize a random Mech to this.' },
  '秘法精华': { label: 'Mystic Essence', desc: 'Deathrattle: Get a random Tavern spell.' },
  '神秘精华': { label: 'Mystic Essence', desc: 'Deathrattle: Get a random Tavern spell.' },
  '泰蕾苟萨的祝福': { label: "Tarecgosa's Blessing", desc: 'Permanently keeps enchantments from combat.' },
  '泰蕾苟萨': { label: "Tarecgosa's Blessing", desc: 'Permanently keeps enchantments from combat.' },
  '敏捷灵动': { label: 'Dexterity', desc: 'Whenever you play a card, gain +2/+2 (or +4/+4 from Turn 8).' },
  '正在孵化': { label: 'Incubating', desc: '+2/+2. After 2 turns, double this minion\'s stats.' },
  '吼声回荡': { label: 'Echoing Voice', desc: 'End of Turn: Trigger this minion\'s Battlecry.' },
  '进攻献祭': { label: 'Offensive Sacrifice', desc: 'Deathrattle: Give another friendly minion this minion\'s Attack.' },
  '防御献祭': { label: 'Defensive Sacrifice', desc: 'Deathrattle: Give another friendly minion this minion\'s Health.' },
  '超凡脱俗': { label: 'Transcendence', desc: 'Start of Combat: Triple this minion\'s stats.' },
  '倾心于左': { label: 'Admiration', desc: 'Start of Combat: Gain the stats of the minion to the left.' },
  '暴烈毒性': { label: 'Toxicity', desc: 'Venomous.' },
  '魅力感召': { label: 'Charisma', desc: 'Rally: Get a random minion of your most common type.' },
  '顽强抗性': { label: 'Resistance', desc: 'Start of Combat: Double this minion\'s Health.' },
  '敌意难息': { label: 'Hostility', desc: 'Start of Combat: Double this minion\'s Attack.' },
  '魔像秘术': { label: 'Golemancy', desc: 'Deathrattle: Summon a Golem with this minion\'s stats.' },
  '魔像制作': { label: 'Golemancy', desc: 'Deathrattle: Summon a Golem with this minion\'s stats.' },
  '回荡恐怖': { label: 'Persisting Horror', desc: 'Reborn with full stats and bonus keywords.' },
  '泰坦之力': { label: 'Titanic Strength', desc: '+1000 Attack.' },
  '无懈可击': { label: 'Invulnerability', desc: 'Immune while attacking.' },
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

export function locQuestSublabel(sublabel: string, lang: Language = currentLang): string {
  if (lang !== 'en' || !sublabel) return sublabel;
  let m: RegExpMatchArray | null;
  if ((m = sublabel.match(/花掉\s*(\d+)\s*枚铸币/))) return `Quest: Spend ${m[1]} Gold`;
  if ((m = sublabel.match(/购买\s*(\d+)\s*个随从/))) return `Quest: Buy ${m[1]} minions`;
  if ((m = sublabel.match(/酒馆刷新\s*(\d+)\s*次/))) return `Quest: Refresh ${m[1]} times`;
  if ((m = sublabel.match(/出售\s*(\d+)\s*个随从/))) return `Quest: Sell ${m[1]} minions`;
  if ((m = sublabel.match(/施放\s*(\d+)\s*个法术/))) return `Quest: Cast ${m[1]} spells`;
  if ((m = sublabel.match(/(\d+)\s*个友方随从死亡/))) return `Quest: Have ${m[1]} friendly minions die`;
  if ((m = sublabel.match(/友方随从攻击\s*(\d+)\s*次/))) return `Quest: Have friendly minions attack ${m[1]} times`;
  if ((m = sublabel.match(/使用\s*(\d+)\s*张随从牌/))) return `Quest: Play ${m[1]} minions`;
  if (sublabel === '小型饰品') return 'Lesser Trinket';
  if (sublabel === '大型饰品') return 'Greater Trinket';
  return sublabel;
}

export function locChoiceTitle(title: string, lang: Language = currentLang): string {
  if (lang !== 'en' || !title) return title;
  if (/^悬案疑云/.test(title)) return 'Whodunit: Choose a Quest & Reward';
  if (/吉恩·格雷迈恩（1\/2）/.test(title)) return 'Genn Greymane (1/2): Discover your first Hero Power';
  if (/吉恩·格雷迈恩（2\/2）/.test(title)) return 'Genn Greymane (2/2): Discover your second Hero Power';
  if (/^芬利爵士/.test(title)) return 'Sir Finley: Discover a new Hero Power';
  if (/^阮大师/.test(title)) return 'Master Nguyen: Choose a Hero Power for this turn';
  if (/^身份揭晓/.test(title)) return 'Identity Uncovered: Discover a new Hero Power';
  if (/^重新训练/.test(title)) return 'Retraining: Discover a new Hero Power';
  if (/^复苏之光/.test(title)) return 'Revitalizing Light: Discover a second Hero Power';
  if (/小型饰品/.test(title)) return 'Choose a Lesser Trinket';
  if (/大型饰品/.test(title)) return 'Choose a Greater Trinket';
  if (/^布鲁坎/.test(title)) return "Bru'kan: Choose an Element";
  if (/^狂风之翼/.test(title)) return 'Galewing: Choose a Flightpath';
  if (/^风暴之王托里姆/.test(title)) return 'Thorim: Choose a Tier 7 Champion';
  if (/暗月奖品/.test(title)) {
    const tm = title.match(/等级\s*(\d)/);
    return tm ? `Discover a Tier ${tm[1]} Darkmoon Prize` : 'Discover a Darkmoon Prize';
  }
  let m: RegExpMatchArray | null;
  if ((m = title.match(/三连奖励.*等级\s*(\d)/))) return `Triple Reward: Discover a Tier ${m[1]} minion`;
  if ((m = title.match(/黑暗之赐/))) return 'Discover a minion with a Dark Gift';
  if ((m = title.match(/发现一个等级\s*(\d).*随从/))) return `Discover a Tier ${m[1]} minion`;
  if ((m = title.match(/发现一张等级\s*(\d).*酒馆法术/))) return `Discover a Tier ${m[1]} Tavern spell`;
  if (/酒馆法术/.test(title)) return 'Discover a Tavern spell';
  if (/^时空扭曲泽鲁斯.*金色/.test(title)) return 'Timewarped Zerus: Choose a Golden minion to transform into (keeps stats)';
  if (/^时空扭曲泽鲁斯/.test(title)) return 'Timewarped Zerus: Choose a minion to transform into (keeps stats)';
  if (/选择|抉择/.test(title)) return 'Choose One';
  if (/弃掉/.test(title)) return 'Choose a card in hand to discard';
  if (/发现/.test(title)) return 'Discover';
  return title;
}

export function locCombatEvent(textZh: string, lang: Language = currentLang): string {
  if (lang !== 'en' || !textZh) return textZh;
  if (textZh === '战斗进行中...') return 'Combat in progress...';
  if (/平局/.test(textZh)) return 'Combat ended in a Tie!';
  if (/^同时强化：(.+)（×(\d+)）$/.test(textZh)) {
    const m = textZh.match(/^同时强化：(.+)（×(\d+)）$/)!;
    return `Simultaneous Buffs: ${m[1]} (×${m[2]})`;
  }
  if (/^同时强化生效（×(\d+)）$/.test(textZh)) {
    const m = textZh.match(/^同时强化生效（×(\d+)）$/)!;
    return `Simultaneous Buffs (×${m[1]})`;
  }
  let m: RegExpMatchArray | null;
  if ((m = textZh.match(/获胜！造成\s*(\d+)\s*点伤害/))) return `Victory! Dealt ${m[1]} damage`;
  if ((m = textZh.match(/^战斗结束：(.+)\s*胜利$/))) return `Combat Over: ${m[1]} wins`;
  if ((m = textZh.match(/^触发\s*(.+)\s*的复仇（(\d+)）$/))) return `Avenge (${m[2]}) triggered`;
  if (/圣盾破灭|击破.*圣盾/.test(textZh)) return 'Divine Shield popped!';
  if (/烈毒|剧毒/.test(textZh) && /消灭/.test(textZh)) return 'Poison/Venomous kill!';
  if (/复生/.test(textZh)) return 'Minion Reborn!';
  if (/亡语/.test(textZh)) return 'Deathrattle triggered!';
  if (/攻击/.test(textZh)) return 'Attack!';
  if (/神明获得/.test(textZh)) return 'Old God buffed!';
  return textZh;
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
  '请先完成当前发现/抉择后再操作': 'Finish the current Discover/choice first',
  '请先完成当前的时空扭曲阶段': 'Finish the current Timewarp first',
  '时空扭曲酒馆开启期间无法操作手牌或酒馆': 'Cannot act while Timewarped Tavern is open',
  '本回合已使用过英雄技能': 'Hero Power already used this turn',
  '本回合已发动过': 'Already activated this turn',
  '本回合已使用过自选初始酒馆': 'Initial custom shop already used this turn',
  '本回合已购买或刷新过，请使用「自选刷新」': 'Already bought or refreshed — use Custom Refresh',
  '已撤销上一步操作': 'Undid last action',
  '已保存当前对局进度': 'Match progress saved',
  '已清除存档': 'Saved match cleared',
  '未找到可恢复的存档': 'No saved match found',
  '未找到对手': 'Opponent not found',
  '该随从在公共牌池中已无剩余': 'No copies left in shared pool',
  '已达最高酒馆等级': 'Already at max Tavern Tier',
  '当前没有可购买的饰品，请选择一个': 'An affordable Trinket is available — pick one',
  '场上没有战吼随从，无法使用该技能': 'No friendly Battlecry minions on board',
  '所有友方随从均已有圣盾，无法重复添加': 'All friendly minions already have Divine Shield',
  '所有友方随从均已有复生，无法重复添加': 'All friendly minions already have Reborn',
  '当前没有合法技能目标': 'No valid Hero Power target',
  '当前没有合法第二技能目标': 'No valid 2nd Hero Power target',
  '当前没有合法的法术目标': 'No valid spell target',
  '上锁宝箱无法手动使用，倒计时结束后自动开启': 'Locked Chest opens automatically when its countdown finishes',
  '上锁宝箱无法手动使用': 'Locked Chest cannot be played manually',
  '当前无法使用该第二英雄技能': 'Cannot use this second Hero Power right now',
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
  if ((m = zhMsg.match(/^已保存快照：(.+)$/))) return `Snapshot saved: ${m[1]}`;
  if ((m = zhMsg.match(/^已读取快照：(.+)$/))) return `Snapshot loaded: ${m[1]}`;
  if ((m = zhMsg.match(/^已导入并加载快照：(.+)$/))) return `Snapshot imported: ${m[1]}`;
  if ((m = zhMsg.match(/^已导出当前残局/))) return 'Snapshot exported';
  if ((m = zhMsg.match(/^已导入残局/))) return 'Snapshot imported';
  if ((m = zhMsg.match(/^当前酒馆最多可选\s*(\d+)\s*个随从$/))) return `Max ${m[1]} minion(s) allowed in this shop`;
  if ((m = zhMsg.match(/^战斗结算出错：(.+)$/))) return `Combat error: ${m[1]}`;
  if ((m = zhMsg.match(/^开局初始化出错：(.+)$/))) return `Game init error: ${m[1]}`;
  if ((m = zhMsg.match(/^进入下回合出错：(.+)$/))) return `Next turn error: ${m[1]}`;
  if ((m = zhMsg.match(/^⚡ 已开启新一轮 60 血试炼：(.+)$/))) return `New drill round started: ${m[1]}`;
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
