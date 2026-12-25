import { getDeathrattleMultiplier } from '../enchantments';
import { ABERRATION_SCRIPTS, resolveAberrationChoice } from './aberrations';
import { BEAST_SCRIPTS, resolveBeastChoice, setBeastAllScriptsRef } from './beasts';
import { BUDDY_SCRIPTS, resolveBuddyChoice, setBuddyAllScriptsRef, setBuddyAllSpellScriptsRef } from './buddies';
import { DEMON_SCRIPTS, resolveDemonChoice } from './demons';
import { DRAGON_SCRIPTS } from './dragons';
import { ELEMENTAL_SCRIPTS } from './elementals';
import { HERO_SCRIPTS, resolveHeroChoice, setHeroMinionScriptsRef } from './heroes';
import { HERO_SCRIPTS_EXTRA_A, NZOTH_FISH_SCRIPT, resolveExtraHeroChoiceA, setNzothFishAllScriptsRef } from './heroesExtraA';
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
import type { CardScriptRegistry, MinionScript } from './registry';

const ALL_MINION_SCRIPTS: Record<string, MinionScript> = {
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
  ...BUDDY_SCRIPTS,
  TB_BaconShop_HP_105t: NZOTH_FISH_SCRIPT,
  ...TIMEWARPED_MINOR_MINION_SCRIPTS,
  ...TIMEWARPED_MAJOR_MINION_SCRIPTS,
  ...SPECIAL6_MINION_SCRIPTS,
};

const ALL_SPELL_SCRIPTS = {
  ...TAVERN_SPELL_SCRIPTS,
  ...TIMEWARPED_SPELL_SCRIPTS,
  ...SPECIAL6_SPELL_SCRIPTS,
};

// Fix 巨大的金刚鹦鹉 (BGS_078) so it triggers ANY leftmost deathrattle (incl. Fish, Stitched Salvager, Magnetic DRs, Evil Ritual) with Titus multiplier
ALL_MINION_SCRIPTS.BGS_078 = {
  id: 'BGS_078',
  onAttack: (ctx, self) => {
    const repeat = (self.isGolden ? 2 : 1) * getDeathrattleMultiplier(ctx.friendlyBoard);
    for (let i = 0; i < ctx.friendlyBoard.length; i++) {
      const ally = ctx.friendlyBoard[i];
      if (ally.uid === self.uid) continue;
      if (ctx.hasDeathrattle(ally)) {
        ctx.emit('DEATHRATTLE', `巨大的金刚鹦鹉触发了亡语`, { side: ctx.side, actorUid: self.uid, targetUid: ally.uid });
        ctx.triggerDeathrattles(ctx.side, ally, i, repeat);
        break;
      }
    }
  },
};

setHeroMinionScriptsRef(ALL_MINION_SCRIPTS);
setBeastAllScriptsRef(ALL_MINION_SCRIPTS);
setBuddyAllScriptsRef(ALL_MINION_SCRIPTS);
setBuddyAllSpellScriptsRef(ALL_SPELL_SCRIPTS);
setNzothFishAllScriptsRef(ALL_MINION_SCRIPTS);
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
    if (resolveBuddyChoice(ctx, effectKey, option)) return;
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
