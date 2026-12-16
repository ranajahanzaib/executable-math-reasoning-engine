from __future__ import annotations

import argparse
import hashlib
import json
import re
import urllib.request
from urllib.parse import quote, urlencode
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "normalized"
MAX_SOURCE_BYTES = 64 * 1024 * 1024
MAX_HF_DATASET_BYTES = 5 * 1024 * 1024 * 1024
MAX_HF_METADATA_BYTES = 1 * 1024 * 1024
SOURCES = {
    "orca_math": "https://huggingface.co/datasets/microsoft/orca-math-word-problems-200k",
    "gsm8k": "https://huggingface.co/datasets/openai/gsm8k",
    "asdiv": "https://github.com/chaochun/nlu-asdiv-dataset#citation",
    "svamp": "https://github.com/arkilpatel/SVAMP",
}
LICENSES = {"orca_math": "MIT", "gsm8k": "MIT", "asdiv": "CC-BY-NC-4.0", "svamp": "MIT"}
LICENSE_SOURCES = {
    "orca_math": "https://huggingface.co/datasets/microsoft/orca-math-word-problems-200k",
    "gsm8k": "https://github.com/openai/grade-school-math/blob/master/LICENSE",
    "asdiv": "https://github.com/chaochun/nlu-asdiv-dataset#citation",
    "svamp": "https://github.com/arkilpatel/SVAMP/blob/main/LICENSE",
}
EXACT = re.compile(r"(?<![\w.])[-+]?\d+(?:\.\d+)?(?:/\d+)?%?")

