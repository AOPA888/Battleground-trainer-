#!/usr/bin/env python3
"""
Read-only Hearthstone Battlegrounds audio scanner & extractor.
STRICT SAFETY GUARANTEE: D:\\Hearthstone is opened STRICTLY READ-ONLY.
Nothing is ever created, modified, renamed, or deleted inside D:\\Hearthstone.
"""
import argparse
import glob
import json
import os
import re
import sys
from collections import defaultdict
from pathlib import Path

import UnityPy

UnityPy.config.FALLBACK_UNITY_VERSION = "6000.3.25f1"

DEFAULT_HS_DATA = r"D:\Hearthstone\Data\Win"
ROOT = Path(__file__).resolve().parent.parent
OUT_SFX = ROOT / "public" / "sfx"
MANIFEST_PATH = ROOT / "src" / "data" / "sfx-manifest.json"
SCAN_CACHE = ROOT / "scripts" / "audio-scan-index.json"

CORE_BUNDLE_PATTERNS = [
    "initial_bgs_global-*audio*.unity3d",
    "soundmission_bgs_global-*audio*.unity3d",
    "soundspell_bgs_global-*audio*.unity3d",
    "essential_base_global-*audio*.unity3d",
    "initial_base_global-*audio*.unity3d",
    "soundspell_base_global-*audio*.unity3d",
    "musicexpansion_base_global-*audio*.unity3d",
    "heromusic_base_global-*audio*.unity3d",
]

UI_SPELL_KEYWORDS = re.compile(
    r"(bacon|bob|divine.?shield|freeze|frozen|ice|poison|venom|deathrattle|reborn|magnetic|mech|"
    r"coin|gold|buy|sell|shop|tavern|refresh|reroll|upgrade|tier|triple|discover|hero.?power|"
    r"turn|rope|fuse|burn|attack|impact|hit|slam|strike|victory|defeat|win|lose|card|draw|play|"
    r"drop|button|click|error|invalid|buff|enchant|level.?up|music|bgm|ambient|recruit|combat)",
    re.IGNORECASE,
)

BOB_VOICE_RE = re.compile(r"(baconshop_bob|vo_tb_baconshop_bob|vo_dala_boss_99h_male_human)", re.IGNORECASE)

