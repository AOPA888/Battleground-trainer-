#!/usr/bin/env python3
"""
Read-only Hearthstone Battlegrounds Trinket extractor from local client dbf.unity3d.
STRICT SAFETY GUARANTEE: D:\\Hearthstone is opened STRICTLY READ-ONLY.
"""
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

import UnityPy

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
UnityPy.config.FALLBACK_UNITY_VERSION = "6000.3.25f1"

HS_DATA = Path(r"D:\Hearthstone\Data\Win")
DBF_PATH = HS_DATA / "dbf.unity3d"
ROOT = Path(__file__).resolve().parent.parent
OUT_FILE = ROOT / "src" / "data" / "trinkets-catalog.json"

# Hearthstone GameTag race mapping
RACE_ID_TO_NAME = {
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
    11: "UNDEAD",
    # Aberration (畸变体 / 异变体 if any)
}

TEXT_TRIBE_KEYWORDS = {
    "BEAST": ["野兽"],
    "DEMON": ["恶魔"],
    "DRAGON": ["龙"],
    "ELEMENTAL": ["元素"],
    "MECHANICAL": ["机械", "磁力", "微型机器人"],
    "MURLOC": ["鱼人"],
    "NAGA": ["纳迦", "塑造法术"],
    "PIRATE": ["海盗", "悬赏令"],
    "QUILBOAR": ["野猪人", "鲜血宝石"],
    "UNDEAD": ["亡灵"],
    "ABERRATION": ["古神", "异变"],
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
    # Fill {0} and {1} from TAG_SCRIPT_DATA_NUM_1 (2) and TAG_SCRIPT_DATA_NUM_2 (3)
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


def infer_tribes(name, text, tags):
    tribes = []
    # Check CARDRACE (200)
    r200 = RACE_ID_TO_NAME.get(tags.get(200))
    if r200 and r200 != "ALL":
        tribes.append(r200)
    combined = f"{name} {text}"
    # Avoid matching "巨龙" inside unrelated words? Actually in HS BG "龙" almost always means Dragon except "恐龙" (Brann) / "变色龙"
    for tr, kws in TEXT_TRIBE_KEYWORDS.items():
        if tr == "DRAGON":
            if re.search(r"(?<!恐)(?<!变色)龙", combined):
                if tr not in tribes:
                    tribes.append(tr)
        else:
            if any(kw in combined for kw in kws):
                if tr not in tribes:
                    tribes.append(tr)
    return tribes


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

    lesser = []
    greater = []
    skipped_duos = 0

    for c in card_records or []:
        dbf_id = c.get("m_ID")
        card_id = str(c.get("m_noteMiniGuid", ""))
        tags = tags_by_card.get(dbf_id, {})
        # Must be BATTLEGROUND_TRINKET (202 == 44) and in active pool (3407 == 1)
        if tags.get(202) != 44 or tags.get(3407) != 1:
            continue
        # Skip UI placeholder slots
        if card_id in ("BG30_Trinket_1st", "BG30_Trinket_2nd"):
            continue
        name = get_zhcn(c.get("m_name"))
        text = clean_text(get_zhcn(c.get("m_textInHand")), tags)
        # Skip Duos-only trinkets (BGDUO_*, tag 3047, or Duos keywords)
        if card_id.startswith("BGDUO") or tags.get(3047) == 1 or "队友" in text or "传递" in text:
            skipped_duos += 1
            continue
        # Skip pure Naga trinkets? Wait: NAGA is in ALL_TRIBES in bg-trainer, keep them so they appear in Naga lobbies!
        school = tags.get(1635, 0)
        if school == 11:
            tier = "LESSER"
        elif school == 12:
            tier = "GREATER"
        else:
            continue

        entry = {
            "id": card_id,
            "dbfId": dbf_id,
            "name": name,
            "text": text,
            "cost": int(tags.get(48, 0) or 0),
            "tier": tier,
            "races": infer_tribes(name, text, tags),
        }
        if tier == "LESSER":
            lesser.append(entry)
        else:
            greater.append(entry)

    lesser.sort(key=lambda x: (x["cost"], x["name"]))
    greater.sort(key=lambda x: (x["cost"], x["name"]))

    out = {
        "source": "Local Hearthstone Client dbf.unity3d (Official Live Solo Battlegrounds Trinket Pool)",
        "counts": {
            "lesser": len(lesser),
            "greater": len(greater),
            "total": len(lesser) + len(greater),
        },
        "lesser": lesser,
        "greater": greater,
    }
    OUT_FILE.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Wrote {OUT_FILE}: lesser={len(lesser)}, greater={len(greater)}, total={len(lesser)+len(greater)}, skipped_duos={skipped_duos}")
    print("\nSample LESSER (first 12):")
    for t in lesser[:12]:
        print(f"  [{t['cost']}g] {t['id']} {t['name']} {t['races']}: {t['text'].replace(chr(10), ' ')}")
    print("\nSample GREATER (first 12):")
    for t in greater[:12]:
        print(f"  [{t['cost']}g] {t['id']} {t['name']} {t['races']}: {t['text'].replace(chr(10), ' ')}")


if __name__ == "__main__":
    main()