def checksum(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()

def file_checksum(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()

def category(question: str, source_type: str | None = None) -> str:
    q = question.lower()
    source = (source_type or "").lower()
    if any(x in source for x in ("addition", "subtraction", "multiplication", "division")):
        return "arithmetic"
    if "fraction" in source: return "fractions"
    if "percent" in source: return "percentage"
    if "unit" in source or "measurement" in source: return "units"
    if "algebra" in source: return "algebra"
    if "%" in q or "percent" in q: return "percentage"
    if any(x in q for x in ("fraction", "half", "third", "quarter")): return "fractions"
    if any(x in q for x in ("km", "mile", "meter", "hour", "kg", "liter")): return "units"
    if any(x in q for x in ("equation", "solve for", "unknown number")): return "algebra"
    return "arithmetic"

def record(dataset: str, identifier: str, split: str, question: str, answer: str,
           explanation: str | None = None, equation: str | None = None,
           revision: str = "main", source_split: str | None = None,
           source_fields: dict[str, Any] | None = None,
           normalization_metadata: dict[str, Any] | None = None) -> dict[str, Any]:
    source = SOURCES[dataset]
    answer = str(answer)
    blob = json.dumps([question, answer, explanation, equation], ensure_ascii=False)
    normalization = {"adapter": dataset, "version": "2", "trimmed_answer": answer.strip()}
    normalization.update(normalization_metadata or {})
    return {"question": question, "question_normalized": " ".join(question.split()),
            "reference_answer": answer, "reference_answer_normalized": answer.strip(), "reference_explanation": explanation,
            "reference_equation": equation, "dataset_id": dataset, "record_id": str(identifier),
            "split": split, "original_split": source_split or split, "category": category(question, (source_fields or {}).get("solution_type") or (source_fields or {}).get("type")),
            "source_url": source, "dataset_revision": revision, "license": LICENSES[dataset],
            "content_sha256": checksum(blob), "exact_numbers": EXACT.findall(question),
            "reference_exact_numbers": EXACT.findall(answer),
            "source_fields": source_fields or {}, "normalization": normalization}

def gsm8k_reference(answer_field: str) -> tuple[str, str, str]:
    """Return normalized final answer, full worked solution, and extraction status."""
    marker = answer_field.rfind("####")
    if marker >= 0 and answer_field[marker + 4:].strip():
        return answer_field[marker + 4:].strip(), answer_field, "hash_delimited_final_answer"
    return answer_field.strip(), answer_field, "full_solution_fallback"

def source_revision_url(dataset: str, revision: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9._/-]{1,128}", revision) or revision.startswith("/") or any(part in ("", ".", "..") for part in revision.split("/")):
        raise ValueError("revision must be a valid branch, tag, or commit identifier")
    ref = quote(revision, safe="-._/")
    if dataset == "svamp":
        return f"https://raw.githubusercontent.com/arkilpatel/SVAMP/{ref}/SVAMP.json"
    if dataset == "asdiv":
        return f"https://raw.githubusercontent.com/chaochun/nlu-asdiv-dataset/{ref}/dataset/ASDiv.xml"
    raise ValueError(f"dataset {dataset} does not use a raw GitHub source")

def preflight_hf_dataset_size(dataset_id: str, revision: str) -> int:
    """Inspect repository metadata only and reject dataset assets over the download budget."""
    if not re.fullmatch(r"[A-Za-z0-9._/-]{1,128}", revision) or revision.startswith("/") or any(part in ("", ".", "..") for part in revision.split("/")):
        raise ValueError("revision must be a valid branch, tag, or commit identifier")
    repo = quote(dataset_id, safe="/")
    ref = quote(revision, safe="-._/")
    query = urlencode({"recursive": "true", "expand": "true"})
    url = f"https://huggingface.co/api/datasets/{repo}/tree/{ref}?{query}"
    request = urllib.request.Request(url, headers={"User-Agent": "numeris-dataset-ingestor/0.1"})
    with urllib.request.urlopen(request, timeout=30) as response:
        declared_size = response.headers.get("Content-Length")
        if declared_size and int(declared_size) > MAX_HF_METADATA_BYTES:
            raise ValueError("dataset repository metadata exceeds the 1 MiB preflight limit")
        raw = response.read(MAX_HF_METADATA_BYTES + 1)
        if len(raw) > MAX_HF_METADATA_BYTES:
            raise ValueError("dataset repository metadata exceeds the 1 MiB preflight limit")
    entries = json.loads(raw)
    if not isinstance(entries, list) or any(not isinstance(entry, dict) for entry in entries):
        raise ValueError("Hugging Face returned invalid dataset repository metadata")
    data_suffixes = (".parquet", ".arrow", ".csv", ".tsv", ".json", ".jsonl", ".zip", ".gz", ".tar")
    data_files = [entry for entry in entries if entry.get("type") == "file" and str(entry.get("path", "")).lower().endswith(data_suffixes)]
    if not data_files or any(not isinstance(entry.get("size"), int) or entry["size"] < 0 for entry in data_files):
        raise ValueError("could not verify the sizes of all dataset source files")
    total = sum(entry["size"] for entry in data_files)
    if total > MAX_HF_DATASET_BYTES:
        raise ValueError("Hugging Face dataset assets exceed the 5 GiB ingestion limit")
    return total

def hf_records(dataset_id: str, split_name: str, dataset: str, revision: str) -> Iterable[dict[str, Any]]:
    from datasets import load_dataset
    # Streaming avoids fetching full remote shards when callers only need a bounded sample.
    ds = load_dataset(dataset_id, split=split_name, revision=revision, streaming=True)
    for i, row in enumerate(ds):
        if dataset == "orca_math":
            solution = str(row["answer"])
            yield record(dataset, i, split_name, str(row["question"]), solution, explanation=solution,
                         revision=revision, normalization_metadata={"answer_field_role": "natural_language_solution_or_answer", "answer_extraction": "not_attempted"})
        else:
            solution = str(row["answer"])
            answer, explanation, extraction = gsm8k_reference(solution)
            yield record(dataset, i, split_name, str(row["question"]), answer,
                          explanation=explanation, revision=revision,
                          normalization_metadata={"answer_extraction": extraction})

def fetch(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "numeris-dataset-ingestor/0.1"})
    with urllib.request.urlopen(request, timeout=60) as response:
        declared_size = response.headers.get("Content-Length")
        if declared_size and int(declared_size) > MAX_SOURCE_BYTES:
            raise ValueError(f"source exceeds the {MAX_SOURCE_BYTES // (1024 * 1024)} MiB download limit")
        chunks = bytearray()
        while chunk := response.read(1024 * 1024):
            chunks.extend(chunk)
            if len(chunks) > MAX_SOURCE_BYTES:
                raise ValueError(f"source exceeds the {MAX_SOURCE_BYTES // (1024 * 1024)} MiB download limit")
        return bytes(chunks)

def svamp_records(revision: str, split: str = "test") -> Iterable[dict[str, Any]]:
    # Source schema: ID, Body, Question, Equation, Answer, Type, and generated fields.
    rows = json.loads(fetch(source_revision_url("svamp", revision)))
    for index, row in enumerate(rows):
        if not isinstance(row, dict) or not row.get("Question") or "Answer" not in row or not row.get("Equation"):
            raise ValueError(f"SVAMP record {index} is missing a required source field")
        q = " ".join(x.strip() for x in (row.get("Body", ""), row.get("Question", "")) if x.strip())
        yield record("svamp", row.get("ID", row.get("Id", index)), split, q,
                     str(row["Answer"]), equation=str(row["Equation"]), revision=revision,
                     source_split="test", source_fields={"body": row.get("Body"), "type": row.get("Type")})

def asdiv_records(revision: str, split: str = "unspecified") -> Iterable[dict[str, Any]]:
    # ASDiv stores Body and Question separately, plus source type, answer, and formula.
    root = ET.fromstring(fetch(source_revision_url("asdiv", revision)))
    for index, node in enumerate(root.findall(".//Problem")):
        text = node.findtext("Body", default="")
        question = node.findtext("Question", default="")
        answer = node.findtext("Answer", default="")
        solution_type = node.findtext("Solution-Type", default="")
        if not text.strip() or not question.strip() or not answer.strip():
            raise ValueError(f"ASDiv record {index} is missing Body, Question, or Answer")
        yield record("asdiv", node.get("ID", str(index)), split, " ".join(x for x in (text.strip(), question.strip()) if x),
                     answer, equation=node.findtext("Formula"), revision=revision, source_split="source-unspecified",
                     source_fields={"grade": node.get("Grade"), "source": node.get("Source"), "solution_type": solution_type})

def run(args: argparse.Namespace) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    names = [args.dataset]
    manifests = []
    for name in names:
        if name == "orca_math":
            if args.split not in (None, "train"):
                raise ValueError("Orca-Math provides only the train split")
            split = "train"
            preflight_hf_dataset_size("microsoft/orca-math-word-problems-200k", args.revision)
            records = hf_records("microsoft/orca-math-word-problems-200k", split, name, args.revision)
        elif name == "gsm8k":
            split = args.split or "train"
            if split not in ("train", "test", "validation"):
                raise ValueError("GSM8K split must be train, test, or validation")
            preflight_hf_dataset_size("openai/gsm8k", args.revision)
            records = hf_records("openai/gsm8k", split, name, args.revision)
        elif name == "svamp":
            if args.split not in (None, "test"):
                raise ValueError("SVAMP is an evaluation challenge set; use its test split")
            split = "test"
            records = svamp_records(args.revision, split)
        else:
            if args.split not in (None, "unspecified"):
                raise ValueError("ASDiv does not define a train/test split in its source file")
            split = "unspecified"
            records = asdiv_records(args.revision, split)
        path = OUT / f"{name}-{split}.parquet"
        jsonl = OUT / f"{name}-{split}.jsonl"
        seen: set[str] = set()
        # JSONL checkpoint makes interrupted ingestion resumable and idempotent.
        if jsonl.exists():
            for line in jsonl.read_text().splitlines():
                try: seen.add(json.loads(line)["record_id"])
                except (ValueError, KeyError): continue
        mode = "a" if jsonl.exists() else "w"
        count = len(seen)
        with jsonl.open(mode, encoding="utf-8") as stream:
            for item in records:
                if count >= args.max_records: break
                if item["record_id"] in seen: continue
                stream.write(json.dumps(item, ensure_ascii=False) + "\n")
                seen.add(item["record_id"]); count += 1; stream.flush()
        import pyarrow as pa
        import pyarrow.parquet as pq
        writer = None
        batch = []
        with jsonl.open(encoding="utf-8") as rows_file:
            for line in rows_file:
                if not line.strip(): continue
                batch.append(json.loads(line))
                if len(batch) == 10000:
                    table = pa.Table.from_pylist(batch)
                    if writer is None: writer = pq.ParquetWriter(path, table.schema)
                    writer.write_table(table); batch.clear()
        if batch:
            table = pa.Table.from_pylist(batch)
            if writer is None: writer = pq.ParquetWriter(path, table.schema)
            writer.write_table(table)
        if writer is not None: writer.close()
        manifest = {"dataset_id": name, "source_url": SOURCES[name], "revision": args.revision,
                    "license": LICENSES[name], "license_source": LICENSE_SOURCES[name], "commercial_review": "non-commercial license; exclude from commercial use without separate permission" if name == "asdiv" else "MIT-marked upstream source; preserve attribution and verify any third-party content terms",
                    "split": split, "records": count, "generated_at": datetime.now(timezone.utc).isoformat(),
                    "parquet": str(path.relative_to(ROOT)), "content_sha256": file_checksum(jsonl)}
        if name in ("asdiv", "svamp"):
            manifest["source_file_url"] = source_revision_url(name, args.revision)
        (OUT / f"{name}-{split}.manifest.json").write_text(json.dumps(manifest, indent=2))
        manifests.append(manifest)
    # Duplicate report across requested datasets; questions are normalized only for overlap detection.
    grouped: dict[str, list[dict[str, str]]] = {}
    for path in OUT.glob("*.jsonl"):
        with path.open(encoding="utf-8") as rows_file:
            for line in rows_file:
                row=json.loads(line); key=" ".join(row["question"].lower().split())
                grouped.setdefault(key, []).append({"dataset_id":row["dataset_id"],"record_id":row["record_id"]})
    overlap=[]
    for question, matches in grouped.items():
        if len(matches) > 1:
            datasets={item["dataset_id"] for item in matches}
            overlap.append({"question_sha256":checksum(question),"kind":"cross_dataset" if len(datasets)>1 else "within_dataset",
                            "datasets":sorted(datasets),"records":matches})
    (OUT / "overlap-report.json").write_text(json.dumps(overlap, indent=2))
    try:
        import duckdb
        con=duckdb.connect(str(OUT / "datasets.duckdb"))
        for name in names:
            p=str((OUT/f"{name}-{split}.parquet").resolve()).replace("'","''")
            con.execute(f"CREATE OR REPLACE VIEW {name} AS SELECT * FROM read_parquet('{p}')")
        con.close()
    except ImportError: print("duckdb missing; parquet written, analytical views skipped")
    print(json.dumps({"ingested":manifests,"overlap_count":len(overlap)},indent=2))

def main() -> None:
    parser=argparse.ArgumentParser(description="Download a bounded sample from one math dataset and provenance-stamp it")
    parser.add_argument("--dataset",choices=["orca_math","gsm8k","asdiv","svamp"],required=True)
    parser.add_argument("--split",default=None,help="Optional source split: Orca-Math train; GSM8K train/test/validation; SVAMP test; ASDiv has no source split")
    parser.add_argument("--max-records",type=int,default=500,help="Maximum records to ingest in this invocation (1-5000)")
    parser.add_argument("--revision",default="main",help="Revision/ref to load; prefer immutable commit hashes for published runs")
    args=parser.parse_args()
    if not 1 <= args.max_records <= 5000:
        parser.error("--max-records must be between 1 and 5000")
    try:
        run(args)
    except (ValueError, KeyError, ET.ParseError) as error:
        parser.error(str(error))
if __name__=="__main__": main()