# Exact curated clip mapping -> (subdir, output_basename, candidate clip names in priority order)
CURATED_SINGLE_SLOTS = {
    # UI
    "buy": ("ui", "buy", ["BOARD_STW2_Coin_Pickup", "Coin_Underlay_Play"]),
    "sell": ("ui", "sell", ["BOARD_STW2_Coin_Drop", "BOARD_STW2_Coin_Burst_Rightside", "Coin_Underlay_Play"]),
    "refresh": ("ui", "refresh", ["FX_MulliganCoin09_DeckShuffle", "HeroPower_Refresh_Beardo_Impact_Sound", "mana_crystal_refresh"]),
    "refreshFlip": ("ui", "refresh_flip", ["hero_power_icon_flip_on", "mana_crystal_refresh"]),
    "upgrade": ("ui", "upgrade", ["BG_StarImpact_2", "BG_StarImpact_1", "Generic_BuffImpact_Musical_Sound"]),
    "levelUp": ("ui", "level_up", ["level_up", "Hero_Level_Up"]),
    "freeze": ("ui", "freeze", ["Ice_FrozenMinion_Impact_Sound", "FX_FreezeEvent_SpellCast"]),
    "unfreeze": ("ui", "unfreeze", ["Shatter_FrozenMinion_CustomDeath_Sound", "Ice_FrozenMinion_Impact_2_Sound"]),
    "playMinion": ("ui", "play_minion", ["Card_Drop_1", "Card_Drop_2"]),
    "playSpell": ("ui", "play_spell", ["card_turn_over_rare", "Generic_BuffImpact_Musical_Sound"]),
    "magnetic": ("ui", "magnetic", ["magnetic_play", "magnetic_linked_right"]),
    "magneticLink": ("ui", "magnetic_link", ["magnetic_linked_right", "magnetic_play"]),
    "cardHover": ("ui", "card_hover", ["history_event_mouseover", "play_button_mouseover"]),
    "heroPower": ("ui", "hero_power", ["mana_crystal_refresh", "button_highlight_burst"]),
    "heroPowerFlip": ("ui", "hero_power_flip", ["hero_power_icon_flip_off", "mana_crystal_refresh"]),
    "buyCardAdd": ("ui", "buy_card_add", ["add_card_to_hand_1", "draw_card_1"]),
    "discover": ("ui", "discover", ["Discover_Studies_Sound", "card_turn_over_epic"]),
    "endTurn": ("ui", "end_turn", ["turn_timer_end_turn_button_flips_over", "turn_timer_end_turn_button_opens"]),
    "endTurnDown": ("ui", "end_turn_down", ["FX_EndTurn_Down", "turn_timer_end_turn_button_flips_over"]),
    "buttonClick": ("ui", "button_click", ["floating_button_press", "UI_MouseClick_01"]),
    "buttonHover": ("ui", "button_hover", ["play_button_mouseover", "store_button_mouse_over"]),
    "error": ("ui", "error", ["UI_no_can_do", "UI_MouseClick_01"]),
    "rope": ("ui", "rope", ["turn_timer_fuse_burns"]),
    "phaseRecruit": ("ui", "phase_recruit", ["TavernBrawl_BannerExpand", "turn_timer_end_turn_button_opens"]),
    "phaseCombat": ("ui", "phase_combat", ["TavernBrawl_BannerShrink", "Hero_Attack_Large_Whoosh_01"]),
    # Combat & Keywords
    "triple": ("combat", "triple", ["card_turn_over_legendary", "GoldenKobold_Card_Inhand_Impact"]),
    "crowdCheer": ("combat", "crowd_cheer", ["tavern_crowd_play_reaction_very_positive_1", "tavern_crowd_play_reaction_quite_positive_1"]),
    "attackLight": ("combat", "attack_light", ["Hero_Attack_Generic_Start_01", "BGSFX_Ardenweald_Small_Impact_Sound"]),
    "attackMedium": ("combat", "attack_medium", ["Hero_Attack_Generic_End_01", "BGSFX_Ardenweald_Large_Impact_Sound"]),
    "attackHeavy": ("combat", "attack_heavy", ["BGSFX_Scholomancy_Knockout_Impact_Sound", "BGMurlocBoard_BigHitSplash_Sound_1"]),
    "shieldBreak": ("combat", "shield_break", ["DivineShield_Upgrade_Destroy_Sound", "DivineShield_Upgrade_GetHit_Sound"]),
    "venom": ("combat", "venom", ["Poison_Bottle_Break_Sound", "Poison_Spit_Impact_Sound"]),
    "deathrattle": ("combat", "deathrattle", ["Deathrattle_Bounce_Impact_Sound", "UI_Card_Play_Hero_Deathrattle_Sound"]),
    "reborn": ("combat", "reborn", ["reborn_activate", "reborn_reactivate"]),
    "death": ("combat", "death", ["reborn_death", "Card_Play_Ally_Dormant_Shatter"]),
    "buff": ("combat", "buff", ["Generic_BuffImpact_Musical_Sound", "reborn_buff"]),
    "heroHit": ("combat", "hero_hit", ["BGSFX_Ardenweald_KO_Impact_Sound", "BGMurlocBoard_BigHitSplash_Sound_2"]),
    "victory": ("combat", "victory", ["BGSPopup_Victory_234", "BGSPopup_Victory_1"]),
    "victoryFirst": ("combat", "victory_first", ["BGSPopup_Victory_1"]),
    "defeat": ("combat", "defeat", ["BGSPopup_Defeat_5678"]),
    # BGM
    "bgmRecruit": ("bgm", "bg_recruit_1", ["BG_Recruit_1"]),
    "bgmCombat": ("bgm", "bg_combat_1", ["BG_Combat_1"]),
}

