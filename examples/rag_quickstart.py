"""
StackBiomed Open Dataset & BioBench v1.0 Quickstart (Zero-Auth, CC BY 4.0)
Usage: python examples/rag_quickstart.py
"""
import json
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent.parent / "datasets"

def main():
    core = json.loads((DATA_DIR / "stackaudit-open-dataset-v3.json").read_text(encoding="utf-8"))
    pharm = json.loads((DATA_DIR / "stackaudit-pharmacology-v1.json").read_text(encoding="utf-8"))
    bench = json.loads((DATA_DIR / "stackaudit-llm-grounding-benchmark-v1.json").read_text(encoding="utf-8"))

    print(f"StackBiomed Dataset Version : v{core['version']}")
    print(f"NIH DSLD Census             : N={core['dsldCorpus']['totalOnMarketLabels']:,} On-Market labels")
    print(f"Ingredients Covered         : {len(core['ingredients'])}")
    print(f"Drug-Nutrient / Gene Guides : {len(pharm['guides'])}")
    print(f"BioBench v1.0 Eval Cases    : {bench['totalCases']}")

    ing_map = {row["id"]: row for row in core["ingredients"]}
    mg = ing_map["magnesium"]
    zn = ing_map["zinc"]
    print(f"\nMagnesium UL : {mg['nihUl']} {mg['standardUnit']}/day (scope={mg['ulBasis']}, PMID={mg['ulPubmedId']})")
    print(f"Zinc UL      : {zn['nihUl']} {zn['standardUnit']}/day (scope={zn['ulBasis']}, PMID={zn['ulPubmedId']})")

    sample = bench["cases"][0]
    print(f"\nSample BioBench Case [{sample['id']}] ({sample['difficulty']}):")
    print("  Prompt      :", sample["prompt"])
    print("  GroundTruth :", sample["expectedGroundTruth"])

if __name__ == "__main__":
    main()
