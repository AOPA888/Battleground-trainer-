#!/usr/bin/env python3
"""
Read-only Hearthstone Battlegrounds special-hero card extractor from local client dbf.unity3d.
STRICT SAFETY GUARANTEE: D:\\Hearthstone is opened STRICTLY READ-ONLY.
"""
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

import UnityPy

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
UnityPy.config.FALLBACK_UNITY_VERSION = "6000.3.25f1"

HS_DATA = Path(r"D:\Hearthstone\Data\Win")
DBF_PATH = HS_DATA / "dbf.unity3d"
OUT_FILE = Path(__file__).resolve().parent.parent / "src" / "data" / "special-heroes-catalog.json"

RACE_ID_TO_NAME = {
    11: "UNDEAD",
    14: "MURLOC",
    15: "DEMON",
    17: "MECHANICAL",
    18: "ELEMENTAL",
    20: "BEAST",
    23: "PIRATE",
    24: "DRAGON",
    26: "ALL",
    43: "QUILBOAR",
    92: "NAGA",
}


def get_zhcn(loc_val):
    if isinstance(loc_val, str):
        return loc_val
    if isinstance(loc_val, dict):
        vals = loc_val.get("m_locValues") or []
        if len(vals) > 12 and vals[12]:
            return str(vals[12])
        if len(vals) > 13 and vals[13]:
            return str(vals[13])
        if vals and vals[0]:
            return str(vals[0])
    return ""


def clean_text(raw, tags):
    if not raw:
        return ""
    s = raw.replace("[x]", "")
    num1 = tags.get(2)
    num2 = tags.get(3)
    if num1 is not None and num1 != 0:
        s = s.replace("{0}", str(num1))
    if num2 is not None and num2 != 0:
        s = s.replace("{1}", str(num2))
    s = re.sub(r"<br\s*/?>", "\n", s, flags=re.I)
    s = re.sub(r"</?[^>]+>", "", s)
    s = re.sub(r"\$(\d+)", r"\1", s)
    s = re.sub(r"#(\d+)", r"\1", s)
    s = s.replace("@", "").replace("\u00a0", " ")
    s = re.sub(r"[ \t]+\n", "\n", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def make_entry(c, tags):
    cid = str(c.get("m_noteMiniGuid", ""))
    races = []
    for tag_id in (200, 2522):
        r = RACE_ID_TO_NAME.get(tags.get(tag_id))
        if r and r not in races:
            races.append(r)
    return {
        "id": cid,
        "dbfId": c.get("m_ID"),
        "name": get_zhcn(c.get("m_name")),
        "text": clean_text(get_zhcn(c.get("m_textInHand")), tags),
        "cardType": tags.get(202),  # 4=MINION, 5=SPELL, 10=HERO_POWER, 40=BG_QUEST_REWARD
        "cost": int(tags.get(48, 0) or 0),
        "attack": int(tags.get(47, 0) or 0),
        "health": int(tags.get(45, 0) or 0),
        "techLevel": int(tags.get(1440, 0) or 0),
        "races": races,
        "isInPool": tags.get(3407) == 1 or tags.get(1559) == 1,
        "isPremium": cid.endswith("_G") or cid.endswith("_Gt") or "_G_" in cid,
        "rawTags": {
            "2": tags.get(2),
            "3": tags.get(3),
            "219_secret": tags.get(219),
            "1559_bacon": tags.get(1559),
            "2678_putricide": tags.get(2678),
            "2679_putricide2": tags.get(2679),
            "3407_active": tags.get(3407),
            "3047_duos": tags.get(3047),
        },
    }


def main():
    env = UnityPy.load(str(DBF_PATH))
    card_records = None
    tag_records = None
    for obj in env.objects:
        if obj.type.name == "MonoBehaviour":
            d = obj.read()
            name = str(getattr(d, "m_Name", ""))
            if name == "CARD":
                card_records = obj.read_typetree().get("Records", [])
            elif name == "CARD_TAG":
                tag_records = obj.read_typetree().get("Records", [])

    tags_by_card = defaultdict(dict)
    for tr in tag_records or []:
        tags_by_card[tr.get("m_cardId")][tr.get("m_tagId")] = tr.get("m_tagValue")

    buckets = {
        "secrets": [],
        "raynor": [],
        "artanis": [],
        "kerrigan": [],
        "putricide": [],
        "quests": [],
        "rewards": [],
    }

    KNOWN_SECRET_IDS = {
        "TB_Bacon_Secrets_01", "TB_Bacon_Secrets_02", "TB_Bacon_Secrets_04",
        "TB_Bacon_Secrets_05", "TB_Bacon_Secrets_07", "TB_Bacon_Secrets_08",
        "TB_Bacon_Secrets_10", "TB_Bacon_Secrets_11", "TB_Bacon_Secrets_12",
        "TB_Bacon_Secrets_13", "TB_Bacon_Secrets_14", "TB_Bacon_Secrets_15",
        "EX1_295", "EX1_130", "EX1_136", "EX1_554", "EX1_610", "FP1_020",
        "BOT_911", "ICC_200", "AT_002", "BT_003", "LOOT_204", "DMF_511",
    }

    for c in card_records or []:
        dbf_id = c.get("m_ID")
        cid = str(c.get("m_noteMiniGuid", ""))
        tags = tags_by_card.get(dbf_id, {})
        if cid.startswith("BGDUO") or tags.get(3047) == 1:
            continue

        if (
            cid.startswith("TB_Bacon_Secrets_")
            or cid.startswith("TB_BaconSecrets_")
            or (tags.get(219) == 1 and (cid.startswith("BG") or cid.startswith("TB_Bacon")))
            or cid in KNOWN_SECRET_IDS
        ):
            buckets["secrets"].append(make_entry(c, tags))
        elif cid.startswith("BG31_HERO_801"):
            buckets["raynor"].append(make_entry(c, tags))
        elif cid.startswith("BG31_HERO_802"):
            buckets["artanis"].append(make_entry(c, tags))
        elif cid.startswith("BG31_HERO_811"):
            buckets["kerrigan"].append(make_entry(c, tags))
        elif cid.startswith("BG25_HERO_100") or tags.get(2678) or tags.get(2679):
            buckets["putricide"].append(make_entry(c, tags))
        elif "_Quest_" in cid and cid.startswith("BG"):
            buckets["quests"].append(make_entry(c, tags))
        elif ("_Reward_" in cid or tags.get(202) == 40) and cid.startswith("BG"):
            buckets["rewards"].append(make_entry(c, tags))

    OUT_FILE.write_text(json.dumps(buckets, ensure_ascii=False, indent=2), encoding="utf-8")
    for k, v in buckets.items():
        print(f"=== {k} ({len(v)}) ===")
        for item in v[:35]:
            if item["isPremium"]:
                continue
            print(f"  {item['id']} | {item['name']} | T{item['techLevel']} C{item['cost']} {item['attack']}/{item['health']} | {item['text'][:70]}")


if __name__ == "__main__":
    main()