CURATED_SFX_POOLS = {
    "boardTap": (
        "ui",
        "board_tap",
        [
            "board_common_dirt_poke_1",
            "board_common_dirt_poke_2",
            "board_common_dirt_poke_3",
            "board_common_dirt_poke_4",
            "board_common_dirt_poke_5",
        ],
    ),
    "woodTap": (
        "ui",
        "wood_tap",
        [
            "TavernBoard_WoodPoke_Solid_1",
            "TavernBoard_WoodPoke_Solid_2",
            "TavernBoard_WoodPoke_Solid_3",
        ],
    ),
    "brazierTap": (
        "ui",
        "brazier_tap",
        [
            "BGMurlocBoard_Brazier_Sound_01",
            "BGMurlocBoard_Brazier_Sound_02",
            "BGMurlocBoard_Brazier_Sound_03",
        ],
    ),
    "minionDrop": (
        "ui",
        "minion_drop",
        [
            "Minion_Drop_Basic_1",
            "Minion_Drop_Basic_2",
            "Minion_Drop_Basic_3",
            "Minion_Drop_Basic_4",
        ],
    ),
    "drawDeal": (
        "ui",
        "draw_deal",
        [
            "draw_card_1",
            "draw_card_2",
            "draw_card_3",
        ],
    ),
    "cardPickup": (
        "ui",
        "card_pickup",
        [
            "play_card_from_hand_1",
            "play_card_from_hand_2",
            "play_card_from_hand_3",
        ],
    ),
}

DIRECT_INDEX_BUNDLES = [
    "essential_base_global-audio-0.unity3d",
    "initial_base_global-c061d617-audio-5.unity3d",
    "initial_bgs_global-c061d617-audio-0.unity3d",
]

CURATED_BOB_GROUPS = {
    "bobRecruit": ["VO_DALA_BOSS_99h_Male_Human_NewGame_01", "VO_DALA_BOSS_99h_Male_Human_NewGame_02", "VO_DALA_BOSS_99h_Male_Human_NewGame_03"],
    "bobBuy": ["VO_DALA_BOSS_99h_Male_Human_Hire_01", "VO_DALA_BOSS_99h_Male_Human_Hire_02", "VO_DALA_BOSS_99h_Male_Human_RecruitMediumMinion_01", "VO_DALA_BOSS_99h_Male_Human_RecruitLargeMinion_01"],
    "bobSell": ["VO_DALA_BOSS_99h_Male_Human_AfterSelling_01", "VO_DALA_BOSS_99h_Male_Human_AfterSelling_02"],
    "bobUpgrade": ["VO_DALA_BOSS_99h_Male_Human_AfterShopUpgrade_01", "VO_DALA_BOSS_99h_Male_Human_AfterShopUpgrade_02", "VO_DALA_BOSS_99h_Male_Human_AfterShopUpgrade_03"],
    "bobTriple": ["VO_DALA_BOSS_99h_Male_Human_AfterTriple_01", "VO_DALA_BOSS_99h_Male_Human_AfterTriple_02", "VO_DALA_BOSS_99h_Male_Human_AfterTriple_03"],
    "bobFreeze": ["VO_DALA_BOSS_99h_Male_Human_AfterFreezing_01", "VO_DALA_BOSS_99h_Male_Human_AfterFreezing_02"],
    "bobWin": ["VO_DALA_BOSS_99h_Male_Human_CombatWin_01", "VO_DALA_BOSS_99h_Male_Human_CombatWin_02", "VO_DALA_BOSS_99h_Male_Human_CombatWin_03"],
    "bobLoss": ["VO_DALA_BOSS_99h_Male_Human_CombatLoss_01", "VO_DALA_BOSS_99h_Male_Human_CombatLoss_02", "VO_DALA_BOSS_99h_Male_Human_CombatLoss_03"],
    "bobFirstPlace": ["VO_DALA_BOSS_99h_Male_Human_FirstPlace_01", "VO_DALA_BOSS_99h_Male_Human_FirstPlace_02", "VO_DALA_BOSS_99h_Male_Human_FirstPlace_03"],
    "bobFlavor": ["VO_DALA_BOSS_99h_Male_Human_Flavor_01", "VO_DALA_BOSS_99h_Male_Human_Flavor_02", "VO_DALA_BOSS_99h_Male_Human_Flavor_03", "VO_DALA_BOSS_99h_Male_Human_General_01"],
}


