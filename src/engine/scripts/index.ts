import { getDeathrattleMultiplier } from '../enchantments';
import { ABERRATION_SCRIPTS, resolveAberrationChoice } from './aberrations';
import { BEAST_SCRIPTS, resolveBeastChoice, setBeastAllScriptsRef } from './beasts';
import { DEMON_SCRIPTS, resolveDemonChoice } from './demons';
import { DRAGON_SCRIPTS } from './dragons';
import { ELEMENTAL_SCRIPTS } from './elementals';
import { HERO_SCRIPTS, resolveHeroChoice, setHeroMinionScriptsRef } from './heroes';
import { HERO_SCRIPTS_EXTRA_A, resolveExtraHeroChoiceA } from './heroesExtraA';
import { HERO_SCRIPTS_EXTRA_B, resolveExtraHeroChoiceB } from './heroesExtraB';
import { HERO_SCRIPTS_SPECIAL_6, SPECIAL6_MINION_SCRIPTS, SPECIAL6_SPELL_SCRIPTS, resolveSpecial6HeroChoice } from './heroesSpecial6';
import { MECH_SCRIPTS, resolveMechChoice, setMechAllScriptsRef } from './mechs';
import { MURLOC_SCRIPTS, resolveMurlocChoice, setMurlocAllScriptsRef } from './murlocs';
import { NEUTRAL_SCRIPTS, resolveNeutralChoice } from './neutrals';
import { PIRATE_SCRIPTS } from './pirates';
import { QUILBOAR_SCRIPTS, resolveQuilboarChoice } from './quilboars';
import { TAVERN_SPELL_SCRIPTS, resolveSpellChoice } from './tavernSpells';
import { TIER7_SCRIPTS } from './tier7';
import { TIMEWARPED_MAJOR_MINION_SCRIPTS, setTwMajorAllScriptsRef } from './timewarpedMajorMinions';
import { TIMEWARPED_MINOR_MINION_SCRIPTS, setTwMinorAllScriptsRef } from './timewarpedMinorMinions';
import { TIMEWARPED_SPELL_SCRIPTS } from './timewarpedPowersAndSpells';
import { UNDEAD_SCRIPTS, resolveUndeadChoice } from './undead';
import { resolveTimewarpChoice } from '../timewarped';
import type { CardScriptRegistry } from './registry';

const ALL_MINION_SCRIPTS = {
  ...BEAST_SCRIPTS,
  ...DEMON_SCRIPTS,
  ...DRAGON_SCRIPTS,
  ...ELEMENTAL_SCRIPTS,
  ...MECH_SCRIPTS,
  ...MURLOC_SCRIPTS,
  ...PIRATE_SCRIPTS,
  ...QUILBOAR_SCRIPTS,
  ...UNDEAD_SCRIPTS,
  ...ABERRATION_SCRIPTS,
  ...NEUTRAL_SCRIPTS,
  ...TIER7_SCRIPTS,
  ...TIMEWARPED_MINOR_MINION_SCRIPTS,
  ...TIMEWARPED_MAJOR_MINION_SCRIPTS,
  ...SPECIAL6_MINION_SCRIPTS,
};

const ALL_SPELL_SCRIPTS = {
  ...TAVERN_SPELL_SCRIPTS,
  ...TIMEWARPED_SPELL_SCRIPTS,
  ...SPECIAL6_SPELL_SCRIPTS,
};

// Fix 巨大的金刚鹦鹉 (BGS_078) so it triggers ANY tribe's deathrattle including 邪恶仪式骷髅 & 瑞文戴尔倍率
ALL_MINION_SCRIPTS.BGS_078 = {
  id: 'BGS_078',
  onAttack: (ctx, self) => {
    const repeat = (self.isGolden ? 2 : 1) * getDeathrattleMultiplier(ctx.friendlyBoard);
    for (let r = 0; r < repeat; r++) {
      for (let i = 0; i < ctx.friendlyBoard.length; i++) {
        const ally = ctx.friendlyBoard[i];
        if (ally.uid === self.uid) continue;
        const dr = ALL_MINION_SCRIPTS[ally.cardId]?.onDeathrattle;
        const skelDRs = Number(ally.customData.extraSkeletonDeathrattles ?? 0);
        const nightmareStacks = Number(ally.customData.nightmareStacks ?? 0);
        const nightmareGoldenStacks = Number(ally.customData.nightmareGoldenStacks ?? 0);
        if (dr || skelDRs > 0 || nightmareStacks > 0 || nightmareGoldenStacks > 0) {
          ctx.emit('DEATHRATTLE', `巨大的金刚鹦鹉触发了亡语`, { side: ctx.side, actorUid: self.uid, targetUid: ally.uid });
          if (dr) dr(ctx, ally, i);
          for (let s = 0; s < skelDRs; s++) {
            ctx.summonAt(ctx.side, 'BG_ICC_026t', i + 1 + s, false);
          }
          for (let nm = 0; nm < nightmareStacks; nm++) {
            ctx.summonAt(ctx.side, 'BG37_Giant_822', i + 1 + nm, false);
          }
          for (let nm = 0; nm < nightmareGoldenStacks; nm++) {
            ctx.summonAt(ctx.side, 'BG37_Giant_822', i + 1 + nightmareStacks + nm, true);
          }
          break;
        }
      }
    }
  },
};

setHeroMinionScriptsRef(ALL_MINION_SCRIPTS);
setBeastAllScriptsRef(ALL_MINION_SCRIPTS);
setMechAllScriptsRef(ALL_MINION_SCRIPTS);
setMurlocAllScriptsRef(ALL_MINION_SCRIPTS);
setTwMinorAllScriptsRef(ALL_MINION_SCRIPTS);
setTwMajorAllScriptsRef(ALL_MINION_SCRIPTS);

export const M1_SCRIPT_REGISTRY: CardScriptRegistry = {
  minions: ALL_MINION_SCRIPTS,
  spells: ALL_SPELL_SCRIPTS,
  heroes: {
    ...HERO_SCRIPTS,
    ...HERO_SCRIPTS_EXTRA_A,
    ...HERO_SCRIPTS_EXTRA_B,
    ...HERO_SCRIPTS_SPECIAL_6,
  },
  resolveChoice: (ctx, effectKey, option, effectData, allOptions) => {
    if (resolveTimewarpChoice(ctx, effectKey, option, effectData, allOptions)) return;
    if (resolveHeroChoice(ctx, effectKey, option, effectData, allOptions)) return;
    if (resolveExtraHeroChoiceA(ctx, effectKey, option, effectData, allOptions)) return;
    if (resolveExtraHeroChoiceB(ctx, effectKey, option, allOptions)) return;
    if (resolveSpecial6HeroChoice(ctx, effectKey, option)) return;
    if (resolveBeastChoice(ctx, effectKey, option, effectData, allOptions)) return;
    if (resolveDemonChoice(ctx, effectKey, option, effectData, allOptions)) return;
    if (resolveMechChoice(ctx, effectKey, option, effectData, allOptions)) return;
    if (resolveMurlocChoice(ctx, effectKey, option, effectData, allOptions)) return;
    if (resolveQuilboarChoice(ctx, effectKey, option, effectData)) return;
    if (resolveUndeadChoice(ctx, effectKey, option, effectData, allOptions)) return;
    if (resolveAberrationChoice(ctx, effectKey, option, effectData)) return;
    if (resolveNeutralChoice(ctx, effectKey, option.id, effectData)) return;
    if (resolveSpellChoice(ctx, effectKey, option, effectData, allOptions)) return;
  },
};