def find_bundles(data_dir: str, patterns: list[str]) -> list[str]:
    seen = set()
    files = []
    for pat in patterns:
        for p in sorted(glob.glob(os.path.join(data_dir, pat))):
            if p not in seen and os.path.isfile(p):
                seen.add(p)
                files.append(p)
    return files


def decode_and_save(env, path_id: int, out_dir: Path, out_base: str) -> str | None:
    for obj in env.objects:
        if obj.path_id != path_id or obj.type.name != "AudioClip":
            continue
        clip = obj.read()
        samples = clip.samples
        for sname, sbytes in samples.items():
            if not sbytes or len(sbytes) < 200:
                continue
            ext = ".ogg" if sbytes[:4] == b"OggS" else ".wav"
            out_dir.mkdir(parents=True, exist_ok=True)
            out_path = out_dir / f"{out_base}{ext}"
            out_path.write_bytes(sbytes)
            rel = out_path.relative_to(ROOT / "public").as_posix()
            return f"/{rel}"
    return None


def scan_bundles(data_dir: str):
    print(f"[scan] Reading bundles from {data_dir} (STRICT READ-ONLY)...")
    core_files = find_bundles(data_dir, CORE_BUNDLE_PATTERNS)
    bob_files = find_bundles(data_dir, ["soundmission_bgs_zhcn-*audio*.unity3d"])
    hits = []
    bob_hits = []
    for fp in core_files:
        bname = os.path.basename(fp)
        try:
            env = UnityPy.load(fp)
        except Exception as e:
            print(f"[scan] SKIP {bname}: {e}")
            continue
        for obj in env.objects:
            if obj.type.name != "AudioClip":
                continue
            try:
                name = getattr(obj.read(), "m_Name", "")
            except Exception:
                continue
            if not name:
                continue
            if "_bgs_" in bname or "music" in bname.lower() or "music" in name.lower() or UI_SPELL_KEYWORDS.search(name):
                hits.append({"bundle": bname, "path_id": obj.path_id, "name": name})
    for fp in bob_files:
        bname = os.path.basename(fp)
        try:
            env = UnityPy.load(fp)
        except Exception:
            continue
        for obj in env.objects:
            if obj.type.name != "AudioClip":
                continue
            try:
                name = getattr(obj.read(), "m_Name", "")
            except Exception:
                continue
            if name and BOB_VOICE_RE.search(name):
                bob_hits.append({"bundle": bname, "path_id": obj.path_id, "name": name})
    SCAN_CACHE.write_text(json.dumps({"dataDir": data_dir, "coreHits": hits, "bobHits": bob_hits}, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[scan] coreHits={len(hits)}, bobHits={len(bob_hits)}")


def extract_curated(data_dir: str):
    if not SCAN_CACHE.exists():
        scan_bundles(data_dir)
    idx = json.loads(SCAN_CACHE.read_text(encoding="utf-8"))

    # Build lookup by lowercase clip name -> list of (bundle, path_id, exact_name)
    by_name = defaultdict(list)
    for h in idx["coreHits"] + idx["bobHits"]:
        by_name[h["name"].lower()].append((h["bundle"], h["path_id"], h["name"]))

    # Also ensure the human Bob bundle is always scanned directly
    bob_bundle_name = "soundmission_bgs_zhcn-4670aad5-audio-15.unity3d"
    bob_fp = os.path.join(data_dir, bob_bundle_name)
    if os.path.isfile(bob_fp):
        env_bob = UnityPy.load(bob_fp)
        for obj in env_bob.objects:
            if obj.type.name == "AudioClip":
                try:
                    n = getattr(obj.read(), "m_Name", "")
                    if n and n.startswith("VO_DALA_BOSS_99h_Male_Human_"):
                        by_name[n.lower()].append((bob_bundle_name, obj.path_id, n))
                except Exception:
                    pass

    # Directly index essential/board bundles so clips outside the old scan filter always resolve
    for dbname in DIRECT_INDEX_BUNDLES:
        dfp = os.path.join(data_dir, dbname)
        if not os.path.isfile(dfp):
            continue
        try:
            denv = UnityPy.load(dfp)
        except Exception:
            continue
        for obj in denv.objects:
            if obj.type.name == "AudioClip":
                try:
                    n = getattr(obj.read(), "m_Name", "")
                    if n:
                        by_name[n.lower()].append((dbname, obj.path_id, n))
                except Exception:
                    pass

    # Group extraction tasks by bundle so we open each bundle at most ONCE
    tasks_by_bundle = defaultdict(list)
    manifest: dict = {"slots": {}, "voices": {}, "pools": {}}

    for slot, (subdir, out_base, candidates) in CURATED_SINGLE_SLOTS.items():
        chosen = None
        for cand in candidates:
            entries = by_name.get(cand.lower())
            if entries:
                chosen = entries[0]
                break
        if chosen:
            bname, pid, exact = chosen
            tasks_by_bundle[bname].append(("slot", slot, subdir, out_base, pid, exact))
        else:
            print(f"[extract] WARN: no candidate found for slot '{slot}': {candidates}")

    for pgroup, (subdir, base_prefix, names) in CURATED_SFX_POOLS.items():
        for i, cname in enumerate(names):
            entries = by_name.get(cname.lower())
            if entries:
                bname, pid, exact = entries[0]
                out_base = f"{base_prefix}_{i+1}"
                tasks_by_bundle[bname].append(("pool", pgroup, subdir, out_base, pid, exact))
            else:
                print(f"[extract] WARN: no candidate found for pool '{pgroup}': {cname}")

    for vgroup, names in CURATED_BOB_GROUPS.items():
        for i, cname in enumerate(names):
            entries = by_name.get(cname.lower())
            if entries:
                bname, pid, exact = entries[0]
                out_base = f"{vgroup}_{i+1}"
                tasks_by_bundle[bname].append(("voice", vgroup, "voice", out_base, pid, exact))

    total_ok = 0
    total_fail = 0
    for bname, items in sorted(tasks_by_bundle.items()):
        fp = os.path.join(data_dir, bname)
        if not os.path.isfile(fp):
            continue
        print(f"[extract] Loading {bname} ({len(items)} clips)...")
        env = UnityPy.load(fp)
        for kind, key, subdir, out_base, pid, exact in items:
            try:
                url = decode_and_save(env, pid, OUT_SFX / subdir, out_base)
                if url:
                    if kind == "slot":
                        manifest["slots"][key] = url
                    elif kind == "pool":
                        manifest["pools"].setdefault(key, []).append(url)
                    else:
                        manifest["voices"].setdefault(key, []).append(url)
                    total_ok += 1
                    print(f"  OK {key}: {exact} -> {url}")
                else:
                    total_fail += 1
                    print(f"  FAIL {key}: empty decode for {exact}")
            except Exception as e:
                total_fail += 1
                print(f"  FAIL {key}: {exact}: {e}")

    MANIFEST_PATH.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\n[extract] DONE: ok={total_ok}, fail={total_fail}")
    print(f"[extract] Manifest written to {MANIFEST_PATH}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", default=DEFAULT_HS_DATA)
    parser.add_argument("--scan", action="store_true")
    parser.add_argument("--extract", action="store_true")
    parser.add_argument("--probe-clip", default="")
    args = parser.parse_args()

    if args.scan:
        scan_bundles(args.data_dir)
    elif args.extract:
        extract_curated(args.data_dir)
    elif args.probe_clip:
        idx = json.loads(SCAN_CACHE.read_text(encoding="utf-8"))
        for h in [x for x in idx["coreHits"] + idx["bobHits"] if args.probe_clip.lower() in x["name"].lower()][:3]:
            env = UnityPy.load(os.path.join(args.data_dir, h["bundle"]))
            for obj in env.objects:
                if obj.path_id == h["path_id"]:
                    for sname, sbytes in obj.read().samples.items():
                        print(f"  DECODED {h['name']} -> {sname}: {len(sbytes)} bytes, header={sbytes[:4]!r}")


if __name__ == "__main__":
    main()
